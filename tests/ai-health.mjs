// AI 可达性回归：/health 探测、离线降级提速、恢复后不被本地缓存锁死。
// 背景：体检报告实测大陆网络下 *.workers.dev 常连不上，页面会先空转 2.5s（罗盘）/ 12s（看脸）
// 才告诉用户“AI 没连上”。现在先探一次健康状态：已知离线就直接走本地，并写当日缓存。
import fs from "node:fs";
import vm from "node:vm";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = fs.readFileSync(path.join(ROOT, "what-to-eat/ai.js"), "utf8");

function boot({ worker = "", fetchImpl }) {
  const store = new Map();
  const localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: (k) => { store.delete(k); },
  };
  const window = { WTE_AI_CONFIG: worker ? { worker } : {} };
  const sandbox = {
    window, localStorage, console, navigator: { onLine: true },
    setTimeout, clearTimeout, AbortController, fetch: fetchImpl,
  };
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox, { filename: "ai.js" });
  return sandbox.window.AI;
}

let failed = 0;
const check = (name, cond, detail) => {
  console.log((cond ? "PASS  " : "FAIL  ") + name + (cond ? "" : `：${detail}`));
  if (!cond) failed++;
};

// 1) 没配 Worker：本地模式，不该发任何请求
{
  const AI = boot({ fetchImpl: async () => { throw new Error("不该发请求"); } });
  const h = await AI.health();
  check("未配置时 status=unconfigured", AI.status() === "unconfigured" && h.state === "unconfigured", AI.status());
  const t0 = Date.now();
  const r = await AI.oracle("高数要挂了");
  check("未配置时罗盘直接本地签", r.source === "local" && Date.now() - t0 < 100, `${r.source} ${Date.now() - t0}ms`);
}

// 2) 配了 Worker 但连不上：探测只打 /health，罗盘与看脸都不再空等
{
  let healthCalls = 0;
  const AI = boot({
    worker: "https://example.invalid",
    fetchImpl: async (url) => {
      healthCalls++;
      if (String(url).endsWith("/health")) throw new Error("ECONNREFUSED");
      throw new Error("unexpected " + url);
    },
  });
  const h = await AI.health();
  check("连不上时 health=offline", h.state === "offline", h.state);
  check("探测只打 /health", healthCalls === 1, String(healthCalls));
  const t1 = Date.now();
  const r1 = await AI.oracle("高数要挂了");
  const t2 = Date.now();
  const r2 = await AI.oracle("高数要挂了");
  check("离线时罗盘不撞 22s 超时", r1.source === "local" && t2 - t1 < 100, `${r1.source} ${t2 - t1}ms`);
  check("离线时本地签写当日缓存，第二次秒出", /cache/.test(r2.source), r2.source);
  const p0 = Date.now();
  const p = await AI.portrait("data:image/jpeg;base64,xxx");
  check("离线时看脸直接切手动", p.source === "offline" && Date.now() - p0 < 100, `${p.source} ${Date.now() - p0}ms`);
}

// 3) Worker 正常：拿到 AI 解签并写缓存
{
  const AI = boot({
    worker: "https://ok.example",
    fetchImpl: async (url, init) => {
      if (String(url).endsWith("/health")) return { ok: true, json: async () => ({ ok: true, text: true, vision: true }) };
      if (String(url).endsWith("/oracle")) {
        const body = JSON.parse(init.body);
        return { ok: true, json: async () => ({ sign: "先吃饱", topic: "考试", category: "盖浇饭", tags: ["管饱"], flavors: [], avoid: [], why: `针对「${body.text}」` }) };
      }
      throw new Error("unexpected " + url);
    },
  });
  const h = await AI.health();
  check("正常时 health=online", h.state === "online" && h.detail.text && h.detail.vision, JSON.stringify(h));
  const r = await AI.oracle("高数要挂了");
  check("正常时拿到 AI 解签", r.source === "ai" && r.sign === "先吃饱", r.source);
  const r2 = await AI.oracle("高数要挂了");
  check("AI 签写缓存", /ai-cache/.test(r2.source), r2.source);
}

// 4) 网络恢复后，同一句话不能被离线缓存锁死
{
  let online = false;
  const AI = boot({
    worker: "https://flaky.example",
    fetchImpl: async (url) => {
      if (String(url).endsWith("/health")) {
        if (!online) throw new Error("down");
        return { ok: true, json: async () => ({ ok: true, text: true, vision: false }) };
      }
      if (String(url).endsWith("/oracle")) return { ok: true, json: async () => ({ sign: "恢复了", topic: "", category: "", tags: [], flavors: [], avoid: [] }) };
      throw new Error("unexpected " + url);
    },
  });
  await AI.health();
  const first = await AI.oracle("月底没钱");
  check("断网时先落本地签", first.source === "local", first.source);
  online = true;
  await AI.health({ force: true });
  const second = await AI.oracle("月底没钱");
  check("网络恢复后同一句话能拿到 AI 签", second.source === "ai", second.source);
}

// 4b) Worker 上游偶发 429 回 502：前端换新请求重试，最多 3 次；只有一直失败才回本地签
{
  let oracleCalls = 0;
  const AI = boot({
    worker: "https://up-flaky.example",
    fetchImpl: async (url) => {
      if (String(url).endsWith("/health")) return { ok: true, json: async () => ({ ok: true, text: true }) };
      if (String(url).endsWith("/oracle")) {
        oracleCalls++;
        if (oracleCalls === 1) return { ok: false, status: 502, json: async () => ({ error: "上游 429" }) };
        return { ok: true, json: async () => ({ sign: "第二次成功", topic: "", category: "", tags: [], flavors: [], avoid: [] }) };
      }
      throw new Error("unexpected " + url);
    },
  });
  const r = await AI.oracle("月底没钱");
  check("上游 502 时换新请求重试并拿到 AI 签", r.source === "ai" && r.sign === "第二次成功" && oracleCalls === 2, `${r.source}/${r.sign}/calls=${oracleCalls}`);
}
{
  let oracleCalls = 0;
  const AI = boot({
    worker: "https://up-down.example",
    fetchImpl: async (url) => {
      if (String(url).endsWith("/health")) return { ok: true, json: async () => ({ ok: true, text: true }) };
      if (String(url).endsWith("/oracle")) { oracleCalls++; return { ok: false, status: 502, json: async () => ({ error: "上游 429" }) }; }
      throw new Error("unexpected " + url);
    },
  });
  const r = await AI.oracle("月底没钱");
  check("连续 502 最多试 3 次后回本地签", r.source === "local" && oracleCalls === 3, `${r.source}/calls=${oracleCalls}`);
}

// 5) 等待策略：AI 在线就等 AI 解签，不再 2.5s 先甩本地签；离线/失败才降级；
//    探索页与罗盘返回走同一套 140ms 淡出淡入；视觉/罗盘超时留足余量；Worker 对 429 退避重试一次
{
  const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
  const appSrc = read("what-to-eat/app.js");
  const aiSrc = read("what-to-eat/ai.js");
  const cssSrc = read("what-to-eat/styles.css");
  const workerSrc = read("ai-worker/index.js");
  const vision = Number((aiSrc.match(/TIMEOUT_VISION\s*=\s*(\d+)/) || [])[1]);
  const oracle = Number((aiSrc.match(/TIMEOUT_ORACLE\s*=\s*(\d+)/) || [])[1]);
  check("在线时直接等 AI 解签，不再 2.5s 先出本地签",
    appSrc.includes("const r = await window.AI.oracle(text)") &&
    !appSrc.includes("wait(2500).then(() => window.AI.localOracle(text))") &&
    !appSrc.includes("upgradeOracleWithAI") &&
    appSrc.includes("AI 正在解签…"), "app.js");
  check("在线却失败时才回本地签并明确说明",
    appSrc.includes("const aiFailed = !offline") && appSrc.includes("AI 解签没回来，先看本地签"), "app.js");
  check("离线时仍直接本地签不空等", appSrc.includes("const offline = !health || health.state !== \"online\"") && aiSrc.includes("if (h.state !== \"online\")"), "app.js/ai.js");
  check("在线等待有秒数反馈与 sequence guard", appSrc.includes("已等 ${waited} 秒") && appSrc.includes("seq !== oracleSeq"), "app.js");
  check("罗盘对 Worker 502 换新请求最多重试 3 次，真超时不追加", aiSrc.includes("attempt < 3") && aiSrc.includes("AbortError") && aiSrc.includes("deadline - 1200"), "ai.js");
  check("探索页进入与罗盘返回共用淡出淡入",
    appSrc.includes("function fadeSwap(swap)") && appSrc.includes("fadeSwap(back)") &&
    cssSrc.includes(".app > #exploreView") && cssSrc.includes(".app.is-switching > #exploreView:not([hidden])"), "app.js/styles.css");
  check("视觉超时 ≥ 18s、罗盘超时 ≥ 40s", vision >= 18000 && oracle >= 40000, `vision=${vision} oracle=${oracle}`);
  check("Worker 多 Key 轮转 + 429 并发对冲 + json_object 回退",
    workerSrc.includes("function keyList") && workerSrc.includes("AI_KEYS") && workerSrc.includes("keyCursor++") &&
    workerSrc.includes("const HEDGE = 3") && workerSrc.includes("Promise.any") && workerSrc.includes("AbortController") &&
    workerSrc.includes("retry-after") && workerSrc.includes("maxTokens: 500"), "ai-worker/index.js");
  const workerToml = read("ai-worker/wrangler.toml");
  check("罗盘文本模型不是会偷偷思考的 GLM-5.3-Flash",
    /TEXT_MODEL\s*=\s*"deepseek-ai\/DeepSeek-V4\.1-Flash"/.test(workerToml) && !/TEXT_MODEL\s*=\s*"[^"]*GLM-5\.3-Flash/.test(workerToml), "ai-worker/wrangler.toml");
}

if (failed) {
  console.error(`\n${failed} 项回归失败`);
  process.exit(1);
}
console.log("\nAI 可达性回归全部通过");
