// 数据整洁度 lint：把体检报告 P0-4 的问题钉成断言，防止重建数据后回退。
// 对应清洗脚本：tools/clean-data.mjs（幂等，Pro 与 Flash 两份 data.js 必须一致）。
import fs from "node:fs";
import vm from "node:vm";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

const sandbox = { window: {} };
vm.runInNewContext(read("what-to-eat/data/data.js"), sandbox);
const dishes = sandbox.window.DB_REAL.dishes;

let failed = 0;
const check = (name, bad, sample = 5) => {
  const list = Array.isArray(bad) ? bad : [];
  const ok = list.length === 0;
  console.log((ok ? "PASS  " : "FAIL  ") + name + (ok ? "" : `：${list.length} 条，例如 ${list.slice(0, sample).join(" / ")}`));
  if (!ok) failed++;
};

const EMOJI_RE = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}\u{203C}\u{2764}➕]/u;
const MARKET_RE = /老板疯了|信我好吃的|好吃到舔手指|太香了|绝绝子|yyds|追剧神器|追剧好帮手|公主的最爱|品质之王|下饭神器|加量不加价|份量简直太足了|新店开业|一年卖\d+份/;
const KCAL_RE = /\d+\s*(?:kcal|千卡|大卡)/i;
const count = (s, re) => (String(s || "").match(re) || []).length;

// 1) 品类不允许再出现「其他」
check("没有「其他」品类", dishes.filter((d) => d.category === "其他").map((d) => `${d.name}（${d.stall}）`));

// 2) 菜名括号必须配对
check("菜名括号配对", dishes.filter((d) => count(d.name, /[（(]/g) !== count(d.name, /[）)]/g)).map((d) => d.name));

// 3) 菜名与描述里不留 emoji
check("name/desc 无 emoji", dishes.filter((d) => EMOJI_RE.test(`${d.name} ${d.desc || ""}`)).map((d) => d.name));

// 4) 营销词黑名单
check("name/desc 无营销词", dishes.filter((d) => MARKET_RE.test(`${d.name} ${d.desc || ""}`)).map((d) => `${d.name}｜${d.desc}`));

// 5) desc 里不再残留旧热量（卡面与理由只认成分表计算值）
check("desc 无旧热量", dishes.filter((d) => KCAL_RE.test(String(d.desc || ""))).map((d) => `${d.name}｜${d.desc}`));

// 6) 同档口同价不允许再出现「裸名 + 括号明细」成对
{
  const groups = new Map();
  for (const d of dishes) {
    const k = `${d.stall}|${d.price}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(d);
  }
  const pairs = [];
  for (const [, list] of groups) {
    for (const a of list) for (const b of list) {
      if (a === b) continue;
      if (!b.name.startsWith(a.name) || b.name.length === a.name.length) continue;
      if (!/^[（(]/.test(b.name.slice(a.name.length))) continue;
      pairs.push(`${a.stall} ¥${a.price}：「${a.name}」↔「${b.name}」`);
    }
  }
  check("无同档口同价重复对", pairs);
}

// 7) 占位热量：cal=500 的菜必须带标记，且必须被判低置信
{
  const store = new Map();
  const localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: (k) => { store.delete(k); },
  };
  const window = { __WTE_FAST__: true };
  const aiSandbox = { window, localStorage, console, navigator: { onLine: true }, setTimeout, clearTimeout };
  vm.createContext(aiSandbox);
  ["what-to-eat/data/ingredients.js", "what-to-eat/data/nutrition.js", "what-to-eat/data/data.js", "what-to-eat/ai.js"]
    .forEach((f) => vm.runInContext(read(f), aiSandbox, { filename: f }));
  const AI = aiSandbox.window.AI;
  const flagged = dishes.filter((d) => d.calPlaceholder);
  check("cal=500 的菜都带占位标记", dishes.filter((d) => d.cal === 500 && !d.calPlaceholder).map((d) => d.name));
  check("占位标记的菜都判为低置信", flagged.filter((d) => AI.calInfo(d).conf !== "low").map((d) => d.name));
  console.log(`占位热量菜：${flagged.length} 条（全部低置信，不进热量池）`);
}

// 8) 基础契约：字段齐全
check("字段齐全", dishes.filter((d) => !d.name || !d.stall || d.price == null || !d.category || !d.main || d.cal == null).map((d) => d.name || "(无名)"));

if (failed) {
  console.error(`\n${failed} 项 lint 失败`);
  process.exit(1);
}
console.log(`\n数据 lint 全部通过（${dishes.length} 道菜）`);
