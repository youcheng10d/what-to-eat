// 热量置信度门禁回归：低置信条目不得参与任何热量过滤，也不得被当成高置信展示。
// 背景：体检报告实测「热卤猪头肉拌豆干」被拆成 213 kcal（只有豆干+酱油+油），
// 却因为 agree=0 的预计算值进入「220 kcal 以内」三卡；「泡椒猪肝盖饭」拆解里没有猪肝。
import fs from "node:fs";
import vm from "node:vm";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

const store = new Map();
const localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); },
};
const window = { __WTE_FAST__: true };
const sandbox = { window, localStorage, console, navigator: { onLine: true }, setTimeout, clearTimeout };
vm.createContext(sandbox);
[
  "what-to-eat/data/ingredients.js",
  "what-to-eat/data/nutrition.js",
  "what-to-eat/data/data.js",
  "what-to-eat/ai.js",
  "what-to-eat/api.js",
].forEach((f) => vm.runInContext(read(f), sandbox, { filename: f }));

const { DB_REAL, AI, API } = window;
const dishes = DB_REAL.dishes;

let failed = 0;
const check = (name, cond, detail) => {
  console.log((cond ? "PASS  " : "FAIL  ") + name + (cond || !detail ? "" : `：${detail}`));
  if (!cond) failed++;
};
const find = (kw) => dishes.find((d) => String(d.name).includes(kw));

// 1) 报告点名的坏样本必须被判低置信，且说清原因
for (const [kw, why] of [
  ["热卤猪头肉拌豆干", /一致/],
  ["汉堡套餐六", /一致|蛋白/],
  ["泡椒猪肝盖饭", /肝/],
  ["鲜肉包", /肉/],
  ["干拌鸡杂面", /杂/],
  ["孜然肉排盖饭", /肉排/],
]) {
  const d = find(kw);
  const info = d && AI.calInfo(d);
  check(`${kw} 判为低置信`, !!info && info.conf === "low", info ? info.lowWhy : "库里没找到");
  check(`${kw} 给出原因`, !!info && why.test(String(info.lowWhy)), info ? info.lowWhy : "");
}

// 2) 正常拆解不能被误伤
for (const kw of ["虎皮红烧肉拌饭", "胡辣汤", "西红柿炒鸡蛋"]) {
  const d = find(kw);
  const info = d && AI.calInfo(d);
  check(`${kw} 保持高置信`, !!info && info.conf === "high", info ? `${info.lowWhy}` : "库里没找到");
}

// 3) 硬上限下不出低置信、也不超上限
for (const cap of [220, 300, 500]) {
  let bad = 0;
  let total = 0;
  for (let i = 0; i < 20; i++) {
    const res = await API.recommend({ text: `低卡，${cap} kcal 以内`, mode: 3 });
    for (const c of res.data.cards) {
      total++;
      const info = AI.calInfo(c.dish);
      if (info.conf !== "high" || info.cal > cap) bad++;
      if (c.matched.some((m) => /热量仅/.test(m) && info.conf !== "high")) bad++;
    }
  }
  check(`${cap} kcal 硬上限只出高置信且不超限（${total} 张）`, bad === 0, `${bad} 张不合格`);
}

// 4) 覆盖率要能说出口：打印数字，并守住下限（防止门禁被改坏成全库放行）
let high = 0;
for (const d of dishes) if (AI.calInfo(d).conf === "high") high++;
const pct = (high / dishes.length) * 100;
console.log(`\n高置信覆盖：${high}/${dishes.length}（${pct.toFixed(1)}%）`);
check("高置信覆盖在 30%–70% 之间", pct > 30 && pct < 70, `${pct.toFixed(1)}%`);

if (failed) {
  console.error(`\n${failed} 项回归失败`);
  process.exit(1);
}
console.log("\n置信度门禁全部通过");
