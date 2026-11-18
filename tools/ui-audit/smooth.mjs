#!/usr/bin/env node
/* 丝滑度实测：node tools/ui-audit/smooth.mjs
   五条主路径：冷启动 / 替我决定 / 三卡横滑 / 切罗盘 / 转盘落点
   每条输出：首帧反馈、最长长任务、累计位移（CLS）、掉帧数与最大帧间隔。 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const WEB = path.join(ROOT, "what-to-eat");
const OUT = path.join(HERE, "report");
const PORT = 4178;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
};

function loadPlaywright() {
  for (const dir of [HERE, ROOT, "D:/Github/video-showcase"]) {
    try {
      return createRequire(path.join(dir, "noop.js"))("playwright");
    } catch {}
  }
  throw new Error("找不到 playwright");
}

fs.mkdirSync(OUT, { recursive: true });
const server = http.createServer((req, res) => {
  const p = decodeURIComponent((req.url || "/").split("?")[0]);
  const target = path.join(WEB, p === "/" ? "index.html" : p);
  if (!target.startsWith(WEB)) return res.writeHead(403).end();
  fs.readFile(target, (err, buf) => {
    if (err) return res.writeHead(404).end();
    res.writeHead(200, { "Content-Type": MIME[path.extname(target).toLowerCase()] || "application/octet-stream" });
    res.end(buf);
  });
});
await new Promise((r) => server.listen(PORT, "127.0.0.1", r));

const { chromium } = loadPlaywright();
const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
  locale: "zh-CN",
});

// 冷启动用：在页面脚本之前就装好采集器
await ctx.addInitScript(() => {
  window.__boot = { t0: performance.now(), long: [], shifts: [], frames: [], running: true };
  const b = window.__boot;
  try {
    new PerformanceObserver((l) => l.getEntries().forEach((e) => b.long.push(e.duration))).observe({ entryTypes: ["longtask"] });
    new PerformanceObserver((l) => l.getEntries().forEach((e) => b.shifts.push(e.value))).observe({ entryTypes: ["layout-shift"] });
  } catch (e) {}
  let last = performance.now();
  const tick = (now) => {
    b.frames.push(now - last);
    last = now;
    if (b.running) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
});

const page = await ctx.newPage();
const cdp = await ctx.newCDPSession(page);
await cdp.send("Performance.enable");
const readPerf = async () => {
  const { metrics } = await cdp.send("Performance.getMetrics");
  return Object.fromEntries(metrics.map((m) => [m.name, m.value]));
};
let perfBefore = null;
const errors = [];
page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
page.on("console", (m) => {
  if (m.type() === "error" && !/ERR_FAILED/.test(m.text())) errors.push("console: " + m.text());
});

const base = `http://127.0.0.1:${PORT}`;
const results = {};
const summarize = (label, raw) => {
  const frames = (raw.frames || []).filter((d) => d > 0 && d < 2000);
  const dropped = frames.filter((d) => d > 33.4).length;
  const maxGap = frames.length ? Math.max(...frames) : 0;
  const avg = frames.length ? frames.reduce((a, b) => a + b, 0) / frames.length : 0;
  results[label] = {
    durationMs: Math.round(raw.durationMs || 0),
    firstFeedbackMs: raw.firstFeedbackMs == null ? null : Math.round(raw.firstFeedbackMs),
    longTasks: raw.long.length,
    longestTaskMs: longTaskOk && raw.long.length ? Math.round(Math.max(...raw.long)) : null,
    taskMs: raw.perf ? Math.round(raw.perf.task * 1000) : null,
    scriptMs: raw.perf ? Math.round(raw.perf.script * 1000) : null,
    layoutMs: raw.perf ? Math.round(raw.perf.layout * 1000) : null,
    cls: Number((raw.shifts.reduce((a, b) => a + b, 0) || 0).toFixed(4)),
    frames: frames.length,
    droppedFrames: dropped,
    fps: Number((1000 / (avg || 16.7)).toFixed(1)),
    maxFrameGapMs: Math.round(maxGap),
  };
};

const startRec = async () => {
  perfBefore = await readPerf();
  await page.evaluate(() => {
    window.__rec = { t0: performance.now(), long: [], shifts: [], frames: [], firstMut: null, stop: false };
    const r = window.__rec;
    try {
      new PerformanceObserver((l) => l.getEntries().forEach((e) => r.long.push(e.duration))).observe({ entryTypes: ["longtask"] });
      new PerformanceObserver((l) => l.getEntries().forEach((e) => r.shifts.push(e.value))).observe({ entryTypes: ["layout-shift"] });
    } catch (e) {}
    const mo = new MutationObserver(() => {
      if (r.firstMut == null) r.firstMut = performance.now() - r.t0;
    });
    mo.observe(document.documentElement, { subtree: true, childList: true, attributes: true });
    let last = performance.now();
    const tick = (now) => {
      r.frames.push(now - last);
      last = now;
      if (!r.stop) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
};

const stopRec = async () => {
  const raw = await page.evaluate(() => {
    const r = window.__rec;
    r.stop = true;
    return {
      durationMs: performance.now() - r.t0,
      firstFeedbackMs: r.firstMut,
      long: r.long,
      shifts: r.shifts,
      frames: r.frames,
    };
  });
  const after = await readPerf();
  raw.perf = {
    task: after.TaskDuration - perfBefore.TaskDuration,
    script: after.ScriptDuration - perfBefore.ScriptDuration,
    layout: after.LayoutDuration - perfBefore.LayoutDuration,
  };
  return raw;
};

// 仪器自检：故意阻塞 160ms，看 Long Tasks API 能不能采到；采不到就说明该指标不可信
const probe = await page.evaluate(
  () =>
    new Promise((resolve) => {
      const seen = [];
      let po;
      try {
        po = new PerformanceObserver((l) => l.getEntries().forEach((e) => seen.push(Math.round(e.duration))));
        po.observe({ entryTypes: ["longtask"] });
      } catch (e) {
        resolve(null);
        return;
      }
      const t = performance.now();
      while (performance.now() - t < 160) {}
      setTimeout(() => { po.disconnect(); resolve(seen); }, 400);
    })
);
console.log("长任务采集自检：", probe === null ? "API 不可用" : probe.length ? `捕获 ${probe.join("/")}ms` : "未捕获（长任务指标不可信）");
const longTaskOk = Array.isArray(probe) && probe.length > 0;

// ---------- 1. 冷启动 ----------
const navStart = Date.now();
await page.goto(base + "/index.html", { waitUntil: "commit" });
const perfColdStart = await readPerf();
await page.waitForLoadState("load");
const loadMs = Date.now() - navStart;
let dataMs = null;
for (let i = 0; i < 300; i++) {
  const ready = await page.evaluate(() => !!(window.DB_REAL && window.DB_REAL.dishes));
  if (ready) { dataMs = Date.now() - navStart; break; }
  await page.waitForTimeout(50);
}
await page.waitForTimeout(1200);
const cold = await page.evaluate(() => {
  const b = window.__boot;
  b.running = false;
  const nav = performance.getEntriesByType("navigation")[0] || {};
  const paint = performance.getEntriesByType("paint").filter((p) => p.name === "first-contentful-paint")[0] || {};
  return {
    p: {
      durationMs: performance.now(),
      firstFeedbackMs: paint.startTime ? Math.round(paint.startTime) : null,
      long: b.long,
      shifts: b.shifts,
      frames: b.frames,
    },
    dcl: Math.round(nav.domContentLoadedEventEnd || 0),
    fcp: Math.round(paint.startTime || 0),
  };
});
summarize("冷启动", cold.p);
results["冷启动"].durationMs = loadMs;
results["冷启动"].dataReadyMs = dataMs;
results["冷启动"].dclMs = cold.dcl;
results["冷启动"].fcpMs = cold.fcp;
{
  const perfColdEnd = await readPerf();
  results["冷启动"].taskMs = Math.round((perfColdEnd.TaskDuration - perfColdStart.TaskDuration) * 1000);
  results["冷启动"].scriptMs = Math.round((perfColdEnd.ScriptDuration - perfColdStart.ScriptDuration) * 1000);
  results["冷启动"].layoutMs = Math.round((perfColdEnd.LayoutDuration - perfColdStart.LayoutDuration) * 1000);
}

// 关掉首次档案弹窗，后续流程从干净状态开始
await page.keyboard.press("Escape");
await page.waitForTimeout(300);

// ---------- 2. 替我决定 ----------
await startRec();
await page.click("#decide");
await page.waitForSelector(".dish-card", { timeout: 10000 });
await page.waitForTimeout(500);
summarize("替我决定", await stopRec());

// ---------- 3. 三卡横滑 ----------
await page.evaluate(() => {
  localStorage.setItem("wte.profile", JSON.stringify({ flavors: [], main: "any", budget: "any", avoid: "", mode: 3 }));
  localStorage.setItem("wte.profileSeen", "1");
});
await page.reload({ waitUntil: "load" });
await page.waitForFunction(() => !!window.DB_REAL, { timeout: 15000 });
await page.waitForTimeout(300);
await page.click("#decide");
let multi = false;
try {
  await page.waitForSelector(".card-stack.is-multi", { timeout: 8000 });
  multi = true;
} catch {}
await startRec();
const swiped = await page.evaluate(async () => {
  const el = document.querySelector(".card-stack.is-multi");
  if (!el) return { ok: false, before: 0, after: 0 };
  const before = el.scrollLeft;
  el.scrollTo({ left: el.scrollWidth, behavior: "smooth" });
  await new Promise((r) => setTimeout(r, 700));
  return { ok: true, before, after: el.scrollLeft };
});
await page.waitForTimeout(200);
summarize("三卡横滑", await stopRec());
results["三卡横滑"].multi = multi;
results["三卡横滑"].scrollDelta = swiped.after - swiped.before;

// ---------- 4. 切到罗盘 ----------
await startRec();
await page.click('.mode-tab[data-mode="oracle"]');
await page.waitForTimeout(700);
summarize("切到罗盘", await stopRec());

// ---------- 5. 转盘落点 ----------
await page.fill("#oracleText", "高数要挂了，吃啥");
await startRec();
await page.click("#oracleGo");
await page.waitForSelector("#oracleResult .oracle-card", { timeout: 12000 });
summarize("转盘落点", await stopRec());

// ---------- 输出 ----------
const stamp = new Date();
const pad = (n) => String(n).padStart(2, "0");
const tag = `${stamp.getFullYear()}${pad(stamp.getMonth() + 1)}${pad(stamp.getDate())}-${pad(stamp.getHours())}${pad(stamp.getMinutes())}`;

const rows = Object.entries(results);
const md = [];
md.push("# 吃嘛 · 丝滑度实测");
md.push("");
md.push(`- 时间：${stamp.toLocaleString("zh-CN")}`);
md.push("- 视口：390×844 @2x");
md.push("- 口径：首帧反馈 = 操作后第一次 DOM 变化；CLS 只算无输入引起的位移；掉帧 = 帧间隔 > 33.4ms");
md.push("");
md.push("| 路径 | 首帧反馈 | 主线程耗时 | 脚本耗时 | 最长长任务 | 累计位移 | 掉帧 | 平均帧率 | 最大帧间隔 |");
md.push("| --- | --- | --- | --- | --- | --- | --- | --- | --- |");
for (const [name, r] of rows) {
  md.push(
    `| ${name} | ${r.firstFeedbackMs == null ? "-" : r.firstFeedbackMs + "ms"} | ${r.taskMs == null ? "-" : r.taskMs + "ms"} | ${
      r.scriptMs == null ? "-" : r.scriptMs + "ms"
    } | ${r.longestTaskMs == null ? "n/a" : r.longestTaskMs + "ms"} | ${r.cls} | ${r.droppedFrames}/${r.frames} | ${r.fps}fps | ${r.maxFrameGapMs}ms |`
  );
}
md.push("");
md.push("## 原始数据");
md.push("");
md.push("```json");
md.push(JSON.stringify(results, null, 2));
md.push("```");

fs.writeFileSync(path.join(OUT, `smooth-${tag}.json`), JSON.stringify({ results, errors }, null, 2), "utf8");
fs.writeFileSync(path.join(OUT, `smooth-${tag}.md`), md.join("\n"), "utf8");

console.log(md.slice(6, 16).join("\n"));
console.log(errors.length ? "\n错误：\n" + errors.join("\n") : "\n控制台无错误");
console.log(`\n报告：${path.join(OUT, `smooth-${tag}.md`)}`);

await browser.close();
server.close();
