// 热量单一真源回归：理由里出现的任何 kcal 数字，必须和卡面热量一致（±2 kcal）。
// 背景：desc 里的“约 X kcal”是采集期按品类填的默认值，实测 1185/2379 条与成分表计算值差 >20%，
// 旧实现只在命中说明里已经报了热量时才剥离它，于是出现“卡面 1183、理由写约 700”的同屏矛盾。
// 做法：把菜品池换成单菜，强制推荐出这张卡，逐条核对 Pro 与 Flash。
import fs from "node:fs";
import vm from "node:vm";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

function boot(files) {
  const store = new Map();
  const localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: (k) => { store.delete(k); },
  };
  const window = { __WTE_FAST__: true };
  const sandbox = { window, localStorage, console, navigator: { onLine: true }, setTimeout, clearTimeout };
  vm.createContext(sandbox);
  files.forEach((f) => vm.runInContext(read(f), sandbox, { filename: f }));
  return window;
}

const KCAL_RE = /(\d+(?:\.\d+)?)\s*(?:kcal|千卡|大卡)/gi;
let failed = 0;
const report = (name, ok, detail) => {
  if (ok) return;
  failed++;
  console.log(`FAIL  ${name}${detail ? "：" + detail : ""}`);
};

async function sweep(label, win, calOf) {
  const all = win.DB_REAL.dishes.slice();
  let checked = 0;
  let withDescCal = 0;
  const bad = [];
  for (const d of all) {
    win.DB_REAL.dishes = [d]; // 单菜池：这张卡必然是它
    const res = await win.API.recommend({ text: "", mode: 1 });
    const card = res.data.cards[0];
    if (!card || card.dish.id !== d.id) {
      bad.push(`${d.name}：单菜池没出这张卡`);
      continue;
    }
    checked++;
    if (/\d+\s*(?:kcal|千卡|大卡)/i.test(String(d.desc || ""))) withDescCal++;
    const cal = calOf(d);
    const nums = [...String(card.reason).matchAll(KCAL_RE)].map((m) => Number(m[1]));
    const wrong = nums.filter((n) => Math.abs(n - cal) > 2);
    if (wrong.length) {
      bad.push(`${d.name}：卡面 ${cal} kcal，理由出现 ${wrong.join(" / ")}｜${card.reason}`);
    }
  }
  win.DB_REAL.dishes = all;
  bad.slice(0, 12).forEach((b) => report(`${label} 热量一致`, false, b));
  report(`${label} 热量一致`, bad.length === 0, bad.length > 12 ? `…共 ${bad.length} 条` : "");
  console.log(`${label}：核对 ${checked} 道，desc 带旧热量的 ${withDescCal} 道，矛盾 ${bad.length} 条`);
}

// Pro：卡面与理由都走 AI.calOf（成分表逐项相乘）
{
  const win = boot([
    "what-to-eat/data/ingredients.js",
    "what-to-eat/data/nutrition.js",
    "what-to-eat/data/data.js",
    "what-to-eat/ai.js",
    "what-to-eat/api.js",
  ]);
  await sweep("Pro", win, (d) => win.AI.calOf(d));
}

// Flash：没有 AI 层，卡面热量就是数据里的品类估算值
{
  const win = boot([
    "what-to-eat/flash/data/data.js",
    "what-to-eat/flash/api.js",
  ]);
  await sweep("Flash", win, (d) => Number(d.cal) || 0);
}

// “换一个”的差异句：理由里写的热量差必须等于两张卡的实际差
{
  const win = boot([
    "what-to-eat/data/ingredients.js",
    "what-to-eat/data/nutrition.js",
    "what-to-eat/data/data.js",
    "what-to-eat/ai.js",
    "what-to-eat/api.js",
  ]);
  const all = win.DB_REAL.dishes.slice();
  let checked = 0;
  let bad = 0;
  for (let i = 0; i < 60; i++) {
    const prev = all[(i * 7) % all.length];
    const next = all[(i * 13 + 5) % all.length];
    if (prev.id === next.id) continue;
    win.DB_REAL.dishes = [next];
    const res = await win.API.recommend({ text: "", mode: 1, prev });
    const reason = String(res.data.cards[0].reason);
    const m = /热量(少|多)\s*(\d+)\s*kcal/.exec(reason);
    if (!m) continue;
    checked++;
    const diff = win.AI.calOf(next) - win.AI.calOf(prev);
    const shown = Number(m[2]);
    if (Math.abs(Math.abs(diff) - shown) > 2 || (m[1] === "少") !== (diff < 0)) bad++;
  }
  win.DB_REAL.dishes = all;
  report("“换一个”的热量差与实际一致", bad === 0, `${bad}/${checked} 条不一致`);
  console.log(`换一个差异句：核对 ${checked} 条，错误 ${bad} 条`);
}

if (failed) {
  console.error(`\n${failed} 项回归失败`);
  process.exit(1);
}
console.log("\n理由热量与卡面全部一致");
