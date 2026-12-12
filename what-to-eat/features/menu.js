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
  let rows = [];         // [{ day, dish, picked }]
  let busy = false;      // 正在生成，防抖
  let lastAt = "";       // 上次生成时间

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

    // 点击代理：关闭 / 换一版 / 保存 / 就它
    modal.addEventListener("click", (ev) => {
      if (ev.target.closest("[data-close]")) {
        close();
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

  // —— 打开 / 关闭 ——
  function open() {
    buildModal();
    if (!entry || entry.closed) entry = api().openModal(modal);
    if (rows.length && !busy) {
      renderRows();
    } else if (!busy) {
      generate([]);
    }
  }
  function close() {
    if (entry) {
      api().closeModal(entry);
      entry = null;
    }
  }

  // —— 生成：逐天调用 recommend，已选 dish.id 加入 excludeIds ——
  async function fetchOne(ctx, excludeIds) {
    // 失败/重复都只重试一次，仍不成则这一天留空
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await api().recommend({
          ...ctx,
          mode: 1,
          excludeIds: Array.from(excludeIds),
        });
        const card = res && res.data && res.data.cards && res.data.cards[0];
        const dish = card && card.dish;
        if (dish && dish.id != null && !excludeIds.has(dish.id)) return dish;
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
    renderLoading(0);
    // 换一版时把上一版排过的菜也排除掉，避免原样重来
    const excludeIds = new Set([...(a.context().excludeIds || []), ...(extraExclude || [])]);
    try {
      const ctx = a.context();
      for (let i = 0; i < DAYS.length; i++) {
        const dish = await fetchOne(ctx, excludeIds);
        if (dish) excludeIds.add(dish.id);
        rows.push({ day: DAYS[i], dish: dish || null, picked: false });
        renderLoading(i + 1);
      }
      lastAt = new Date().toLocaleString("zh-CN", { hour12: false });
    } finally {
      busy = false;
      renderRows();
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
      <div class="menu-skeleton" aria-hidden="true">
        ${DAYS.map(() => `<div class="menu-skel-row"><span></span><span></span></div>`).join("")}
      </div>`;
  }

  // —— 渲染：每天一行 + 汇总 + 操作 ——
  function renderRows() {
    if (!bodyEl) return;
    const list = rows
      .map((row, i) => {
        if (!row.dish) {
          return `
            <div class="menu-row menu-row-empty">
              <div class="menu-day"><b>${row.day}</b><small>午餐</small></div>
              <div class="menu-dish"><p class="menu-dish-name menu-none">这天没排到，换一版试试</p></div>
            </div>`;
        }
        const d = row.dish;
        const a = api();
        const stall = a && a.stallLine ? a.stallLine(d) : (d.stall || "");
        return `
          <div class="menu-row${row.picked ? " is-picked" : ""}">
            <div class="menu-day"><b>${row.day}</b><small>午餐</small></div>
            <div class="menu-dish">
              <p class="menu-dish-name">${esc(d.name)}</p>
              <p class="menu-dish-stall">${esc(stall)}</p>
              <p class="menu-dish-meta"><span class="menu-price">${money(d.price)}</span><span class="menu-cal">${kcal(dishCal(d))}</span></p>
            </div>
            <button type="button" class="menu-pick" data-pick="${i}"${row.picked ? " disabled" : ""}>${row.picked ? "已记下" : "就它"}</button>
          </div>`;
      })
      .join("");

    const pickedDishes = rows.filter((r) => r.dish).map((r) => r.dish);
    const totalPrice = pickedDishes.reduce((s, d) => s + (Number(d.price) || 0), 0);
    const totalCal = pickedDishes.reduce((s, d) => s + dishCal(d), 0);
    const stalls = new Set(pickedDishes.map((d) => d.stall).filter(Boolean));

    bodyEl.innerHTML = `
      <div class="menu-list">${list}</div>
      <div class="menu-sum" role="group" aria-label="本周汇总">
        <div class="menu-sum-item">
          <span class="menu-sum-k">总花费</span>
          <span class="menu-sum-v" id="menuTotalPrice">${money(totalPrice)}</span>
        </div>
        <div class="menu-sum-item">
          <span class="menu-sum-k">总热量</span>
          <span class="menu-sum-v" id="menuTotalCal">${totalCal > 0 ? Math.round(totalCal) + " kcal" : "—"}</span>
        </div>
        <div class="menu-sum-item">
          <span class="menu-sum-k">档口数</span>
          <span class="menu-sum-v" id="menuStalls">${stalls.size} 个</span>
        </div>
      </div>
      <div class="menu-actions">
        <button type="button" class="menu-btn menu-btn-ghost" data-act="reroll">换一版</button>
        <button type="button" class="menu-btn menu-btn-primary" data-act="save">按这周吃</button>
      </div>
      <p class="menu-foot">${lastAt ? "生成于 " + esc(lastAt) + "，仅供排菜参考。" : "点「换一版」可以重新排。"}</p>`;
  }

  // —— 「就它」：记进今天吃过 ——
  function pickDay(idx) {
    const row = rows[idx];
    if (!row || !row.dish || row.picked || !api()) return;
    api().pickDish(row.dish);
    row.picked = true;
    const btn = bodyEl && bodyEl.querySelector(`[data-pick="${idx}"]`);
    if (btn) {
      btn.disabled = true;
      btn.textContent = "已记下";
      const card = btn.closest(".menu-row");
      if (card) card.classList.add("is-picked");
    }
    api().toast(`「${row.dish.name}」已记进今天`);
  }

  // —— 「按这周吃」：存 localStorage ——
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
      }));
    if (!items.length) {
      api().toast("还没排到菜，先点「换一版」");
      return;
    }
    const payload = { at: new Date().toISOString(), items };
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(payload));
      api().toast("这周的菜单存好了");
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
