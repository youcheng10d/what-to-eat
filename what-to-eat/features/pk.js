// pk.js — 淘汰赛：谁是天选之菜（Pro 版实验）
// 只依赖 window.CHIMA_APP，不改动 app.js / index.html 的任何结构。
(() => {
  "use strict";

  const APP = window.CHIMA_APP;
  if (!APP) return;

  const MAX_ENTRANTS = 4; // 最多 4 道菜参赛
  const REASON_MAX = 44; // 推荐理由截断长度

  let entry = null; // openModal 返回的 entry
  let game = null; // 当前对局
  let runId = 0; // 异步回合的令牌，关掉弹窗就作废
  let loading = false;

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

  // —— 候选池：当前结果卡 + 收藏，按 id 去重 ——
  function dishIndex() {
    const db = APP.data() || {};
    const map = {};
    (db.dishes || []).forEach((d) => {
      if (d && d.id != null) map[String(d.id)] = d;
    });
    return map;
  }

  function addEntrant(list, seen, dish, reason) {
    if (!dish || dish.id == null) return;
    const id = String(dish.id);
    if (seen.has(id)) return;
    seen.add(id);
    list.push({ dish, reason: String(reason || dish.desc || "") });
  }

  function gather() {
    const index = dishIndex();
    const list = [];
    const seen = new Set();
    (APP.cards() || []).forEach((c) => {
      if (c && c.dish) addEntrant(list, seen, index[String(c.dish.id)] || c.dish, c.reason);
    });
    (APP.favorites() || []).forEach((f) => {
      if (!f) return;
      addEntrant(list, seen, index[String(f.id)] || f, f.desc || "你收藏过的菜，值得再给一次机会。");
    });
    return shuffle(list);
  }

  // 不足 2 道时用推荐接口补足
  async function topUp(list) {
    try {
      const res = await APP.recommend(Object.assign({}, APP.context(), { mode: 3 }));
      const cards = (res && res.data && res.data.cards) || [];
      const index = dishIndex();
      const seen = new Set(list.map((x) => String(x.dish.id)));
      cards.forEach((c) => {
        if (!c || !c.dish) return;
        addEntrant(list, seen, index[String(c.dish.id)] || c.dish, c.reason);
      });
    } catch (e) {
      /* 推荐接口失败就用手头已有的菜，不阻塞对局 */
    }
  }

  // —— 赛制：2 道一局定胜负；3 道半决赛 + 一道轮空；4 道标准半决赛/决赛 ——
  function buildGame(list) {
    const n = list.length;
    const g = { rounds: [], pos: { r: 0, s: 0 }, played: 0, total: 0, champ: null, bye: null };
    if (n === 2) {
      g.rounds = [{ name: "决赛", slots: [[list[0], list[1]]] }];
    } else if (n === 3) {
      g.bye = list[2];
      g.rounds = [
        { name: "半决赛", slots: [[list[0], list[1]]] },
        { name: "决赛", slots: [[list[2], null]] }, // 轮空者直接进决赛，等半决赛胜者
      ];
    } else {
      g.rounds = [
        { name: "半决赛", slots: [[list[0], list[1]], [list[2], list[3]]] },
        { name: "决赛", slots: [[null, null]] },
      ];
    }
    g.total = g.rounds.reduce((sum, r) => sum + r.slots.length, 0);
    return g;
  }

  function advance(winner) {
    const next = game.rounds[game.pos.r + 1];
    if (!next) {
      game.champ = winner;
      return;
    }
    const slot = next.slots[Math.min(game.pos.s, next.slots.length - 1)];
    if (slot[0] == null) slot[0] = winner;
    else if (slot[1] == null) slot[1] = winner;
    else slot[0] = winner;
  }

  // —— 弹窗 DOM（每次打开新建，关闭后移除，避免复用隐藏定时器打架）——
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
            <h2 id="pkTitle">淘汰赛：谁是天选之菜</h2>
            <p id="pkStage" aria-live="polite">正在组局…</p>
          </div>
          <button type="button" class="modal-x" data-close="1" aria-label="关闭">❌</button>
        </div>
        <div class="modal-body" id="pkBody"></div>
      </div>`;
    return el;
  }

  function parts(el) {
    return {
      stage: el.querySelector("#pkStage"),
      body: el.querySelector("#pkBody"),
    };
  }

  // —— 渲染 ——
  function renderLoading(el, text) {
    const { stage, body } = parts(el);
    stage.textContent = "准备中";
    body.innerHTML = `<p class="pk-loading"><span class="pk-spin" aria-hidden="true"></span>${esc(text)}</p>`;
  }

  function renderEmpty(el) {
    const { stage, body } = parts(el);
    stage.textContent = "没凑够菜";
    body.innerHTML = `
      <p class="pk-empty">手头的推荐和收藏不到 2 道菜。先回首页点「替我决定」出几张卡，再来开淘汰赛。</p>
      <button type="button" class="pk-ghost pk-again" data-close="1">知道了</button>`;
  }

  function optionHTML(e, tag) {
    if (!e) return `<div class="pk-opt pk-opt-wait" aria-hidden="true"><span class="pk-opt-name">待定</span></div>`;
    const d = e.dish;
    const price = d.price != null && d.price !== "" ? `¥${d.price}` : "价格未知";
    const cal = calOf(d);
    const reason = truncate(e.reason, REASON_MAX) || "没什么特别理由，就是看着顺眼。";
    return `
      <button type="button" class="pk-opt" data-pk-pick="${tag}">
        <span class="pk-opt-tag" aria-hidden="true">${tag}</span>
        <span class="pk-opt-name">${esc(d.name)}</span>
        <span class="pk-opt-meta">${esc(d.stall ? APP.stallLine(d) : d.category || "食堂")}</span>
        <span class="pk-opt-stats">
          <span>${APP.icon("wallet", 14)}<b>${esc(price)}</b></span>
          <span>${APP.icon("flame", 14)}<b>${cal}</b><span>kcal</span></span>
        </span>
        <span class="pk-opt-reason">${esc(reason)}</span>
      </button>`;
  }

  function renderMatch(el) {
    const { stage, body } = parts(el);
    const round = game.rounds[game.pos.r];
    const pair = round.slots[game.pos.s] || [];
    stage.textContent = `${round.name} ${game.pos.s + 1}/${round.slots.length}`;

    let dots = "";
    for (let i = 0; i < game.total; i++) dots += `<i class="pk-dot${i < game.played ? " is-done" : ""}"></i>`;

    const bye = game.bye && game.pos.r === 0
      ? `<p class="pk-bye">${esc(game.bye.dish.name)} 首轮轮空，直接进决赛</p>`
      : "";

    body.innerHTML = `
      ${bye}
      <div class="pk-arena">
        ${optionHTML(pair[0], "A")}
        <div class="pk-vs" aria-hidden="true"><span>VS</span></div>
        ${optionHTML(pair[1], "B")}
      </div>
      <div class="pk-dots" aria-hidden="true">${dots}</div>
      <p class="pk-hint">点一道菜，让它晋级 · 已对决 ${game.played}/${game.total} 场</p>`;

    focusFirst(el, ".pk-opt");
  }

  function renderChampion(el) {
    const { stage, body } = parts(el);
    const d = game.champ.dish;
    const faved = APP.isFavorite(d.id);
    const meta = [d.stall ? APP.stallLine(d) : d.category, d.price != null ? `¥${d.price}` : "", `${calOf(d)} kcal`]
      .filter(Boolean)
      .join(" · ");
    stage.textContent = "冠军诞生";
    body.innerHTML = `
      <div class="pk-champ">
        <span class="pk-crown" aria-hidden="true">🏆</span>
        <h3 class="pk-champ-name">${esc(d.name)}</h3>
        <p class="pk-champ-meta">${esc(meta)}</p>
        <p class="pk-champ-reason">${esc(truncate(game.champ.reason, 64) || "一路赢下来，就是它了。")}</p>
      </div>
      <div class="pk-actions">
        <button type="button" class="pk-primary" data-pk-eat="1">${APP.icon("check", 18)}就吃这个</button>
        <button type="button" class="pk-ghost" data-pk-fav="1" aria-pressed="${faved ? "true" : "false"}" aria-label="${faved ? "取消收藏" : "收藏"}">
          ${APP.icon(faved ? "heartFilled" : "heart", 16)}<span>${faved ? "已收藏" : "收藏"}</span>
        </button>
      </div>
      <button type="button" class="pk-ghost pk-again" data-pk-again="1">${APP.icon("refresh-cw", 16)}再战一局</button>`;
    focusFirst(el, ".pk-primary");
  }

  function focusFirst(el, sel) {
    const node = el.querySelector(sel);
    if (node) setTimeout(() => node.focus({ preventScroll: true }), 20);
  }

  // —— 流程 ——
  async function newGame(el, run) {
    if (loading) return;
    loading = true;
    renderLoading(el, "正在组局，从推荐和收藏里挑菜…");

    const list = gather().slice(0, MAX_ENTRANTS);
    if (list.length < 2) {
      renderLoading(el, "菜不够，正在补抽几张…");
      await topUp(list);
    }
    loading = false;
    // 等待期间弹窗被关掉或重开，就丢弃这次结果
    if (run !== runId || !el.parentNode) return;

    if (list.length < 2) {
      renderEmpty(el);
      return;
    }
    game = buildGame(list.slice(0, MAX_ENTRANTS));
    renderMatch(el);
  }

  function onPick(el, side) {
    const round = game.rounds[game.pos.r];
    const pair = round.slots[game.pos.s];
    const winner = side === "A" ? pair[0] : pair[1];
    if (!winner) return;

    advance(winner);
    game.played += 1;

    let r = game.pos.r;
    let s = game.pos.s + 1;
    if (s >= game.rounds[r].slots.length) {
      r += 1;
      s = 0;
    }
    if (r >= game.rounds.length) {
      renderChampion(el);
      return;
    }
    game.pos = { r, s };
    renderMatch(el);
  }

  function eatChampion() {
    if (!game || !game.champ) return;
    APP.pickDish(game.champ.dish);
    APP.toast("已记为今天吃过");
    close();
  }

  function toggleFav(el) {
    if (!game || !game.champ) return;
    APP.toggleFavorite(game.champ.dish);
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
    if (!game) return; // 还在抽签

    const pick = t.closest("[data-pk-pick]");
    if (pick) {
      onPick(el, pick.dataset.pkPick);
      return;
    }
    if (t.closest("[data-pk-again]")) {
      newGame(el, runId);
      return;
    }
    if (t.closest("[data-pk-eat]")) {
      eatChampion();
      return;
    }
    if (t.closest("[data-pk-fav]")) {
      toggleFav(el);
    }
  }

  function close() {
    if (!entry) return;
    runId += 1; // 作废进行中的抽签
    APP.closeModal(entry);
    entry = null;
    game = null;
    loading = false;
  }

  function open() {
    if (entry) return;
    const el = buildModal();
    document.body.appendChild(el);
    el.addEventListener("click", onClick);
    const myRun = ++runId;
    entry = APP.openModal(el, {
      dismissible: "soft",
      onClose: () => {
        entry = null;
        game = null;
        loading = false;
        runId += 1;
        // 等收场动画结束再移除，避免残留节点和重复 id
        setTimeout(() => {
          if (el.parentNode) el.parentNode.removeChild(el);
        }, 260);
      },
    });
    newGame(el, myRun);
  }

  const btn = document.getElementById("featPkBtn");
  if (btn) btn.addEventListener("click", open);
})();
