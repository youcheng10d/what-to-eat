// menu.js — 一周菜单：周一到周五每天一份午餐，一次排完少纠结
// 只通过 window.CHIMA_APP 的公共接口取数，不改 app.js 内部状态。
(() => {
  "use strict";

  const DAYS = ["周一", "周二", "周三", "周四", "周五"];
  const STORE_KEY = "wte.weekMenu";
  const api = () => window.CHIMA_APP;

  let modal = null;      // 弹窗根节点
  let bodyEl = null;     // .menu-body
  let entry = null;      // openModal 返回的句柄
  let rows = [];         // [{ day, dish, reason, picked }]
  let activeIdx = 0;     // 当前展开的日期签
  let busy = false;      // 正在生成，防抖
  let lastAt = "";       // 上次生成时间
  let restored = false;  // 当前 rows 是否来自本周存档

  // —— 本周标识：周一的日期，用来判断存档是不是同一周 ——
  function weekStartKey(d = new Date()) {
    const t = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    t.setDate(t.getDate() - ((t.getDay() + 6) % 7));
    const p = (n) => String(n).padStart(2, "0");
    return `${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(t.getDate())}`;
  }

  // —— 数字格式化：价格去掉多余的 .0 ——
  function money(v) {
    const n = Number(v);
    if (!isFinite(n) || n <= 0) return "—";
    return "¥" + (Math.round(n * 10) / 10).toString();
  }
  function kcal(v) {
    const n = Number(v);
    if (!isFinite(n) || n <= 0) return "热量未知";
    return Math.round(n) + " kcal";
  }
  // 与卡片同源：优先用成分表算出的热量，取不到再退回品类参考值
  function dishCal(d) {
    const a = api();
    return a && a.calOf ? a.calOf(d) : (Number(d && d.cal) || 0);
  }
  function esc(s) {
    const a = api();
    return a && a.esc ? a.esc(s) : String(s == null ? "" : s);
  }
  function stallOf(d) {
    const a = api();
    return a && a.stallLine ? a.stallLine(d) : (d.stall || "");
  }

  // —— 弹窗骨架：沿用全局 modal 样式，动态挂到 body ——
  function buildModal() {
    if (modal) return;
    modal = document.createElement("div");
    modal.className = "modal";
    modal.id = "menuModal";
    modal.hidden = true;
    modal.innerHTML = `
      <div class="modal-backdrop" data-close="1"></div>
      <div class="modal-sheet" role="dialog" aria-modal="true" aria-labelledby="menuTitle">
        <div class="modal-head">
          <div>
            <h2 id="menuTitle">一周菜单</h2>
            <p>周一到周五的午餐，一次排完，少纠结。</p>
          </div>
          <button type="button" class="modal-x" data-close="1" aria-label="关闭">❌</button>
        </div>
        <div class="modal-body menu-body"></div>
      </div>`;
    document.body.appendChild(modal);
    bodyEl = modal.querySelector(".menu-body");

    // 点击代理：关闭 / 切日期 / 换一版 / 按这周吃 / 就它
    modal.addEventListener("click", (ev) => {
      if (ev.target.closest("[data-close]")) {
        close();
        return;
      }
      const tab = ev.target.closest("[data-day]");
      if (tab) {
        selectDay(Number(tab.dataset.day));
        return;
      }
      const pickBtn = ev.target.closest("[data-pick]");
      if (pickBtn) {
        pickDay(Number(pickBtn.dataset.pick));
        return;
      }
      if (ev.target.closest("[data-act='reroll']")) {
        generate(rows.filter((r) => r.dish).map((r) => r.dish.id));
        return;
      }
      if (ev.target.closest("[data-act='save']")) {
        saveWeek();
      }
    });
  }

  // —— 打开：优先还原本周存档，没有或已过期才重新排 ——
  function open() {
    buildModal();
    if (!entry || entry.closed) entry = api().openModal(modal);
    if (busy) return;
    if (rows.length === DAYS.length) {
      render();
      return;
    }
    const saved = loadWeek();
    if (saved) {
      rows = saved.rows;
      restored = true;
      lastAt = saved.at ? new Date(saved.at).toLocaleString("zh-CN", { hour12: false }) : "";
      render();
      return;
    }
    generate([]);
  }
  function close() {
    if (entry) {
      api().closeModal(entry);
      entry = null;
    }
  }

  // —— 生成：逐天调用 recommend，已选 dish.id 加入 excludeIds ——
  async function fetchOne(ctx, excludeIds, menuCtx) {
    // 失败/重复都只重试一次，仍不成则这一天留空
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await api().recommend({
          ...ctx,
          mode: 1,
          excludeIds: Array.from(excludeIds),
          menuCtx: menuCtx || null,
        });
        const card = res && res.data && res.data.cards && res.data.cards[0];
        const dish = card && card.dish;
        if (dish && dish.id != null && !excludeIds.has(dish.id)) {
          return { dish, reason: (card && card.reason) || "" };
        }
      } catch (err) {
        // 单次失败交给下一次尝试；两次都失败则这一天留空
      }
    }
    return null;
  }

  async function generate(extraExclude) {
    if (busy) return;
    const a = api();
    if (!a) return;
    busy = true;
    rows = [];
    restored = false;
    renderLoading(0);
    // 换一版时把上一版排过的菜也排除掉，避免原样重来
    const excludeIds = new Set([...(a.context().excludeIds || []), ...(extraExclude || [])]);
    try {
      const ctx = a.context();
      let prevDish = null;
      for (let i = 0; i < DAYS.length; i++) {
        // 理由服务“排菜”：把前一天点了什么告诉推荐层，别再五天同一句
        const prevFlavors = prevDish
          ? (Array.isArray(prevDish.flavors) ? prevDish.flavors : String(prevDish.flavors || "").split("|").filter(Boolean))
          : [];
        const hit = await fetchOne(ctx, excludeIds, {
          day: DAYS[i],
          prevDay: i > 0 ? DAYS[i - 1] : "",
          prevStall: prevDish ? prevDish.stall : "",
          prevFlavors,
        });
        if (hit) excludeIds.add(hit.dish.id);
        rows.push({
          day: DAYS[i],
          dish: (hit && hit.dish) || null,
          reason: (hit && hit.reason) || "",
          picked: false,
        });
        prevDish = hit ? hit.dish : null;
        renderLoading(i + 1);
      }
      lastAt = new Date().toLocaleString("zh-CN", { hour12: false });
    } finally {
      busy = false;
      render();
    }
  }

  // —— 渲染：loading ——
  function renderLoading(done) {
    if (!bodyEl) return;
    const pct = Math.round((done / DAYS.length) * 100);
    bodyEl.innerHTML = `
      <div class="menu-loading" role="status" aria-live="polite">
        <span class="menu-spin" aria-hidden="true"></span>
        <span class="menu-loading-text">正在排菜 ${Math.min(done, DAYS.length)}/${DAYS.length}…</span>
        <span class="menu-bar" aria-hidden="true"><i style="width:${pct}%"></i></span>
      </div>
      <div class="menu-paper menu-paper-skel" aria-hidden="true">
        <div class="menu-skeleton">
          <span></span><span></span><span></span><span></span>
        </div>
      </div>`;
  }

  // —— 渲染：日期签 ——
  function tabsHTML() {
    return rows
      .map((row, i) => {
        const on = i === activeIdx;
        return `
          <button type="button" class="menu-tab${on ? " is-on" : ""}${row.picked ? " is-picked" : ""}"
                  data-day="${i}" role="tab" aria-selected="${on ? "true" : "false"}"
                  aria-controls="menuCard" id="menuTab${i}">
            <span class="menu-tab-day">${row.day}</span>
            <span class="menu-tab-mark">${row.dish ? money(row.dish.price) : "—"}</span>
          </button>`;
      })
      .join("");
  }

  // —— 渲染：选中日主卡 ——
  function cardHTML(i) {
    const row = rows[i];
    if (!row) return "";
    if (!row.dish) {
      return `
        <article class="menu-card is-empty">
          <div class="menu-card-top">
            <span class="menu-card-k">${row.day} · 午餐</span>
            <span class="menu-card-no">0${i + 1}</span>
          </div>
          <p class="menu-card-empty">这天没排到菜，点「换一版」重新排一遍。</p>
        </article>`;
    }
    const d = row.dish;
    const stall = stallOf(d);
    return `
      <article class="menu-card${row.picked ? " is-picked" : ""}" aria-labelledby="menuTab${i}">
        <div class="menu-card-top">
          <span class="menu-card-k">${row.day} · 午餐</span>
          <span class="menu-card-no">0${i + 1}</span>
        </div>
        <h3 class="menu-card-name">${esc(d.name)}</h3>
        ${stall ? `<p class="menu-card-stall">${esc(stall)}</p>` : ""}
        ${row.reason ? `<p class="menu-card-reason">${esc(row.reason)}</p>` : ""}
        <div class="menu-card-foot">
          <span class="menu-card-price">${money(d.price)}</span>
          <span class="menu-card-cal">${kcal(dishCal(d))}</span>
          <button type="button" class="menu-pick" data-pick="${i}"${row.picked ? " disabled" : ""}>${row.picked ? "已记下" : "就它"}</button>
        </div>
      </article>`;
  }

  // —— 渲染：本周预算票据条 ——
  function ticketHTML() {
    const dishes = rows.filter((r) => r.dish).map((r) => r.dish);
    const totalPrice = dishes.reduce((s, d) => s + (Number(d.price) || 0), 0);
    const totalCal = dishes.reduce((s, d) => s + dishCal(d), 0);
    const stalls = new Set(dishes.map((d) => d.stall).filter(Boolean));
    return `
      <div class="menu-ticket" role="group" aria-label="本周预算">
        <span class="menu-ticket-k">本周预算</span>
        <div class="menu-ticket-cells">
          <div class="menu-ticket-cell">
            <span>总价</span>
            <b id="menuTotalPrice">${money(totalPrice)}</b>
          </div>
          <div class="menu-ticket-cell">
            <span>总热量</span>
            <b id="menuTotalCal">${totalCal > 0 ? Math.round(totalCal) + " kcal" : "—"}</b>
          </div>
          <div class="menu-ticket-cell">
            <span>档口</span>
            <b id="menuStalls">${stalls.size} 个</b>
          </div>
        </div>
      </div>`;
  }

  // —— 渲染：整页 ——
  function render() {
    if (!bodyEl) return;
    if (activeIdx >= rows.length) activeIdx = 0;
    bodyEl.innerHTML = `
      <div class="menu-paper">
        <div class="menu-tabs" role="tablist" aria-label="周一到周五">${tabsHTML()}</div>
        <div class="menu-card-slot" id="menuCard" role="tabpanel" aria-labelledby="menuTab${activeIdx}">
          ${cardHTML(activeIdx)}
        </div>
        ${ticketHTML()}
        <div class="menu-actions">
          <button type="button" class="menu-btn menu-btn-ghost" data-act="reroll">换一版</button>
          <button type="button" class="menu-btn menu-btn-primary" data-act="save">按这周吃</button>
        </div>
        <p class="menu-foot">${lastAt
          ? (restored ? `沿用 ${esc(lastAt)} 存的菜单，点「换一版」可以重排。` : `生成于 ${esc(lastAt)}，仅供排菜参考。`)
          : "点「换一版」可以重新排。"}</p>
      </div>`;
  }

  // —— 切日期：只换主卡，日期签不动 ——
  function selectDay(i) {
    if (!bodyEl || !rows[i] || i === activeIdx) return;
    activeIdx = i;
    bodyEl.querySelectorAll(".menu-tab").forEach((tab, k) => {
      const on = k === i;
      tab.classList.toggle("is-on", on);
      tab.setAttribute("aria-selected", on ? "true" : "false");
    });
    const slot = bodyEl.querySelector("#menuCard");
    if (slot) {
      slot.setAttribute("aria-labelledby", "menuTab" + i);
      slot.innerHTML = cardHTML(i);
    }
  }

  // —— 「就它」：记进今天吃过 ——
  function pickDay(idx) {
    const row = rows[idx];
    if (!row || !row.dish || row.picked || !api()) return;
    api().pickDish(row.dish);
    row.picked = true;
    const tab = bodyEl && bodyEl.querySelector(`[data-day="${idx}"]`);
    if (tab) tab.classList.add("is-picked");
    const slot = bodyEl && bodyEl.querySelector("#menuCard");
    if (slot && idx === activeIdx) slot.innerHTML = cardHTML(idx);
    api().toast(`「${row.dish.name}」已记进今天`);
  }

  // —— 读取本周存档：只认本周（周一起算），跨周自动作废 ——
  function loadWeek() {
    let payload = null;
    try {
      payload = JSON.parse(localStorage.getItem(STORE_KEY) || "null");
    } catch (err) {
      return null;
    }
    if (!payload || payload.weekStart !== weekStartKey()) return null;
    if (!Array.isArray(payload.items) || !payload.items.length) return null;
    const db = (api().data && api().data()) || {};
    const all = (db.dishes && db.dishes.length ? db.dishes : (window.DB && window.DB.dishes)) || [];
    const byId = new Map(all.map((d) => [String(d.id), d]));
    const days = DAYS.map((day) => {
      const it = payload.items.find((x) => x && x.day === day);
      if (!it) return { day, dish: null, reason: "", picked: false };
      // 菜单数据可能改版：找不到原菜时用存档里的最小字段兜底，至少名字和价格还在
      const dish = byId.get(String(it.id)) || { id: it.id, name: it.name, stall: it.stall, price: it.price, cal: it.cal };
      return { day, dish, reason: it.reason || "", picked: false };
    });
    return { rows: days, at: payload.at || "" };
  }

  // —— 「按这周吃」：存 localStorage，下次打开同一周直接还原 ——
  function saveWeek() {
    const items = rows
      .filter((r) => r.dish)
      .map((r) => ({
        day: r.day,
        id: r.dish.id,
        name: r.dish.name,
        stall: r.dish.stall || "",
        price: Number(r.dish.price) || 0,
        cal: dishCal(r.dish),
        reason: r.reason || "",
      }));
    if (!items.length) {
      api().toast("还没排到菜，先点「换一版」");
      return;
    }
    const payload = { at: new Date().toISOString(), weekStart: weekStartKey(), items };
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(payload));
      restored = false;
      api().toast("存好了，这周再打开还是这份");
    } catch (err) {
      api().toast("浏览器没让存下来，先截个图吧");
    }
  }

  // —— 入口绑定 ——
  function init() {
    const btn = document.getElementById("featMenuBtn");
    if (!btn || btn.dataset.menuReady === "1") return;
    btn.dataset.menuReady = "1";
    btn.addEventListener("click", () => {
      if (!api()) return;
      open();
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
})();
