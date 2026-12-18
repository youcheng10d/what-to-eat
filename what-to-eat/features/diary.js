// diary.js — 本周食记（Pro 实验）：按自然周汇总食记，纯前端、离线可用
(() => {
  "use strict";

  const APP = window.CHIMA_APP;
  if (!APP) return; // app.js 未就绪时保持静默，不影响其他功能
  const btn = document.getElementById("featDiaryBtn");
  if (!btn) return;

  const DAY_NAMES = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];
  const CAL_GOAL_KEY = "wte.calGoal";
  const CAL_GOALS = [1800, 2000, 2200, 2500];
  const CAL_GOAL_DEFAULT = 2200;
  const CARD_W = 1080;
  const CARD_H = 1350;
  const FONT_FAMILY = '"PingFang SC","Microsoft YaHei","Noto Sans SC",system-ui,sans-serif';

  let modal = null;
  let entry = null;
  let expanded = null; // Set<dateKey>；null 表示还没初始化
  let picker = { open: false, loading: false, error: false, items: [] };
  let itemIndex = new Map(); // "date|id|time" → 食记条目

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
  const calOf = (x) => Number(x && x.cal) || 0;
  const priceOf = (x) => Number(x && x.price) || 0;
  const itemKey = (x) => `${x.date}|${x.id == null ? "" : x.id}|${x.time == null ? "" : x.time}`;

  function readGoal() {
    try {
      const v = Number(localStorage.getItem(CAL_GOAL_KEY));
      return CAL_GOALS.indexOf(v) >= 0 ? v : CAL_GOAL_DEFAULT;
    } catch (e) {
      return CAL_GOAL_DEFAULT;
    }
  }
  function writeGoal(v) {
    try { localStorage.setItem(CAL_GOAL_KEY, String(v)); } catch (e) { /* 隐私模式忽略 */ }
  }
  function todayKcal() {
    const key = keyOf(new Date());
    return readDiary().filter((x) => x.date === key).reduce((s, x) => s + calOf(x), 0);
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
    modal.addEventListener("click", onClick);
    return modal;
  }

  // —— 焦点保活 ——
  // 每次交互都整块 innerHTML 重渲染，原按钮被销毁，焦点会掉到 BODY。
  // 渲染前先把当前操作控件换算成稳定标识，渲染后按标识把焦点还给同款控件；
  // 找不到对应控件（比如那一行已被删除）时保持不动，不抢焦点。
  const FOCUS_SELECTOR = "[data-day-toggle],[data-goal],[data-del],[data-pick-open],[data-pick-close],[data-pick-add],[data-go],[data-share],[data-close]";
  function focusKeyOf(el) {
    if (!el || typeof el.closest !== "function") return null;
    const day = el.closest("[data-day-toggle]");
    if (day) return "day:" + day.getAttribute("data-day-toggle");
    const goal = el.closest("[data-goal]");
    if (goal) return "goal:" + goal.getAttribute("data-goal");
    const del = el.closest("[data-del]");
    if (del) return "del:" + del.getAttribute("data-del");
    const pickAdd = el.closest("[data-pick-add]");
    if (pickAdd) return "pick-add:" + pickAdd.getAttribute("data-pick-add");
    if (el.closest("[data-pick-open]")) return "pick-open";
    if (el.closest("[data-pick-close]")) return "pick-close";
    if (el.closest("[data-go]")) return "go";
    if (el.closest("[data-share]")) return "share";
    if (el.closest("[data-close]")) return "close";
    return null;
  }
  function focusByKey(key) {
    if (!key || !modal) return;
    const nodes = modal.querySelectorAll(FOCUS_SELECTOR);
    for (let i = 0; i < nodes.length; i++) {
      if (focusKeyOf(nodes[i]) === key) {
        try { nodes[i].focus({ preventScroll: true }); } catch (e) { nodes[i].focus(); }
        return;
      }
    }
  }

  // —— 渲染 ——
  function render() {
    const keepFocus = focusKeyOf(document.activeElement);
    const days = weekDays(new Date());
    const keys = days.map(keyOf);
    const todayKey = keyOf(new Date());
    if (!expanded) expanded = new Set([todayKey]);

    const all = readDiary().filter((x) => keys.indexOf(x.date) >= 0);
    itemIndex = new Map();
    all.forEach((x) => {
      const k = itemKey(x);
      if (!itemIndex.has(k)) itemIndex.set(k, x);
    });

    const byDay = new Map(keys.map((k) => [k, []]));
    all.slice()
      .sort((a, b) => (Number(a.time) || 0) - (Number(b.time) || 0))
      .forEach((x) => byDay.get(x.date).push(x));

    // 顶部总结
    const meals = all.length;
    const spend = all.reduce((s, x) => s + priceOf(x), 0);
    const kcal = all.reduce((s, x) => s + calOf(x), 0);
    const stallCount = new Set(all.map((x) => x.stall).filter(Boolean)).size;

    const rangeText = `${days[0].getMonth() + 1}月${days[0].getDate()}日 - ${days[6].getMonth() + 1}月${days[6].getDate()}日 · 周一至周日`;
    const rangeEl = modal.querySelector(".diary-range");
    if (rangeEl) rangeEl.textContent = rangeText;

    // 今日热量预算
    const goal = readGoal();
    const todayCal = byDay.get(todayKey).reduce((s, x) => s + calOf(x), 0);
    const over = todayCal > goal;
    const remaining = Math.round(goal - todayCal);
    const pct = goal > 0 ? Math.min(100, Math.round((todayCal / goal) * 100)) : 0;
    const goalOpts = CAL_GOALS.map((v) =>
      `<button type="button" class="diary-goal-opt${v === goal ? " is-on" : ""}" data-goal="${v}" aria-pressed="${v === goal}">${v}</button>`
    ).join("");
    const goalHtml = `
      <section class="diary-goal" aria-label="今天的热量预算">
        <div class="diary-goal-head">
          <strong>今天的热量</strong>
          <span class="diary-goal-num${over ? " is-over" : ""}">${fmtNum(todayCal)} / ${goal} kcal</span>
        </div>
        <div class="diary-goal-bar${over ? " is-over" : ""}" role="progressbar" aria-valuemin="0" aria-valuemax="${goal}" aria-valuenow="${Math.min(Math.round(todayCal), goal)}" aria-label="今天的热量进度">
          <span style="--diary-pct:${pct}%"></span>
        </div>
        <div class="diary-goal-foot">
          <span class="diary-goal-left">${over ? `超出 ${fmtNum(todayCal - goal)} kcal` : `还剩 ${remaining} kcal`}</span>
          <span>每天预算</span>
        </div>
        <div class="diary-goal-opts" role="group" aria-label="每日热量预算">${goalOpts}</div>
      </section>`;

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
    const dayCal = keys.map((k) => byDay.get(k).reduce((s, x) => s + calOf(x), 0));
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

    // 今天专属：补记 + 带着剩余热量去推荐
    const todayActions = `
      <div class="diary-today-act">
        <button type="button" class="diary-act" data-pick-open="1">${APP.icon("utensils", 15)}<span>补记一餐</span></button>
        <button type="button" class="diary-act is-primary" data-go="1">${APP.icon("flame", 15)}<span>带着剩余热量去推荐</span></button>
      </div>
      ${pickerHtml()}`;

    // 每天一块
    const dayRows = days.map((d, i) => {
      const k = keys[i];
      const list = byDay.get(k);
      const isToday = k === todayKey;
      const open = expanded.has(k);
      const daySpend = list.reduce((s, x) => s + priceOf(x), 0);
      const sum = list.length
        ? `<span class="diary-day-sum">¥${fmtMoney(daySpend)} · ${fmtNum(dayCal[i])} kcal</span>`
        : "";
      const items = list.map((x) => {
        const key = APP.esc(itemKey(x));
        return `
        <li class="diary-item">
          <span class="diary-item-text">
            <span class="diary-item-name">${APP.esc(x.name)}</span>
            <span class="diary-item-sub">${APP.esc(x.stall || "未记录档口")}</span>
          </span>
          <span class="diary-item-nums">
            <span class="diary-item-price">¥${fmtMoney(priceOf(x))}</span>
            <span class="diary-item-cal">${fmtNum(calOf(x))} kcal</span>
          </span>
          <button type="button" class="diary-item-del" data-del="${key}" aria-label="删除 ${APP.esc(x.name)}"><span aria-hidden="true">×</span></button>
        </li>`;
      }).join("");
      const empty = list.length
        ? `<ul class="diary-list">${items}</ul>`
        : `<p class="diary-empty">${isToday ? "今天还没点菜" : "这天没有记录"}</p>`;
      return `
        <section class="diary-day${isToday ? " is-today" : ""}">
          <button type="button" class="diary-day-head" data-day-toggle="${k}" aria-expanded="${open}" aria-controls="diaryBody-${k}">
            <span class="diary-day-name">${DAY_NAMES[i]}</span>
            <span class="diary-day-date">${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}</span>
            ${isToday ? '<span class="diary-today-tag">今天</span>' : ""}
            ${sum}
            <span class="diary-day-chev${open ? " is-open" : ""}" aria-hidden="true"></span>
          </button>
          <div class="diary-day-body" id="diaryBody-${k}"${open ? "" : " hidden"}>
            ${empty}
            ${isToday ? todayActions : ""}
          </div>
        </section>`;
    }).join("");

    const shareHtml = `
      <div class="diary-share">
        <button type="button" class="diary-share-btn" data-share="1">${APP.icon("sparkles", 16)}生成分享卡</button>
        <p class="diary-share-tip">1080×1350 图片，存下来发给饭搭子</p>
      </div>`;

    bodyHtml(
      goalHtml + statsHtml + chartHtml +
      `<div class="diary-days">${dayRows}</div>` +
      noteHtml(all, byDay, keys) + shareHtml
    );
    focusByKey(keepFocus);
  }

  function pickerHtml() {
    if (!picker.open) return "";
    if (picker.loading) {
      return `<div class="diary-pick"><p class="diary-pick-tip">正在挑几道适合补记的菜…</p></div>`;
    }
    if (picker.error || !picker.items.length) {
      return `<div class="diary-pick">
        <p class="diary-pick-tip">没找到能补记的菜，稍后再试。</p>
        <button type="button" class="diary-act" data-pick-close="1"><span>收起</span></button>
      </div>`;
    }
    const rows = picker.items.map((d, i) => `
      <button type="button" class="diary-pick-item" data-pick-add="${i}">
        <span class="diary-pick-name">${APP.esc(d.name)}</span>
        <span class="diary-pick-meta">¥${fmtMoney(Number(d.price) || 0)} · ${fmtNum(APP.calOf(d))} kcal</span>
      </button>`).join("");
    return `<div class="diary-pick">
      <div class="diary-pick-head">
        <strong>选一道补记到今天</strong>
        <button type="button" class="diary-pick-close" data-pick-close="1" aria-label="收起">×</button>
      </div>
      ${rows}
    </div>`;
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

  // —— 交互 ——
  function onClick(e) {
    const t = e.target;
    if (!t || !t.closest) return;
    if (t.closest("[data-close]")) { close(); return; }

    const goalBtn = t.closest("[data-goal]");
    if (goalBtn) {
      const v = Number(goalBtn.getAttribute("data-goal"));
      if (CAL_GOALS.indexOf(v) >= 0) { writeGoal(v); render(); }
      return;
    }
    const dayBtn = t.closest("[data-day-toggle]");
    if (dayBtn) {
      const k = dayBtn.getAttribute("data-day-toggle");
      if (!expanded) expanded = new Set([keyOf(new Date())]);
      if (expanded.has(k)) expanded.delete(k); else expanded.add(k);
      render();
      return;
    }
    const delBtn = t.closest("[data-del]");
    if (delBtn) { removeEntry(delBtn.getAttribute("data-del")); return; }

    if (t.closest("[data-pick-open]")) { openPicker(); return; }
    if (t.closest("[data-pick-close]")) { closePicker(); return; }
    const pickBtn = t.closest("[data-pick-add]");
    if (pickBtn) { addPicked(Number(pickBtn.getAttribute("data-pick-add"))); return; }

    if (t.closest("[data-go]")) { goWithRemaining(); return; }
    if (t.closest("[data-share]")) { shareCard(); return; }
  }

  function removeEntry(key) {
    const target = itemIndex.get(key);
    if (!target) return;
    const removed = APP.removeDiaryEntry(target);
    if (!removed) {
      APP.toast("这条记录已经不在了");
      render();
      return;
    }
    render();
    // 今天的记录删除后会从「今天吃过」里移除，这道菜重新回到推荐池
    APP.toast(target.date === keyOf(new Date()) ? "已删除，已放回推荐池" : "已删除", {
      label: "撤销",
      run: () => {
        APP.addDiaryEntry(removed);
        render();
      },
    });
  }

  function openPicker() {
    const favs = (APP.favorites() || [])
      .filter((f) => f && f.name)
      .slice(0, 5);
    if (favs.length) {
      picker = { open: true, loading: false, error: false, items: favs };
      render();
      return;
    }
    picker = { open: true, loading: true, error: false, items: [] };
    render();
    const ctx = APP.context() || {};
    Promise.resolve(APP.recommend(Object.assign({}, ctx, { mode: 3 })))
      .then((res) => {
        if (!picker.open) return; // 用户已经收起
        const cards = (res && res.data && res.data.cards) || [];
        const items = cards
          .map((c) => c && c.dish)
          .filter((d) => d && d.name)
          .slice(0, 3);
        picker = { open: true, loading: false, error: !items.length, items };
        if (entry) render();
      })
      .catch(() => {
        if (!picker.open) return;
        picker = { open: true, loading: false, error: true, items: [] };
        if (entry) render();
        APP.toast("没拿到候选菜，稍后再试");
      });
  }

  function closePicker() {
    picker = { open: false, loading: false, error: false, items: [] };
    render();
  }

  function addPicked(i) {
    const d = picker.items[i];
    if (!d || !d.name) return;
    APP.addDiaryEntry({
      date: keyOf(new Date()),
      id: d.id,
      name: d.name,
      price: Number(d.price) || 0,
      cal: APP.calOf(d),
      stall: d.stall || "",
      category: d.category || "",
      time: Date.now(),
    });
    picker = { open: false, loading: false, error: false, items: [] };
    render();
    APP.toast(`已补记 ${APP.esc(d.name)}，今天不再推荐它`);
  }

  function goWithRemaining() {
    const remaining = Math.round(readGoal() - todayKcal());
    if (remaining <= 0) {
      APP.toast("今天的热量预算已经用完，明天再吃好点");
      return;
    }
    entry = null; // goRecommend 会把弹窗栈一起关掉
    APP.goRecommend("低卡，今天还想吃 " + remaining + " kcal 以内", { decide: true });
  }

  // —— 分享卡：系统字体 + 原生 canvas，不引第三方库 ——
  function roundRect(ctx, x, y, w, h, r) {
    const rad = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.arcTo(x + w, y, x + w, y + h, rad);
    ctx.arcTo(x + w, y + h, x, y + h, rad);
    ctx.arcTo(x, y + h, x, y, rad);
    ctx.arcTo(x, y, x + w, y, rad);
    ctx.closePath();
  }
  function setFont(ctx, weight, size) {
    ctx.font = `${weight || 400} ${size}px ${FONT_FAMILY}`;
  }
  function drawText(ctx, str, x, y, size, weight, color, align) {
    setFont(ctx, weight, size);
    ctx.fillStyle = color || "#2b1a10";
    ctx.textAlign = align || "left";
    ctx.textBaseline = "alphabetic";
    ctx.fillText(str, x, y);
  }
  function fitSize(ctx, str, maxWidth, size, weight) {
    let s = size;
    setFont(ctx, weight, s);
    while (s > 18 && ctx.measureText(str).width > maxWidth) {
      s -= 2;
      setFont(ctx, weight, s);
    }
    return s;
  }

  function shareData() {
    const days = weekDays(new Date());
    const keys = days.map(keyOf);
    const all = readDiary().filter((x) => keys.indexOf(x.date) >= 0);
    const byDay = new Map(keys.map((k) => [k, []]));
    all.forEach((x) => byDay.get(x.date).push(x));
    const dayCal = keys.map((k) => byDay.get(k).reduce((s, x) => s + calOf(x), 0));
    const nameCount = new Map();
    all.forEach((x) => nameCount.set(x.name, (nameCount.get(x.name) || 0) + 1));
    let topName = "";
    let topN = 0;
    nameCount.forEach((n, name) => {
      if (n > topN) { topN = n; topName = name; }
    });
    return {
      keys,
      days,
      dayCal,
      meals: all.length,
      spend: all.reduce((s, x) => s + priceOf(x), 0),
      kcal: all.reduce((s, x) => s + calOf(x), 0),
      stalls: new Set(all.map((x) => x.stall).filter(Boolean)).size,
      topName,
      topN,
      range: `${days[0].getMonth() + 1}月${days[0].getDate()}日 - ${days[6].getMonth() + 1}月${days[6].getDate()}日`,
    };
  }

  function drawShareCard(ctx, m) {
    const bg = ctx.createLinearGradient(0, 0, 0, CARD_H);
    bg.addColorStop(0, "#fff6ea");
    bg.addColorStop(1, "#ffe7d2");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, CARD_W, CARD_H);

    ctx.save();
    ctx.shadowColor = "rgba(122, 62, 20, 0.12)";
    ctx.shadowBlur = 36;
    ctx.shadowOffsetY = 16;
    ctx.fillStyle = "#fffdf9";
    roundRect(ctx, 56, 56, CARD_W - 112, CARD_H - 112, 44);
    ctx.fill();
    ctx.restore();

    const left = 116;
    const right = CARD_W - 116;

    drawText(ctx, "本周食记", left, 208, 62, 700, "#7c2d12");
    drawText(ctx, `${m.range} · 周一至周日`, left, 262, 30, 400, "#a06a45");
    ctx.strokeStyle = "rgba(194, 65, 12, 0.16)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(left, 300);
    ctx.lineTo(right, 300);
    ctx.stroke();

    const cols = [
      { v: `${m.meals}`, l: "顿记录" },
      { v: `¥${fmtMoney(m.spend)}`, l: "本周花费" },
      { v: fmtNum(m.kcal), l: "kcal" },
      { v: `${m.stalls}`, l: "个档口" },
    ];
    const colW = (right - left) / cols.length;
    cols.forEach((c, i) => {
      const cx = left + colW * i + colW / 2;
      drawText(ctx, c.v, cx, 418, 56, 700, "#2b1a10", "center");
      drawText(ctx, c.l, cx, 466, 26, 400, "#8a6247", "center");
    });

    const chartTop = 560;
    const chartBottom = 900;
    const chartMax = Math.max(0, ...m.dayCal);
    const gap = 14;
    const barW = (right - left - gap * 6) / 7;
    m.days.forEach((d, i) => {
      const x = left + (barW + gap) * i;
      const c = m.dayCal[i];
      const h = chartMax && c > 0 ? Math.max(10, Math.round((c / chartMax) * (chartBottom - chartTop - 6))) : 0;
      if (h > 0) {
        ctx.fillStyle = "rgba(194, 65, 12, 0.06)";
        roundRect(ctx, x, chartTop, barW, chartBottom - chartTop, 16);
        ctx.fill();
        const g = ctx.createLinearGradient(0, chartBottom - h, 0, chartBottom);
        g.addColorStop(0, "#f0a26a");
        g.addColorStop(1, "#c2410c");
        ctx.fillStyle = g;
        roundRect(ctx, x, chartBottom - h, barW, h, 14);
        ctx.fill();
      } else {
        // 没吃的天只画一条底线：满高的浅色槽会被读成“每天都吃了很多”
        ctx.fillStyle = "rgba(194, 65, 12, 0.18)";
        roundRect(ctx, x + barW * 0.22, chartBottom - 6, barW * 0.56, 6, 3);
        ctx.fill();
      }
      drawText(ctx, DAY_NAMES[i], x + barW / 2, 952, 26, 400, "#a06a45", "center");
      if (c > 0) drawText(ctx, fmtNum(c), x + barW / 2, 1000, 22, 600, "#8a6247", "center");
    });

    let line;
    if (m.meals === 0) line = "这周还没有记录，点一次「就这个」就会记在这里。";
    else if (m.topN > 1) line = `最常吃：${m.topName} × ${m.topN}`;
    else line = "这周每样只吃了一次，还没吃腻的口味。";
    drawText(ctx, line, left, 1092, fitSize(ctx, line, right - left, 34, 600), 600, "#5b3a26");

    ctx.strokeStyle = "rgba(194, 65, 12, 0.14)";
    ctx.beginPath();
    ctx.moveTo(left, 1160);
    ctx.lineTo(right, 1160);
    ctx.stroke();
    drawText(ctx, "吃嘛？ · 本周食记", left, 1216, 26, 400, "#b08a6a");
    drawText(ctx, "每天吃什么，不用再纠结", right, 1216, 26, 400, "#b08a6a", "right");
  }

  // 预览层：iOS Safari / 微信内置浏览器对 a.download 支持差，生成后先给图，
  // 让用户能长按保存；支持 Web Share 的话直接调系统分享面板。
  function showSharePreview(url, blob, filename) {
    const old = document.getElementById("sharePreview");
    if (old) old.remove();
    let file = null;
    try {
      file = blob && typeof File === "function" ? new File([blob], filename, { type: "image/png" }) : null;
    } catch (e) { file = null; }
    let canShare = false;
    try {
      canShare = !!(file && navigator.canShare && navigator.canShare({ files: [file] }));
    } catch (e) { canShare = false; }

    const wrap = document.createElement("div");
    wrap.id = "sharePreview";
    wrap.className = "share-preview";
    wrap.innerHTML = `
      <div class="share-preview-backdrop" data-close="1"></div>
      <div class="share-preview-sheet" role="dialog" aria-modal="true" aria-label="分享卡预览">
        <div class="share-preview-head">
          <strong>分享卡预览</strong>
          <button type="button" class="modal-x" data-close="1" aria-label="关闭">❌</button>
        </div>
        <img class="share-preview-img" src="${url}" alt="本周食记分享卡">
        <p class="share-preview-tip">长按图片保存，或用下面的按钮</p>
        <div class="share-preview-actions">
          ${canShare ? '<button type="button" class="decide compact" data-act="share">分享</button>' : ""}
          <button type="button" class="ghost-btn compact" data-act="download">下载图片</button>
        </div>
      </div>`;
    document.body.appendChild(wrap);

    const close = () => {
      wrap.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      document.removeEventListener("keydown", onKey);
    };
    const onKey = (e) => { if (e.key === "Escape") close(); };
    document.addEventListener("keydown", onKey);

    wrap.addEventListener("click", (e) => {
      if (e.target.closest("[data-close]")) { close(); return; }
      const act = e.target.closest("[data-act]");
      if (!act) return;
      if (act.dataset.act === "download") {
        try {
          const a = document.createElement("a");
          a.href = url;
          a.download = filename;
          a.rel = "noopener";
          document.body.appendChild(a);
          a.click();
          a.remove();
          APP.toast("已开始下载");
        } catch (err) {
          APP.toast("下载失败，长按图片保存试试");
        }
        return;
      }
      if (act.dataset.act === "share" && file) {
        navigator.share({ files: [file], title: "本周食记", text: "这周吃了什么" })
          .then(close)
          .catch(() => { /* 用户取消分享不算失败 */ });
      }
    });
  }

  function shareCard() {
    const m = shareData();
    let canvas;
    let ctx;
    try {
      canvas = document.createElement("canvas");
      canvas.width = CARD_W;
      canvas.height = CARD_H;
      ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("no-2d-context");
      drawShareCard(ctx, m);
    } catch (e) {
      APP.toast("分享卡生成失败，请稍后再试");
      return;
    }

    const filename = `本周食记-${m.keys[0]}.png`;
    try {
      if (typeof canvas.toBlob === "function") {
        canvas.toBlob((blob) => {
          if (!blob) { APP.toast("分享卡生成失败，请稍后再试"); return; }
          showSharePreview(URL.createObjectURL(blob), blob, filename);
        }, "image/png");
      } else {
        const url = canvas.toDataURL("image/png");
        showSharePreview(url, null, filename);
      }
    } catch (e) {
      APP.toast("分享卡生成失败，请稍后再试");
    }
  }

  // —— 开关 ——
  function open() {
    ensureModal();
    expanded = new Set([keyOf(new Date())]);
    picker = { open: false, loading: false, error: false, items: [] };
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
