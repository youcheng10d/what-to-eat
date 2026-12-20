// api.js — 推荐服务层（v2.0 mock 实现，接口形状即未来真实后端）
// API.recommend({ text, profile, feedback, excludeIds, recentStalls, mode, novelty })
//   → { code: 0, data: { cards: [{ dish, matched, reason, relaxed, relaxedNote }], windowRelaxed, notes } }
// TODO: 接入真实后端时，把内部实现替换为 fetch('/api/recommend')，入参与返回结构保持不变。
(function () {
  const delay = (ms) => (window.__WTE_FAST__ ? Promise.resolve() : new Promise((r) => setTimeout(r, ms)));
  const rand = (arr) => arr[Math.floor(Math.random() * arr.length)];

  const FLAVORS = ["辣", "麻", "酸甜", "咸鲜", "清淡", "甜"];
  const BUDGET_MAX = { "10": 10, "10-15": 15, "15-20": 20 };
  const WINDOW = 10;          // 滑窗长度：最近 10 张卡
  const MODE_LIMIT = { 1: 1, 3: 3 }; // 单卡同档口 ≤1；3 卡同档口 ≤3

  // 数据兼容：flavors 可能是数组、单字符串或以 | 分隔的字符串
  function dishFlavors(d) {
    const raw = d.flavors;
    if (!raw) return [];
    if (Array.isArray(raw)) return raw.filter((x) => typeof x === "string" && x);
    if (typeof raw === "string") return raw.split("|").filter(Boolean);
    return [];
  }
  function dishTaste(d) {
    return Array.isArray(d.taste) ? d.taste : d.taste ? [d.taste] : [];
  }

  // —— 档口名匹配 ——
  // 档口名/输入归一：小写，只保留数字、字母、汉字（顺带去掉 · • 与空白）
  const normStall = (s) => String(s || "").toLowerCase().replace(/[^0-9a-z\u4e00-\u9fff]/g, "");

  // 返回 { name, rest } | { ambiguous: [names] } | null
  function matchStall(text) {
    const raw = String(text || "");
    if (!raw.trim()) return null;
    const norm = normStall(raw);
    if (!norm) return null;
    const frags = [];
    const re = /[^，,。、；;！!？?：:\s·•]+/g;
    let m;
    while ((m = re.exec(raw))) frags.push({ t: normStall(m[0]), s: m.index, e: m.index + m[0].length });
    frags.push({ t: norm, s: 0, e: raw.length }); // 整体去掉标点/空白后的串

    const all = (window.DB_REAL && window.DB_REAL.dishes) || (window.DB && window.DB.dishes) || [];
    const names = [...new Set(all.map((d) => d && d.stall).filter(Boolean))];
    const full = [];
    const pre = [];
    for (const sn of names) {
      const nn = normStall(sn);
      if (!nn) continue;
      // 用归一后的字符建正则：西域烤肉饭 / 西域烤肉饭·自选烤盘饭 / 西域烤肉饭 自选烤盘饭 都能命中
      const mm = new RegExp([...nn].join("[·•\\s]*"), "i").exec(raw);
      if (mm) full.push({ name: sn, score: nn.length, s: mm.index, e: mm.index + mm[0].length });
      for (const f of frags) {
        if (f.t.length >= 2 && nn.startsWith(f.t)) pre.push({ name: sn, score: f.t.length, s: f.s, e: f.e });
      }
    }
    const hits = full.concat(pre);
    if (!hits.length) return null;
    const max = Math.max(...hits.map((x) => x.score));
    const topFull = full.filter((x) => x.score === max);
    // 同分时完整名优先于前缀（全局规则：沈大爷/朱家小馆/麻辣烫 都靠这一条消歧）
    const top = topFull.length ? topFull : pre.filter((x) => x.score === max);
    const topNames = [...new Set(top.map((x) => x.name))];
    if (topNames.length > 1) return { ambiguous: topNames };
    const c = top[0];
    return { name: c.name, rest: raw.slice(0, c.s) + raw.slice(c.e) };
  }

  // 意图词库：正向与否定都收齐，“不喜欢肉”“吃不了辣”这类口语不再漏识别
  const VEG_RE = /吃素|素食|不吃肉|不想吃肉|素一点|不喜欢肉|不爱吃肉|不吃荤|吃不了肉|不想碰肉/;
  const MEAT_RE = /想吃肉|无肉不欢|荤一点|大口吃肉|想吃点肉|来点肉/;
  const NO_SPICY_RE = /不想吃辣|不吃辣|忌辣|不能吃辣|别太辣|不要辣|免辣|怕辣|不喜欢辣|不爱吃辣|吃不了辣|受不了辣/;
  const SPICY_RE = /想吃辣|无辣不欢|能吃辣|爱吃辣|辣一点|重口/;
  const NEG_GROUP = "不想|不吃|不喝|不要|别|忌|不喜欢|不爱吃|吃不了|受不了|不能";

  function lastIndexOfRe(s, re) {
    let m, idx = -1;
    const g = new RegExp(re.source, "g");
    while ((m = g.exec(s))) idx = m.index;
    return idx;
  }

  // 自相矛盾的输入不静默丢弃：后写的那句优先（人边想边改，后写通常是新主意），并把裁决讲出来。
  // 正向意图必须在掩码句上检测，否则“不能吃辣”里的子串“能吃辣”会被误判成想吃辣。
  function resolveConflict(posSrc, negSrc, posRe, negRe, posName, negName, type) {
    const pos = lastIndexOfRe(posSrc, posRe);
    const neg = lastIndexOfRe(negSrc, negRe);
    if (pos < 0 || neg < 0) return null;
    const keepPos = pos > neg;
    // 提示里的先后必须跟输入一致：按实际位置决定谁说在前，再说按后一句算。
    const first = keepPos ? negName : posName;
    const last = keepPos ? posName : negName;
    return {
      type,
      keepPos,
      note: `你先说了“${first}”，后面又说“${last}”，这次按后一句算。`,
    };
  }

  // 否定片段掩码：按标点与转折词切分后再掩。
  // 旧实现用贪婪前缀 [^，,。、\s！？]*，无标点长句（「想吃辣但是不想吃辣」）会把前半句一起吞掉，
  // 正向意图检测不到，冲突提示直接失效（体检报告 P1-3）。
  const CLAUSE_DELIM = /[，,。、\s！？]|但是|不过|然而|可是|却又|却|但|又|然后|而且/g;
  const NEG_TEST = new RegExp(`(?:${NEG_GROUP})`);
  function maskNegated(s) {
    let out = "";
    let last = 0;
    CLAUSE_DELIM.lastIndex = 0;
    let m;
    while ((m = CLAUSE_DELIM.exec(s))) {
      const chunk = s.slice(last, m.index);
      out += (NEG_TEST.test(chunk) ? " ".repeat(chunk.length) : chunk) + m[0];
      last = m.index + m[0].length;
    }
    const tail = s.slice(last);
    out += NEG_TEST.test(tail) ? " ".repeat(tail.length) : tail;
    return out;
  }
  function dropNegated(s) {
    let out = "";
    let last = 0;
    CLAUSE_DELIM.lastIndex = 0;
    let m;
    while ((m = CLAUSE_DELIM.exec(s))) {
      const chunk = s.slice(last, m.index);
      if (!NEG_TEST.test(chunk)) out += chunk;
      out += m[0];
      last = m.index + m[0].length;
    }
    const tail = s.slice(last);
    if (!NEG_TEST.test(tail)) out += tail;
    return out;
  }

  // —— 1) 偏好解析：把自然语言拆成结构化条件 ——
  function parsePreferences(text) {
    const sm = matchStall(text);
    const rest = sm && sm.name ? sm.rest : text; // 歧义/未命中：保留原文，不过滤
    // 叠词先归一：肉肉 → 肉，方便意图词表命中
    const s = (rest || "").replace(/(肉|菜|辣|甜|面|汤|粥)\1/g, "$1").toLowerCase();
    const p = {
      maxPrice: null, maxCal: null, maxCalHard: false,
      noSpicy: false, wantSpicy: false, wantVeg: false, wantMeat: false, lightIntent: false, lightStomach: false, snackIntent: false, mustSpicy: false, soupIntent: false,
      preferCat: [], preferTaste: [], preferTag: [], avoid: [], avoidCats: [], avoidFlavors: [],
      keyword: "",
      stall: sm && sm.name ? sm.name : null,
      stallAmbiguous: sm && sm.ambiguous ? sm.ambiguous : null,
      conflicts: [],
    };
    // 预算分两档：说了“便宜/省钱”按 10 元档；写了“10-15 元”取上限，避免只取到 10 变成过严
    const range = s.match(/(\d+(?:\.\d+)?)\s*[-~到至]\s*(\d+(?:\.\d+)?)\s*(?:元|块|rmb|￥|¥)/);
    const budget = s.match(/(\d+(?:\.\d+)?)\s*(?:元|块|rmb|￥|¥)/);
    if (range) p.maxPrice = parseFloat(range[2]);
    else if (budget) p.maxPrice = parseFloat(budget[1]);
    if (/便宜|省钱|预算.{0,4}(紧|少)|生活费不多/.test(s)) p.maxPrice = Math.min(p.maxPrice ?? 10, 10);
    // 减脂/轻食意图：不是“热量低就是轻食”（那样只会推出包子粥），而是优先轻食档口与轻食菜
    if (/减肥|减脂|瘦身|轻食|低卡|低脂|沙拉|卡路里|热量|控卡|轻负担|健身餐/.test(s)) {
      p.lightIntent = true;
      p.maxCal = 700;
    }
    // 数字热量上限：「300 kcal 以内 / 500 千卡以下」。
    // 只认“以内/以下/之内”，避免把“今天吃了 800 kcal”读成预算；
    // 命中后标记为硬上限，后面逐级放宽时不允许把它丢掉。
    {
      const capRe = /(\d{2,4})\s*(?:kcal|千卡|大卡|卡)\s*(?:以内|以下|之内)/g;
      let cap;
      while ((cap = capRe.exec(s))) {
        const n = Number(cap[1]);
        if (!(n >= 150 && n <= 3000)) continue;
        const before = s.slice(Math.max(0, cap.index - 8), cap.index);
        if (/(吃了|已吃|摄入|早餐|午餐|晚餐|早饭|午饭|晚饭)/.test(before)) continue;
        p.maxCal = Math.min(p.maxCal == null ? Infinity : p.maxCal, n);
        p.maxCalHard = true;
      }
    }
    // 否定片段等长掩码：索引与原句对齐，“不能吃辣”掩掉后不再误中“能吃辣”
    const masked = maskNegated(s);

    const mainConflict = resolveConflict(masked, s, MEAT_RE, VEG_RE, "想吃肉", "不吃肉", "荤素");
    if (mainConflict) {
      p.wantMeat = mainConflict.keepPos;
      p.wantVeg = !mainConflict.keepPos;
      p.conflicts.push(mainConflict);
    } else {
      p.wantVeg = VEG_RE.test(s);
      p.wantMeat = MEAT_RE.test(masked);
    }
    const spicyConflict = resolveConflict(masked, s, SPICY_RE, NO_SPICY_RE, "想吃辣", "不吃辣", "辣度");
    if (spicyConflict) {
      p.wantSpicy = spicyConflict.keepPos;
      p.noSpicy = !spicyConflict.keepPos;
      p.conflicts.push(spicyConflict);
    } else {
      p.noSpicy = NO_SPICY_RE.test(s);
      p.wantSpicy = !p.noSpicy && SPICY_RE.test(masked);
    }
    // v2.1 修复：面食意图在“掩掉否定片段”的句子 上检测。原实现在原句检测，
    // “不吃面”里的“面”会被当成“想吃面”，推荐出三张面食。
    if (/面|饺子|米线|米粉|抄手|馄饨|拉面|刀削/.test(masked)) p.preferCat.push("面食");
    // v2.2 通用否定宾语提取：“不吃X / 不要X / 别放X”→ X 进入忌口清单硬排除。
    // 面类词（面/粉/米线…）→ 整个面类制品排除（含跨品类名字兜底，见 hardFilter）；
    // 具体对象（水饺/馄饨/香菜/肥肉…）→ 关键词级排除，符合“今天只想吃别的东西”的语义。
    {
      const NEG_WORD = /^(?:什么|啥|东西|这个|那个|它|太|非常|很|超级|特别|有点)+$/;
      const NOODLE_WORDS = /^(?:面|面食|面条|粉|米线|米粉|河粉|粉丝|挂面|意面|拉面|刀削|刀削面|螺蛳粉|酸辣粉|炒面|拌面)$/;
      const NEG_RE = new RegExp(`(?:${NEG_GROUP})([^，,。、\\s！？]*)`, "g");
      let m;
      while ((m = NEG_RE.exec(s))) {
        let w = (m[1] || "")
          .replace(/^(?:吃|喝|点|放|来|整|搞|太|非常|很|超级|特别|有点)+/, "")
          .replace(/[的了呢吧啊]$/g, "");
        if (!w || NEG_WORD.test(w)) continue;
        if (NOODLE_WORDS.test(w)) {
          if (!p.avoidCats.includes("面食")) p.avoidCats.push("面食");
          continue;
        }
        // “不吃饺子 / 不吃水饺”都要覆盖两种写法：数据里两个词互不包含（“全场饺子9.9”就漏过水饺规则）
        if (w === "饺子" || w === "水饺") { p.avoid.push("饺子", "水饺"); continue; }
        // 肉/荤/辣 由荤素与辣度意图机制负责（支持“后写优先”冲突裁决）
        if (w === "辣") { if (!p.wantSpicy) p.noSpicy = true; }
        // 口味词单独走 avoidFlavors：它比菜名关键词宽（同名的菜不一定同口味），
        // 且要参与“违例口味数最少”的分级放宽，而不是跟普通忌口一起整体丢弃。
        if (FLAVORS.includes(w)) {
          if (!p.avoidFlavors.includes(w)) p.avoidFlavors.push(w);
          continue;
        }
        if (/^(?:肉|荤|肉类)$/.test(w)) continue;
        if (w.length <= 8 && !p.avoid.includes(w)) p.avoid.push(w);
      }
    }
    if (/米饭|盖饭|盖浇饭|拌饭/.test(s)) p.preferCat.push("盖浇饭");
    if (/麻辣烫|冒菜|香锅/.test(s)) p.preferCat.push("麻辣系列");
    if (/炒菜|小炒|家常菜|下饭/.test(s)) p.preferCat.push("家常小炒");

    if (/汤|粥|暖胃/.test(s)) p.preferCat.push("汤粥");
    // 明确点名汤/粥/羹/煲：先只给汤粥类，池子空了才放宽（放宽会写进 relaxedNote）
    p.soupIntent = /汤|粥|羹|煲/.test(s);
    // 正向口味/品类只认「没被否定」的片段：否则“不想吃清淡”会被读成想吃清淡，
    // 顺手设上 maxCal=600；“不想吃甜”还会把甜品饮品拉进偏好池。
    // “想喝”要看宾语：喝汤/粥/羹/煲是汤粥，只有喝奶茶/饮料/甜水才是甜品饮品。
    // 实测「想喝点清淡的汤」被整句映射成甜品饮品 + 甜，推出现磨豆浆。
    const soupDrink = /(?:喝|来)[^，,。、\s！？]{0,6}(?:汤|粥|羹|煲)/.test(masked);
    if (/甜|甜品|下午茶|奶茶|糖水|饮料/.test(masked) || (/想喝|喝点/.test(masked) && !soupDrink)) {
      p.preferCat.push("甜品饮品");
      p.preferTaste.push("甜");
    }
    // 胃口不好/没胃口：想吃清淡、热的、易消化的；重油重辣与油炸烧烤只做软降权
    if (/胃口不好|没胃口|胃口差|胃不舒服|肠胃不舒服|吃不下/.test(s)) {
      p.lightStomach = true;
      if (!p.preferTaste.includes("清淡")) p.preferTaste.push("清淡");
      if (!p.preferCat.includes("汤粥")) p.preferCat.push("汤粥");
    }
    // 明说“垫垫 / 只想喝点 / 早餐 / 小吃”时，单品配餐不算凑数
    p.snackIntent = /垫垫|垫一口|只想喝|喝点东西|早餐|早饭|小吃|零食|随便吃点/.test(s);
    if (/早餐|早上/.test(s)) p.preferCat.push("早餐小吃");
    if (/清淡|养生|健康/.test(masked)) { p.preferTaste.push("清淡"); if (p.maxCal == null) p.maxCal = 600; }
    if (/高蛋白|健身|增肌/.test(s)) p.preferTag.push("高蛋白");
    if (/性价比|实惠|划算/.test(s)) p.preferTag.push("性价比");
    // 菜名关键词：先删含否定的片段（防“不想吃辣”提取出“辣”），再删虚词取核心词匹配菜名。
    // 已经交给硬过滤/软偏好的意图词（肉、素、辣、甜、清淡…）要从 core 里剔除，
    // 否则“想吃肉”会被收窄成菜名带“肉”的 355 道，“吃素”只剩 28 道——都不是用户的本意。
    const core = dropNegated(s)
      .replace(/\d+(?:\.\d+)?\s*(?:元|块|rmb|￥|¥|kcal|千卡|大卡|卡)|预算|减肥|减脂|瘦身|降重/g, "")
      .replace(/想吃肉|想吃点肉|来点肉|无肉不欢|荤一点|大口吃肉|吃素|素食|素一点|无辣不欢|能吃辣|爱吃辣|辣一点|重口|清淡|养生|健康|低卡|低脂|轻食|控卡|轻负担|健身餐|高蛋白|健身|增肌|性价比|实惠|划算|便宜|省钱/g, "")
      .replace(/以内|以下|之内/g, "")
      .replace(/想吃|想喝|喝点|来碗|来份|来个|来点|吃点|给我|替我|帮我|决定|早餐|午餐|晚餐|宵夜|今天|明天|一下|一点|随便|都行|什么|啥|口味/g, "")
      .replace(/[，,。、\s！？]/g, "")
      .replace(/[吃喝]/g, "")
      .replace(/的$/, "");
    // 单字意图词留在 core 里会误当菜名（例如“辣”“面”），统一走偏好层，不再锁关键词
    const GENERIC = /^(?:肉|素|辣|甜|面|面食|饭|汤|粥|菜|早餐|午餐|晚餐|宵夜|清淡|健康|饮料|甜品)$/;
    if (core.length >= 1 && core.length <= 6 && !GENERIC.test(core) && !/^[的了吧呢吗]?$/.test(core)) p.keyword = core;
    return p;
  }

  // —— 2) 画像融合：不冲突维度合并，用户即时输入覆盖画像同名维度 ——
  function buildPreferences(text, profile) {
    const p = parsePreferences(text);
    const prof = profile || {};
    const pf = Array.isArray(prof.flavors) ? prof.flavors.filter((f) => FLAVORS.includes(f)) : [];

    // 文本没写预算时才用画像预算（文本优先）
    if (p.maxPrice == null && prof.budget && BUDGET_MAX[prof.budget] != null) {
      p.maxPrice = BUDGET_MAX[prof.budget];
    }
    // 文本没表达荤素意图时才用画像倾向（软打分，不硬过滤）
    p.mainPref = "any";
    if (!p.wantVeg && !p.wantMeat) {
      if (prof.main === "veg") p.mainPref = "veg";
      if (prof.main === "meat") p.mainPref = "meat";
    }
    // 忌口自由填：按标点/空白拆词，命中菜名、描述或档口名即过滤
    if (typeof prof.avoid === "string") {
      // v2.1：档案忌口与文本忌口合并，避免“文本说了不吃香菜、档案只填了档口”时丢掉一边
      // v2.1.1：避雷框里写“不吃面”要先剥掉“不吃”这类前缀，否则整词去匹配菜名永远不中；
      // 剥完剩下“面/米线/米粉…”这类泛品类词时，直接按面类制品整体排除
      const NOODLE_WORD = /^(?:面|面食|面条|粉|米线|米粉|河粉|粉丝|挂面|意面|拉面|刀削面|刀削|酸辣粉|螺蛳粉)$/;
      const NEG_PREFIX = /^(?:不想吃?|不吃|不喝|不要|别|忌|不喜欢|不爱吃|吃不了|受不了|不能)+/;
      const fromProfile = [];
      for (const tok of prof.avoid.split(/[，,、\s;；]+/)) {
        const t = tok.trim().replace(NEG_PREFIX, "");
        if (!t) continue;
        if (NOODLE_WORD.test(t)) {
          if (!p.avoidCats.includes("面食")) p.avoidCats.push("面食");
          continue;
        }
        // v2.2：与文本路径一致 —— “饺子 / 水饺”双向覆盖；具体对象走关键词
        if (t === "饺子" || t === "水饺") { fromProfile.push("饺子", "水饺"); continue; }
        fromProfile.push(t);
      }
      p.avoid = [...new Set([...p.avoid, ...fromProfile])];
    }
    // 口味多选：画像勾选 + 文本口味合并
    const wanted = new Set(pf);
    p.preferTaste.forEach((t) => { if (t === "清淡" || t === "甜") wanted.add(t); });
    if (p.wantSpicy) wanted.add("辣");
    p.wantFlavors = [...wanted];
    return p;
  }

  const isMeat = (d) => (d.main ? d.main === "荤" : !d.veg);
  const isVeg = (d) => (d.main ? d.main === "素" : !!d.veg);

  // 面类制品判定：除“面食”品类外，名字里带面/粉/饺类字样的菜也算面类制品
  // （数据里 32 道“拌饭/面/粉”“火鸡面套餐”挂在盖浇饭/家常小炒下，纯按品类会漏掉）
  const NOODLE_NAME = /(?:面|粉|米线|饺子|水饺|抄手|馄饨|拉面|刀削|河粉|粉丝|螺蛳粉|挂面|意面)/;
  const isNoodleLike = (d) => d.category === "面食" || NOODLE_NAME.test(d.name || "");

  // 轻食判定：轻食档口全量算轻食；其他档口看菜名（沙拉/鸡胸/健康餐等）
  const LIGHT_NAME = /轻食|沙拉|鸡胸|健康餐|糙米|紫米|藜麦|全麦|低脂|魔芋/;
  const isLightDish = (d) => /轻食/.test(d.stall || "") || LIGHT_NAME.test(d.name || "");

  // 正餐完整性（体检报告 P1-2）：白饭、豆浆、锅巴土豆这类单品/配餐不是一顿饭，
  // 用户没明说“垫垫 / 只想喝点 / 早餐 / 小吃”时默认降权，避免“预算 3 元”给出三碗白饭。
  const SNACK_NAME = /^(?:米饭|白饭|杂粮饭|饭|馒头|花卷|豆浆|油条|白粥|粥|锅巴土豆|狼牙土豆|芝士球|红糖糍粑|土豆片|凉皮|糍粑)$/;
  const isNotMeal = (d) => d.category === "甜品饮品" || SNACK_NAME.test(String(d.name || ""));

  // “想喝汤”只认真正的汤粥：汤圆/汤包/汤面这类带“汤”字但不是汤的要排除，甜品饮品整体排除
  const NOT_SOUP = /汤圆|汤包|汤面|汤粉|汤饭|汤年糕|汤饺/;
  const isSoupDish = (d) => d.category === "汤粥"
    || (d.category !== "甜品饮品" && /汤|粥|羹|煲/.test(String(d.name || "")) && !NOT_SOUP.test(String(d.name || "")));

  // 热量统一取 AI 侧的估算（成分表逐项相加），拿不到才回落到数据里的品类值
  function dishCal(d) {
    if (typeof window !== "undefined" && window.AI && window.AI.calOf) {
      try { return window.AI.calOf(d); } catch (e) { /* 估算失败就用原值 */ }
    }
    return d.cal;
  }

  // 热量可信度：低置信（多轮拆解不一致 / 菜名主料没拆出来 / 只有本地规则估算）不参与任何热量过滤。
  // 报告实测「热卤猪头肉拌豆干」被拆成 213 kcal 送进「220 以内」——这类数字不能当事实用。
  function calTrusted(d) {
    if (typeof window !== "undefined" && window.AI && window.AI.calInfo) {
      try { return window.AI.calInfo(d).conf === "high"; } catch (e) { return true; }
    }
    return true; // Flash：没有 AI 层，卡面就是品类估算值
  }

  // —— 3) 硬过滤层：预算 / 热量 / 忌辣 / 文本荤素 / 忌口 ——
  function hardFilter(p, pool) {
    return pool.filter((d) => {
      if (p.stall && d.stall !== p.stall) return false;
      if (p.maxPrice != null && d.price > p.maxPrice) return false;
      if (p.maxCal != null) {
        const cal = dishCal(d);
        if (cal > p.maxCal) return false;
        // 低置信条目不进热量池：硬上限、「低卡」「清淡」的软上限一视同仁
        if (!calTrusted(d)) return false;
        // 硬上限下热量未知的菜不能被当成 0 kcal 放行
        if (p.maxCalHard && cal <= 0) return false;
      }
      // v2.3.1：辣度不能只看 spicy 字段 —— 库里 73 道菜 flavors 标了辣但 spicy=0
      // （椒麻抄手、藤椒渔粉、椒麻藤椒鸡…），只查 spicy 会让“不能吃辣”漏掉它们。
      if (p.noSpicy && (d.spicy > 0 || dishFlavors(d).includes("辣"))) return false;
      // “两种都看看”的辣度一侧必须是辣菜，否则这一侧就没有对比意义
      if (p.mustSpicy && !(d.spicy > 0 || dishFlavors(d).includes("辣"))) return false;
      // 胃口不好：重油重辣与油炸烧烤先排除，池子空了才放宽（放宽会写进 relaxedNote）
      if (p.lightStomach && (d.spicy > 0 || dishFlavors(d).some((f) => f === "辣" || f === "麻")
        || d.category === "烧烤" || /油炸|炸|烧烤|麻辣|重口|干锅/.test(d.name || ""))) return false;
      // 明确点名汤/粥：只给真正的汤粥（汤圆/汤包/甜品饮品都不算），且这一条不参与放宽
      if (p.soupIntent && !isSoupDish(d)) return false;
      if (p.avoidFlavors && p.avoidFlavors.length
        && dishFlavors(d).some((f) => p.avoidFlavors.includes(f))) return false;
      if (p.wantVeg && !isVeg(d)) return false;
      if (p.wantMeat && !isMeat(d)) return false;
      // 数字热量上限是硬约束：降级“轻食”只做排序加权，不再把非轻食菜一刀切掉
      if (p.lightIntent && !p.maxCalHard && !isLightDish(d)) return false;
      // 面类制品整体排除：品类为面食，或名字带面/粉类字样（覆盖跨品类挂靠的 32 道）
      if (p.avoidCats && p.avoidCats.includes("面食") && isNoodleLike(d)) return false;
      if (p.avoid.length) {
        // v2.1：匹配范围加上档口名 —— 在“避雷”里填“兰州拉面”就能整档排除
        const hay = `${d.name} ${d.desc || ""} ${d.stall || ""} ${dishTaste(d).join("")} ${dishFlavors(d).join("")}`;
        if (p.avoid.some((k) => hay.includes(k))) return false;
      }
      return true;
    });
  }

  // 关键词放宽：全词没有命中时逐字去尾（烤鸭饭→烤鸭）；被排除时保留原词，不在矮子里拔将军
  function relaxKeyword(p, all, base) {
    if (!p.keyword) return;
    const fullHit = all.some((d) => d.name.includes(p.keyword));
    if (fullHit) return;
    let kw = p.keyword;
    while (kw.length > 1 && !base.some((d) => d.name.includes(kw))) kw = kw.slice(0, -1);
    if (base.some((d) => d.name.includes(kw))) p.keyword = kw;
  }

  // 无解时逐级放宽：热量 → 荤素 → 预算 → 忌辣 → 忌口（滑窗约束在选卡时最后放宽）
  function filterWithRelax(p, base, droppedKeys) {
    let pool = hardFilter(p, base);
    const order = [
      ["maxCal", null],
      ["wantMeat", false],
      ["wantVeg", false],
      ["maxPrice", null],
      ["noSpicy", false],
      ["avoid", []],
      ["avoidCats", []],
      ["lightIntent", false],
      ["mustSpicy", false],
      ["lightStomach", false],
      ["soupIntent", false],
    ];
    for (const [key, fallback] of order) {
      if (pool.length) break;
      // 用户明确写的热量上限（“300 kcal 以内”）不允许被放宽
      if (key === "maxCal" && p.maxCalHard) continue;
      // 明确点名汤/粥同样不放宽：宁可少给一张，也不要给一碗桂花米酒
      if (key === "soupIntent") continue;
      const val = p[key];
      if (val == null || val === false || (Array.isArray(val) && !val.length)) continue;
      p[key] = fallback;
      droppedKeys.add(key);
      pool = hardFilter(p, base);
    }
    // 口味避雷是软约束：池子空了才逐级放宽 —— 先允许违反 1 个口味，再 2 个…
    // 旧实现把口味词塞进 avoid 整体丢弃，避开 4-5 个口味时会直接回落到全库随机，
    // 结果违例里 100% 是最常见的“辣”。分级放宽保证“尽量少违例”。
    if (!pool.length && p.avoidFlavors && p.avoidFlavors.length) {
      const avoidFlavors = p.avoidFlavors;
      p.avoidFlavors = [];
      droppedKeys.add("avoidFlavors");
      const full = hardFilter(p, base);
      for (let k = 1; k <= avoidFlavors.length && !pool.length; k++) {
        pool = full.filter((d) => dishFlavors(d).filter((f) => avoidFlavors.includes(f)).length <= k);
      }
      if (!pool.length) pool = full;
    }
    return pool;
  }

  // —— 3.5) 口味槽位（v2.3）——
  // 旧实现是“命中几个口味就加几分”，多选时几乎人人命中，口味形同虚设。
  // 改成每次抽卡先定一个主角口味（槽位），再只在这个口味里抽，多口味时按轮转分配。
  const EXPLORE_WINDOW = 10;   // 最近 10 张卡
  const EXPLORE_MIN = 3;       // 其中至少 3 张换口味
  const STRONG_MAX = 1;        // 强反差（选酸甜推辣）每 10 张最多 1 张
  const FLAVOR_FAMILY = { "辣": "辛辣", "麻": "辛辣", "酸甜": "甜酸", "甜": "甜酸", "咸鲜": "咸淡", "清淡": "咸淡" };

  function recentStats(history) {
    const recent = (history || []).filter((x) => x && x.f).slice(-EXPLORE_WINDOW);
    const lastSeen = {};
    recent.forEach((x, i) => { lastSeen[x.f] = i; });
    return {
      recent,
      lastSeen,
      explores: recent.filter((x) => x.e).length,
      strongs: recent.filter((x) => x.s).length,
    };
  }

  function pickByInverseFrequency(list, stats) {
    const ws = list.map((f) => 1 + (EXPLORE_WINDOW - (stats.lastSeen[f] ?? -1)));
    let r = Math.random() * ws.reduce((a, b) => a + b, 0);
    for (let i = 0; i < list.length; i++) { r -= ws[i]; if (r < 0) return list[i]; }
    return list[list.length - 1];
  }

  // 探索目标：优先同味系（酸甜↔甜、辣↔麻、咸鲜↔清淡），偶尔来一次强反差
  function pickExploreFlavor(p, stats, dishPool) {
    // 该口味在当前池子里有没有「纯净菜」：含它、且不含任何已选口味。
    // “麻”在库里 0 道单口味菜（永远和辣或酸甜绑定），已选辣时选它探索
    // 必然退化成假探索卡，还会白占一半探索配额（实测探索率被拖到 18%）。
    const hasPure = (f) => !dishPool || dishPool.some((d) => {
      const fl = dishFlavors(d);
      return fl.includes(f) && !fl.some((x) => p.wantFlavors.includes(x));
    });
    let pool = FLAVORS.filter((f) => !p.wantFlavors.includes(f));
    if (p.noSpicy) pool = pool.filter((f) => f !== "辣" && f !== "麻");
    if (p.avoidFlavors && p.avoidFlavors.length) pool = pool.filter((f) => !p.avoidFlavors.includes(f));
    pool = pool.filter(hasPure);
    if (!pool.length) return null;
    const mild = pool.filter((f) => p.wantFlavors.some((w) => FLAVOR_FAMILY[w] === FLAVOR_FAMILY[f]));
    const strong = pool.filter((f) => !mild.includes(f));
    // 味系被整组勾走时（辣+麻 / 酸甜+甜 / 咸鲜+清淡）mild 必然为空，
    // 此时跨味系是唯一出路，不能再被强反差配额卡住 —— 否则这几组组合
    // 实测 20 次只有 2 次探索，用户等满 10 张也等不到“换个口味”。
    // 这种“唯一选项”不算刻意强反差，因此不置 strong，避免挤占 1/10 的反差配额。
    if (!mild.length) {
      return strong.length ? { flavor: pickByInverseFrequency(strong, stats), strong: false } : null;
    }
    const allowStrong = strong.length > 0 && stats.strongs < STRONG_MAX;
    if (allowStrong && Math.random() < 0.34) {
      return { flavor: pickByInverseFrequency(strong, stats), strong: true };
    }
    return { flavor: pickByInverseFrequency(mild, stats), strong: false };
  }

  // 欠账制：最近 10 张里换口味不足 3 张就该补。
  // pending 是本次请求已发出的卡 —— 必须把它们先追加进窗口再算，
  // 否则三卡模式会按“旧窗口”连判三次，出现 10 张里只有 2 张探索的漏网。
  function wantExplore(stats, pending) {
    const win = stats.recent.concat(pending).slice(-EXPLORE_WINDOW);
    const now = win.filter((x) => x && x.e).length;
    if (win.length < EXPLORE_WINDOW) {
      // 窗口未满：按欠账比例撒点，避免开局连着三张都在换口味
      if (now >= EXPLORE_MIN) return false;
      return Math.random() < (EXPLORE_MIN - now) / (EXPLORE_WINDOW - win.length);
    }
    // 窗口已满：预演“这张不换”之后，最近 10 张还剩几次换口味；掉到 3 以下就现在补
    const after = win.concat([{ e: 0 }]).slice(-EXPLORE_WINDOW).filter((x) => x && x.e).length;
    return after < EXPLORE_MIN;
  }

  function orderFlavors(p, stats) {
    const base = (p.wantFlavors || []).filter((f) => FLAVORS.includes(f));
    // 最近没上过场的排前面，多轮下来各口味出场次数趋于均衡
    return base.slice().sort((a, b) => (stats.lastSeen[a] ?? -1) - (stats.lastSeen[b] ?? -1));
  }

  // —— 4) 软打分：口味 / 荤素倾向 / 分类 / 关键词 / 人气归一 / 正反馈 ——
  function scoreDish(d, p, ctx) {
    let sc = Math.random() * 1.2;
    const fl = dishFlavors(d);
    // v2.3：口味按“本张卡的主角口味”给分，而不是命中个数线性累加。
    // 命中主角 +12；命中其他已选口味只算配角 +2；明确是别的口味则降权。
    if (ctx.slot) {
      if (fl.includes(ctx.slot.flavor)) sc += 12;
      else if (fl.length) sc -= ctx.slot.explore ? 4 : 6;
      if (!ctx.slot.explore) {
        p.wantFlavors.forEach((f) => {
          if (f !== ctx.slot.flavor && fl.includes(f)) sc += 2;
        });
      }
    }
    if (p.wantSpicy && (d.spicy >= 2 || fl.includes("辣"))) sc += 12;
    if (p.mainPref === "veg" && isVeg(d)) sc += 7;
    if (p.mainPref === "meat" && isMeat(d)) sc += 7;
    if (p.preferCat.includes(d.category)) sc += 14;
    if (p.preferTag.some((t) => dishTaste(d).includes(t) || (d.tags || []).includes(t))) sc += 8;
    if (p.keyword && d.name.includes(p.keyword)) sc += 16;
    // 人气归一：档口人气菜占比 ×2（公社 37/112 → +0.66，不再是固定 +2）
    // 封顶 +1：新数据里出现整份菜单都在“热销”分组的档口（hotRate=1），会凭白拿满加成而垄断
    const meta = ctx.meta[d.stall];
    if (meta) sc += Math.min(1, 2 * (meta.hotRate || 0));
    // 正反馈：档口 +3 / 口味 +1 / 品类 +0.6，单维度累计封顶 +4
    const fb = ctx.feedback || {};
    if (d.stall && fb.stalls && fb.stalls[d.stall]) sc += Math.min(4, fb.stalls[d.stall] * 3);
    if (fb.flavors) {
      let sum = 0;
      fl.forEach((f) => { if (fb.flavors[f]) sum += fb.flavors[f]; });
      sc += Math.min(4, sum);
    }
    if (fb.categories && fb.categories[d.category]) sc += Math.min(4, fb.categories[d.category] * 0.6);
    // 糖水/甜品饮品不当正餐推：用户没表达甜品意图时降权。
    // 数字热量硬上限下加重惩罚：极低上限时优先把有限的名额留给正餐，甜品只在没有正餐可满足时出现。
    const wantDessert = p.preferCat.includes("甜品饮品") || p.wantFlavors.includes("甜");
    if (d.category === "甜品饮品" && !wantDessert) sc -= p.maxCalHard ? 40 : 8;
    // 单品/配餐不是一顿正餐：没明说“垫垫/早餐/小吃”时降权
    if (!p.snackIntent && isNotMeal(d)) sc -= 14;
    // 轻食意图：轻食档口/轻食菜强加权；包子粥等低卡早餐不再冒充轻食
    if (p.lightIntent) {
      if (isLightDish(d)) sc += 30;
      else if (d.category === "早餐小吃" || d.category === "汤粥") sc -= 14;
      else if (/包|粥|馒头|花卷|油条|豆浆|煎饼/.test(d.name)) sc -= 8;
    }
    // 胃口不好：汤粥/清淡加权，重油重辣与油炸烧烤降权（软约束，不做硬过滤）
    if (p.lightStomach) {
      if (d.category === "汤粥" || dishFlavors(d).includes("清淡")) sc += 10;
      const heavy = d.spicy > 0 || dishFlavors(d).some((f) => f === "辣" || f === "麻")
        || d.category === "烧烤" || /油炸|炸|烧烤|麻辣|重口|干锅/.test(d.name || "");
      if (heavy) sc -= 12;
    }
    // 空偏好（什么都没说）：别一上来就推 1000 kcal 的套餐，优先 450–850 kcal 的正餐
    if (ctx.noIntent) {
      const cal = dishCal(d);
      if (cal > 900) sc -= 6;
      else if (cal >= 450 && cal <= 850) sc += 4;
    }
    // “试试新的！”：没点过“就这个”的档口优先，近期出现过的档口降权
    if (ctx.novelty) {
      const clicked = (fb.clickedStalls || []);
      if (d.stall && !clicked.includes(d.stall)) sc += 20;
      if (ctx.recentStalls.includes(d.stall)) sc -= 10;
    }
    return sc;
  }

  // 全池 softmax 抽样：不截 top5。截断会让“档口加成”变成最大值的优势
  // （菜多的档口 max(随机分+加成) 几乎必然排第一，公社 10 次 7 次就是这么来的）。
  // v2.1：改为「档口分层」两段抽样 —— 先按档口抽一份，再在档口内按分数抽菜。
  // 原来按菜等权，外公家米线一家 212 道菜 = 全库 18.5%，几乎每几轮就中一次；
  // 面食档口菜品普遍多，也导致面食占比被放大。分层后每个档口只算一份。
  // 另外按品类规模轻降权（1/√菜品数），避免 534 道菜的面食一家独大。
  function weightedPick(pool, p, ctx) {
    // 点名了菜品（关键词命中候选池）时只在命中菜里抽签，意图优先
    let cand = pool;
    // 口味槽位：本张卡只在“主角口味”的菜里抽；该口味当前池子为空时才退回全池
    if (ctx.slot) {
      let flavored = cand.filter((d) => dishFlavors(d).includes(ctx.slot.flavor));
      // 换口味必须换干净：同时带已选口味的菜（“辣+麻”之于已选辣）不算探索，
      // 否则探索槽选了麻、推出来还是麻辣菜，用户根本感知不到换了口味。
      // 实测不排它时探索纯度只有 64%，单口味“辣”更是只有 2/6。
      if (ctx.slot.explore) {
        const pure = flavored.filter((d) => !dishFlavors(d).some((f) => p.wantFlavors.includes(f)));
        if (pure.length) flavored = pure;
      }
      if (flavored.length) cand = flavored;
    }
    if (p.keyword) {
      const hits = cand.filter((d) => d.name.includes(p.keyword));
      if (hits.length) cand = hits;
    }
    const T = 1.5;
    const scored = cand.map((d) => ({ d, sc: scoreDish(d, p, ctx) }));
    const top = Math.max(...scored.map((x) => x.sc));

    // 第一段：按档口聚合，每个档口以“档内最高分”为代表，再乘品类规模系数
    const byStall = new Map();
    for (const x of scored) {
      const key = x.d.stall || "";
      if (!byStall.has(key)) byStall.set(key, []);
      byStall.get(key).push(x);
    }
    const catCount = (ctx.stats && ctx.stats.cat) || {};
    const groups = [...byStall.values()].map((g) => {
      const gTop = Math.max(...g.map((x) => x.sc));
      // 品类规模系数按档口主品类算，不能用 g[0]（第一个菜的品类是数据顺序，不具代表性）
      const catHits = {};
      g.forEach((x) => { catHits[x.d.category] = (catHits[x.d.category] || 0) + 1; });
      const mainCat = Object.keys(catHits).sort((a, b) => catHits[b] - catHits[a])[0];
      const catW = 1 / Math.sqrt(catCount[mainCat] || 1);
      return { g, gTop, w: Math.exp((gTop - top) / T) * catW };
    });
    let r = Math.random() * groups.reduce((a, x) => a + x.w, 0);
    let chosen = groups[groups.length - 1];
    for (const x of groups) { r -= x.w; if (r < 0) { chosen = x; break; } }

    // 第二段：选中的档口内再按分数抽
    const g = chosen.g;
    const ws = g.map((x) => Math.exp((x.sc - chosen.gTop) / T));
    let r2 = Math.random() * ws.reduce((a, b) => a + b, 0);
    for (let i = 0; i < g.length; i++) { r2 -= ws[i]; if (r2 < 0) return g[i].d; }
    return g[g.length - 1].d;
  }

  // —— 5) 命中说明 + 推荐理由 ——
  const OPENERS = ["今天试个新档口。", "这顿换个档口试试。", "按今天的条件，这道最合适。"];

  function buildMatched(d, p, dropped, slot) {
    const m = [];
    if (p.maxPrice != null && !dropped.has("maxPrice")) m.push(`预算 ${p.maxPrice} 元内`);
    if (p.maxCal != null && !dropped.has("maxCal") && calTrusted(d)) m.push(`热量仅 ${dishCal(d)} kcal`);
    if (p.noSpicy && !dropped.has("noSpicy")) m.push("完全不辣");
    if (p.wantVeg && !dropped.has("wantVeg")) m.push("素食友好");
    if (p.wantMeat && !dropped.has("wantMeat") && isMeat(d)) m.push("有肉，解馋过瘾");
    if (p.mainPref === "veg" && isVeg(d)) m.push("偏素，吃着清爽");
    if (p.mainPref === "meat" && isMeat(d)) m.push("有肉，跟着直觉走");
    if (p.wantSpicy && (d.spicy >= 2 || dishFlavors(d).includes("辣"))) m.push("够辣够味");
    if (p.preferCat.includes(d.category)) m.push(`正是你想吃的${d.category}`);
    if (p.keyword && d.name.includes(p.keyword)) m.push(`名字里就有“${p.keyword}”`);
    const fhits = p.wantFlavors.filter((f) => dishFlavors(d).includes(f));
    if (slot && slot.explore) {
      m.push(`换个口味：${slot.flavor}`);
    } else if (fhits.length) {
      m.push(`口味${fhits.join("、")}，很对你的胃口`);
    }
    const tg = p.preferTag.filter((t) => dishTaste(d).includes(t) || (d.tags || []).includes(t));
    if (tg.length) m.push(`主打“${tg.join("、")}”`);
    if (p.lightIntent && isLightDish(d)) m.push("轻食档口，减脂友好");
    if (p.lightStomach && (d.category === "汤粥" || dishFlavors(d).includes("清淡"))) m.push("清淡好消化");
    return m;
  }
  // 收尾只写能在界面上核对的事实：预算差多少、档口在最近 10 张卡里出现几次、辣度标记。
  // 体检报告 P1-4：冷启动时“最近 10 张卡”对用户不存在，改给档口层面能核对的事实；
  // “换一个”要说清和上一张差在哪；周菜单的理由要服务“排菜”。
  function buildFact(d, p, ctx) {
    const facts = [];
    if (p.maxPrice != null && d.price < p.maxPrice) {
      const gap = Math.round((p.maxPrice - d.price) * 10) / 10;
      facts.push(`比预算上限低 ${gap} 元`);
    }
    const recent = (ctx && ctx.recentStalls) || [];
    if (recent.length) {
      const seen = (recentWindow(recent)[d.stall] || 0);
      facts.push(seen === 0 ? "最近 10 张卡里没出现过这个档口" : `最近 10 张卡里这个档口出现过 ${seen} 次`);
    } else {
      const meta = ctx && ctx.meta && ctx.meta[d.stall];
      if (meta && meta.dishCount) {
        facts.push(meta.hotCount
          ? `这个档口 ${meta.dishCount} 道菜里有 ${meta.hotCount} 道被标为人气`
          : `这个档口一共 ${meta.dishCount} 道菜`);
      }
    }
    if (p.noSpicy) facts.push(`辣度标记为 ${d.spicy || 0}`);
    return facts.length ? facts[0] + "。" : "";
  }
  // “换一个”：和上一张比差在哪（换档口 / 换口味 / 热量差）
  function buildDiff(d, prev) {
    if (!prev || prev.id === d.id) return "";
    const bits = [];
    if (prev.stall !== d.stall) bits.push("换了档口");
    const pf = dishFlavors(prev).join("、");
    const df = dishFlavors(d).join("、");
    if (pf !== df) bits.push(`口味从${pf || "未标"}换成${df || "未标"}`);
    const dc = dishCal(d) - dishCal(prev);
    if (Math.abs(dc) >= 30) bits.push(dc < 0 ? `热量少 ${Math.abs(dc)} kcal` : `热量多 ${dc} kcal`);
    return bits.length ? `和上一张比：${bits.join("，")}。` : "";
  }
  // 周菜单：理由服务“排菜”，不再重复“最近 10 张卡”
  function buildMenuFact(d, ctx) {
    const mc = ctx && ctx.menuCtx;
    if (!mc) return "";
    const bits = [];
    if (mc.prevStall && mc.prevStall !== d.stall) bits.push(`和${mc.prevDay}不是同一个档口`);
    const pf = mc.prevFlavors || [];
    const df = dishFlavors(d);
    if (pf.length && df.length && !df.some((f) => pf.includes(f))) bits.push(`口味和${mc.prevDay}错开`);
    if (!bits.length) bits.push(`${mc.day}这天换个档口`);
    return bits.join("，") + "。";
  }
  // desc 里的旧热量一律剥离：它是采集期按品类填的默认值（1185/2379 条与成分表计算值差 >20%），
  // 带进理由就会和卡面同屏打架。带“约”的连“约”一起删；裸“卡”只在前面有“约”时才当单位，
  // 避免误伤“刷卡”这类词。
  const DESC_CAL_RE = /[，,]?\s*(?:约\s*\d+\s*(?:kcal|千卡|大卡|卡)|\d+\s*(?:kcal|千卡|大卡))/gi;
  function stripDescCal(desc) {
    return String(desc || "")
      .replace(DESC_CAL_RE, "")
      .replace(/[，,]{2,}/g, "，")
      .replace(/^[，,\s]+/, "");
  }
  function buildReason(d, m, p, ctx) {
    const stallNote = p && p.stall ? `按你选的「${p.stall}」档口推荐。` : "";
    const head = m.length ? m.slice(0, 3).join("，") + "。" : stallNote ? "" : rand(OPENERS);
    // 单一真源：卡面与理由里的热量都只来自成分表计算值（dishCal），理由里不再出现第二个数字
    let desc = stripDescCal(d.desc).replace(/[，,。；;、\s]*$/, "");
    // “XX系列”之选 / 另有：… / 菜单补录 都是后台分组与来源标记，不是菜品描述，不进推荐理由
    const isLabel = !desc || /^[“"][^”"]*[”"]\s*之选/.test(desc) || /另有：/.test(desc) || /^菜单补录/.test(desc);
    const tail = buildMenuFact(d, ctx) || buildFact(d, p || {}, ctx);
    return stallNote + head + (isLabel ? "" : desc + "。") + tail + buildDiff(d, ctx && ctx.prev);
  }

  function recentWindow(recentStalls) {
    const counts = {};
    (recentStalls || []).slice(-WINDOW).forEach((s) => { if (s) counts[s] = (counts[s] || 0) + 1; });
    return counts;
  }

  // —— 6) 对外接口：一次返回 1 张或 3 张卡（3 张强制不同档口，并遵守 10 次滑窗）——
  async function recommend({ text = "", profile = null, feedback = null, excludeIds = [], recentStalls = [], flavorHistory = [], mode = 1, novelty = false, override = null, prev = null, menuCtx = null } = {}) {
    await delay(650); // 模拟网络延迟，保证 loading 态可见
    // TODO: replace with fetch('/api/recommend', { method: "POST", ... })
    const all = ((window.DB_REAL && window.DB_REAL.dishes) || window.DB.dishes);
    const meta = (window.DB_REAL && window.DB_REAL.stallMeta) || {};
    // v2.1：全库规模统计，供品类降权使用（按全库而非筛选后的池子，保证基准稳定）
    const stats = { cat: {}, stall: {} };
    all.forEach((d) => {
      stats.cat[d.category] = (stats.cat[d.category] || 0) + 1;
      stats.stall[d.stall] = (stats.stall[d.stall] || 0) + 1;
    });
    const cardCount = mode === 3 ? 3 : 1;
    const limit = MODE_LIMIT[cardCount] || 1;
    const prefs = buildPreferences(text, profile);
    // 什么都没说（没文本、档案也空）时，别一上来就推 1000 kcal 的套餐
    const noIntent = !String(text || "").trim() && !(profile && (
      (profile.flavors && profile.flavors.length)
      || (profile.main && profile.main !== "any")
      || (profile.budget && profile.budget !== "any")
      || profile.avoid
    ));
    // “两种都看看”：按指定荤素/辣度倾向各推一张，不受冲突裁决影响
    if (override) {
      if (override.main === "veg") { prefs.wantVeg = true; prefs.wantMeat = false; }
      if (override.main === "meat") { prefs.wantMeat = true; prefs.wantVeg = false; }
      if (override.spicy === "no") {
        prefs.noSpicy = true; prefs.wantSpicy = false; prefs.mustSpicy = false;
        prefs.wantFlavors = (prefs.wantFlavors || []).filter((f) => f !== "辣" && f !== "麻");
      }
      if (override.spicy === "yes") {
        prefs.wantSpicy = true; prefs.noSpicy = false; prefs.mustSpicy = true;
        // 文本里的“不吃辣”会把「辣」塞进 avoidFlavors 硬过滤，和 mustSpicy 互相抵消，池子直接空掉
        prefs.avoidFlavors = (prefs.avoidFlavors || []).filter((f) => f !== "辣" && f !== "麻");
        prefs.wantFlavors = [...new Set([...(prefs.wantFlavors || []), "辣"])];
      }
      prefs.conflicts = [];
    }

    const base = all.filter((d) => !excludeIds.includes(d.id));
    relaxKeyword(prefs, all, base);
    const flavorStats = recentStats(flavorHistory);
    const flavorOrder = orderFlavors(prefs, flavorStats);
    const pendingSlots = [];
    let usedExplore = 0;

    const droppedKeys = new Set();
    const usedStalls = new Set();
    const pickedIds = new Set();
    const windowCounts = recentWindow(recentStalls);
    const cards = [];
    let windowRelaxed = false;

    for (let i = 0; i < cardCount; i++) {
      // 显式选档口：只在本档口里选，并排除已出菜品（允许同档口多张卡）；否则维持「不同档口」
      const candBase = prefs.stall
        ? base.filter((d) => d.stall === prefs.stall && !pickedIds.has(d.id))
        : base.filter((d) => !usedStalls.has(d.stall));
      let pool = filterWithRelax(prefs, candBase, droppedKeys);
      // 硬热量上限下宁可少给卡，也不要绕过上限从全库兜底；点名汤粥时同理
      if (!pool.length && !prefs.maxCalHard && !prefs.soupIntent) pool = candBase.slice();
      // 滑窗约束：单卡最近 10 次同档口 ≤1；3 卡模式 ≤3（显式选档口时跳过限频）
      const winPool = prefs.stall ? pool : pool.filter((d) => (windowCounts[d.stall] || 0) < limit);
      let finalPool = winPool;
      if (!finalPool.length) { finalPool = pool; windowRelaxed = true; }
      if (!finalPool.length) break;

      // 本张卡的主角口味：已选口味轮转；欠账时为探索位（每次请求最多一张）
      let slot = null;
      if (flavorOrder.length) {
        slot = { flavor: flavorOrder[i % flavorOrder.length], explore: false, strong: false };
        // 冷启动首卡不探索（体检报告 P1-5）：用户刚设完档案，最想验证“它记得我”，
        // 首卡就“换个口味·清淡”会被理解成没生效。探索位留给后续卡与“换一个”。
        const coldFirst = i === 0 && prefs.wantFlavors.length > 0 && !(flavorHistory || []).length;
        if (!coldFirst && usedExplore < 1 && wantExplore(flavorStats, pendingSlots)) {
          const ex = pickExploreFlavor(prefs, flavorStats, finalPool);
          // 目标口味在池子里至少要有一道「纯净菜」（不含任何已选口味），
          // 否则宁可这次不探索，也不要推一张“换了口味却还是辣”的假探索卡。
          if (ex && finalPool.some((d) => {
            const fl = dishFlavors(d);
            return fl.includes(ex.flavor) && !fl.some((f) => prefs.wantFlavors.includes(f));
          })) {
            slot = { flavor: ex.flavor, explore: true, strong: ex.strong };
            usedExplore++;
          }
        }
      }

      const dish = weightedPick(finalPool, prefs, { meta, feedback, novelty, recentStalls, stats, slot, noIntent });
      if (!dish) break;
      pendingSlots.push(slot ? { f: slot.flavor, e: slot.explore ? 1 : 0, s: slot.strong ? 1 : 0 } : { f: null });
      pickedIds.add(dish.id);
      if (!prefs.stall) {
        usedStalls.add(dish.stall);
        windowCounts[dish.stall] = (windowCounts[dish.stall] || 0) + 1;
      }

      const matched = buildMatched(dish, prefs, droppedKeys, slot);
      const notMeal = !prefs.snackIntent && isNotMeal(dish);
      const relaxed = droppedKeys.size > 0 || windowRelaxed || notMeal;
      const labels = { maxCal: "低卡", maxPrice: "预算", wantVeg: "素食", wantMeat: "荤菜", noSpicy: "忌辣", avoid: "忌口", avoidCats: "不吃面食", avoidFlavors: "口味避雷", lightIntent: "轻食", mustSpicy: "辣度", lightStomach: "清淡", soupIntent: "汤粥" };
      let relaxedNote = "";
      if (droppedKeys.size) {
        relaxedNote = `完全匹配的菜有点难找，放宽了${[...droppedKeys].map((k) => labels[k] || k).join("、")}要求，这碗最接近～`;
      } else if (windowRelaxed) {
        relaxedNote = "最近这几种档口推荐得有点频繁，这次稍微放宽了档口重复限制～";
      } else if (notMeal) {
        relaxedNote = "这个条件下只找到单品/配餐，不够一顿正餐；可以说“随便垫垫”或把预算放宽一点～";
      }
      cards.push({
        dish,
        matched,
        reason: buildReason(dish, matched, prefs, { recentStalls, meta, prev, menuCtx }),
        relaxed,
        relaxedNote,
        slot,
        ...(override ? { label: override.main === "veg" ? "按“不吃肉”挑的" : override.main === "meat" ? "按“想吃肉”挑的" : override.spicy === "no" ? "按“不吃辣”挑的" : "按“想吃辣”挑的" } : {}),
        ...(slot && slot.explore ? { label: `换个口味·${slot.flavor}` } : {}),
      });
    }

    if (!cards.length && !prefs.maxCalHard) {
      // 极端兜底：全库随机一张，保证页面不空（硬热量上限时不用，避免超预算）；
      // 显式选档口时优先本档口，点名汤粥时优先从汤粥里兜底
      const stallPool = prefs.stall ? all.filter((d) => d.stall === prefs.stall) : [];
      const soupPool = prefs.soupIntent ? all.filter(isSoupDish) : [];
      const dish = stallPool.length ? rand(stallPool) : soupPool.length ? rand(soupPool) : rand(all);
      cards.push({
        dish,
        matched: [],
        reason: buildReason(dish, [], prefs, { recentStalls, meta, prev, menuCtx }),
        relaxed: true,
        relaxedNote: "条件有点苛刻，这次先给你一张随机卡～",
      });
    }

    const shortfall = prefs.maxCalHard && cards.length < cardCount
      ? { maxCal: prefs.maxCal, got: cards.length, want: cardCount }
      : null;
    return { code: 0, data: { cards, windowRelaxed, conflicts: prefs.conflicts || [], shortfall } };
  }

  // 兼容旧调用（单卡）
  async function recommendDish(preferences = "", opts = {}) {
    const res = await recommend({ text: preferences, excludeIds: opts.excludeIds || [], mode: 1 });
    const card = res.data.cards[0];
    return { code: 0, data: { ...card, relaxed: card.relaxed } };
  }

  // 输入框实时预检：只做解析，不抽卡，供 UI 提前提示条件冲突
  function inspect(text, profile) {
    const p = buildPreferences(text, profile);
    const stall = p.stall ? { name: p.stall } : p.stallAmbiguous ? { ambiguous: p.stallAmbiguous } : null;
    return { conflicts: p.conflicts || [], stall };
  }

  window.API = { recommend, recommendDish, inspect };
})();
