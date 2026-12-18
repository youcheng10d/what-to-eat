#!/usr/bin/env node
// 数据清洗（幂等）：node tools/clean-data.mjs
//
// 处理体检报告 P0-4 的数据整洁度问题，Pro 与 Flash 的 data.js 逐字节一致：
//   1) 截断/错字菜名修复（含「】」开头）
//   2) 同档口同价「裸名 + 括号明细」重复对：8 组删并、3 组括号是实物差异的保留并改名
//   3) 脏数据：desc 与菜名不符、营销标签当描述
//   4) 全库清 emoji / 营销词 / desc 里的旧热量（与 api.js 的剥离规则一致）
//   5) 「其他」55 条归类（不新增品类）+ 占位热量标记 calPlaceholder
//   6) 重算 stallMeta 的 dishCount / hotCount / hotRate
import fs from "node:fs";
import vm from "node:vm";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TARGETS = [
  path.join(ROOT, "what-to-eat", "data", "data.js"),
  path.join(ROOT, "what-to-eat", "flash", "data", "data.js"),
];

const src = fs.readFileSync(TARGETS[0], "utf8");
const sandbox = { window: {} };
vm.runInNewContext(src, sandbox);
const db = sandbox.window.DB_REAL;
const dishes = db.dishes;

const log = [];
const note = (msg) => { log.push(msg); };

// —— 文本清理 ——
const EMOJI_RE = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}\u{203C}\u{2764}]/gu;
const DESC_CAL_RE = /[，,]?\s*(?:约\s*\d+\s*(?:kcal|千卡|大卡|卡)|\d+\s*(?:kcal|千卡|大卡))/gi;
const MARKET_RE = new RegExp([
  "老板疯了", "信我好吃的", "好吃到舔手指", "好吃到爆", "太香了", "绝绝子", "yyds",
  "真的真的巨巨巨好吃", "不好吃来打我老板", "好吃惨了", "追剧好帮手", "追剧神器",
  "公主的最爱", "品质之王", "每日现做", "舌尖上的幸福", "灵魂料汁", "太好吃了",
  "简直太好吃了", "快来试试吧", "一年卖\\d+份", "下饭神器", "川渝妹妹的最爱呀",
  "份量简直太足了", "加量不加价", "瘦瘦的好吃", "温馨提示[^。]*。?", "连骨头都好吃",
  "快来邂逅一场[^。]*。?", "香气四溢",
].join("|"), "g");

function cleanText(s) {
  return String(s == null ? "" : s)
    .replace(/➕/g, "+")
    .replace(EMOJI_RE, "")
    .replace(MARKET_RE, "")
    .replace(/[！!]{2,}/g, "！")
    .replace(/[，,]\s*[！!]+/g, "，")
    .replace(/[！!]+\s*(?=[（(])/g, "")
    .replace(/[，,]\s*(?=[（(])/g, "")
    .replace(/[（(]\s*[）)]/g, "")
    .replace(/[，,]{2,}/g, "，")
    .replace(/\s+([，,。；;、])/g, "$1")
    .replace(/[，,]\s*([。；;])/g, "$1")
    .replace(/^[，,、\s]+/, "")
    .replace(/[，,。；;、\s]+$/, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}
function cleanDesc(s) {
  const out = cleanText(String(s == null ? "" : s).replace(DESC_CAL_RE, ""));
  // 开业促销整段是营销话术，不是菜品描述：没有可核对的描述就不写
  return /新店开业|开业酬宾|开业大吉/.test(out) ? "" : out;
}
const isLabelDesc = (s) => !s || /^菜单补录/.test(s) || /之选/.test(s) || /另有：/.test(s);
const isRealDesc = (s) => !isLabelDesc(s);

// —— 1) 菜名修复 ——
const NAME_FIX = {
  "A香辣鸡腿堡+霸王鸡架+薯条（中": "A香辣鸡腿堡+霸王鸡架+薯条",
  "烧白（梅菜扣肉": "烧白（梅菜扣肉）",
};
for (const d of dishes) {
  let name = String(d.name || "").replace(/^[】\]]+/, "");
  if (NAME_FIX[name]) name = NAME_FIX[name];
  // 兜底：结尾挂着没闭合的短括号（截断），直接去掉这一截
  const open = (name.match(/[（(]/g) || []).length;
  const close = (name.match(/[）)]/g) || []).length;
  if (open > close && /[（(][^（()）]{1,2}$/.test(name)) name = name.replace(/[（(][^（()）]{1,2}$/, "");
  const cleaned = cleanText(name);
  if (cleaned !== d.name) {
    note(`菜名：${d.name} → ${cleaned}`);
    d.name = cleaned;
  }
}

// —— 2) 同档口同价「裸名 + 括号明细」重复对 ——
const REAL_DIFF = {
  "冒烤鸭火锅套餐（送米饭）": "冒烤鸭火锅套餐·送米饭",
  "套餐-肥牛单人套餐（送米饭）": "套餐-肥牛单人套餐·送米饭",
  "干锅锁骨（锁骨量多）": "干锅锁骨·加量",
};
const ITEM_LIST_RE = /\d+\s*[个份块只对片条]|[+＋/、]|\s或\s|选[一二三四五六七八九十\d]/;

function bracketOf(bName, aName) {
  const rest = bName.slice(aName.length);
  const m = /^[（(]([^）)]*)[）)]$/.exec(rest);
  return m ? m[1] : null;
}

const groups = new Map();
for (const d of dishes) {
  const k = `${d.stall}|${d.price}`;
  if (!groups.has(k)) groups.set(k, []);
  groups.get(k).push(d);
}
const drop = new Set();
for (const [, list] of groups) {
  if (list.length < 2) continue;
  for (const a of list) {
    for (const b of list) {
      if (a === b || drop.has(a) || drop.has(b)) continue;
      if (!b.name.startsWith(a.name) || b.name.length === a.name.length) continue;
      const bracket = bracketOf(b.name, a.name);
      if (bracket == null) continue;
      if (REAL_DIFF[b.name]) {
        note(`保留并改名：${b.name} → ${REAL_DIFF[b.name]}（与「${a.name}」同档口同价）`);
        b.name = REAL_DIFF[b.name];
        continue;
      }
      const keepDetailed = ITEM_LIST_RE.test(bracket);
      const keep = keepDetailed ? b : a;
      const gone = keepDetailed ? a : b;
      // 描述取更像真描述的那一条
      const desc = isRealDesc(b.desc) ? b.desc : (isRealDesc(a.desc) ? a.desc : "");
      keep.desc = desc;
      drop.add(gone);
      note(`删并：${gone.name}（${gone.stall} ¥${gone.price}）→ 保留「${keep.name}」`);
    }
  }
}
let kept = dishes.filter((d) => !drop.has(d));
note(`删并 ${drop.size} 条重复菜`);

// —— 3) 脏数据 ——
for (const d of kept) {
  if (d.name === "一大碗锁骨" && /鸭架/.test(String(d.desc || ""))) {
    note(`desc 修正：${d.name}「鸭架」→「锁骨」`);
    d.desc = String(d.desc).replace(/鸭架/g, "锁骨");
  }
  if (d.name === "老板疯了单人套餐") {
    note("菜名去营销词：老板疯了单人套餐 → 单人套餐");
    d.name = "单人套餐";
  }
}

// —— 4) 全库清 emoji / 营销词 / 旧热量 ——
let descTouched = 0;
for (const d of kept) {
  const before = d.desc;
  d.desc = cleanDesc(before);
  if (d.desc !== before) descTouched++;
}
note(`desc 清理 ${descTouched} 条（emoji / 营销词 / 旧热量）`);

// —— 5) 「其他」归类 + 占位热量标记 ——
// 口径：汉堡炸鸡归「烧烤」，套餐类归「盖浇饭」，其余按内容归到现有品类；不新增品类。
const OTHER_MAP = {
  "2楼螺蛳粉|大排": "麻辣系列",
  "2楼螺蛳粉|猪脚": "麻辣系列",
  "曾记面食|凉皮": "面食",
  "川小炒哥炒饭|土豆片": "家常小炒",
  "公社食堂小炒|香辣猪脚": "家常小炒",
  "公社食堂小炒|香辣猪脚（大份）": "家常小炒",
  "惠芯意鲜抄手饺子|全场饺子9.9": "面食",
  "椒顶汇|锅巴土豆": "早餐小吃",
  "椒顶汇|狼牙土豆": "早餐小吃",
  "今喜炸串|二荤四素套餐": "盖浇饭",
  "今喜炸串|红糖糍粑（5个）": "甜品饮品",
  "今喜炸串|狼牙土豆": "早餐小吃",
  "金掌柜拌饭|豪华套餐": "盖浇饭",
  "金掌柜拌饭|乐享套餐": "盖浇饭",
  "金掌柜拌饭|人气套餐": "盖浇饭",
  "精品套餐|两荤一素": "盖浇饭",
  "精品套餐|三荤": "盖浇饭",
  "兰州拉面|蘸饺": "面食",
  "麻辣烫|两荤两素加面饼（无米饭）": "麻辣系列",
  "麻辣烫|培根套餐": "麻辣系列",
  "麻辣烫|五荤五素套餐": "麻辣系列",
  "胖妹面庄|耙豌豆面/刀削": "面食",
  "香灶火锅冒菜|纯素减脂餐（含米饭）": "盖浇饭",
  "香灶火锅冒菜|火锅面单人套餐（不含米饭）": "麻辣系列",
  "香灶火锅冒菜|单人套餐": "盖浇饭",
  "香灶火锅冒菜|套餐-2人世界双人套餐": "盖浇饭",
  "香灶火锅冒菜|套餐-单人套餐": "盖浇饭",
  "一万家干锅|香酥麻辣猪脆骨": "家常小炒",
  "一万家干锅|香酥麻辣猪脆骨（牙口不好勿拍）": "家常小炒",
  "一万家干锅|一大碗锁骨": "家常小炒",
  "朱家小馆辣肉面|猪排": "家常小炒",
};
const BURGER_RE = /汉堡|堡|炸鸡|鸡腿|鸡块|薯条|鸡米花|鸡柳|麦穗肠|芝士球|小食拼盘|辣翅|上校鸡块|鸡肉圈|锅巴土豆|年糕/;
let recat = 0;
let placeholder = 0;
for (const d of kept) {
  // 全库只有这 55 条的 cal 是 500（按品类补的占位值），用它当稳定标记
  if (d.cal === 500) {
    d.calPlaceholder = true;
    placeholder++;
  }
  if (d.category !== "其他") continue;
  const key = `${d.stall}|${d.name}`;
  let cat = OTHER_MAP[key];
  if (!cat) cat = BURGER_RE.test(`${d.name} ${d.desc || ""}`) ? "烧烤" : null;
  if (!cat) {
    // 剩下的都是套餐/组合类：归到盖浇饭（不新增品类）
    cat = "盖浇饭";
    note(`归类兜底：${key} → ${cat}`);
  }
  d.category = cat;
  recat++;
  // 营销标签当描述的，清成空（没有可核对的描述就不写）
  if (!isRealDesc(d.desc)) d.desc = "";
}
note(`归类 ${recat} 条「其他」；标记占位热量 ${placeholder} 条`);

// —— 6) 重算档口元数据 ——
const meta = {};
const byStall = new Map();
for (const d of kept) {
  if (!byStall.has(d.stall)) byStall.set(d.stall, []);
  byStall.get(d.stall).push(d);
}
for (const [stall, list] of byStall) {
  const old = (db.stallMeta && db.stallMeta[stall]) || {};
  const hot = list.filter((d) => (d.tags || []).includes("人气")).length;
  meta[stall] = {
    dishCount: list.length,
    hotCount: hot,
    hotRate: list.length ? Math.round((hot / list.length) * 1000) / 1000 : 0,
    canteen: old.canteen || (list[0] && list[0].canteen) || "",
    floor: old.floor || "",
  };
}

const out = {
  school: db.school,
  stallMeta: meta,
  dishes: kept,
};

// —— 7) 清掉孤儿预计算：菜删了，nutrition.js 里对应的条目不能留着当“覆盖” ——
const NUTRI = path.join(ROOT, "what-to-eat", "data", "nutrition.js");
if (fs.existsSync(NUTRI)) {
  const sb2 = { window: {} };
  vm.runInNewContext(fs.readFileSync(NUTRI, "utf8"), sb2);
  const pre = sb2.window.NUTRI_PRE;
  if (pre && pre.items) {
    const ids = new Set(kept.map((d) => String(d.id)));
    let removed = 0;
    for (const id of Object.keys(pre.items)) {
      if (!ids.has(id)) { delete pre.items[id]; removed++; }
    }
    if (removed) {
      const head = "// 构建期预计算结果（tools/build-nutrition.mjs 生成，tools/clean-data.mjs 清理孤儿条目）。空 items = 未预计算，运行时自动回退。";
      fs.writeFileSync(NUTRI, `${head}\nwindow.NUTRI_PRE = ${JSON.stringify(pre)};\n`, "utf8");
      note(`清理孤儿预计算 ${removed} 条`);
    }
  }
}
const header = [
  "// data.js — 真实食堂菜品（tools/build-data.ps1 生成，tools/clean-data.mjs 清洗）",
  `// Source: ${db.school}`,
  "// 清洗内容：菜名截断修复、同档口同价重复对删并、营销词与 emoji 清理、desc 旧热量剥离、",
  "// 「其他」归类、占位热量标记（calPlaceholder）。Pro 与 Flash 两份必须逐字节一致。",
].join("\n");
const text = `${header}\n(function () {\n  window.DB_REAL = ${JSON.stringify(out, null, 2)};\n})();\n`;
for (const f of TARGETS) fs.writeFileSync(f, text, "utf8");

console.log(log.map((l) => `  - ${l}`).join("\n"));
console.log(`\n菜品数：${dishes.length} → ${kept.length}`);
console.log(`已写入：\n  ${TARGETS.join("\n  ")}`);
