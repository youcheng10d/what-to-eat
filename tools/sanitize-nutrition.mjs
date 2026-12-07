// 对已有的 data/nutrition.js 做一次「份量体检」并回写。
// 用法：node tools/sanitize-nutrition.mjs [--dry]
// 规则在 tools/nutrition-rules.mjs，与 build-nutrition.mjs 共用。

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { sanitizeItems } from './nutrition-rules.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const SRC = path.join(ROOT, 'what-to-eat');
const OUT = path.join(SRC, 'data', 'nutrition.js');
const DRY = process.argv.includes('--dry');

const ctx = { console, navigator: { onLine: false }, localStorage: { getItem: () => null, setItem: () => {} } };
ctx.window = ctx;
ctx.globalThis = ctx;
vm.createContext(ctx);
for (const f of ['data/data.js', 'data/ingredients.js', 'data/nutrition.js']) {
  vm.runInContext(fs.readFileSync(path.join(SRC, f), 'utf8'), ctx, { filename: f });
}

const dishes = ctx.window.DB_REAL.dishes;
const FOOD = ctx.window.FOOD;
const PRE = ctx.window.NUTRI_PRE.items;

function totalOf(items) {
  let t = 0;
  for (const it of items) {
    const f = FOOD.match(it.name);
    if (f) t += f.kcal * it.g / 100;
  }
  return Math.round(t);
}

const next = {};
const seen = new Set();
let changed = 0;
let touched = 0;
const samples = [];
let maxKcal = 0;
let maxOil = 0;
let over1600 = 0;

for (const d of dishes) {
  const pre = PRE[d.id];
  if (!pre || !Array.isArray(pre.items) || !pre.items.length) continue;
  seen.add(String(d.id));
  const { items, changes } = sanitizeItems(d, pre.items, FOOD);
  next[d.id] = Object.assign({}, pre, { items });
  touched++;
  if (changes.length) changed++;
  if (changes.length && samples.length < 10 && /煎饺|小笼包|红烧肉|汤圆|排骨/.test(d.name)) {
    samples.push({ name: d.name, before: totalOf(pre.items), after: totalOf(items), items, changes });
  }
  const k = totalOf(items);
  maxKcal = Math.max(maxKcal, k);
  if (k > 1600) over1600++;
  items.forEach((x) => { if (/油/.test(x.name)) maxOil = Math.max(maxOil, x.g); });
}

// 保留 DB 里已不存在的历史条目（不体检，原样保留）
for (const [id, pre] of Object.entries(PRE)) {
  if (!seen.has(String(id))) next[id] = pre;
}

console.log(`条目 ${Object.keys(PRE).length}，体检 ${touched}，发生改动 ${changed}`);
console.log(`体检后：最高热量 ${maxKcal} kcal，>1600 共 ${over1600} 道，油最大 ${maxOil}g`);
for (const s of samples) {
  console.log(`\n${s.name}：${s.before} → ${s.after} kcal`);
  console.log(`  ${s.items.map((x) => x.name + x.g).join(' ')}`);
  console.log(`  ${s.changes.join('；')}`);
}

if (DRY) {
  console.log('\n--dry：未写入文件');
} else {
  const head = '// 构建期预计算结果（tools/build-nutrition.mjs 生成）。空 items = 未预计算，运行时自动回退。\n';
  fs.writeFileSync(OUT, head + 'window.NUTRI_PRE = ' + JSON.stringify({ v: 1, items: next }) + ';\n', 'utf8');
  console.log(`\n已写入 ${OUT}`);
}
