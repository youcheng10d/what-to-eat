// nutrition-rules.mjs — 构建期「份量体检」规则
// 目的：AI 只负责识别原料，克数必须落在食堂单份的合理范围内。
// 这里做的是确定性约束（可复核），不调用任何模型：
//   1) 按个卖的食物（饺子/包子/汤圆…）按「单个重量 × 个数」封顶
//   2) 油、糖、肉、主食按品类/烹饪方式封顶
//   3) 整份总重、总热量超过上限时按比例缩小
// tools/build-nutrition.mjs 与 tools/sanitize-nutrition.mjs 共用本文件。

const CN_NUM = { 半: 0.5, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };

// 菜名里的数量：煎饺《8个》 / 小笼包（8个） / 干锅翅根（4个）
export function parseCount(name) {
  const m = /[（(《【]?\s*(\d+|[一二两三四五六七八九十半]+)\s*[个只串根片块份条]/.exec(String(name || ""));
  if (!m) return 0;
  const s = m[1];
  if (/^\d+$/.test(s)) return Number(s);
  if (s === "十") return 10;
  if (s.length === 1) return CN_NUM[s] || 0;
  const idx = s.indexOf("十");
  if (idx >= 0) {
    const hi = idx === 0 ? 1 : (CN_NUM[s[0]] || 0);
    const lo = idx === s.length - 1 ? 0 : (CN_NUM[s[s.length - 1]] || 0);
    return hi * 10 + lo;
  }
  return 0;
}

// 按个卖的食物：dough = 单个面皮/糯米干重，meat = 单个馅料上限，def = 菜名没写数量时的默认个数
const CLASSES = [
  { key: "xiaolong", re: /小笼包|小笼汤包|汤包|灌汤包/, dough: 8, meat: 10, def: 8 },
  { key: "wonton", re: /馄饨|云吞|抄手/, dough: 6, meat: 12, def: 10 },
  { key: "dumpling", re: /饺|锅贴/, dough: 9, meat: 12, def: 10 },
  { key: "shaomai", re: /烧麦|烧卖/, dough: 25, meat: 20, def: 4 },
  { key: "bao", re: /包子|肉包|菜包|豆沙包|奶黄包|叉烧包|流沙包|生煎包/, dough: 25, meat: 25, def: 2 },
  { key: "tangyuan", re: /汤圆|元宵/, dough: 20, meat: 0, def: 8 },
  { key: "ciba", re: /糍粑/, dough: 45, meat: 0, def: 4 },
  { key: "wing", re: /翅根|鸡翅|翅中|烤翅|辣翅/, dough: 0, meat: 25, def: 4 },
  { key: "skewer", re: /串/, dough: 0, meat: 25, def: 5 },
];

function foodClass(name) {
  return CLASSES.find((c) => c.re.test(name)) || null;
}

const DOUGH = /^(面粉|饺子皮|糯米|汤圆|馒头)$/;
const MEAT = /五花肉|猪肉|猪肉末|瘦猪肉|猪里脊|排骨|猪蹄|羊肉|兔肉|牛肉|牛腩|鸡肉|鸡胸|鸡腿|鸡翅|鸡爪|鸭肉|草鱼|鲫鱼|虾|肉丸|鱼丸|火腿肠|午餐肉|培根|腊肠|腊肉|鸡蛋/;
const OIL = /^(食用油|辣椒油)$/;
const SUGAR = /糖/;

// 普通单份封顶（g）
const CAP = {
  五花肉: 120, 腊肉: 100, 腊肠: 100, 培根: 80,
  猪肉: 150, 猪肉末: 150, 瘦猪肉: 150, 猪里脊: 150,
  排骨: 150, 猪蹄: 150, 羊肉: 150, 兔肉: 150,
  牛肉: 150, 牛腩: 150,
  鸡肉: 150, 鸡胸: 150, 鸡腿: 150, 鸡翅: 150, 鸡爪: 120, 鸭肉: 150,
  草鱼: 180, 鲫鱼: 180, 虾: 120,
  火腿肠: 100, 午餐肉: 100, 肉丸: 120, 鱼丸: 100, 蟹棒: 80,
  鸡蛋: 120, 鸭蛋: 120, 鹌鹑蛋: 80,
  米饭: 300, 面条: 350, 生面条: 180, 米粉: 350, 米线: 350, 凉皮: 350,
  馒头: 200, 面包: 150, 年糕: 250, 淀粉: 30, 面粉: 150, 粉丝: 120,
  饺子皮: 150, 糯米: 200, 汤圆: 250,
  豆腐: 250, 豆干: 150, 豆皮: 100, 腐竹: 80,
  酱油: 30, 醋: 30, 料酒: 30,
};

// 油：按品类封顶；蒸/炖/卤/汤粥再收紧
const OIL_CAP = { 汤粥: 6, 早餐小吃: 12, 面食: 18, 盖浇饭: 20, 家常小炒: 25, 麻辣系列: 30, 烧烤: 22, 甜品饮品: 10, 其他: 20 };
const KCAL_CAP = { 汤粥: 700, 早餐小吃: 900, 面食: 1100, 盖浇饭: 1200, 家常小炒: 1200, 麻辣系列: 1400, 烧烤: 1400, 甜品饮品: 700, 其他: 1100 };

function oilCapOf(dish) {
  const cat = dish.category || "其他";
  let cap = OIL_CAP[cat] || 20;
  const name = dish.name || "";
  // 蒸/炖/卤/汤粥类几乎不额外放油；但红油、干锅类本身就是油做法，不收紧
  if (!/红油|辣油|干锅|香锅|麻辣/.test(name)
    && (/蒸|清蒸|炖|煲|卤|白灼|凉拌/.test(name) || /汤$/.test(name) || /粥/.test(name)
      || (/小笼包|汤包|灌汤包|包子|馒头|烧麦|烧卖|蒸饺/.test(name) && !/生煎|煎/.test(name)))) {
    cap = Math.min(cap, 6);
  }
  return cap;
}

// 主食/配餐覆盖：拆解漏了主食时补基础量（面或粉只补一种，避免双份碳水）
const STAPLE_HINTS = [
  { re: /汉堡|堡/, name: "面包", g: 80, fam: /面包|馒头/ },
  { re: /薯条|薯角|薯格|薯饼/, name: "土豆", g: 100, fam: /土豆/ },
];
const NOODLE_OR_RICE = [
  { re: /热干粉|酸辣粉|螺蛳粉|米粉|河粉|米线|凉皮|宽粉|粉丝/, name: "米粉", g: 250, fam: /米粉|米线|河粉|凉皮|粉丝/ },
  { re: /拉面|刀削|拌面|汤面|炒面|凉面|烩面|牛肉面|面$/, name: "面条", g: 250, fam: /面条|生面条/ },
  { re: /饭/, name: "米饭", g: 200, fam: /米饭|糙米饭|紫米/ },
];

// 菜名点名的主料：拆解里缺了就补一份基础量，避免「辣椒蒸排骨」只算到姜和油
const MAIN_HINTS = [
  { re: /排骨/, name: "排骨", g: 100 },
  { re: /猪脚|猪蹄/, name: "猪蹄", g: 120 },
  { re: /羊肉|羊排/, name: "羊肉", g: 100 },
  { re: /兔肉|兔/, name: "兔肉", g: 100 },
  { re: /五花|红烧肉|回锅肉|扣肉|把子肉/, name: "五花肉", g: 100 },
  { re: /牛腩|肥牛/, name: "牛腩", g: 100 },
  { re: /牛肉|牛柳/, name: "牛肉", g: 100 },
  { re: /鸡胸/, name: "鸡胸", g: 120 },
  { re: /鸡翅|翅根|翅中|烤翅|辣翅/, name: "鸡翅", g: 100 },
  { re: /鸡腿|鸡排|鸡块|鸡丁|鸡柳|鸡米花|宫保鸡|烤鸡|炸鸡|烧鸡|白切鸡|盐焗鸡|手扒鸡|全鸡|半鸡|黄焖鸡|大盘鸡|口水鸡|辣子鸡/, name: "鸡肉", g: 120 },
  { re: /鸭/, name: "鸭肉", g: 100 },
  { re: /酸菜鱼|水煮鱼|烤鱼|清蒸鱼|鱼片|鲫鱼|草鱼/, name: "草鱼", g: 120 },
  { re: /虾/, name: "虾", g: 90 },
  { re: /里脊|肉丝|肉片|肉末|肉沫|小炒肉/, name: "瘦猪肉", g: 100 },
  { re: /腊肠|腊肉/, name: "腊肠", g: 80 },
  { re: /火腿肠|火腿/, name: "火腿肠", g: 60 },
  { re: /鸡蛋|炒蛋|蒸蛋|蛋花/, name: "鸡蛋", g: 60 },
  { re: /豆腐|豆花|麻婆/, name: "豆腐", g: 150 },
  { re: /凤爪|鸡爪/, name: "鸡爪", g: 100 },
];
const FAMILY = {
  排骨: /排骨|猪里脊|猪肉|瘦猪肉|五花肉/,
  猪蹄: /猪蹄|猪脚/,
  羊肉: /羊肉/,
  兔肉: /兔肉/,
  五花肉: /五花肉/,
  牛腩: /牛腩|牛肉/,
  牛肉: /牛肉|牛腩/,
  鸡胸: /鸡肉|鸡胸|鸡腿|鸡翅/,
  鸡翅: /鸡肉|鸡胸|鸡腿|鸡翅/,
  鸡肉: /鸡肉|鸡胸|鸡腿|鸡翅/,
  鸡爪: /鸡爪|凤爪/,
  鸭肉: /鸭肉/,
  草鱼: /草鱼|鲫鱼/,
  虾: /虾/,
  瘦猪肉: /猪肉|猪肉末|瘦猪肉|猪里脊|五花肉/,
  腊肠: /腊肠|腊肉/,
  火腿肠: /火腿肠|午餐肉/,
  鸡蛋: /鸡蛋|鸭蛋|鹌鹑蛋/,
  豆腐: /豆腐|豆干|豆皮|腐竹/,
};

function sugarCapOf(dish) {
  return (dish.category || "") === "甜品饮品" ? 25 : 15;
}

// 合并同名原料（别名已由 FOOD.match 归一），返回 { name, g }
function normalize(items, FOOD) {
  const out = new Map();
  for (const it of items || []) {
    if (!it || !it.name) continue;
    const f = FOOD.match(it.name);
    const name = f ? f.name : String(it.name);
    const g = Math.max(0, Math.round(Number(it.g) || 0));
    if (!g) continue;
    out.set(name, (out.get(name) || 0) + g);
  }
  return [...out].map(([name, g]) => ({ name, g }));
}

function kcalOf(items, FOOD) {
  let t = 0;
  for (const it of items) {
    const f = FOOD.match(it.name);
    if (f) t += f.kcal * it.g / 100;
  }
  return t;
}

/**
 * 给一道菜的原料克数做份量体检。
 * @param {{name:string, category:string}} dish
 * @param {Array<{name:string,g:number}>} items
 * @param {{match:(n:string)=>any}} FOOD 成分表匹配器
 * @returns {{ items: Array<{name:string,g:number}>, changes: string[] }}
 */
export function sanitizeItems(dish, items, FOOD) {
  const changes = [];
  let list = normalize(items, FOOD);
  const name = dish.name || "";
  const cat = dish.category || "其他";

  // 汤圆/糍粑里的「米粉」指的是糯米粉，不是米粉（湿河粉）
  const cls = foodClass(name);
  if (cls && (cls.key === "tangyuan" || cls.key === "ciba")) {
    const i = list.findIndex((x) => x.name === "米粉");
    if (i >= 0) {
      changes.push(`米粉 ${list[i].g}→糯米(糯米粉)`);
      list[i] = { name: "糯米", g: list[i].g };
    }
  }

  const NO_RICE = /无米饭|不含米饭|不要米饭|米饭需单点|米饭单点/.test(name);
  if (NO_RICE) {
    const n = list.length;
    list = list.filter((x) => x.name !== "米饭");
    if (list.length < n) changes.push("按菜名去掉米饭");
  }

  // 1) 普通单份封顶
  for (const it of list) {
    const cap = CAP[it.name];
    if (cap && it.g > cap) {
      changes.push(`${it.name} ${it.g}→${cap}`);
      it.g = cap;
    }
  }

  // 2) 主料覆盖：菜名点名的主料不在拆解里，按基础量补一条
  for (const h of MAIN_HINTS) {
    if (!h.re.test(name)) continue;
    const fam = FAMILY[h.name] || new RegExp(h.name);
    if (!list.some((x) => fam.test(x.name))) {
      list.push({ name: h.name, g: h.g });
      changes.push(`补主料 ${h.name} ${h.g}g`);
    }
    break;
  }

  // 3) 主食覆盖：漏了米饭/面条/米粉/汉堡胚就补基础量
  for (const h of STAPLE_HINTS) {
    if (!h.re.test(name)) continue;
    if (!list.some((x) => h.fam.test(x.name))) {
      list.push({ name: h.name, g: h.g });
      changes.push(`补主食 ${h.name} ${h.g}g`);
    }
  }
  for (const h of NOODLE_OR_RICE) {
    if (NO_RICE && h.name === "米饭") break;
    if (!h.re.test(name)) continue;
    if (!list.some((x) => h.fam.test(x.name))) {
      list.push({ name: h.name, g: h.g });
      changes.push(`补主食 ${h.name} ${h.g}g`);
    }
    break;
  }

  // 4) 按个卖：面皮/糯米、馅料按个数封顶（放在主料覆盖之后，补进来的馅料也受个数约束）
  if (cls) {
    const count = parseCount(name) || cls.def;
    const doughCap = Math.round(cls.dough * count);
    const meatCap = Math.round(cls.meat * count);
    if (doughCap > 0) {
      const idx = list.map((x, i) => (DOUGH.test(x.name) ? i : -1)).filter((i) => i >= 0);
      const sum = idx.reduce((s, i) => s + list[i].g, 0);
      if (sum > doughCap) {
        idx.forEach((i) => {
          const next = Math.max(1, Math.round(list[i].g * doughCap / sum));
          changes.push(`${list[i].name} ${list[i].g}→${next}（${count}个封顶）`);
          list[i].g = next;
        });
      }
    }
    if (meatCap > 0) {
      const idx = list.map((x, i) => (MEAT.test(x.name) ? i : -1)).filter((i) => i >= 0);
      const sum = idx.reduce((s, i) => s + list[i].g, 0);
      if (sum > meatCap) {
        idx.forEach((i) => {
          const next = Math.max(1, Math.round(list[i].g * meatCap / sum));
          changes.push(`${list[i].name} ${list[i].g}→${next}（${count}个馅料封顶）`);
          list[i].g = next;
        });
      }
    }
  }

  // 5) 油、糖：同类合并后按总量封顶
  for (const [test, cap] of [[OIL, oilCapOf(dish)], [SUGAR, sugarCapOf(dish)]]) {
    const idx = list.map((x, i) => (test.test(x.name) ? i : -1)).filter((i) => i >= 0);
    const sum = idx.reduce((s, i) => s + list[i].g, 0);
    if (sum > cap) {
      idx.forEach((i) => {
        const next = Math.max(1, Math.round(list[i].g * cap / sum));
        changes.push(`${list[i].name} ${list[i].g}→${next}（油糖封顶）`);
        list[i].g = next;
      });
    }
  }

  // 6) 整份总重封顶 800g
  let weight = list.reduce((s, x) => s + x.g, 0);
  if (weight > 800) {
    // 留 2% 余量，避免四舍五入后又被判超重、反复缩放
    list.forEach((x) => { x.g = Math.max(1, Math.round(x.g * 784 / weight)); });
    changes.push(`总重 ${weight}→≤800g`);
  }

  // 7) 整份热量封顶：超出品类上限就等比缩小
  const cap = KCAL_CAP[cat] || 1100;
  const total = kcalOf(list, FOOD);
  if (total > cap) {
    const k = (cap * 0.98) / total;
    list.forEach((x) => { x.g = Math.max(1, Math.round(x.g * k)); });
    changes.push(`热量 ${Math.round(total)}→≤${cap}kcal（等比缩小）`);
  }

  list.sort((a, b) => b.g - a.g);
  return { items: list, changes };
}
