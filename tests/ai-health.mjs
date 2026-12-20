// AI 可达性回归：/health 探测、离线降级提速、恢复后不被本地缓存锁死。
// 背景：体检报告实测大陆网络下 *.workers.dev 常连不上，页面会先空转 2.5s（罗盘）/ 12s（看脸）
// 才告诉用户“AI 没连上”。现在先探一次健康状态：已知离线就直接走本地，并写当日缓存。
import fs from "node:fs";
import vm from "node:vm";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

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
//    探索页与罗盘返回走同一套 140ms 淡出淡入；视觉/罗盘超时留足余量；Worker 多 Key 与 429 并发对冲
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

// 6) Worker 行为回归：直接 import ai-worker/index.js，用模拟上游验证 9 组场景
{
  const workerHref = pathToFileURL(path.join(ROOT, "ai-worker/index.js")).href;
  let workerSeq = 0;
  const freshWorker = async () => (await import(`${workerHref}?case=${++workerSeq}`)).default;
  const realFetch = globalThis.fetch;
  const okBody = (obj) => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(obj) }, finish_reason: "stop" }] }), { status: 200, headers: { "content-type": "application/json" } });
  const oracleSign = (sign = "先吃饱") => ({ sign, topic: "考试", category: "面食", flavors: [], tags: [], avoid: [], why: "测试" });
  const req = (worker, pathname, body, env) => worker.fetch(new Request("https://worker.test" + pathname, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  }), env);
  const baseEnv = { TEXT_MODEL: "deepseek-ai/DeepSeek-V4.1-Flash", AI_BASE: "https://upstream.test" };

  // 6.1 单 Key 正常返回与参数
  try {
    const worker = await freshWorker();
    const calls = [];
    globalThis.fetch = async (url, init) => {
      calls.push({ url: String(url), auth: init.headers.authorization, body: JSON.parse(init.body) });
      return okBody(oracleSign("单Key签"));
    };
    const res = await req(worker, "/oracle", { text: "高数要挂了" }, { ...baseEnv, AI_KEY: "key-one" });
    const data = await res.json();
    const c = calls[0] || {};
    check("Worker 单 Key 正常返回与参数", res.status === 200 && data.sign === "单Key签" && calls.length === 1 &&
      c.url === "https://upstream.test/chat/completions" && c.auth === "Bearer key-one" &&
      c.body.model === baseEnv.TEXT_MODEL && c.body.max_tokens === 500 && c.body.enable_thinking === false &&
      c.body.response_format && c.body.response_format.type === "json_object", JSON.stringify({ status: res.status, data, calls: calls.length }));
  } finally { globalThis.fetch = realFetch; }

  // 6.2 双 Key 遇 429 立刻切换，不等 Retry-After
  try {
    const worker = await freshWorker();
    const auths = [];
    globalThis.fetch = async (url, init) => {
      auths.push(init.headers.authorization);
      if (init.headers.authorization === "Bearer key-one") return new Response("429", { status: 429, headers: { "retry-after": "10" } });
      return okBody(oracleSign("第二把成功"));
    };
    const t0 = Date.now();
    const res = await req(worker, "/oracle", { text: "高数要挂了" }, { ...baseEnv, AI_KEYS: "key-one,key-two" });
    const data = await res.json();
    const ms = Date.now() - t0;
    check("Worker 双 Key 遇 429 立刻换下一把（不等 Retry-After）", res.status === 200 && data.sign === "第二把成功" &&
      JSON.stringify(auths) === JSON.stringify(["Bearer key-one", "Bearer key-two"]) && ms < 500, `${res.status} ${auths.join(",")} ${ms}ms`);
  } finally { globalThis.fetch = realFetch; }

  // 6.3 多 Key 轮转分布
  try {
    const worker = await freshWorker();
    const auths = [];
    globalThis.fetch = async (url, init) => { auths.push(init.headers.authorization); return okBody(oracleSign("轮转")); };
    const env = { ...baseEnv, AI_KEYS: "key-one,key-two,key-three" };
    const results = [];
    for (let i = 0; i < 3; i++) { const r = await req(worker, "/oracle", { text: "高数要挂了" }, env); results.push(r.status); }
    check("Worker 多 Key 按请求轮转", results.every((s) => s === 200) &&
      JSON.stringify(auths) === JSON.stringify(["Bearer key-one", "Bearer key-two", "Bearer key-three"]), auths.join(","));
  } finally { globalThis.fetch = realFetch; }

  // 6.4 400 去掉 json_object 用同一把 Key 重试一次
  try {
    const worker = await freshWorker();
    const calls = [];
    globalThis.fetch = async (url, init) => {
      calls.push(JSON.parse(init.body));
      if (calls.length === 1) return new Response("bad response_format", { status: 400 });
      return okBody(oracleSign("去参成功"));
    };
    const res = await req(worker, "/oracle", { text: "高数要挂了" }, { ...baseEnv, AI_KEY: "key-one" });
    const data = await res.json();
    check("Worker 400 去掉 json_object 用同一把 Key 重试一次", res.status === 200 && data.sign === "去参成功" &&
      calls.length === 2 && !!calls[0].response_format && !calls[1].response_format, `${res.status} calls=${calls.length}`);
  } finally { globalThis.fetch = realFetch; }

  // 6.5 全部 429 后并发对冲：首个 200 胜出，其余中止
  try {
    const worker = await freshWorker();
    let calls = 0, aborted = 0, hedgeSeen = 0;
    globalThis.fetch = async (url, init) => {
      calls++;
      if (calls <= 2) return new Response("429", { status: 429, headers: { "retry-after": "0.01" } }); // 第一轮两把 Key 各 429
      hedgeSeen++;
      if (hedgeSeen === 1) return okBody(oracleSign("对冲胜出"));
      return new Promise((resolve, reject) => {
        const signal = init.signal;
        if (signal) {
          if (signal.aborted) { aborted++; reject(new DOMException("Aborted", "AbortError")); return; }
          signal.addEventListener("abort", () => { aborted++; reject(new DOMException("Aborted", "AbortError")); }, { once: true });
        }
      });
    };
    const res = await req(worker, "/oracle", { text: "高数要挂了" }, { ...baseEnv, AI_KEYS: "key-one,key-two" });
    const data = await res.json();
    await new Promise((r) => setTimeout(r, 10));
    check("Worker 429 并发对冲首个 200 胜出并中止其余", res.status === 200 && data.sign === "对冲胜出" &&
      calls === 5 && hedgeSeen === 3 && aborted >= 1, `status=${res.status} calls=${calls} hedge=${hedgeSeen} aborted=${aborted}`);
  } finally { globalThis.fetch = realFetch; }

  // 6.6 全部 429：最多 2 批对冲后返回 502
  try {
    const worker = await freshWorker();
    let calls = 0;
    globalThis.fetch = async () => { calls++; return new Response("429", { status: 429, headers: { "retry-after": "0.01" } }); };
    const res = await req(worker, "/oracle", { text: "高数要挂了" }, { ...baseEnv, AI_KEY: "key-one" });
    const data = await res.json();
    check("Worker 全部 429 最多 2 批对冲后返回 502", res.status === 502 && calls === 7 && /429/.test(data.error || ""), `status=${res.status} calls=${calls} ${data.error}`);
  } finally { globalThis.fetch = realFetch; }

  // 6.7 401 / 500：多 Key 各试一次，不触发对冲；全部失败才 502
  try {
    const worker = await freshWorker();
    let calls = 0;
    globalThis.fetch = async () => { calls++; return new Response("upstream 500", { status: 500 }); };
    const res = await req(worker, "/oracle", { text: "高数要挂了" }, { ...baseEnv, AI_KEYS: "key-one,key-two" });
    const data = await res.json();
    check("Worker 500 多 Key 各试一次不触发对冲，全部失败返回 502", res.status === 502 && calls === 2 && /500/.test(data.error || ""), `status=${res.status} calls=${calls} ${data.error}`);
  } finally { globalThis.fetch = realFetch; }
  try {
    const worker = await freshWorker();
    let calls = 0;
    globalThis.fetch = async () => { calls++; return new Response("unauthorized", { status: 401 }); };
    const res = await req(worker, "/oracle", { text: "高数要挂了" }, { ...baseEnv, AI_KEY: "key-one" });
    const data = await res.json();
    check("Worker 单 Key 401 不重试直接返回 502", res.status === 502 && calls === 1 && /401/.test(data.error || ""), `status=${res.status} calls=${calls} ${data.error}`);
  } finally { globalThis.fetch = realFetch; }

  // 6.8 /health 与 /models
  try {
    const worker = await freshWorker();
    const env = { ...baseEnv, AI_KEYS: "key-one,key-two", VISION_KEY: "vision-key", VISION_MODEL: "vis-model" };
    const hRes = await req(worker, "/health", undefined, env);
    const h = await hRes.json();
    let modelCall = null;
    globalThis.fetch = async (url, init) => {
      modelCall = { url: String(url), auth: init.headers.authorization };
      return new Response(JSON.stringify({ data: [{ id: "m1" }, { id: "m2" }] }), { status: 200, headers: { "content-type": "application/json" } });
    };
    const mRes = await req(worker, "/models", undefined, env);
    const m = await mRes.json();
    check("Worker /health 返回 keys 与视觉可用性", hRes.status === 200 && h.ok === true && h.text === true && h.vision === true && h.keys === 2, JSON.stringify(h));
    check("Worker /models 用 Worker 侧 Key 代查且不回传完整 Key", mRes.status === 200 && m.status === 200 && m.count === 2 &&
      m.keyLen === "key-one".length && m.keyTail === "-one" && !JSON.stringify(m).includes("key-one") &&
      modelCall && modelCall.url === "https://upstream.test/models" && modelCall.auth === "Bearer key-one", JSON.stringify(m));
  } finally { globalThis.fetch = realFetch; }

  // 6.9 网络异常：单 Key 一次、多 Key 各一次，最终 502
  try {
    const worker = await freshWorker();
    let calls = 0;
    globalThis.fetch = async () => { calls++; throw new TypeError("fetch failed"); };
    const r1 = await req(worker, "/oracle", { text: "高数要挂了" }, { ...baseEnv, AI_KEY: "key-one" });
    const d1 = await r1.json();
    check("Worker 单 Key 网络异常不重试，返回 502", r1.status === 502 && calls === 1 && /网络/.test(d1.error || ""), `status=${r1.status} calls=${calls} ${d1.error}`);
  } finally { globalThis.fetch = realFetch; }
  try {
    const worker = await freshWorker();
    let calls = 0;
    globalThis.fetch = async () => { calls++; throw new TypeError("fetch failed"); };
    const r2 = await req(worker, "/oracle", { text: "高数要挂了" }, { ...baseEnv, AI_KEYS: "key-one,key-two" });
    const d2 = await r2.json();
    check("Worker 多 Key 网络异常各试一次，全部失败返回 502", r2.status === 502 && calls === 2 && /网络/.test(d2.error || ""), `status=${r2.status} calls=${calls} ${d2.error}`);
  } finally { globalThis.fetch = realFetch; }
}

if (failed) {
  console.error(`\n${failed} 项回归失败`);
  process.exit(1);
}
console.log("\nAI 可达性回归全部通过");
