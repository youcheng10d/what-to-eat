// 自然语言意图回归：体检报告 P1-1 / P1-2 / P1-3 / P1-5 的真实用户输入。
// 用真实菜品库跑，避免“mock 数据能过、真数据翻车”。
import fs from "node:fs";
import vm from "node:vm";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

const window = { __WTE_FAST__: true };
const sandbox = { window, console, setTimeout, clearTimeout };
vm.createContext(sandbox);
["what-to-eat/data/data.js", "what-to-eat/api.js"].forEach((f) => vm.runInContext(read(f), sandbox, { filename: f }));
const { API } = window;

let failed = 0;
const check = (name, cond, detail) => {
  console.log((cond ? "PASS  " : "FAIL  ") + name + (cond ? "" : `：${detail}`));
  if (!cond) failed++;
};
const flavorsOf = (d) => (Array.isArray(d.flavors) ? d.flavors : String(d.flavors || "").split("|")).filter(Boolean);
const isSoup = (d) => d.category === "汤粥" || /汤|粥|羹|煲/.test(d.name || "");
const SNACK = /^(?:米饭|白饭|杂粮饭|饭|馒头|花卷|豆浆|油条|白粥|粥|锅巴土豆|狼牙土豆|芝士球|红糖糍粑|土豆片|凉皮|糍粑)$/;
const isNotMeal = (d) => d.category === "甜品饮品" || SNACK.test(String(d.name || ""));

// —— P1-1：“想喝”要看宾语；胃口不好走清淡 + 汤粥 ——
for (const text of ["今天胃口不好，想喝点清淡的汤", "想喝点清淡的汤", "想喝点热的粥", "没胃口，想吃点清淡的"]) {
  const r = await API.recommend({ text, mode: 3 });
  const cards = r.data.cards;
  const stomach = /胃口|没胃口/.test(text);
  const askedSoup = /汤|粥/.test(text);
  if (askedSoup) {
    check(`「${text}」不出甜品饮品`, cards.every((c) => c.dish.category !== "甜品饮品"), cards.map((c) => c.dish.name).join(" / "));
    check(`「${text}」全部是汤粥类`, cards.length > 0 && cards.every((c) => isSoup(c.dish)), cards.map((c) => `${c.dish.name}(${c.dish.category})`).join(" / "));
  } else {
    check(`「${text}」至少一张汤粥/清淡`, cards.some((c) => isSoup(c.dish) || flavorsOf(c.dish).includes("清淡")), cards.map((c) => `${c.dish.name}(${c.dish.category})`).join(" / "));
  }
  if (stomach) {
    check(`「${text}」不推重油重辣`, cards.every((c) => !(c.dish.spicy > 0) && c.dish.category !== "烧烤"), cards.map((c) => c.dish.name).join(" / "));
  }
}
{
  const r = await API.recommend({ text: "想喝奶茶", mode: 1 });
  check("「想喝奶茶」仍然给甜品饮品", r.data.cards[0].dish.category === "甜品饮品", r.data.cards[0].dish.name);
}

// —— P1-2：单品/配餐不当正餐 ——
{
  const r = await API.recommend({ text: "预算 3 元", mode: 3 });
  const cards = r.data.cards;
  const meals = cards.filter((c) => !isNotMeal(c.dish));
  check("「预算 3 元」至少给出一张正餐", meals.length > 0, cards.map((c) => c.dish.name).join(" / "));
  check("单品/配餐必须带说明", cards.every((c) => !isNotMeal(c.dish) || /单品\/配餐/.test(c.relaxedNote || "")), cards.map((c) => `${c.dish.name}｜${c.relaxedNote}`).join(" / "));
}
{
  const r = await API.recommend({ text: "预算 3 元，随便垫垫", mode: 3 });
  check("明说“垫垫”时单品不再被降权提示", r.data.cards.every((c) => !/单品\/配餐/.test(c.relaxedNote || "")), r.data.cards.map((c) => c.relaxedNote).join(" / "));
}

// —— P1-3：无标点转折句要能识别冲突；辣度冲突也能“两种都看看” ——
for (const [text, type] of [
  ["想吃辣但是不想吃辣", "辣度"],
  ["想吃肉但不想吃肉", "荤素"],
  ["想吃辣又不想吃辣", "辣度"],
  ["想吃辣，不想吃辣", "辣度"],
  ["我不喜欢肉肉，想吃肉", "荤素"],
]) {
  const { conflicts } = API.inspect(text, null);
  check(`「${text}」识别出${type}冲突`, conflicts.some((c) => c.type === type), JSON.stringify(conflicts));
}
{
  const { conflicts } = API.inspect("不能吃辣", null);
  check("「不能吃辣」不误判成想吃辣", conflicts.length === 0, JSON.stringify(conflicts));
}
// 冲突提示的先后顺序必须与输入一致，并且与 keepPos 自洽（不能提示「按后一句算」却按前一句裁）。
for (const [text, first, last, keepPos] of [
  ["想吃辣但是不想吃辣", "想吃辣", "不吃辣", false],
  ["不想吃辣但是想吃辣", "不吃辣", "想吃辣", true],
  ["我不喜欢肉肉，想吃肉", "不吃肉", "想吃肉", true],
  ["想吃肉但不想吃肉", "想吃肉", "不吃肉", false],
]) {
  const c = API.inspect(text, null).conflicts[0];
  check(
    `「${text}」提示先后与裁决自洽`,
    !!c && c.keepPos === keepPos && c.note === `你先说了“${first}”，后面又说“${last}”，这次按后一句算。`,
    JSON.stringify(c)
  );
}
{
  const [no, yes] = await Promise.all([
    API.recommend({ text: "想吃辣但是不想吃辣", mode: 1, override: { spicy: "no" } }),
    API.recommend({ text: "想吃辣但是不想吃辣", mode: 1, override: { spicy: "yes" } }),
  ]);
  const a = no.data.cards[0];
  const b = yes.data.cards[0];
  check("辣度 override：按不吃辣挑", !(a.dish.spicy > 0) && !flavorsOf(a.dish).includes("辣"), a.dish.name);
  check("辣度 override：按想吃辣挑", b.dish.spicy > 0 || flavorsOf(b.dish).includes("辣"), b.dish.name);
  check("辣度 override 带标签", /不吃辣/.test(a.label || "") && /想吃辣/.test(b.label || ""), `${a.label} / ${b.label}`);
}

// —— P1-5：冷启动首卡必须命中用户明确的口味 ——
{
  const profile = { flavors: ["辣"], main: "any", budget: "10-15", avoid: "", mode: 1 };
  let ok = 0;
  let explore = 0;
  for (let i = 0; i < 20; i++) {
    const r = await API.recommend({ text: "", profile, mode: 1, flavorHistory: [] });
    const c = r.data.cards[0];
    if (flavorsOf(c.dish).includes("辣")) ok++;
    if (c.slot && c.slot.explore) explore++;
  }
  check("冷启动首卡 20 次全部命中“辣”", ok === 20, `命中 ${ok}/20`);
  check("冷启动首卡不出现“换个口味”探索位", explore === 0, `探索 ${explore} 次`);
}

if (failed) {
  console.error(`\n${failed} 项回归失败`);
  process.exit(1);
}
console.log("\n自然语言意图回归全部通过");
