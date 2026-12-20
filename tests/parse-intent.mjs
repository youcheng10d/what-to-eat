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

// —— 档口提示（v2.6.3）：完整名/唯一前缀/归一/最长匹配/歧义/误伤剥离/放宽/三卡同档口/滑窗/理由 ——
const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);
{
  const stallOf = (t) => API.inspect(t, null).stall;
  // 1) 唯一前缀
  check("档口：「兰州」→ 兰州拉面", sameJson(stallOf("兰州"), { name: "兰州拉面" }), JSON.stringify(stallOf("兰州")));
  check("档口：「西域烤肉饭」→ 西域烤肉饭·自选烤盘饭", sameJson(stallOf("西域烤肉饭"), { name: "西域烤肉饭·自选烤盘饭" }), JSON.stringify(stallOf("西域烤肉饭")));
  // 2) 归一：· / 空格 / 无分隔
  for (const text of ["西域烤肉饭·自选烤盘饭", "西域烤肉饭 自选烤盘饭", "西域烤肉饭自选烤盘饭"]) {
    check(`档口归一：「${text}」→ 西域烤肉饭·自选烤盘饭`, sameJson(stallOf(text), { name: "西域烤肉饭·自选烤盘饭" }), JSON.stringify(stallOf(text)));
  }
  check("档口归一：「沈·大爷」→ 沈大爷", sameJson(stallOf("沈·大爷"), { name: "沈大爷" }), JSON.stringify(stallOf("沈·大爷")));
  check("档口归一：「兰 州」→ 兰州拉面", sameJson(stallOf("兰 州"), { name: "兰州拉面" }), JSON.stringify(stallOf("兰 州")));
  // 3) 同分完整名优先于前缀
  for (const name of ["沈大爷", "朱家小馆", "麻辣烫"]) {
    check(`档口完整名优先：「${name}」→ ${name}`, sameJson(stallOf(name), { name }), JSON.stringify(stallOf(name)));
  }
  // 4) 最长匹配
  check("档口最长匹配：「沈大爷拌饭」→ 沈大爷拌饭拌面拌粉", sameJson(stallOf("沈大爷拌饭"), { name: "沈大爷拌饭拌面拌粉" }), JSON.stringify(stallOf("沈大爷拌饭")));
  // 5) 歧义（顺序按实现返回，不排序）
  for (const [text, names] of [
    ["朱家", ["朱家小馆", "朱家小馆辣肉面"]],
    ["沈大", ["沈大爷", "沈大爷拌饭拌面拌粉"]],
    ["惠芯意鲜", ["惠芯意鲜抄手饺子", "惠芯意鲜饺坊"]],
  ]) {
    check(`档口歧义：「${text}」→ ${names.join(" / ")}`, sameJson(stallOf(text), { ambiguous: names }), JSON.stringify(stallOf(text)));
  }
  // 6) 不命中（误伤词）；「烤肉饭」「小火锅」按真实数据口径 A 会命中
  for (const text of ["水饺", "拌饭", "米线", "轻食", "汤"]) {
    check(`档口不命中：「${text}」`, stallOf(text) === null, JSON.stringify(stallOf(text)));
  }
  check("档口命中真实完整名：「烤肉饭」→ 烤肉饭", sameJson(stallOf("烤肉饭"), { name: "烤肉饭" }), JSON.stringify(stallOf("烤肉饭")));
  check("档口唯一前缀：「小火锅」→ 小火锅抄手水饺", sameJson(stallOf("小火锅"), { name: "小火锅抄手水饺" }), JSON.stringify(stallOf("小火锅")));
  // 7) 误伤剥离：档口名里的「汤」「粥」不触发汤粥意图
  {
    const r = await API.recommend({ text: "南邻汤包", mode: 3 });
    const cards = r.data.cards;
    check("档口剥离：「南邻汤包」三卡全在档口", cards.length === 3 && cards.every((c) => c.dish.stall === "南邻汤包"), cards.map((c) => c.dish.stall).join(" / "));
  }
  {
    const r = await API.recommend({ text: "有家粥铺", mode: 3 });
    const cards = r.data.cards;
    check("档口剥离：「有家粥铺」三卡全在档口", cards.length === 3 && cards.every((c) => c.dish.stall === "有家粥铺"), cards.map((c) => c.dish.stall).join(" / "));
    check("档口剥离：「有家粥铺」未触发汤粥意图", cards.some((c) => c.dish.category !== "汤粥"), cards.map((c) => c.dish.category).join(" / "));
  }
  // 8) 档口 + 条件放宽：放宽其他条件，档口不被放宽
  {
    const r = await API.recommend({ text: "兰州拉面 不能吃辣 预算3元", mode: 3 });
    const cards = r.data.cards;
    check("档口+放宽：「兰州拉面 不能吃辣 预算3元」全部仍在档口", cards.length === 3 && cards.every((c) => c.dish.stall === "兰州拉面"), cards.map((c) => c.dish.stall).join(" / "));
    check("档口+放宽：放宽了其他条件而非档口", cards.every((c) => c.relaxed === true) && r.data.windowRelaxed === false, cards.map((c) => `${c.relaxed}/${c.relaxedNote}`).join(" / "));
  }
  {
    const r = await API.recommend({ text: "章尚村麻辣烫 不吃辣", mode: 1 });
    const c = r.data.cards[0];
    check("档口+放宽：「章尚村麻辣烫 不吃辣」命中本档口并放宽忌辣", !!c && c.dish.stall === "章尚村麻辣烫" && c.relaxed === true && /放宽了/.test(c.relaxedNote || "") && /忌辣/.test(c.relaxedNote || ""), JSON.stringify(c && { stall: c.dish.stall, relaxed: c.relaxed, note: c.relaxedNote }));
  }
  // 9) 三卡同档口且菜品不重复
  {
    const r = await API.recommend({ text: "兰州拉面", mode: 3 });
    const cards = r.data.cards;
    check("档口三卡：全在兰州拉面", cards.length === 3 && cards.every((c) => c.dish.stall === "兰州拉面"), cards.map((c) => c.dish.stall).join(" / "));
    check("档口三卡：dish.id 互不重复", new Set(cards.map((c) => c.dish.id)).size === 3, cards.map((c) => c.dish.id).join(" / "));
  }
  // 10) 滑窗跳过：最近 10 张全是同档口也不触发档口放宽
  {
    const r = await API.recommend({ text: "兰州拉面", mode: 3, recentStalls: Array(10).fill("兰州拉面") });
    const cards = r.data.cards;
    check("档口滑窗跳过：windowRelaxed 为 false 且三卡同档口", r.data.windowRelaxed === false && cards.length === 3 && cards.every((c) => c.dish.stall === "兰州拉面"), `windowRelaxed=${r.data.windowRelaxed} / ${cards.map((c) => c.dish.stall).join(" / ")}`);
  }
  // 11) 歧义不过滤：朱家三卡档口互不相同且不全以「朱家」开头
  {
    const r = await API.recommend({ text: "朱家", mode: 3 });
    const cards = r.data.cards;
    const stalls = cards.map((c) => c.dish.stall);
    check("档口歧义不过滤：三卡档口互不相同", cards.length === 3 && new Set(stalls).size === 3, stalls.join(" / "));
    check("档口歧义不过滤：至少一张不属于朱家系档口", stalls.some((s) => !String(s).startsWith("朱家")), stalls.join(" / "));
  }
  // 12) inspect 结构兼容：conflicts 仍是数组、stall 三态且不泄漏 rest
  {
    const r = API.inspect("兰州", null);
    check("inspect 兼容：conflicts 仍是数组", Array.isArray(r.conflicts), JSON.stringify(r));
    check("inspect 兼容：stall 只有 name 字段", !!r.stall && sameJson(Object.keys(r.stall), ["name"]) && r.stall.name === "兰州拉面", JSON.stringify(r.stall));
    check("inspect 兼容：空串 stall 为 null", API.inspect("", null).stall === null, JSON.stringify(API.inspect("", null)));
    check("inspect 兼容：「不能吃辣」stall 为 null", API.inspect("不能吃辣", null).stall === null, JSON.stringify(API.inspect("不能吃辣", null)));
  }
  // 13) 理由句
  {
    const r = await API.recommend({ text: "兰州拉面", mode: 1 });
    const reason = (r.data.cards[0] || {}).reason || "";
    check("档口理由句含「按你选的「兰州拉面」档口推荐。」", reason.includes("按你选的「兰州拉面」档口推荐。"), reason);
  }
}
// —— 档口提示：Flash 引擎冒烟同步 ——
{
  const flashWindow = { __WTE_FAST__: true };
  const flashSandbox = { window: flashWindow, console, setTimeout, clearTimeout };
  vm.createContext(flashSandbox);
  ["what-to-eat/flash/data/data.js", "what-to-eat/flash/api.js"].forEach((f) => vm.runInContext(read(f), flashSandbox, { filename: f }));
  const FlashAPI = flashWindow.API;
  const st = FlashAPI.inspect("兰州", null).stall;
  check("Flash 档口：inspect(「兰州」) → 兰州拉面", !!st && st.name === "兰州拉面", JSON.stringify(FlashAPI.inspect("兰州", null)));
  const r = await FlashAPI.recommend({ text: "兰州拉面", mode: 3 });
  const cards = r.data.cards;
  check(
    "Flash 档口：三卡同档口且 id 不重复",
    cards.length === 3 && cards.every((c) => c.dish.stall === "兰州拉面") && new Set(cards.map((c) => c.dish.id)).size === 3,
    `${cards.map((c) => c.dish.stall).join(" / ")}｜${cards.map((c) => c.dish.id).join(" / ")}`
  );
}

if (failed) {
  console.error(`\n${failed} 项回归失败`);
  process.exit(1);
}
console.log("\n自然语言意图回归全部通过");
