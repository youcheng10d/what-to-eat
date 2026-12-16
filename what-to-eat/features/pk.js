// pk.js — 淘汰赛 / 守擂：谁是天选之菜
// 只依赖 window.CHIMA_APP，不改 app.js / index.html 的任何结构。
(() => {
  "use strict";

  const APP = window.CHIMA_APP;
  if (!APP) return;

  const SIZES = [3, 5, 7]; // 支持的赛制人数
  const REASON_MAX = 44; // 推荐理由截断长度

  let entry = null; // openModal 返回的 entry
  let ui = null; // { mode, size, game, king }
  let runId = 0; // 异步抽签的令牌，关掉弹窗就作废
  let loading = false;
  let used = new Set(); // 本次会话已上台的菜，避免重复

  // —— 小工具 ——
  const esc = (s) => APP.esc(s == null ? "" : s);

  function calOf(dish) {
    try {
      if (window.AI && typeof window.AI.calOf === "function") return window.AI.calOf(dish);
    } catch (e) {
      /* 成分表缺项时回落到数据里的品类值 */
    }
    return Number(dish && dish.cal) || 0;
  }

  function truncate(text, max) {
    const t = String(text || "").replace(/\s+/g, " ").trim();
    return t.length > max ? t.slice(0, max) + "…" : t;
  }

  function shuffle(list) {
    const arr = list.slice();
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const t = arr[i];
      arr[i] = arr[j];
      arr[j] = t;
    }
    return arr;
  }

  function allDishes() {
    const db = APP.data() || {};
    const list = (db.dishes && db.dishes.length ? db.dishes : (window.DB && window.DB.dishes)) || [];
    return list.filter((d) => d && d.id != null && d.name);
  }

  function dishIndex() {
    const map = {};
    allDishes().forEach((d) => { map[String(d.id)] = d; });
    return map;
  }

  // 硬性排除：今天吃过 + 当前推荐卡 + 指定 id，全部按字符串 id 去重
  function bannedIds(extra) {
    const set = new Set();
    const ctx = APP.context() || {};
    (ctx.excludeIds || []).forEach((id) => { if (id != null) set.add(String(id)); });
    (APP.cards() || []).forEach((c) => {
      if (c && c.dish && c.dish.id != null) set.add(String(c.dish.id));
    });
    (extra || []).forEach((id) => { if (id != null) set.add(String(id)); });
    return set;
  }

  function reasonOf(dish) {
    const raw = String((dish && dish.desc) || "").replace(/\s+/g, " ").trim();
    // 「菜单补录，约 700 kcal」这类是后台来源标记，不是菜品描述：卡面已经单独算了热量，
    // 照抄会跟上面的数字（成分表结果）对不上，直接跳过。
    const isLabel = !raw || /^菜单补录/.test(raw) || /另有：/.test(raw) || /^[“"][^”"]*[”"]\s*之选/.test(raw);
    if (!isLabel) return truncate(raw.replace(/[，,]?\s*约\s*\d+\s*kcal/, ""), REASON_MAX);
    const taste = Array.isArray(dish.taste) ? dish.taste[0] : dish.taste;
    const tag = Array.isArray(dish.tags) ? dish.tags[0] : dish.tags;
    const bits = [dish.category, taste, tag].filter(Boolean);
    return bits.length ? bits.join(" · ") : "全库随机抽到的一签。";
  }

  function toEntrant(dish, reason) {
    const extra = String(reason || "").trim();
    return { dish, reason: truncate(extra || reasonOf(dish), REASON_MAX) };
  }

  // 从全库随机抽 n 道，排除今天吃过 / 当前卡 / 已上台过的菜
  function draw(n, extraAvoid) {
    const pool = allDishes();
    const avoid = bannedIds(extraAvoid);
    used.forEach((id) => avoid.add(id));
    let avail = pool.filter((d) => !avoid.has(String(d.id)));
    if (avail.length < n) {
      // 本次会话抽过的菜用光了：只保留硬性排除重抽
      const hard = bannedIds(extraAvoid);
      avail = pool.filter((d) => !hard.has(String(d.id)));
      used = new Set();
    }
    const picked = shuffle(avail).slice(0, n).map((d) => toEntrant(d));
    picked.forEach((e) => used.add(String(e.dish.id)));
    return picked;
  }

  // 抽不够时用推荐接口补，仍不够就返回现有数量（由调用方提示）
  async function fillEntrants(n, extraAvoid, seed) {
    const list = (seed || []).slice();
    if (list.length < n) {
      draw(n - list.length, (extraAvoid || []).concat(list.map((e) => String(e.dish.id))))
        .forEach((e) => list.push(e));
    }
    if (list.length >= n) return list;
    try {
      const hard = Array.from(bannedIds(extraAvoid))
        .concat(list.map((e) => String(e.dish.id)))
        .map((id) => (/^\d+$/.test(id) ? Number(id) : id));
      const res = await APP.recommend(Object.assign({}, APP.context(), { excludeIds: hard, mode: 3 }));
      const index = dishIndex();
      const seen = new Set(list.map((e) => String(e.dish.id)));
      ((res && res.data && res.data.cards) || []).forEach((c) => {
        if (!c || !c.dish || c.dish.id == null || list.length >= n) return;
        const id = String(c.dish.id);
        if (seen.has(id)) return;
        seen.add(id);
        list.push(toEntrant(index[id] || c.dish, c.reason));
      });
    } catch (e) {
      /* 推荐接口失败就用手上已有的菜，不阻塞对局 */
    }
    return list;
  }

  function poolCount() {
    const banned = bannedIds(null);
    return allDishes().filter((d) => !banned.has(String(d.id))).length;
  }

  // —— 轮空淘汰树：每轮 floor(n/2) 场，奇数人数余一位轮空 ——
  // 3 人：1 场 + 1 轮空 → 决赛；5 人：2 场 + 1 轮空 → 半决赛 → 决赛；
  // 7 人：3 场 + 1 轮空 → 半决赛 2 场 → 决赛。
  function roundPlan(n) {
    const counts = [n];
    while (counts[counts.length - 1] > 1) counts.push(Math.ceil(counts[counts.length - 1] / 2));
    const plan = [];
    for (let i = 0; i < counts.length - 1; i++) {
      const left = counts.length - 1 - i;
      plan.push({
        size: counts[i],
        matches: Math.floor(counts[i] / 2),
        bye: counts[i] % 2,
        name: left === 1 ? "决赛" : left === 2 ? "半决赛" : "首轮",
      });
    }
    return plan;
  }

  function buildRound(g, participants) {
    const spec = g.plan[g.r];
    const list = participants.slice();
    let carry = null;
    if (spec.bye && list.length % 2 === 1) carry = list.pop(); // 轮空者排最后
    const slots = [];
    for (let i = 0; i + 1 < list.length; i += 2) slots.push([list[i], list[i + 1]]);
    g.round = { name: spec.name, slots };
    g.carry = carry;
    g.winners = [];
    g.s = 0;
  }

  function startBracket(list) {
    const g = {
      plan: roundPlan(list.length),
      r: 0,
      s: 0,
      round: null,
      winners: [],
      carry: null,
      played: 0,
      total: Math.max(0, list.length - 1),
      champ: null,
    };
    buildRound(g, list);
    return g;
  }

  // —— 弹窗 DOM（每次打开新建，关闭后移除，避免残留节点）——
  function buildModal() {
    const old = document.getElementById("pkModal");
    if (old && old.parentNode) old.parentNode.removeChild(old);

    const el = document.createElement("div");
    el.className = "modal";
    el.id = "pkModal";
    el.hidden = true;
    el.innerHTML = `
      <div class="modal-backdrop" data-close="1"></div>
      <div class="modal-sheet pk-sheet" role="dialog" aria-modal="true" aria-labelledby="pkTitle">
        <div class="modal-head">
          <div>
            <h2 id="pkTitle">谁是天选之菜</h2>
            <p id="pkStage" aria-live="polite">选玩法</p>
          </div>
          <button type="button" class="modal-x" data-close="1" aria-label="关闭">❌</button>
        </div>
        <div class="modal-body" id="pkBody"></div>
      </div>`;
    return el;
  }

  function parts(el) {
    return { stage: el.querySelector("#pkStage"), body: el.querySelector("#pkBody") };
  }

  function focusFirst(el, sel) {
    const node = el.querySelector(sel);
    if (node) setTimeout(() => node.focus({ preventScroll: true }), 20);
  }

  function dotsHTML(g) {
    let dots = "";
    for (let i = 0; i < g.total; i++) dots += `<i class="pk-dot${i < g.played ? " is-done" : ""}"></i>`;
    return `<div class="pk-dots" aria-hidden="true">${dots}</div>`;
  }

  // —— 卡片 ——
  function entryHTML(ent, cfg) {
    if (!ent) {
      return `<div class="pk-opt pk-opt-wait" aria-hidden="true"><span class="pk-opt-name">待定</span></div>`;
    }
    const d = ent.dish;
    const price = d.price != null && d.price !== "" ? `¥${d.price}` : "价格未知";
    const cal = calOf(d);
    const reason = truncate(ent.reason, REASON_MAX) || "没什么特别理由，就是看着顺眼。";
    const stall = d.stall ? APP.stallLine(d) : (d.category || "食堂");
    const attr = cfg.attr ? ` data-${cfg.attr}="${cfg.tag}"` : "";
    return `
      <button type="button" class="pk-opt"${attr}>
        <span class="pk-opt-tag" aria-hidden="true">${cfg.tag}</span>
        <span class="pk-opt-name">${esc(d.name)}</span>
        <span class="pk-opt-meta">${esc(stall)}</span>
        <span class="pk-opt-stats">
          <span>${APP.icon("wallet", 14)}<b>${esc(price)}</b></span>
          <span>${APP.icon("flame", 14)}<b>${cal}</b><span>kcal</span></span>
        </span>
        <span class="pk-opt-reason">${esc(reason)}</span>
        ${cfg.label ? `<span class="pk-opt-label">${esc(cfg.label)}</span>` : ""}
      </button>`;
  }

  // —— 渲染 ——
  function renderLoading(el, text) {
    const { stage, body } = parts(el);
    stage.textContent = "准备中";
    body.innerHTML = `<p class="pk-loading"><span class="pk-spin" aria-hidden="true"></span>${esc(text)}</p>`;
  }

  function renderSetup(el) {
    const { stage, body } = parts(el);
    const king = ui.mode === "king";
    stage.textContent = king ? "守擂" : `${ui.size} 人赛`;
    body.innerHTML = `
      <div class="pk-setup">
        <div class="pk-field">
          <h3 class="pk-field-title">玩法</h3>
          <div class="pk-seg" role="group" aria-label="玩法">
            <button type="button" class="pk-seg-btn" data-pk-mode="bracket" aria-pressed="${!king}">淘汰赛</button>
            <button type="button" class="pk-seg-btn" data-pk-mode="king" aria-pressed="${king}">守擂</button>
          </div>
        </div>
        ${king
          ? `<p class="pk-note">随机抽一位挑战者上台，你判谁留下：赢的继续守擂，连胜一直累加。</p>`
          : `<div class="pk-field">
              <h3 class="pk-field-title">赛制</h3>
              <div class="pk-seg" role="group" aria-label="赛制人数">
                ${SIZES.map((n) => `<button type="button" class="pk-seg-btn" data-pk-size="${n}" aria-pressed="${ui.size === n}">${n} 人</button>`).join("")}
              </div>
            </div>`}
        <button type="button" class="pk-primary" data-pk-start="1">${APP.icon("dices", 18)}开始抽签</button>
        <p class="pk-pool">全库 ${allDishes().length} 道菜，可抽 ${poolCount()} 道（已排除今天吃过的与当前推荐卡）</p>
      </div>`;
    focusFirst(el, "[data-pk-start]");
  }

  function renderShort(el, got, need) {
    const { stage, body } = parts(el);
    stage.textContent = "菜不够";
    body.innerHTML = `
      <p class="pk-empty">只抽到 ${got} 道菜，${need} 道才能开赛。先去推荐页翻几张卡，或换个小一点的赛制。</p>
      <button type="button" class="pk-ghost pk-again" data-pk-setup="1">换个赛制</button>`;
    focusFirst(el, ".pk-again");
  }

  function renderMatch(el) {
    const { stage, body } = parts(el);
    const g = ui.game;
    const slot = g.round.slots[g.s] || [];
    stage.textContent = `${g.round.name} · 第 ${Math.min(g.played + 1, g.total)}/${g.total} 场`;
    const byeHTML = g.carry
      ? `<p class="pk-bye">${esc(g.carry.dish.name)} 本轮轮空，直接晋级</p>`
      : "";
    body.innerHTML = `
      ${byeHTML}
      <div class="pk-arena">
        ${entryHTML(slot[0], { tag: "A", attr: "pk-pick" })}
        <div class="pk-vs" aria-hidden="true"><span>VS</span></div>
        ${entryHTML(slot[1], { tag: "B", attr: "pk-pick" })}
      </div>
      ${dotsHTML(g)}
      <p class="pk-hint">点一道菜让它晋级 · 已对决 ${g.played}/${g.total} 场</p>
      <div class="pk-actions pk-actions-2">
        <button type="button" class="pk-ghost" data-pk-redraw="1">${APP.icon("refresh-cw", 16)}重新抽签</button>
        <button type="button" class="pk-ghost" data-pk-setup="1">换玩法</button>
      </div>`;
    focusFirst(el, ".pk-opt");
  }

  function renderChampion(el) {
    const { stage, body } = parts(el);
    const g = ui.game;
    const d = g.champ.dish;
    const faved = APP.isFavorite(d.id);
    const meta = [
      d.stall ? APP.stallLine(d) : d.category,
      d.price != null ? `¥${d.price}` : "",
      `${calOf(d)} kcal`,
    ].filter(Boolean).join(" · ");
    stage.textContent = "冠军诞生";
    body.innerHTML = `
      <div class="pk-champ">
        <span class="pk-crown" aria-hidden="true">🏆</span>
        <h3 class="pk-champ-name">${esc(d.name)}</h3>
        <p class="pk-champ-meta">${esc(meta)}</p>
        <p class="pk-champ-reason">${esc(truncate(g.champ.reason, 64) || "一路赢下来，就是它了。")}</p>
      </div>
      <div class="pk-actions">
        <button type="button" class="pk-primary" data-pk-eat="1">${APP.icon("check", 18)}就吃这个</button>
        <button type="button" class="pk-ghost" data-pk-fav="1" aria-pressed="${faved ? "true" : "false"}" aria-label="${faved ? "取消收藏" : "收藏"}">
          ${APP.icon(faved ? "heartFilled" : "heart", 16)}<span>${faved ? "已收藏" : "收藏"}</span>
        </button>
      </div>
      <div class="pk-actions pk-actions-2">
        <button type="button" class="pk-ghost" data-pk-redraw="1">${APP.icon("refresh-cw", 16)}重新抽签</button>
        <button type="button" class="pk-ghost" data-pk-setup="1">换玩法</button>
      </div>`;
    focusFirst(el, ".pk-primary");
  }

  function renderKing(el) {
    const { stage, body } = parts(el);
    const k = ui.king;
    stage.textContent = `守擂 · 连胜 ${k.streak} 场`;
    body.innerHTML = `
      <div class="pk-king-head">
        <div class="pk-king-info">
          <span class="pk-badge">当前擂主</span>
          <strong class="pk-king-name">${esc(k.champ.dish.name)}</strong>
        </div>
        <div class="pk-streak">
          <span class="pk-streak-num">${k.streak}</span>
          <span class="pk-streak-label">连胜</span>
        </div>
      </div>
      <div class="pk-arena">
        ${entryHTML(k.champ, { tag: "擂", attr: "pk-defend", label: "点它 = 守擂成功" })}
        <div class="pk-vs" aria-hidden="true"><span>VS</span></div>
        ${entryHTML(k.challenger, { tag: "挑", attr: "pk-rival", label: "点它 = 挑战者上台" })}
      </div>
      <p class="pk-hint">点一张卡判它留下 · 赢的一方继续守台，连胜 +1</p>
      <div class="pk-actions pk-actions-2">
        <button type="button" class="pk-ghost" data-pk-next="1">${APP.icon("refresh-cw", 16)}换一个挑战者</button>
        <button type="button" class="pk-ghost pk-ghost-accent" data-pk-take="1">${APP.icon("check", 16)}收下这个</button>
      </div>`;
    focusFirst(el, "[data-pk-defend]");
  }

  // —— 流程 ——
  async function begin(el) {
    if (loading) return;
    const myRun = runId;
    const need = ui.mode === "king" ? 2 : ui.size;
    let list = draw(need, []);
    if (list.length < need) {
      loading = true;
      renderLoading(el, "菜不太够，正在补抽几道…");
      list = await fillEntrants(need, [], list);
      loading = false;
      // 等待期间弹窗被关掉或重开，就丢弃这次结果
      if (myRun !== runId || !el.parentNode) return;
    }
    if (list.length < need) {
      renderShort(el, list.length, need);
      return;
    }
    if (ui.mode === "king") {
      ui.game = null;
      ui.king = { champ: list[0], challenger: list[1], streak: 0 };
      renderKing(el);
    } else {
      ui.king = null;
      ui.game = startBracket(list);
      renderMatch(el);
    }
  }

  function decide(el, side) {
    const g = ui.game;
    if (!g || !g.round) return;
    const slot = g.round.slots[g.s];
    if (!slot) return;
    const win = side === "A" ? slot[0] : slot[1];
    if (!win) return;

    g.winners.push(win);
    g.played += 1;

    if (g.winners.length >= g.round.slots.length) {
      const next = g.winners.concat(g.carry ? [g.carry] : []);
      if (next.length <= 1) {
        g.champ = next[0] || null;
        renderChampion(el);
        return;
      }
      g.r += 1;
      buildRound(g, next);
    } else {
      g.s += 1;
    }
    renderMatch(el);
  }

  // 守擂判胜：赢的一方留台，连胜 +1
  async function kingRound(el, side) {
    const k = ui.king;
    if (!k || loading) return;
    const winner = side === "champ" ? k.champ : k.challenger;
    k.streak = side === "champ" ? k.streak + 1 : 1;
    k.champ = winner;

    const myRun = runId;
    loading = true;
    renderLoading(el, "正在抽下一位挑战者…");
    const list = await fillEntrants(1, [String(winner.dish.id)]);
    loading = false;
    if (myRun !== runId || !el.parentNode) return;
    if (!list.length) {
      APP.toast("能上台的菜都上过了");
      renderKing(el);
      return;
    }
    k.challenger = list[0];
    renderKing(el);
  }

  // 换挑战者：不动擂主与连胜
  async function swapChallenger(el) {
    const k = ui.king;
    if (!k || loading) return;
    const myRun = runId;
    loading = true;
    renderLoading(el, "正在抽挑战者…");
    const list = await fillEntrants(1, [String(k.champ.dish.id)]);
    loading = false;
    if (myRun !== runId || !el.parentNode) return;
    if (!list.length) {
      APP.toast("能上台的菜都上过了");
      renderKing(el);
      return;
    }
    k.challenger = list[0];
    renderKing(el);
  }

  function eat(dish) {
    if (!dish) return;
    APP.pickDish(dish);
    APP.toast("已记为今天吃过");
    close();
  }

  function toggleFav(el) {
    if (!ui.game || !ui.game.champ) return;
    APP.toggleFavorite(ui.game.champ.dish);
    renderChampion(el);
  }

  function onClick(ev) {
    const el = ev.currentTarget;
    const t = ev.target;
    if (!t || !t.closest) return;
    // 关闭：× 与蒙层都带 data-close
    if (t.closest("[data-close]")) {
      ev.preventDefault();
      close();
      return;
    }

    const modeBtn = t.closest("[data-pk-mode]");
    if (modeBtn) {
      ui.mode = modeBtn.dataset.pkMode === "king" ? "king" : "bracket";
      renderSetup(el);
      return;
    }
    const sizeBtn = t.closest("[data-pk-size]");
    if (sizeBtn) {
      const n = Number(sizeBtn.dataset.pkSize);
      if (SIZES.indexOf(n) >= 0) ui.size = n;
      renderSetup(el);
      return;
    }
    if (t.closest("[data-pk-start]") || t.closest("[data-pk-redraw]")) {
      begin(el);
      return;
    }
    if (t.closest("[data-pk-setup]")) {
      ui.game = null;
      ui.king = null;
      renderSetup(el);
      return;
    }
    if (t.closest("[data-pk-eat]")) {
      eat(ui.game && ui.game.champ && ui.game.champ.dish);
      return;
    }
    if (t.closest("[data-pk-fav]")) {
      toggleFav(el);
      return;
    }
    if (t.closest("[data-pk-take]")) {
      eat(ui.king && ui.king.champ && ui.king.champ.dish);
      return;
    }
    if (t.closest("[data-pk-next]")) {
      swapChallenger(el);
      return;
    }
    if (t.closest("[data-pk-defend]")) {
      kingRound(el, "champ");
      return;
    }
    if (t.closest("[data-pk-rival]")) {
      kingRound(el, "rival");
      return;
    }
    const pick = t.closest("[data-pk-pick]");
    if (pick) decide(el, pick.dataset.pkPick);
  }

  function close() {
    if (!entry) return;
    runId += 1; // 作废进行中的抽签
    APP.closeModal(entry);
    entry = null;
    ui = null;
    loading = false;
  }

  function open() {
    if (entry) return;
    used = new Set();
    ui = { mode: "bracket", size: 3, game: null, king: null };
    const el = buildModal();
    document.body.appendChild(el);
    el.addEventListener("click", onClick);
    entry = APP.openModal(el, {
      dismissible: "soft",
      onClose: () => {
        entry = null;
        ui = null;
        loading = false;
        runId += 1;
        // 等收场动画结束再移除，避免残留节点和重复 id
        setTimeout(() => {
          if (el.parentNode) el.parentNode.removeChild(el);
        }, 260);
      },
    });
    renderSetup(el);
  }

  const btn = document.getElementById("featPkBtn");
  if (btn) btn.addEventListener("click", open);
})();
