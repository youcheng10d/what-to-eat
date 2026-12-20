// ai.js — AI 胶水层
//
// 设计原则：AI 只负责「理解」，不负责「挑选」和「计算」。
//   · 营养拆解：模型只返回原料与克数，热量由 ingredients.js 的成分表在本地相乘求和；
//   · 状态观察：模型只返回可见标签，标签到筛选条件的映射写在 MAPPING 里，可复核；
//   · 食堂罗盘：模型只把荒诞问题翻译成签文与约束，最终抽哪道菜由 seed 在本地算。
// 这样做的直接好处：可复现、可解释、断网能降级，且 API 契约上就不允许模型编造热量。
(function () {
  const CACHE_KEY = "wte.aiCache";
  const CFG_KEY = "wte.aiCfg";
  const CACHE_VERSION = 1;
  const NUTRI_LIMIT = 400;
  // 罗盘：AI 在线时直接等 AI 解签（DeepSeek-V4.1-Flash 实测约 1–3s；45s 只是给上游 429 重试留的保险，失败才降级本地签）；离线则直接本地签。
  // 营养拆解是后台校准——本地算式已经秒出，用户可以边看边等，超时放宽到 15s。
  // 视觉接口实测 13.7s，单独给 20s；2.5s 时界面已先出手动标签，不阻塞体验。
  const TIMEOUT = 2500;
  const TIMEOUT_ORACLE = 45000;
  const TIMEOUT_CAL = 15000;
  const TIMEOUT_VISION = 20000;

  // 食材名 → 筛选关键词。表里没有的标签一律不进推荐条件，避免模型自由发挥。
  const MAPPING = {
    痘: { avoid: ["辣", "油炸", "烧烤", "麻辣"], prefer: ["清淡"], text: "不吃辣、少油" },
    油腻: { avoid: ["油炸", "烧烤", "麻辣"], prefer: ["清淡"], text: "清淡、少油" },
    上火: { avoid: ["辣", "麻辣", "烧烤"], prefer: ["清淡", "汤粥"], text: "清淡、不吃辣" },
    干燥: { prefer: ["汤粥", "清淡"], text: "想喝汤" },
    浮肿: { avoid: ["辣", "酸菜", "榨菜"], prefer: ["清淡"], text: "清淡、少盐" },
    气色暗: { prefer: ["高蛋白", "清淡"], text: "高蛋白、清淡" },
    疲惫: { prefer: ["高蛋白", "管饱"], text: "想吃肉" },
    黑眼圈: { prefer: ["清淡", "汤粥"], text: "清淡、想喝汤" },
    泛红: { avoid: ["辣", "麻辣"], prefer: ["清淡"], text: "不吃辣" },
  };

  function load(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) { return fallback; }
  }
  function save(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* 隐私模式忽略 */ }
  }

  function config() {
    const extra = window.WTE_AI_CONFIG || {};
    const local = load(CFG_KEY, {});
    return {
      worker: (local.worker || extra.worker || "").replace(/\/+$/, ""),
      key: local.key || extra.key || "",
      textModel: local.textModel || extra.textModel || "",
      visionModel: local.visionModel || extra.visionModel || "",
    };
  }
  function enabled() {
    const c = config();
    return !!(c.worker);
  }
  function setConfig(patch) {
    save(CFG_KEY, Object.assign(load(CFG_KEY, {}), patch || {}));
    healthMem = null; // 地址变了，探测结果作废
  }

  // —— 可达性探测：/health 探一次，在线结果 5 分钟内复用 ——
  // 报告实测：大陆网络下 *.workers.dev 常连不上，而页面此前会先空转 2.5s（罗盘）/ 12s（看脸）
  // 才告诉用户“AI 没连上”。先探一次健康状态，已知离线就直接走本地，不再让用户等。
  // 离线结果只缓存 30 秒：手机先开页面再挂梯子、或 VPN 刚连上握手慢，一次失败不能把 AI 锁死 5 分钟。
  const HEALTH_KEY = "wte.aiHealth";
  const HEALTH_TTL_ON = 5 * 60 * 1000;
  const HEALTH_TTL_OFF = 30 * 1000;
  const HEALTH_TIMEOUT = 5000;
  let healthMem = null;

  function status() {
    if (!config().worker) return "unconfigured";
    const mem = healthMem || load(HEALTH_KEY, null);
    return mem && mem.state ? mem.state : "unknown";
  }

  async function health(opts) {
    const c = config();
    if (!c.worker) {
      healthMem = { at: Date.now(), state: "unconfigured", detail: null };
      return healthMem;
    }
    const cached = healthMem || load(HEALTH_KEY, null);
    const ttl = cached && cached.state === "online" ? HEALTH_TTL_ON : HEALTH_TTL_OFF;
    if (!(opts && opts.force) && cached && Date.now() - cached.at < ttl) {
      healthMem = cached;
      return cached;
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), HEALTH_TIMEOUT);
    let state = "offline";
    let detail = null;
    try {
      const res = await fetch(c.worker + "/health", { signal: ctrl.signal });
      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        state = data && data.ok ? "online" : "offline";
        detail = { text: !!(data && data.text), vision: !!(data && data.vision) };
      }
    } catch (e) { /* 连不上就是离线 */ } finally {
      clearTimeout(timer);
    }
    healthMem = { at: Date.now(), state, detail };
    save(HEALTH_KEY, healthMem);
    return healthMem;
  }

  // —— 缓存 ——
  function cache() {
    const c = load(CACHE_KEY, null);
    if (!c || c.v !== CACHE_VERSION) return { v: CACHE_VERSION, nutrition: {}, oracle: {} };
    return c;
  }
  function cachePut(bucket, key, value) {
    const c = cache();
    c[bucket] = c[bucket] || {};
    c[bucket][key] = value;
    const keys = Object.keys(c.nutrition);
    if (keys.length > NUTRI_LIMIT) delete c.nutrition[keys[0]];
    save(CACHE_KEY, c);
  }
  function cacheGet(bucket, key) {
    const c = cache();
    return (c[bucket] && c[bucket][key]) || null;
  }

  // —— 唯一的热量入口：所有 kcal 都必须经过这里 ——
  function compute(items) {
    const rows = [];
    const missing = [];
    // ingredients.js 没加载成功时不要抛错：把原料全部记为缺失，返回零热量卡片
    if (!window.FOOD || typeof window.FOOD.match !== "function") {
      (items || []).forEach((it) => { if (it && it.name) missing.push(it.name); });
      return { rows: [], total: 0, protein: 0, fat: 0, carb: 0, missing };
    }
    (items || []).forEach((it) => {
      const grams = Math.max(0, Math.round(Number(it.g) || 0));
      if (!grams) return;
      const food = window.FOOD.match(it.name);
      if (!food) { missing.push(it.name); return; }
      rows.push({
        name: food.name,
        g: grams,
        per100: food.kcal,
        kcal: Math.round((food.kcal * grams) / 100),
        protein: +(food.protein * grams / 100).toFixed(1),
        fat: +(food.fat * grams / 100).toFixed(1),
        carb: +(food.carb * grams / 100).toFixed(1),
      });
    });
    const total = rows.reduce((s, r) => s + r.kcal, 0);
    rows.forEach((r) => { r.share = total ? r.kcal / total : 0; });
    // 同名列合并（模型偶尔把“食用油”写两次）
    const merged = {};
    rows.forEach((r) => {
      if (!merged[r.name]) merged[r.name] = Object.assign({}, r);
      else {
        merged[r.name].g += r.g;
        merged[r.name].kcal += r.kcal;
        merged[r.name].protein = +(merged[r.name].protein + r.protein).toFixed(1);
        merged[r.name].fat = +(merged[r.name].fat + r.fat).toFixed(1);
        merged[r.name].carb = +(merged[r.name].carb + r.carb).toFixed(1);
      }
    });
    const list = Object.values(merged).sort((a, b) => b.kcal - a.kcal);
    const sum = list.reduce((s, r) => s + r.kcal, 0);
    list.forEach((r) => { r.share = sum ? r.kcal / sum : 0; });
    return {
      rows: list,
      total: sum,
      protein: +list.reduce((s, r) => s + r.protein, 0).toFixed(1),
      fat: +list.reduce((s, r) => s + r.fat, 0).toFixed(1),
      carb: +list.reduce((s, r) => s + r.carb, 0).toFixed(1),
      missing,
    };
  }

  // —— Worker 调用 ——
  async function call(path, payload, budget) {
    const c = config();
    if (!c.worker) throw new Error("NO_WORKER");
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), budget || TIMEOUT);
    try {
      const res = await fetch(c.worker + path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
        signal: ctrl.signal,
      });
      if (!res.ok) throw new Error("HTTP_" + res.status);
      return await res.json();
    } finally {
      clearTimeout(timer);
    }
  }

  // —— 本地估算：只在没有 Worker 或请求失败时使用，UI 会明确标注来源 ——
  const MAIN_HINTS = [
    [/回锅肉|红烧肉|五花|扣肉|把子肉/, "五花肉"],
    [/排骨/, "排骨"],
    [/猪脚|猪蹄/, "猪蹄"],
    [/羊肉|羊排/, "羊肉"],
    [/兔肉|兔/, "兔肉"],
    [/牛肉|牛柳|牛腩|肥牛|牛杂/, "牛肉"],
    [/鸡胸/, "鸡胸"],
    [/鸡腿|鸡排|鸡块|宫保鸡/, "鸡腿"],
    [/鸡翅/, "鸡翅"],
    [/凤爪|鸡爪/, "鸡爪"],
    [/鸡/, "鸡肉"],
    [/鸭/, "鸭肉"],
    [/鱼|酸菜鱼|水煮鱼/, "草鱼"],
    [/虾/, "虾"],
    [/里脊|肉丝|肉片|肉末|肉沫|小炒肉/, "瘦猪肉"],
    [/腊肠|腊肉/, "腊肠"],
    [/火腿/, "火腿肠"],
    [/蛋/, "鸡蛋"],
    [/豆腐|豆花|麻婆/, "豆腐"],
    [/豆干|香干/, "豆干"],
  ];
  const VEG_HINTS = [
    ["番茄", 120], ["西红柿", 120], ["青椒", 80], ["尖椒", 60], ["土豆", 120],
    ["茄子", 120], ["大白菜", 120], ["小白菜", 100], ["菠菜", 100], ["西兰花", 100],
    ["花菜", 100], ["豆角", 100], ["四季豆", 100], ["木耳", 50], ["香菇", 60],
    ["金针菇", 60], ["莲藕", 90], ["山药", 90], ["南瓜", 100], ["黄瓜", 80],
    ["胡萝卜", 60], ["洋葱", 60], ["芹菜", 80], ["韭菜", 60], ["豆芽", 80],
    ["酸菜", 60], ["海带", 50], ["冬瓜", 100], ["丝瓜", 100], ["莴笋", 90],
    // 补齐真机遇到的缺口：菜名点名了、但原来没有对应克数的
    ["玉米", 120], ["年糕", 150], ["凉皮", 250], ["河粉", 250], ["杏鲍菇", 100],
    ["白菜", 120], ["豆浆", 300], ["手抓饼", 120], ["煎饼", 120], ["汤圆", 100],
  ];
  const STAPLE = {
    "盖浇饭": [["米饭", 250]],
    "面食": [["面条", 300]],
    "汤粥": [],
    "早餐小吃": [],
    "麻辣系列": [["米饭", 0]],
    "家常小炒": [],
    "烧烤": [],
    "甜品饮品": [],
    "其他": [],
  };

  function countOf(name) {
    const m = /[（(《【]?\s*(\d+|[一二两三四五六七八九十]+)\s*[个只串根片块份]/.exec(String(name || ""));
    if (!m) return 0;
    if (/^\d+$/.test(m[1])) return Number(m[1]);
    const CN = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
    return CN[m[1]] || 0;
  }

  function localRecipe(dish) {
    const cat = dish.category || "其他";
    const name = dish.name || "";
    const flavors = Array.isArray(dish.flavors) ? dish.flavors : [];
    const items = [];
    (STAPLE[cat] || []).forEach(([n, g]) => { if (g > 0) items.push({ name: n, g }); });

    // 「茄子套餐饭」「叉烧套饭」这类：品类没配主食、菜名里却带饭，补一份米饭，避免只算到配菜
    if (!items.some((x) => x.name === "米饭" || x.name === "面条") && /饭|盖浇|焖饭|炒饭|套饭/.test(name)) {
      items.push({ name: "米饭", g: 200 });
    }
    // 汉堡类：面包胚是热量大头，不补会只剩一块鸡/虾
    if (/汉堡|堡/.test(name) && !items.some((x) => x.name === "面包")) {
      items.push({ name: "面包", g: 80 });
    }
    // 饺子/馄饨/包子/汤圆按个卖：皮或糯米按个数补进来，
    // 否则本地兜底只剩油和馅，热量会低到离谱
    const cnt = countOf(name);
    if (/饺|锅贴/.test(name)) items.push({ name: "饺子皮", g: 9 * (cnt || 10) });
    else if (/馄饨|云吞|抄手/.test(name)) items.push({ name: "饺子皮", g: 6 * (cnt || 10) });
    else if (/小笼包|汤包|灌汤包/.test(name)) items.push({ name: "面粉", g: 12 * (cnt || 8) });
    else if (/包子|肉包|菜包|豆沙包|奶黄包|叉烧包|流沙包|生煎包|烧麦|烧卖/.test(name)) items.push({ name: "面粉", g: 35 * (cnt || 2) });
    else if (/汤圆|元宵/.test(name)) items.push({ name: "汤圆", g: 20 * (cnt || 8) });

    const main = MAIN_HINTS.find(([re]) => re.test(name));
    const proteinG = cat === "汤粥" ? 50 : cat === "早餐小吃" ? 80 : /荤/.test(dish.main || "") || dish.veg === false ? 110 : 90;
    if (main) items.push({ name: main[1], g: proteinG });
    else if (dish.veg === false && cat !== "甜品饮品" && !/米酒|醪糟|银耳|汤圆|糖水|豆浆|奶茶|果汁|冰粉|凉虾|酸梅/.test(name)) {
      items.push({ name: "瘦猪肉", g: 90 });
    }

    VEG_HINTS.forEach(([k, g]) => {
      if (name.includes(k) && !items.some((x) => x.name === k)) items.push({ name: k, g });
    });
    // 河粉/凉皮本身就是主食，先配的「面条」要撤掉，否则一份炒河粉被算成两份碳水
    if (items.some((x) => x.name === "米粉" || x.name === "河粉" || x.name === "凉皮")) {
      const i = items.findIndex((x) => x.name === "面条");
      if (i >= 0) items.splice(i, 1);
    }

    // 油量按品类与口味给：清淡档口少油，麻辣档口多油 —— 这一步是规则，不是模型，写进文档可复核
    const OIL_BASE = { "面食": 12, "盖浇饭": 16, "家常小炒": 18, "麻辣系列": 22, "烧烤": 12, "早餐小吃": 8, "汤粥": 3, "甜品饮品": 0, "其他": 12 };
    let oil = OIL_BASE[cat] == null ? 12 : OIL_BASE[cat];
    if (oil > 0) {
      if (flavors.includes("清淡")) oil = Math.max(3, Math.round(oil * 0.5));
      else if (flavors.includes("辣") || flavors.includes("麻辣")) oil = Math.round(oil * 1.4);
      items.push({ name: "食用油", g: oil });
    }
    if (cat === "麻辣系列") items.push({ name: "火锅底料", g: 25 });
    return items;
  }

  function localNutrition(dish) {
    const calc = compute(localRecipe(dish));
    return {
      source: "local",
      items: calc.rows.map((r) => ({ name: r.name, g: r.g })),
      rows: calc.rows,
      total: calc.total,
      protein: calc.protein,
      fat: calc.fat,
      carb: calc.carb,
      missing: calc.missing,
      menuCal: calRef(dish),
      delta: calRef(dish) ? calc.total - dish.cal : null,
      agree: null,
      of: null,
      conf: "low",
      lowWhy: "本地规则估算，没有多轮共识",
    };
  }

  // —— 拆解可信度（上线门禁）——
  // 低置信有三种来源：① 多轮拆解不一致（agree < 2）；② 菜名点名的主料没拆出来；
  // ③ 套餐/拼盘只拆出两三种原料或根本没有蛋白。
  // 低置信条目照常显示算式，但必须标出来，并且不得参与任何热量过滤（硬上限、低卡排序）——
  // “猪肝盖饭拆出 475 kcal”这种数字不能被当成事实用。
  const NAMED_EXTRA = [
    // 蛋要在泛化的“鸡→鸡肉”之前命中，否则鸡蛋会被误判成缺鸡肉
    [/蛋/, /蛋/, "蛋"],
    [/猪肝|鸡肝|鸭肝|肝/, /肝/, "肝"],
    [/鸡杂|鸡胗|鸭胗|鹅胗|杂/, /胗|杂/, "杂"],
    [/肥肠|大肠|猪肠/, /肠/, "肠"],
    [/腰花|猪腰|腰/, /腰/, "腰"],
    [/毛肚|牛肚|金钱肚|肚/, /肚|百叶/, "肚"],
    [/肉排|猪排|牛排|鸡排|羊排/, /排|肉/, "肉排"],
    [/鲜肉|肉包|肉饼|肉夹馍|肉丸|肉松|肉脯|肉末|肉丝|肉片|午餐肉/, /肉|丸/, "肉"],
    [/培根/, /培根/, "培根"],
    [/火腿|腊肠|腊肉/, /火腿|腊肠|腊肉/, "火腿腊味"],
  ];
  // 泛化的动物级兜底：AI 换个部位（鸡腿→鸡胸、牛肉→牛腩）不算没拆出来
  const GENERIC_ANIMAL = [
    [/鸡/, /鸡/, "鸡"],
    [/鸭/, /鸭/, "鸭"],
    [/牛/, /牛/, "牛"],
    [/猪/, /猪/, "猪"],
    [/羊/, /羊/, "羊"],
    [/鱼/, /鱼/, "鱼"],
    [/虾/, /虾/, "虾"],
  ];
  const PROTEIN_RE = /肉|鸡|鸭|牛|猪|羊|鱼|虾|蛋|豆腐|豆干|腐竹|豆皮|火腿|培根|腊肠|午餐肉|肉丸|鱼丸|蟹棒|排骨|猪蹄|鸡翅|鸡爪|鸡胸|鸭肉/;
  const COMBO_RE = /套餐|拼盘|全家桶|组合|双人|单人|三人/;

  // 菜名点名的主料是否一个都没拆出来（成分表里没有的器官类按字样匹配）
  function mainMissing(dish, itemNames) {
    const nm = String(dish.name || "");
    const items = itemNames.map((x) => String(x));
    const hitAny = (list) => list.some((e) => items.some((x) => e.test(x)));
    // 先看具体主料（肝/杂/肠/肉排…）：点名的器官没拆出来就是没拆出来，不能被“同一种动物”兜住
    const specific = [];
    NAMED_EXTRA.forEach(([nameRe, itemRe, label]) => {
      if (nameRe.test(nm)) specific.push({ label, test: (x) => itemRe.test(x) });
    });
    if (specific.length) return hitAny(specific) ? null : specific[0].label;
    // 没有具体主料时退回动物级：AI 换个部位不算错
    const generic = [];
    GENERIC_ANIMAL.forEach(([nameRe, itemRe, label]) => {
      if (nameRe.test(nm)) generic.push({ label, test: (x) => itemRe.test(x) });
    });
    const mainHit = MAIN_HINTS.find(([re]) => re.test(nm));
    if (mainHit) generic.push({ label: mainHit[1], test: (x) => x.includes(mainHit[1]) || mainHit[1].includes(x) });
    if (!generic.length) return null;
    return hitAny(generic) ? null : generic[0].label;
  }

  // 套餐/拼盘：原料太少或没有蛋白，说明模型只拆了配菜
  function comboIssue(dish, itemNames) {
    if (!COMBO_RE.test(String(dish.name || ""))) return null;
    const uniq = [...new Set(itemNames.map((x) => String(x)))];
    if (uniq.length < 3) return `套餐只拆出 ${uniq.length} 种原料`;
    if (!uniq.some((x) => PROTEIN_RE.test(x))) return "套餐里没有蛋白";
    return null;
  }

  // 统一的置信度判定：预计算、实时 AI、本地估算三条来源都走这里
  function judge(dish, itemNames, agree, of) {
    const reasons = [];
    if (typeof agree === "number" && typeof of === "number" && agree < 2) {
      reasons.push(`${of} 轮拆解只有 ${agree} 次一致`);
    }
    const miss = mainMissing(dish, itemNames);
    if (miss) reasons.push(`菜名里的「${miss}」没拆出来`);
    const combo = comboIssue(dish, itemNames);
    if (combo) reasons.push(combo);
    // 占位热量：data.js 里 cal 是按品类补的 500 kcal，不是菜单实测值（55 条「其他」全是这种）
    if (dish && dish.calPlaceholder) reasons.push("菜单热量是按品类补的占位值");
    return { conf: reasons.length ? "low" : "high", lowWhy: reasons.join("；") };
  }

  // 「品类参考」只认真实菜单值：占位热量不摊开给用户看，免得拿 500 kcal 当参考去比
  function calRef(dish) {
    return dish && dish.cal && !dish.calPlaceholder ? dish.cal : null;
  }

  // 构建期预计算结果：有就直接用，运行时不再联网（来源仍标 AI，因为克数是模型离线估的）
  function preOf(dish) {
    const pre = window.NUTRI_PRE;
    const hit = pre && pre.v === 1 && pre.items && dish ? pre.items[dish.id] : null;
    if (!hit || !Array.isArray(hit.items) || !hit.items.length) return null;
    const calc = compute(hit.items);
    if (!calc.rows.length) return null;
    // 只拆出油/糖/淀粉这类调味料，说明这道菜没拆对（如「核桃肉」被当成肉），交回本地估算
    if (calc.rows.length === 1 && /^(食用油|辣椒油|白砂糖|淀粉|酱油|醋)$/.test(calc.rows[0].name)) return null;
    // 旧数据兜底：单份 60g 油、200g 面粉这类离谱克数，宁可回退本地估算
    if (calc.total > 1800) return null;
    if (calc.rows.some((r) => /^(食用油|辣椒油|红油|牛油|黄油)$/.test(r.name) && r.g > 40)) return null;
    if (calc.rows.some((r) => r.g > 500)) return null;
    const itemNames = calc.rows.map((r) => r.name).concat(hit.items.map((x) => String(x.name || "")));
    const verdict = judge(dish, itemNames, hit.agree, hit.of);
    return {
      source: "ai-pre",
      items: hit.items,
      rows: calc.rows,
      total: calc.total,
      protein: calc.protein,
      fat: calc.fat,
      carb: calc.carb,
      missing: calc.missing,
      menuCal: calRef(dish),
      delta: calRef(dish) ? calc.total - dish.cal : null,
      agree: hit.agree,
      of: hit.of,
      conf: verdict.conf,
      lowWhy: verdict.lowWhy,
    };
  }

  // 卡片、筛选、拆解共用同一个估算值：卡片上写的热量必须和「AI 拆解」算出来的对得上
  const infoCache = new Map();
  function calInfo(dish) {
    if (!dish) return { cal: 0, source: "none", agree: null, of: null, conf: "low", lowWhy: "没有这道菜" };
    if (infoCache.has(dish.id)) return infoCache.get(dish.id);
    let out;
    const pre = preOf(dish);
    if (pre && pre.total > 0) {
      out = { cal: pre.total, source: pre.source, agree: pre.agree, of: pre.of, conf: pre.conf, lowWhy: pre.lowWhy };
    } else {
      const est = localNutrition(dish);
      out = {
        cal: est.total > 0 ? est.total : (Number(dish.cal) || 0),
        source: "local",
        agree: null,
        of: null,
        conf: "low",
        lowWhy: "没有通过构建期共识，用本地规则估算",
      };
    }
    infoCache.set(dish.id, out);
    return out;
  }
  function calOf(dish) {
    return calInfo(dish).cal;
  }

  // —— 功能一：营养拆解 ——
  async function nutrition(dish, opts) {
    const force = opts && opts.force;
    if (!force) {
      const pre = preOf(dish);
      if (pre) return pre; // 构建期已预计算：不联网，秒出
    }
    const key = "n:" + dish.id;
    if (!force) {
      const hit = cacheGet("nutrition", key);
      if (hit) return Object.assign({}, hit, { source: hit.source + "-cache" });
    }
    if (enabled()) {
      try {
        const res = await call("/nutrition", {
          dish: {
            name: dish.name,
            category: dish.category,
            stall: dish.stall,
            price: dish.price,
            menuCal: dish.cal,
          },
        }, TIMEOUT_CAL);
        const calc = compute(res.items);
        // 一条原料都没对上成分表，说明模型给的名字跑偏了，宁可降级也不展示假数据
        if (!calc.rows.length) throw new Error("NO_MATCH");
        // 质量闸门：菜名里点名的食材（番茄、牛肉、鸡蛋…）AI 至少命中一个。
        // 实测小模型会套通用模板（兰州牛肉面拆成猪五花），这种结果直接退回本地估算。
        const nm = dish.name || "";
        const named = [];
        const mainHit = MAIN_HINTS.find(([re]) => re.test(nm));
        if (mainHit) named.push(mainHit[1]);
        VEG_HINTS.forEach(([k]) => { if (nm.includes(k)) named.push(k); });
        if (named.length) {
          const aiNames = calc.rows.map((r) => r.name).concat(res.items.map((x) => String(x.name || "")));
          const hit = named.some((n) => aiNames.some((x) => x.includes(n) || n.includes(x)));
          if (!hit) throw new Error("OFF_TOPIC");
        }
        const verdict = judge(dish, calc.rows.map((r) => r.name).concat(res.items.map((x) => String(x.name || ""))), null, null);
        const out = {
          source: "ai",
          items: res.items,
          rows: calc.rows,
          total: calc.total,
          protein: calc.protein,
          fat: calc.fat,
          carb: calc.carb,
          missing: calc.missing,
          menuCal: calRef(dish),
          delta: calRef(dish) ? calc.total - dish.cal : null,
          agree: null,
          of: null,
          conf: verdict.conf,
          lowWhy: verdict.lowWhy,
        };
        cachePut("nutrition", key, out);
        return out;
      } catch (e) { /* 落到本地 */ }
    }
    const local = localNutrition(dish);
    // 本地结果不入缓存：配了 Worker 却超时的话，下次展开还有机会拿到 AI 校准
    if (!enabled()) cachePut("nutrition", key, local);
    return local;
  }

  // —— 功能二：状态观察（拍照）——
  function mappingFor(tags) {
    const avoid = new Set();
    const prefer = new Set();
    const texts = [];
    (tags || []).forEach((t) => {
      const m = MAPPING[t];
      if (!m) return;
      (m.avoid || []).forEach((x) => avoid.add(x));
      (m.prefer || []).forEach((x) => prefer.add(x));
      if (m.text) texts.push(m.text);
    });
    return { avoid: [...avoid], prefer: [...prefer], text: [...new Set(texts)].join("、") };
  }

  async function portrait(dataUrl) {
    if (!enabled()) return { source: "off", observations: [], tags: [], summary: "" };
    // 已知离线就别把照片传上去干等 20 秒：直接让界面切手动标签
    const h = await health();
    if (h.state !== "online") return { source: "offline", observations: [], tags: [], summary: "" };
    try {
      const res = await call("/portrait", { image: dataUrl }, TIMEOUT_VISION);
      const tags = (res.observations || []).map((o) => o.label).filter(Boolean);
      return {
        source: "ai",
        observations: res.observations || [],
        tags,
        summary: res.summary || "",
        mapping: mappingFor(tags),
      };
    } catch (e) {
      return { source: "error", observations: [], tags: [], summary: "" };
    }
  }

  // —— 功能三：食堂罗盘 ——
  function hash(str) {
    let h = 5381;
    for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0;
    return Math.abs(h);
  }
  function today() {
    const d = new Date();
    return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
  }

  const LOCAL_SIGNS = [
    { topic: "考试", re: /考试|考|高数|挂科|复习|论文|作业|学习|背书/,
      signs: ["先吃饱，再谈及格", "胃里有粮，笔下不慌", "这一顿，是给大脑的补给"], category: "盖浇饭", tags: ["管饱"], flavors: [] },
    { topic: "感冒", re: /感冒|喉咙|咳嗽|发烧|不舒服|生病|上火/, 
      signs: ["清淡一点，身体记得你的好", "今天这顿，让胃先休息", "热汤下肚，人就活过来一半"], category: "汤粥", tags: [], flavors: ["清淡"] },
    { topic: "没钱", re: /穷|没钱|月底|生活费|吃土|便宜|省/,
      signs: ["钱包薄的时候，饭要厚", "便宜不等于将就", "十块钱也有十块钱的体面"], category: "", tags: ["性价比"], flavors: [] },
    { topic: "恋爱", re: /喜欢|恋爱|对象|约会|表白|心动|女朋友|男朋友/,
      signs: ["吃甜一点，说话会软一点", "带着糖味去见人", "先把自己喂好，再去见想见的人"], category: "甜品饮品", tags: [], flavors: ["甜"] },
    { topic: "疲惫", re: /累|困|熬夜|睡|没精神|疲惫|军训/,
      signs: ["累了就吃点热的", "先补一口，再撑一会儿", "身体的账，迟早要还"], category: "", tags: ["暖胃"], flavors: [] },
    { topic: "减脂", re: /胖|减肥|减脂|健身|体重|卡路里/,
      signs: ["吃得对，比吃得少重要", "轻一点，不代表委屈自己", "这顿不算热量，算投资"], category: "轻食沙拉", tags: ["低卡"], flavors: [] },
    { topic: "想家", re: /家|想家|妈|爸|故乡|回家/,
      signs: ["有些味道，是替你回家的", "想家的时候，吃点热的", "这一口，像家里那口锅"], category: "家常小炒", tags: [], flavors: [] },
  ];

  function localOracle(text) {
    const seed = hash(text + "|" + today());
    const bucket = LOCAL_SIGNS.find((b) => b.re.test(text)) || {
      topic: "随缘", signs: ["既然都行，那就交给罗盘", "不知道吃什么的时候，答案是热乎的", "先转一圈，再认命"], category: "", tags: [], flavors: [],
    };
    return {
      source: "local",
      sign: bucket.signs[seed % bucket.signs.length],
      topic: bucket.topic,
      constraints: { category: bucket.category, tags: bucket.tags, flavors: bucket.flavors, avoid: [] },
      seed,
      why: "",
    };
  }

  async function oracle(text) {
    const key = "o:" + hash(text + "|" + today());
    const h = await health();
    const hit = cacheGet("oracle", key);
    const isLocalHit = hit && /^local/.test(String(hit.source));
    // 已知离线（或没配 Worker）：直接本地签并写当日缓存，同一句话第二次秒出
    if (h.state !== "online") {
      if (isLocalHit) return Object.assign({}, hit, { source: hit.source + "-cache" });
      const local = localOracle(text);
      cachePut("oracle", key, local);
      return local;
    }
    // 缓存里是本地签而现在连得上：仍然给 AI 一次机会，不让一次网络抖动锁死一整天
    if (hit && !isLocalHit) return Object.assign({}, hit, { source: hit.source + "-cache" });
    if (typeof navigator !== "undefined" && navigator.onLine === false) return localOracle(text);
    // Worker 上游偶发 429（网关回 502）时，换一次全新请求往往就能拿到 AI 签：最多换 3 次，
    // 整体仍受 45s 预算约束；只有真超时（用户已经等了很久）才不再试，直接回本地签。
    const deadline = Date.now() + TIMEOUT_ORACLE;
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt) await new Promise((resolve) => setTimeout(resolve, 220));
      if (Date.now() > deadline - 1200) break;
      try {
        const res = await call("/oracle", { text }, Math.max(1200, deadline - Date.now()));
        const out = {
          source: "ai",
          sign: res.sign || "",
          topic: res.topic || "",
          constraints: {
            category: res.category || "",
            tags: Array.isArray(res.tags) ? res.tags : [],
            flavors: Array.isArray(res.flavors) ? res.flavors : [],
            avoid: Array.isArray(res.avoid) ? res.avoid : [],
          },
          why: res.why || "",
          seed: hash(text + "|" + today()),
        };
        cachePut("oracle", key, out);
        return out;
      } catch (e) {
        // 超时（AbortError）不再追加请求；502/网络抖动则换新请求重试
        if ((e && e.name === "AbortError") || /abort/i.test(String((e && e.message) || ""))) break;
      }
    }
    // 失败（超时/网络/5xx）不写缓存：同一句话下次还要有机会拿到 AI 签
    return localOracle(text);
  }

  // 网络恢复（例如刚挂上梯子）时清掉离线探测缓存，下一次操作立即重试 AI，不用干等 TTL
  if (typeof window !== "undefined" && window.addEventListener) {
    window.addEventListener("online", () => {
      healthMem = null;
      try { localStorage.removeItem(HEALTH_KEY); } catch (e) { /* 隐私模式忽略 */ }
    });
  }

  window.AI = {
    enabled, config, setConfig, health, status,
    compute, nutrition, localNutrition, localRecipe, calOf, calInfo, preOf, judge,
    portrait, mappingFor,
    oracle, localOracle, hash, today,
  };
})();
