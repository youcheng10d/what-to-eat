// nearby.js — 周边美食（实验版）
// 边界：纯前端、无第三方库 / CDN，正文与列表离线可用；只有「浏览器定位」和「高德 URI 跳转」用到系统能力。
// 不接美团接口、不接高德商业 API Key；POI 为高德公开检索结果的离线快照，仅作演示。
(() => {
  "use strict";

  /* —————————— 1. 数据 —————————— */

  // 校园锚点：高德 POI「重庆城市科技学院永川校区」中心点（永川区光彩大道 368 号）
  const CAMPUS = { label: "校门（光彩大道368号）", lng: 105.889131, lat: 29.39391 };
  // 三期商业街锚点：三期那几家店的坐标均值，同样是内置坐标，选它不需要任何权限
  const STREET = { label: "三期商业街", lng: 105.889115, lat: 29.396066 };
  const WALK_M_PER_MIN = 75; // 步行约 75 米/分钟，用于换算步行分钟
  const GEO_TIMEOUT_MS = 6000; // 6 秒兜底：个别环境下 getCurrentPosition 既不回调也不抛错

  // 字段：名称 / 品类 / 人均（元，null=未知）/ 高德评分（5 分制，null=无）/ 坐标 / 位置备注
  // 坐标与人均、评分取自高德公开 POI 检索结果（2026-12 快照），distance 与步行分钟由 Haversine 现场算。
  const POIS = [
    { name: "陈小面", cat: "面馆", cost: 13, rating: null, lng: 105.889125, lat: 29.393925, where: "校内 · 光彩大道368号" },
    { name: "帽牌货冒菜（重庆城市科技学院店）", cat: "冒菜", cost: 19, rating: null, lng: 105.888125, lat: 29.393775, where: "校内 · 二食堂一带" },
    { name: "蜜雪冰城（城科7栋商业街店）", cat: "饮品", cost: 8, rating: 3.2, lng: 105.88944, lat: 29.394805, where: "7 栋商业街" },
    { name: "库迪咖啡（重庆城市科技学院店）", cat: "咖啡", cost: 9, rating: 3.4, lng: 105.88754, lat: 29.39291, where: "校内 · 教学楼一侧" },
    { name: "袁记云饺（重庆城市科技学院店）", cat: "饺子", cost: 23, rating: 3.8, lng: 105.889058, lat: 29.395957, where: "三期商业街" },
    { name: "塔斯汀中国汉堡（永川城市科技学院店）", cat: "汉堡", cost: 20, rating: 3.4, lng: 105.8891, lat: 29.395986, where: "三期商业街" },
    { name: "莱得快酸辣粉（三期商业街店）", cat: "米粉", cost: 17, rating: 3.2, lng: 105.88915, lat: 29.396031, where: "三期商业街" },
    { name: "皇尚吉祥馄饨（三期店）", cat: "馄饨", cost: 12, rating: 3.4, lng: 105.889129, lat: 29.396198, where: "三期商业街" },
    { name: "绝味鸭脖（城科店）", cat: "卤味", cost: 28, rating: 3.1, lng: 105.889174, lat: 29.396063, where: "三期商业街" },
    { name: "蒸美味中式简餐连锁", cat: "简餐", cost: 12, rating: 3.1, lng: 105.889079, lat: 29.396161, where: "三期商业街" },
    { name: "张家川兰州牛肉拉面", cat: "拉面", cost: 15, rating: 3.0, lng: 105.886275, lat: 29.393775, where: "校内 · 一食堂一侧" },
    { name: "四季轻食", cat: "轻食", cost: null, rating: 3.0, lng: 105.886375, lat: 29.393525, where: "校内 · 一食堂一侧" }
  ];

  /* —————————— 2. 工具函数 —————————— */

  const app = () => window.CHIMA_APP || null;

  // 文本转义：优先复用主应用实现，独立打开时退化为等价实现
  function esc(s) {
    const a = app();
    if (a && typeof a.esc === "function") return a.esc(s);
    return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  const toRad = (d) => (d * Math.PI) / 180;

  // 浏览器定位是 WGS-84，高德 POI 是 GCJ-02：直接算距离会偏几百米，先纠偏再比
  const GCJ_A = 6378245.0;
  const GCJ_EE = 0.00669342162296594323;
  function outOfChina(lng, lat) {
    return lng < 72.004 || lng > 137.8347 || lat < 0.8293 || lat > 55.8271;
  }
  function transformLat(x, y) {
    let r = -100 + 2 * x + 3 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
    r += (20 * Math.sin(6 * x * Math.PI) + 20 * Math.sin(2 * x * Math.PI)) * 2 / 3;
    r += (20 * Math.sin(y * Math.PI) + 40 * Math.sin(y / 3 * Math.PI)) * 2 / 3;
    r += (160 * Math.sin(y / 12 * Math.PI) + 320 * Math.sin(y * Math.PI / 30)) * 2 / 3;
    return r;
  }
  function transformLng(x, y) {
    let r = 300 + x + 2 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
    r += (20 * Math.sin(6 * x * Math.PI) + 20 * Math.sin(2 * x * Math.PI)) * 2 / 3;
    r += (20 * Math.sin(x * Math.PI) + 40 * Math.sin(x / 3 * Math.PI)) * 2 / 3;
    r += (150 * Math.sin(x / 12 * Math.PI) + 300 * Math.sin(x / 30 * Math.PI)) * 2 / 3;
    return r;
  }
  function wgs84ToGcj02(lng, lat) {
    if (outOfChina(lng, lat)) return { lng, lat };
    let dLat = transformLat(lng - 105, lat - 35);
    let dLng = transformLng(lng - 105, lat - 35);
    const radLat = lat / 180 * Math.PI;
    let magic = Math.sin(radLat);
    magic = 1 - GCJ_EE * magic * magic;
    const sqrtMagic = Math.sqrt(magic);
    dLat = (dLat * 180) / ((GCJ_A * (1 - GCJ_EE)) / (magic * sqrtMagic) * Math.PI);
    dLng = (dLng * 180) / (GCJ_A / sqrtMagic * Math.cos(radLat) * Math.PI);
    return { lng: lng + dLng, lat: lat + dLat };
  }

  // Haversine 球面距离，返回米
  function haversine(a, b) {
    const R = 6371000;
    const dLat = toRad(b.lat - a.lat);
    const dLng = toRad(b.lng - a.lng);
    const s = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(s));
  }

  const walkMin = (m) => Math.max(1, Math.round(m / WALK_M_PER_MIN));

  function distText(m) {
    // 校内店铺贴着校园锚点，写「2 米」既不可信也不好看，统一收口成区间
    if (m < 50) return "50 米内";
    if (m < 1000) return `${Math.round(m)} 米`;
    return `${(m / 1000).toFixed(1)} 公里`;
  }

  // 高德 URI 协议：无需 Key，交给系统/浏览器打开地图
  function amapUrl(p) {
    return `https://uri.amap.com/marker?position=${p.lng},${p.lat}&name=${encodeURIComponent(p.name)}`;
  }

  // file:// 直接打开的离线单文件：定位在这种环境里几乎必然失败，先判断再决定要不要申请
  function isFileProtocol() {
    try {
      return location.protocol === "file:";
    } catch (e) {
      return false;
    }
  }

  const BTN_IDLE = "📍 我的位置";

  /* —————————— 3. 弹窗骨架 —————————— */

  let modal = null;
  let entry = null;
  let origin = "campus"; // campus = 校门 / street = 三期商业街 / me = 我的位置
  let userPos = null; // 定位成功后的用户坐标（GCJ-02）
  let geoBusy = false;

  function buildModal() {
    const wrap = document.createElement("div");
    wrap.className = "modal nearby-modal";
    wrap.id = "nearbyModal";
    wrap.hidden = true;
    wrap.innerHTML = `
      <div class="modal-backdrop" data-close="1"></div>
      <div class="modal-sheet" role="dialog" aria-modal="true" aria-labelledby="nearbyTitle">
        <div class="modal-head">
          <div>
            <h2 id="nearbyTitle">周边美食</h2>
            <p>重庆城市科技学院 · 永川校区周边 <span class="nearby-tag">实验</span></p>
          </div>
          <button type="button" class="modal-x" data-close="1" aria-label="关闭">❌</button>
        </div>
        <div class="modal-body">
          <div class="nearby-actions">
            <span class="nearby-origin-label" id="nearbyOriginLabel">选择起点</span>
            <div class="nearby-origin" role="group" aria-labelledby="nearbyOriginLabel">
              <button type="button" class="nearby-chip is-on" id="nearbyCampusBtn" data-origin="campus" aria-pressed="true">🏫 校门</button>
              <button type="button" class="nearby-chip" id="nearbyStreetBtn" data-origin="street" aria-pressed="false">🏬 三期商业街</button>
              <button type="button" class="nearby-chip nearby-locate" id="nearbyLocateBtn" data-origin="me" aria-pressed="false">${BTN_IDLE}</button>
            </div>
            <p class="nearby-status" id="nearbyStatus" role="status" aria-live="polite" data-kind="info">当前按校门坐标排序，未申请定位。</p>
          </div>

          <p class="nearby-source">数据来源：<b>示例 / 离线缓存</b>（高德公开 POI 快照，仅作演示，<b>不接入美团接口</b>）。</p>
          <ol class="nearby-list" id="nearbyList"></ol>

          <div class="nearby-boundary">
            <p class="nearby-boundary-title">能力边界</p>
            <ul>
              <li>校门、三期商业街是内置坐标，选中即排序，<b>不需要任何权限</b>。</li>
              <li>只有点「我的位置」才会申请一次浏览器定位；坐标仅在本页参与排序，不上传、不保存。</li>
              <li>浏览器拒绝授权、设备取不到位置或 6 秒没返回，都会退回校门排序，按钮可重试。</li>
              <li>用 file:// 直接打开的离线单文件不支持定位，自动按校门排序。</li>
              <li>名单是离线固化数据，不是实时营业信息，价格与评分可能与今天不一致。</li>
              <li>「打开地图」使用高德 URI 协议，无需 Key；装了高德地图会唤起 App，否则打开网页版。</li>
            </ul>
            <p class="nearby-boundary-title">后续可接入</p>
            <ul>
              <li>高德 / 腾讯地图 Web 服务 POI 检索：需申请 Key，可拿到真实营业状态、电话、距离矩阵。</li>
              <li>美团开放平台：需企业资质审核 + 应用 Key + 签约，个人演示环境无法调用，本次不接。</li>
            </ul>
          </div>
        </div>
      </div>`;
    document.body.appendChild(wrap);

    // 关闭：× 与蒙层；ESC 由主应用的统一弹窗栈处理
    wrap.addEventListener("click", (e) => {
      if (e.target.closest("[data-close]")) close();
    });

    const campusBtn = wrap.querySelector("#nearbyCampusBtn");
    if (campusBtn) campusBtn.addEventListener("click", () => setOrigin("campus"));
    const streetBtn = wrap.querySelector("#nearbyStreetBtn");
    if (streetBtn) streetBtn.addEventListener("click", () => setOrigin("street"));
    const meBtn = wrap.querySelector("#nearbyLocateBtn");
    if (meBtn) meBtn.addEventListener("click", locate);
    return wrap;
  }

  /* —————————— 4. 渲染 —————————— */

  const anchorOf = () => (origin === "me" && userPos ? userPos : origin === "street" ? STREET : CAMPUS);
  const distLabelOf = () => (origin === "me" && userPos ? "距你" : origin === "street" ? "距三期" : "距校门");
  // 降级时说明「保持的是谁的排序」，不能一律写校门
  const keptLabelOf = () => (origin === "me" && userPos ? "上次定位" : origin === "street" ? "三期商业街" : "校门");

  function rowHtml(p, dist, idx, label) {
    const cost = p.cost == null ? "人均未知" : `人均 ¥${p.cost}`;
    const rate = p.rating == null ? "暂无评分" : `评分 ${p.rating.toFixed(1)}`;
    return `
      <li class="nearby-item">
        <span class="nearby-rank" aria-hidden="true">${idx + 1}</span>
        <div class="nearby-main">
          <div class="nearby-name-row">
            <span class="nearby-name">${esc(p.name)}</span>
            <span class="nearby-cat">${esc(p.cat)}</span>
          </div>
          <div class="nearby-meta">
            <span>${esc(cost)}</span>
            <span>${esc(rate)}</span>
            <span class="nearby-where">${esc(p.where)}</span>
          </div>
          <div class="nearby-dist">${esc(label)}约 ${esc(distText(dist))} · 步行约 ${walkMin(dist)} 分钟</div>
        </div>
        <a class="nearby-map" href="${esc(amapUrl(p))}" target="_blank" rel="noopener">打开地图<span aria-hidden="true"> ↗</span></a>
      </li>`;
  }

  function render() {
    if (!modal) return;
    const anchor = anchorOf();
    const label = distLabelOf();
    const rows = POIS.map((p) => ({ p, d: haversine(anchor, p) })).sort((a, b) => a.d - b.d);
    const list = modal.querySelector("#nearbyList");
    if (list) list.innerHTML = rows.map((r, i) => rowHtml(r.p, r.d, i, label)).join("");
  }

  function setStatus(text, kind) {
    if (!modal) return;
    const el = modal.querySelector("#nearbyStatus");
    if (!el) return;
    el.textContent = text;
    el.dataset.kind = kind || "info";
  }

  function setBtn(text, disabled) {
    if (!modal) return;
    const btn = modal.querySelector("#nearbyLocateBtn");
    if (!btn) return;
    btn.textContent = text;
    btn.disabled = !!disabled;
  }

  // 三个起点按钮的高亮 / aria-pressed 必须和真实起点一致
  function syncChips() {
    if (!modal) return;
    [["campus", "#nearbyCampusBtn"], ["street", "#nearbyStreetBtn"], ["me", "#nearbyLocateBtn"]].forEach(([key, sel]) => {
      const b = modal.querySelector(sel);
      if (!b) return;
      const on = origin === key;
      b.classList.toggle("is-on", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    });
  }

  function setOrigin(next) {
    if (geoBusy || !modal) return;
    origin = next;
    syncChips();
    render();
    setStatus(
      next === "street"
        ? "已按三期商业街坐标排序（内置坐标，无需定位）。"
        : "已按校门坐标排序（内置坐标，无需定位）。",
      "ok"
    );
  }

  /* —————————— 5. 定位 —————————— */

  // 先问权限：denied 直接给可执行提示，不进 loading；权限 API 不可用则返回 unknown 走老路
  async function readGeoPermission() {
    try {
      const perms = navigator.permissions;
      if (!perms || typeof perms.query !== "function") return "unknown";
      const st = await perms.query({ name: "geolocation" });
      const state = st && st.state;
      if (state === "denied" || state === "granted") return state;
      return "prompt";
    } catch (e) {
      return "unknown";
    }
  }

  function locate() {
    // 只在用户显式点击后申请定位，避免打开弹窗就弹授权框
    if (geoBusy || !modal) return;

    if (isFileProtocol()) {
      // 离线单文件：不调定位，直接退回内置校门坐标，列表照常可用
      origin = "campus";
      userPos = null;
      syncChips();
      render();
      setStatus("离线版不支持定位，已按校门排序。", "warn");
      return;
    }

    geoBusy = true;

    readGeoPermission().then((perm) => {
      if (perm === "denied") {
        // 已被拒绝：按钮不动、不进 loading，直接告诉用户去哪儿放行
        geoBusy = false;
        setStatus("浏览器已拒绝定位，请在地址栏/系统设置允许后重试。", "warn");
        setBtn(BTN_IDLE, false);
        return;
      }

      if (!navigator.geolocation || typeof navigator.geolocation.getCurrentPosition !== "function") {
        geoBusy = false;
        setStatus(`当前浏览器不支持定位，继续按${keptLabelOf()}坐标排序。`, "warn");
        setBtn(BTN_IDLE, false);
        return;
      }

      let settled = false;
      let watchdog = 0;
      setBtn("定位中…", true);
      setStatus("正在请求定位…", "loading");

      const finish = (ok, text, kind) => {
        if (settled) return;
        settled = true;
        geoBusy = false;
        clearTimeout(watchdog);
        setStatus(text, ok ? "ok" : kind || "warn");
        setBtn(BTN_IDLE, false);
        syncChips();
      };

      // 失败一律退回当前起点，绝不把按钮留在 loading 里
      const fail = (why) => finish(false, `${why}，已保持${keptLabelOf()}排序。`);

      try {
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            if (settled) return;
            // 先 WGS-84 → GCJ-02，再和高德坐标点比距离
            const c = wgs84ToGcj02(pos.coords.longitude, pos.coords.latitude);
            const far = haversine(CAMPUS, c);
            // 明显不在校园附近（>60km）视为定位漂移，不让它把整张榜单打乱
            if (far > 60000) {
              finish(false, `定位点距校园约 ${Math.round(far / 1000)} 公里，疑似定位不准，已保持${keptLabelOf()}排序。`);
              return;
            }
            origin = "me";
            userPos = c;
            render();
            finish(true, `已按你的位置排序（距校园约 ${(far / 1000).toFixed(1)} 公里）。`);
          },
          (err) => {
            // 1 = 用户拒绝；2 = 设备取不到位置；3 = 浏览器自己的超时
            const why =
              { 1: "你拒绝了定位授权，请在地址栏/系统设置允许后重试", 2: "设备暂时无法获取位置", 3: "浏览器定位超时" }[
                err && err.code
              ] || "定位失败";
            fail(why);
          },
          { enableHighAccuracy: false, timeout: GEO_TIMEOUT_MS - 1000, maximumAge: 60000 }
        );
      } catch (e) {
        fail("定位调用异常");
      }

      // 兜底：个别环境下既不回调也不抛错，6 秒强制收尾，保证按钮不卡死
      watchdog = setTimeout(() => {
        if (settled) return;
        fail("定位超时");
      }, GEO_TIMEOUT_MS);
    });
  }

  /* —————————— 6. 开关 —————————— */

  function open() {
    const a = app();
    if (!a || typeof a.openModal !== "function") return;
    if (!modal) modal = buildModal();
    if (entry && !entry.closed) return;
    syncChips();
    render();
    entry = a.openModal(modal, { dismissible: "soft" });
  }

  function close() {
    const a = app();
    if (entry && a && typeof a.closeModal === "function") a.closeModal(entry);
    entry = null;
  }

  function bind() {
    const btn = document.getElementById("featNearbyBtn");
    if (btn) btn.addEventListener("click", open);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", bind);
  else bind();
})();
