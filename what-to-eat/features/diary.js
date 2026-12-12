// diary.js — 本周食记（Pro 实验）：按自然周汇总食记，纯前端、离线可用
(() => {
  "use strict";

  const APP = window.CHIMA_APP;
  if (!APP) return; // app.js 未就绪时保持静默，不影响其他功能
  const btn = document.getElementById("featDiaryBtn");
  if (!btn) return;

  const DAY_NAMES = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];
  let modal = null;
  let entry = null;

  // —— 日期工具：全程本地时间，不用 toISOString（会串到 UTC 前一天） ——
  const pad2 = (n) => String(n).padStart(2, "0");
  const keyOf = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  function mondayOf(date) {
    const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); // 周日 getDay()=0 → 回退 6 天
    return d;
  }
  function weekDays(base) {
    const start = mondayOf(base);
    return Array.from({ length: 7 }, (_, i) =>
      new Date(start.getFullYear(), start.getMonth(), start.getDate() + i)
    );
  }
  const fmtMoney = (n) => {
    const v = Math.round(n * 10) / 10;
    return Number.isInteger(v) ? String(v) : v.toFixed(1);
  };
  const fmtNum = (n) => String(Math.round(n));

  // —— 数据 ——
  function readDiary() {
    try {
      const list = APP.diary();
      return Array.isArray(list) ? list.filter((x) => x && typeof x.date === "string") : [];
    } catch (e) {
      return [];
    }
  }

  // —— 弹窗骨架（惰性创建，只建一次） ——
  function ensureModal() {
    if (modal) return modal;
    modal = document.createElement("div");
    modal.className = "modal";
    modal.id = "diaryModal";
    modal.hidden = true;
    modal.innerHTML = `
      <div class="modal-backdrop" data-close="1"></div>
      <div class="modal-sheet" role="dialog" aria-modal="true" aria-labelledby="diaryTitle">
        <div class="modal-head">
          <div>
            <h2 id="diaryTitle">本周食记</h2>
            <p class="diary-range"></p>
          </div>
          <button type="button" class="modal-x" data-close="1" aria-label="关闭">❌</button>
        </div>
        <div class="modal-body diary-body"></div>
      </div>`;
    document.body.appendChild(modal);
    modal.addEventListener("click", (e) => {
      if (!e.target.closest("[data-close]")) return;
      close();
    });
    return modal;
  }

  // —— 渲染 ——
  function render() {
    const days = weekDays(new Date());
    const keys = days.map(keyOf);
    const todayKey = keyOf(new Date());

    const all = readDiary().filter((x) => keys.indexOf(x.date) >= 0);
    const byDay = new Map(keys.map((k) => [k, []]));
    all.slice()
      .sort((a, b) => (Number(a.time) || 0) - (Number(b.time) || 0))
      .forEach((x) => byDay.get(x.date).push(x));

    // 顶部总结
    const meals = all.length;
    const spend = all.reduce((s, x) => s + (Number(x.price) || 0), 0);
    const kcal = all.reduce((s, x) => s + (Number(x.cal) || 0), 0);
    const stallSet = new Set(all.map((x) => x.stall).filter(Boolean));
    const stallCount = stallSet.size;

    const rangeText = `${days[0].getMonth() + 1}月${days[0].getDate()}日 - ${days[6].getMonth() + 1}月${days[6].getDate()}日 · 周一至周日`;
    const rangeEl = modal.querySelector(".diary-range");
    if (rangeEl) rangeEl.textContent = rangeText;

    const stat = (iconName, num, label) => `
      <div class="diary-stat">
        <span class="diary-stat-ic">${APP.icon(iconName, 15)}</span>
        <span class="diary-stat-body">
          <span class="diary-stat-num">${num}</span>
          <span class="diary-stat-label">${label}</span>
        </span>
      </div>`;

    const statsHtml = `
      <div class="diary-stats">
        ${stat("utensils", fmtNum(meals), "顿记录")}
        ${stat("wallet", "¥" + fmtMoney(spend), "本周花费")}
        ${stat("flame", fmtNum(kcal), "kcal")}
        ${stat("pin", fmtNum(stallCount), "个档口")}
      </div>`;

    // 轻量柱状图：每天热量占比，纯 CSS 高度
    const dayCal = keys.map((k) => byDay.get(k).reduce((s, x) => s + (Number(x.cal) || 0), 0));
    const maxCal = Math.max(0, ...dayCal);
    const colsHtml = days.map((d, i) => {
      const isToday = keys[i] === todayKey;
      const c = dayCal[i];
      const h = maxCal ? Math.max(6, Math.round((c / maxCal) * 100)) : 0;
      const bar = c > 0
        ? `<span class="diary-bar" style="--diary-h:${h}%"></span>`
        : `<span class="diary-bar is-zero"></span>`;
      return `
        <div class="diary-col${isToday ? " is-today" : ""}" role="img" aria-label="${DAY_NAMES[i]} ${fmtNum(c)} 千卡">
          <span class="diary-track">${bar}</span>
          <span class="diary-col-cap">${DAY_NAMES[i].slice(1)}</span>
        </div>`;
    }).join("");

    const chartHtml = `
      <section class="diary-card" aria-label="每日热量">
        <div class="diary-card-head">
          <strong>每天的热量</strong>
          <span>${maxCal ? "最高 " + fmtNum(maxCal) + " kcal" : "本周还没有数据"}</span>
        </div>
        <div class="diary-chart">${colsHtml}</div>
      </section>`;

    // 每天一块
    const dayRows = days.map((d, i) => {
      const k = keys[i];
      const list = byDay.get(k);
      const isToday = k === todayKey;
      const daySpend = list.reduce((s, x) => s + (Number(x.price) || 0), 0);
      const dayKcal = dayCal[i];
      const sum = list.length
        ? `<span class="diary-day-sum">¥${fmtMoney(daySpend)} · ${fmtNum(dayKcal)} kcal</span>`
        : "";
      const items = list.map((x) => `
        <li class="diary-item">
          <span class="diary-item-text">
            <span class="diary-item-name">${APP.esc(x.name)}</span>
            <span class="diary-item-sub">${APP.esc(x.stall || "未记录档口")}</span>
          </span>
          <span class="diary-item-nums">
            <span class="diary-item-price">¥${fmtMoney(Number(x.price) || 0)}</span>
            <span class="diary-item-cal">${fmtNum(Number(x.cal) || 0)} kcal</span>
          </span>
        </li>`).join("");
      const empty = list.length
        ? `<ul class="diary-list">${items}</ul>`
        : `<p class="diary-empty">${isToday ? "今天还没点菜" : "这天没有记录"}</p>`;
      return `
        <section class="diary-day${isToday ? " is-today" : ""}">
          <div class="diary-day-head">
            <span class="diary-day-name">${DAY_NAMES[i]}</span>
            <span class="diary-day-date">${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}</span>
            ${isToday ? '<span class="diary-today-tag">今天</span>' : ""}
            ${sum}
          </div>
          ${empty}
        </section>`;
    }).join("");

    bodyHtml(statsHtml + chartHtml + `<div class="diary-days">${dayRows}</div>` + noteHtml(all, byDay, keys));
  }

  // —— 底部小结 ——
  function noteHtml(all, byDay, keys) {
    if (!all.length) {
      return `<p class="diary-note">这周还没有记录。点一次「就这个」，吃了什么就会自动记在这里。</p>`;
    }
    const nameCount = new Map();
    all.forEach((x) => nameCount.set(x.name, (nameCount.get(x.name) || 0) + 1));
    let topName = "";
    let topN = 0;
    nameCount.forEach((n, name) => {
      if (n > topN) { topN = n; topName = name; }
    });

    const parts = [];
    if (topN > 1) parts.push(`这周最常吃的是${APP.esc(topName)}（${topN} 次）`);
    else parts.push("这周每样只吃了一次，还没吃腻的口味");

    let bestIdx = -1;
    let bestStalls = 0;
    keys.forEach((k, i) => {
      const n = new Set(byDay.get(k).map((x) => x.stall).filter(Boolean)).size;
      if (n > bestStalls) { bestStalls = n; bestIdx = i; }
    });
    if (bestIdx >= 0) {
      parts.push(bestStalls > 1
        ? `档口最丰富的一天是${DAY_NAMES[bestIdx]}（${bestStalls} 个档口）`
        : `档口最集中的一天是${DAY_NAMES[bestIdx]}`);
    }
    return `<p class="diary-note">${parts.join("；")}。</p>`;
  }

  function bodyHtml(html) {
    const body = modal.querySelector(".diary-body");
    if (body) body.innerHTML = html;
  }

  function open() {
    ensureModal();
    render();
    entry = APP.openModal(modal);
  }

  function close() {
    if (!entry) return;
    APP.closeModal(entry);
    entry = null;
  }

  btn.addEventListener("click", open);
})();
