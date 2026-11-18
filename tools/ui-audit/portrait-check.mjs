#!/usr/bin/env node
/**
 * 拍照问诊探针：验证 Worker 的 /portrait 是否在限定时间内返回、返回几个标签。
 *
 * 用法：
 *   node tools/ui-audit/portrait-check.mjs                # 用默认测试图跑一次
 *   node tools/ui-audit/portrait-check.mjs 某张照片.jpg
 *   node tools/ui-audit/portrait-check.mjs --url https://xxx.workers.dev
 *   node tools/ui-audit/portrait-check.mjs --limit 8000   # 自定义上限（毫秒，默认 2500 对齐客户端）
 *   node tools/ui-audit/portrait-check.mjs --runs 5       # 连跑 5 次，看成功率
 *
 * Windows 上若开了系统代理，脚本会自动带代理重跑一次，避免 Node 直连导致的假失败。
 *
 * 退出码：全部通过 → 0；有任意一次失败 → 1。
 * 注意：这里只验「能不能按时返回」，不验识别准不准；非人像图返回 0 个标签也算通过。
 */
import fs from "node:fs";
import path from "node:path";
import { execSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const argv = process.argv.slice(2);

// Node 的 fetch 默认不走 Windows 系统代理，直连 workers.dev 会假死十秒。
// 检测到系统代理就带环境变量重跑一次，避免把“没走代理”误判成“接口挂了”。
if (process.platform === "win32" && !process.env.PORTRAIT_RELAUNCHED && !process.env.HTTPS_PROXY) {
  try {
    const out = execSync(
      'reg query "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings" /v ProxyServer',
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }
    );
    const m = out.match(/ProxyServer\s+REG_SZ\s+(\S+)/);
    if (m) {
      const proxy = m[1].startsWith("http") ? m[1] : "http://" + m[1];
      console.log(`检测到系统代理 ${proxy}，带代理重跑…\n`);
      const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), ...argv], {
        stdio: "inherit",
        env: { ...process.env, HTTPS_PROXY: proxy, HTTP_PROXY: proxy, NODE_USE_ENV_PROXY: "1", PORTRAIT_RELAUNCHED: "1" },
      });
      process.exit(r.status == null ? 1 : r.status);
    }
  } catch (e) {
    /* 读不到代理就直连 */
  }
}

const argUrl = argv.indexOf("--url") > -1 ? argv[argv.indexOf("--url") + 1] : "";
const argLimit = argv.indexOf("--limit") > -1 ? Number(argv[argv.indexOf("--limit") + 1]) : 2500;
const argRuns = argv.indexOf("--runs") > -1 ? Number(argv[argv.indexOf("--runs") + 1]) : 1;
const fileArg = argv.find((a) => !a.startsWith("--") && a !== argUrl && a !== String(argRuns));
const IMAGE = path.resolve(ROOT, fileArg || "docs/images/fig01-home.jpg");
const WORKER = (argUrl || "https://chima-ai.chima-ai.workers.dev").replace(/\/+$/, "");
const LIMIT = Number.isFinite(argLimit) ? argLimit : 8000;
const RUNS = Math.max(1, Number.isFinite(argRuns) ? Math.min(20, argRuns) : 1);
const HARD_TIMEOUT = 15000;

function readAsDataUrl(file) {
  const ext = path.extname(file).toLowerCase().replace(".", "") || "jpeg";
  const mime = ext === "jpg" ? "jpeg" : ext;
  const b64 = fs.readFileSync(file).toString("base64");
  return { url: `data:image/${mime};base64,${b64}`, bytes: Buffer.byteLength(b64) };
}

async function post(image, label) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), HARD_TIMEOUT);
  const t = Date.now();
  try {
    const res = await fetch(WORKER + "/portrait", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ image }),
      signal: ctrl.signal,
    });
    const text = await res.text();
    const ms = Date.now() - t;
    let data = null;
    try { data = JSON.parse(text); } catch (e) { /* 非 JSON */ }
    const labels = (data && Array.isArray(data.observations) ? data.observations : []).map((o) => o.label).filter(Boolean);
    const ok = res.ok && !!data && ms <= LIMIT;
    console.log(
      `${ok ? "PASS" : "FAIL"}  ${label}  HTTP ${res.status}  ${ms}ms  标签 ${labels.length} 个${
        labels.length ? "：" + labels.join("、") : ""
      }`
    );
    if (!data) console.log("      返回不是 JSON：" + text.slice(0, 160));
    else if (data.error) console.log("      Worker 报错：" + String(data.error).slice(0, 160));
    return { ok, ms, status: res.status, labels };
  } catch (e) {
    const ms = Date.now() - t;
    console.log(`FAIL  ${label}  请求失败（${ms}ms）：${e.message}`);
    return { ok: false, ms, status: 0, labels: [] };
  } finally {
    clearTimeout(timer);
  }
}

async function health() {
  const t = Date.now();
  try {
    const res = await fetch(WORKER + "/health");
    const data = await res.json();
    console.log(`health：HTTP ${res.status} · ${Date.now() - t}ms · ${JSON.stringify(data)}`);
    console.log("（vision:true 只代表环境变量配了，不代表模型能应答）");
  } catch (e) {
    console.log(`health：不可达（${e.message}）`);
  }
}

if (!fs.existsSync(IMAGE)) {
  console.error("找不到图片：" + IMAGE);
  process.exit(1);
}

const shot = readAsDataUrl(IMAGE);
console.log(`目标：${WORKER}/portrait`);
console.log(
  `上限：${LIMIT}ms · 主图：${path.basename(IMAGE)}（base64 ${Math.round(shot.bytes / 1024)}KB）· 连跑 ${RUNS} 次\n`
);
await health();
console.log("");
const runs = [];
for (let i = 1; i <= RUNS; i++) {
  runs.push(await post(shot.url, RUNS > 1 ? `正常图 #${i}` : "正常图"));
}
const passed = runs.filter((r) => r.ok).length;
const times = runs.map((r) => r.ms).sort((a, b) => a - b);
const median = times.length ? times[Math.floor((times.length - 1) / 2)] : 0;
console.log("");
console.log(`成功率：${passed}/${RUNS} · 中位 ${median}ms · 最大 ${times[times.length - 1] || 0}ms`);
const allOk = passed === RUNS;
console.log(allOk ? "结论：视觉接口按时可用。" : "结论：视觉接口不稳定或不可用，拍照问诊会走手动降级。");
process.exit(allOk ? 0 : 1);
