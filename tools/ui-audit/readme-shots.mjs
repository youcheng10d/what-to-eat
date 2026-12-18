#!/usr/bin/env node
/* 重拍 README「界面速览」用的截图：node tools/ui-audit/readme-shots.mjs
 *
 * 输出到 docs/images/_shots/，文件名与 README、作品介绍引用的图名一致，
 * 人工看过再覆盖 docs/images/ 下的同名文件。
 * 视口固定 390×844（DPR 2），与线上移动端一致；首页用整页长图。
 */
import { chromium } from "playwright";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");
const APP = path.join(ROOT, "what-to-eat");
const OUT = path.join(ROOT, "docs", "images", "_shots");
const ONLY = process.argv[2] || "";
const PORT = 4173;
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

fs.mkdirSync(OUT, { recursive: true });

const server = http.createServer((req, res) => {
  const url = decodeURIComponent(String(req.url).split("?")[0]);
  const file = path.join(APP, url === "/" ? "index.html" : url);
  if (!file.startsWith(APP)) {
    res.writeHead(403);
    return res.end("forbidden");
  }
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
const errors = [];

async function open() {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    locale: "zh-CN",
    reducedMotion: "reduce",
  });
  await ctx.addInitScript(() => {
    try {
      localStorage.setItem("wte.profileSeen", "1");
    } catch (e) { /* 隐私模式忽略 */ }
  });
  const page = await ctx.newPage();
  await page.goto(BASE, { waitUntil: "load" });
  await bootDone(page);
  return { ctx, page };
}

async function bootDone(page) {
  await page.waitForFunction(
    () => window.__CHIMA_BOOT_DONE__ === true || !document.getElementById("bootScreen"),
    null,
    { timeout: 20000 }
  );
  await page.waitForTimeout(600);
}

async function save(target, name, opts = {}) {
  await target.screenshot({ path: path.join(OUT, name), ...opts });
  console.log(`[shot] ${name}`);
}

async function caseRun(name, fn) {
  if (ONLY && ONLY !== name) return;
  try {
    await fn();
  } catch (e) {
    errors.push(`${name}: ${e.message.split("\n")[0]}`);
    console.log(`[fail] ${name}: ${e.message.split("\n")[0]}`);
  }
}

// 1. 首页整页
await caseRun("home", async () => {
  const { ctx, page } = await open();
  await save(page, "fig18-home.png", { fullPage: true });
  await ctx.close();
});

// 2. 一键决定（卡片特写）
await caseRun("card", async () => {
  const { ctx, page } = await open();
  await page.fill("#pref", "预算 15 元，不吃辣");
  await page.click("#decide");
  await page.waitForSelector("#result .dish-card", { timeout: 25000 });
  await page.waitForTimeout(900);
  await save(page.locator("#result .dish-card").first(), "fig02-card.jpg", { type: "jpeg", quality: 92 });
  await ctx.close();
});

// 3. 冲突处理（提示 + 两种都看看）
await caseRun("verdict", async () => {
  const { ctx, page } = await open();
  await page.fill("#pref", "不吃肉，想吃肉");
  await page.click("#decide");
  await page.waitForSelector(".conflict-note", { timeout: 25000 });
  await page.waitForTimeout(900);
  await save(page.locator("#result"), "fig04-verdict.jpg", { type: "jpeg", quality: 92 });
  await ctx.close();
});

// 4. 口味档案
await caseRun("profile", async () => {
  const { ctx, page } = await open();
  await page.click("#profileBtn");
  await page.waitForSelector("#profileModal:not([hidden])");
  await page.waitForTimeout(700);
  await save(page, "fig08-profile.jpg", { type: "jpeg", quality: 92 });
  await ctx.close();
});

// 5. AI 营养拆解（展开热量面板）
await caseRun("nutrition", async () => {
  const { ctx, page } = await open();
  await page.fill("#pref", "想吃麻辣烫");
  await page.click("#decide");
  await page.waitForSelector("#result .dish-card", { timeout: 25000 });
  await page.locator('#result [data-action="nutri"]').first().click();
  await page.waitForSelector('#result [data-nutri-body]:not([hidden])', { timeout: 15000 });
  await page.waitForTimeout(900);
  await save(page.locator("#result .dish-card").first(), "fig12-nutrition.jpg", { type: "jpeg", quality: 92 });
  await ctx.close();
});

// 6. 食堂罗盘（输入态）
await caseRun("oracle", async () => {
  const { ctx, page } = await open();
  await page.click("#tabExplore");
  await page.waitForSelector("#exploreView:not([hidden])");
  await page.click("#featOracleBtn");
  await page.waitForSelector("#oracleView:not([hidden])");
  await page.fill("#oracleText", "高数要挂了，月底只剩十块钱");
  await page.waitForTimeout(700);
  await save(page, "fig19-oracle.png");
  await ctx.close();
});

// 7. 探索页
await caseRun("explore", async () => {
  const { ctx, page } = await open();
  await page.click("#tabExplore");
  await page.waitForSelector("#exploreView:not([hidden])");
  await page.waitForTimeout(700);
  await save(page, "fig15-explore.png");
  await ctx.close();
});

// 8. 淘汰赛（setup）
await caseRun("pk", async () => {
  const { ctx, page } = await open();
  await page.click("#tabExplore");
  await page.click("#featPkBtn");
  await page.waitForSelector("#pkModal", { state: "visible", timeout: 15000 });
  await page.waitForTimeout(800);
  await save(page, "fig16-pk.png");
  await ctx.close();
});

// 9. 本周食记（先种四条记录，再看账）
await caseRun("diary", async () => {
  const { ctx, page } = await open();
  await page.evaluate(() => {
    const all = (window.DB_REAL && window.DB_REAL.dishes) || [];
    const pick = (kw) => all.find((d) => d && String(d.name).includes(kw)) || null;
    const picks = [
      pick("麻辣烫") || all[12],
      pick("牛肉") || all[60],
      pick("米饭") || all[3],
      pick("鸡") || all[140],
    ].filter(Boolean);
    const key = (offset) => {
      const d = new Date();
      d.setDate(d.getDate() - offset);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    };
    const cal = (d) => (window.AI && window.AI.calOf ? window.AI.calOf(d) : Number(d.cal) || 0);
    const rows = picks.map((d, i) => ({
      date: key(i < 2 ? 0 : i - 1),
      id: d.id,
      name: d.name,
      price: Number(d.price) || 0,
      cal: cal(d),
      stall: d.stall || "",
      category: d.category || "",
      time: Date.now() - i * 3600 * 1000,
    }));
    localStorage.setItem("wte.diary", JSON.stringify(rows));
    localStorage.setItem("wte.calGoal", "2200");
  });
  await page.reload({ waitUntil: "load" });
  await bootDone(page);
  await page.click("#tabExplore");
  await page.click("#featDiaryBtn");
  await page.waitForSelector("#diaryModal", { state: "visible", timeout: 15000 });
  await page.waitForTimeout(900);
  await save(page, "fig17-diary.png");
  await ctx.close();
});

// 10. 一周菜单
await caseRun("menu", async () => {
  const { ctx, page } = await open();
  await page.click("#tabExplore");
  await page.click("#featMenuBtn");
  await page.waitForSelector("#menuModal", { state: "visible", timeout: 15000 });
  await page.waitForSelector("#menuModal .menu-card", { timeout: 40000 });
  await page.waitForTimeout(1200);
  await save(page, "fig20-menu.png");
  await ctx.close();
});

await browser.close();
server.close();

if (errors.length) {
  console.log(`\n${errors.length} 张失败：`);
  errors.forEach((e) => console.log(`  - ${e}`));
  process.exit(1);
}
console.log(`\n全部完成：${OUT}`);
