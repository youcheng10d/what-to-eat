#!/usr/bin/env node
/* 重做 README 的两张横幅图：node tools/ui-audit/readme-banners.mjs
 *
 * 输出直接覆盖 docs/images/：
 *   - readme-hero.png      （README 顶部横幅：左文案 + 右三部手机）
 *   - fig14-flash-pro.png  （Flash 与 Pro 首屏对比）
 * 手机截图现场从 what-to-eat 与 what-to-eat/flash 抓取，视口 390×844、DPR 2。
 */
import { chromium } from "playwright";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");
const APP = path.join(ROOT, "what-to-eat");
const IMG = path.join(ROOT, "docs", "images");
const PORT = 4176;
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
};

const server = http.createServer((req, res) => {
  const url = decodeURIComponent(String(req.url).split("?")[0]);
  let rel = url === "/" ? "index.html" : url.replace(/^\/+/, "");
  if (rel.endsWith("/")) rel += "index.html";
  let file = path.join(APP, rel);
  if (!file.startsWith(APP)) {
    res.writeHead(403);
    return res.end("forbidden");
  }
  // 目录请求（/flash/）回落到目录下的 index.html
  try {
    if (fs.statSync(file).isDirectory()) file = path.join(file, "index.html");
  } catch (e) { /* 交给下面的 readFile 报 404 */ }
  fs.readFile(file, (err, buf) => {
    if (err) {
      res.writeHead(404);
      return res.end("not found");
    }
    res.writeHead(200, {
      "content-type": MIME[path.extname(file).toLowerCase()] || "application/octet-stream",
      "cache-control": "no-store",
    });
    res.end(buf);
  });
});
await new Promise((r) => server.listen(PORT, "127.0.0.1", r));
const BASE = `http://127.0.0.1:${PORT}/`;

const browser = await chromium.launch();
const ctx = await browser.newContext({
  viewport: { width: 390, height: 920 },
  deviceScaleFactor: 2,
  locale: "zh-CN",
  reducedMotion: "reduce",
});
await ctx.addInitScript(() => {
  try { localStorage.setItem("wte.profileSeen", "1"); } catch (e) { /* 隐私模式忽略 */ }
});
const page = await ctx.newPage();

async function bootDone() {
  await page.waitForFunction(
    () => window.__CHIMA_BOOT_DONE__ === true || !document.getElementById("bootScreen"),
    null,
    { timeout: 20000 }
  );
  await page.waitForTimeout(800);
}

// 1) Pro 首屏
await page.goto(BASE, { waitUntil: "load" });
await bootDone();
const proHome = await page.screenshot({ type: "png" });

// 2) Pro 推荐结果整屏
await page.fill("#pref", "预算 15 元，不吃辣");
await page.click("#decide");
await page.waitForSelector("#result .dish-card", { timeout: 25000 });
await page.waitForTimeout(900);
await page.evaluate(() => {
  const el = document.querySelector("#result .dish-card");
  if (el) window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 10);
});
await page.waitForTimeout(500);
const proResult = await page.screenshot({ type: "png" });

// 3) Flash 首屏（清掉 Pro 写进 localStorage 的偏好文本，保持与 Pro 首屏同为空白输入）
await page.evaluate(() => { try { localStorage.removeItem("wte.pref"); } catch (e) { /* 忽略 */ } });
await page.goto(`${BASE}flash/`, { waitUntil: "load" });
await bootDone();
const flashHome = await page.screenshot({ type: "png" });

await ctx.close();

// 4) 合成用的字体与图片
const indexHtml = fs.readFileSync(path.join(APP, "index.html"), "utf8");
const fontMatch = indexHtml.match(/@font-face\{font-family:"BootBrush";src:url\("data:font\/woff2;base64,([^"]+)"\)/);
const bootBrush = fontMatch ? fontMatch[1] : "";
const b64 = (buf) => `data:image/png;base64,${Buffer.from(buf).toString("base64")}`;
const PRO_HOME = b64(proHome);
const PRO_RESULT = b64(proResult);
const FLASH_HOME = b64(flashHome);
// 第三部手机用探索页整屏（刚重拍的 v2.6.2 截图），没有就用 Pro 首页兜底
const exploreFile = path.join(IMG, "_shots", "fig15-explore.png");
const EXPLORE = fs.existsSync(exploreFile) ? `data:image/png;base64,${fs.readFileSync(exploreFile).toString("base64")}` : PRO_HOME;

const FONT_FACE = bootBrush
  ? `@font-face{font-family:"BootBrush";src:url("data:font/woff2;base64,${bootBrush}") format("woff2");font-display:block}`
  : "";

const LOGO_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m16 2-2.3 2.3a3 3 0 0 0 0 4.2l1.8 1.8a3 3 0 0 0 4.2 0L22 8"/><path d="M15 15 3.3 3.3a4.2 4.2 0 0 0 0 6l7.3 7.3c.7.7 2 .7 2.8 0L15 15Zm0 0 7 7"/><path d="m2.1 21.8 6.4-6.3"/><path d="m19 5-7 7"/></svg>`;

const COMMON_CSS = `
${FONT_FACE}
* { box-sizing: border-box; margin: 0; padding: 0; }
html, body { background: transparent; }
body { font-family: "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif; -webkit-font-smoothing: antialiased; }
.dotbg {
  position: relative;
  background-color: #f6efe4;
  background-image: radial-gradient(#eadfce 1.2px, transparent 1.2px);
  background-size: 16px 16px;
}
.phone {
  position: relative;
  overflow: hidden;
  background: #fff;
  border: 10px solid #1c1410;
  border-radius: 36px;
  box-shadow: 0 26px 50px rgba(60, 36, 16, 0.28), 0 4px 12px rgba(60, 36, 16, 0.18);
}
.phone img { display: block; width: 100%; height: auto; }
.brush { font-family: "BootBrush", "Kaiti SC", "STKaiti", "KaiTi", "FangSong", serif; }
`;

// —— fig14：Flash 与 Pro 首屏对比 ——
const fig14Html = `<!doctype html><html><head><meta charset="utf-8"><style>
${COMMON_CSS}
body { width: 904px; height: 1024px; }
.wrap { width: 904px; height: 1024px; display: flex; flex-direction: column; align-items: center; padding: 40px 0 26px; }
.phones { display: flex; gap: 44px; align-items: flex-start; }
.col { display: flex; flex-direction: column; align-items: center; }
.col .phone { width: 336px; }
.col h2 { margin-top: 22px; font-size: 26px; font-weight: 800; color: #1c1410; letter-spacing: 0.5px; }
.col h2 em { font-style: normal; color: #e8590c; }
.col p { margin-top: 8px; font-size: 15px; color: #8a7a6a; }
.foot { margin-top: auto; font-size: 14px; color: #9c8b79; letter-spacing: 0.3px; }
</style></head><body class="dotbg"><div class="wrap">
  <div class="phones">
    <div class="col">
      <div class="phone"><img src="${FLASH_HOME}"></div>
      <h2>Flash · <em>无 AI</em></h2>
      <p>同一套推荐引擎 / 同一份 data.js</p>
    </div>
    <div class="col">
      <div class="phone"><img src="${PRO_HOME}"></div>
      <h2>Pro · <em>AI 版</em></h2>
      <p>多一层 AI 理解，入口在首屏可见</p>
    </div>
  </div>
  <div class="foot">同一仓库 · 同一份引擎与数据 · 仅 AI 层不同</div>
</div></body></html>`;

// —— readme-hero：左文案 + 右三部手机 ——
const heroHtml = `<!doctype html><html><head><meta charset="utf-8"><style>
${COMMON_CSS}
body { width: 1024px; height: 536px; }
.wrap { position: relative; width: 1024px; height: 536px; overflow: hidden; }
.left { position: absolute; left: 58px; top: 42px; width: 430px; }
.logo { width: 52px; height: 52px; border-radius: 15px; background: #e8590c; display: flex; align-items: center; justify-content: center; box-shadow: 0 6px 14px rgba(232, 89, 12, 0.32); }
.logo svg { width: 30px; height: 30px; }
.title { margin-top: 12px; font-size: 78px; line-height: 1.05; color: #1c1410; letter-spacing: 2px; }
.title em { font-style: normal; color: #e8590c; }
.en { margin-top: 8px; font-size: 19px; font-weight: 800; color: #e8590c; letter-spacing: 6px; }
.slogan { margin-top: 26px; font-size: 27px; line-height: 1.5; color: #3d2c1e; font-weight: 600; }
.stats { margin-top: 20px; font-size: 20px; font-weight: 800; color: #d94e06; letter-spacing: 0.5px; }
.pill { display: inline-block; margin-top: 20px; padding: 9px 18px; border-radius: 999px; background: #fffdf8; border: 1px solid #ecdcc6; font-size: 14px; color: #8a7a6a; box-shadow: 0 2px 8px rgba(120, 80, 30, 0.06); }
.foot { position: absolute; left: 58px; bottom: 26px; font-size: 12px; color: #9c8b79; }
.right { position: absolute; right: 0; top: 0; width: 560px; height: 536px; }
.phone.a { position: absolute; left: 14px; top: 84px; width: 204px; transform: rotate(-9deg); }
.phone.b { position: absolute; left: 168px; top: 26px; width: 218px; z-index: 3; }
.phone.c { position: absolute; left: 356px; top: 88px; width: 198px; transform: rotate(9deg); }
</style></head><body class="dotbg"><div class="wrap dotbg">
  <div class="left">
    <div class="logo">${LOGO_SVG}</div>
    <div class="title brush">吃<em>嘛</em>？</div>
    <div class="en">WHAT TO EAT</div>
    <div class="slogan">说一句偏好，<br>替你把今天这顿定了。</div>
    <div class="stats">2373 道菜 · 65 个档口 · 2 个食堂</div>
    <div class="pill">v2.6.2 · Flash / Pro 双版本 · 纯前端零后端</div>
  </div>
  <div class="right">
    <div class="phone a"><img src="${PRO_HOME}"></div>
    <div class="phone b"><img src="${PRO_RESULT}"></div>
    <div class="phone c"><img src="${EXPLORE}"></div>
  </div>
  <div class="foot">重庆城市科技学院 · 移动端 Web 应用 · 数据来自线下实拍与小程序接口</div>
</div></body></html>`;

const renderer = await browser.newPage();
async function render(html, width, height, file) {
  await renderer.setViewportSize({ width, height });
  await renderer.setContent(html, { waitUntil: "load" });
  await renderer.waitForTimeout(500);
  await renderer.screenshot({ path: file, type: "png" });
  console.log(`[banner] ${path.relative(ROOT, file)}`);
}

await render(fig14Html, 904, 1024, path.join(IMG, "fig14-flash-pro.png"));
await render(heroHtml, 1024, 536, path.join(IMG, "readme-hero.png"));

await renderer.close();
await browser.close();
server.close();
console.log("横幅完成");
