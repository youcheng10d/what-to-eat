/* boot.js — 国赛启动页控制器
   职责：300ms gate、A/C 选择、可中断收尾、防跳、8s 提示、20s 兜底、离开时停 canvas。
   不依赖任何框架；A/C 只动 transform/opacity，canvas 只在启动页显示期间跑。 */
(function () {
  "use strict";

  var boot = document.getElementById("bootScreen");
  if (!boot) return;
  window.__CHIMA_BOOT_ACTIVE__ = true;
  var stage = boot.querySelector(".boot-stage");
  var brand = document.getElementById("bootBrand");
  var statusEl = document.getElementById("bootStatus");
  var mist = document.getElementById("bootMist");

  var VERSION = "20261202-b";
  var BASE = "assets/boot/";
  var GATE = 300;
  var MIN_VISIBLE = 520;
  var ORBIT = 2300;
  var T0 = typeof window.__CHIMA_BOOT_T0__ === "number" ? window.__CHIMA_BOOT_T0__ : performance.now();
  var MAP = window.__BOOT_ASSET_MAP__ || {};
  var reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  // 离线单文件里数据是内联的，DCL 时早已 ready；file:// 下让 A/C 按完整时间轴走一次，
  // 否则开场刚起就被“已就绪”截断。
  var forcePlay = location.protocol === "file:";
  var SESSION_KEY = "wte.bootASeen";
  function todayKey() {
    var d = new Date();
    return d.getFullYear() + "-" + (d.getMonth() + 1) + "-" + d.getDate();
  }
  // 用 localStorage 记「今天已看过 A」：当天内冷启动重开都算回访→C；跨天首访仍走 A。
  // 隐私模式禁用 localStorage 时回退 sessionStorage（同会话内刷新算回访）。
  var seenA = false;
  try { seenA = localStorage.getItem(SESSION_KEY) === todayKey(); }
  catch (e) { try { seenA = sessionStorage.getItem(SESSION_KEY) === "1"; } catch (e2) { seenA = false; } }

  // 只认显式就绪标记；离线单文件里 data.js 在 boot.js 之前执行，
  // 不能因为 window.DB 已存在就误判“应用已就绪”。
  var ready = !!window.__CHIMA_READY__;
  var started = false;
  var done = false;
  var variant = null;
  var timers = [];
  var smoke = null;
  var clouds = null;
  var aStart = 0;
  var aPending = false;
  var aClosing = false;
  var aReadyScheduled = false;
  var cStart = 0;
  var cPending = false;
  var cLifted = false;
  var cImprinted = false;
  var cStatic = false;

  function now() { return performance.now(); }
  function after(ms, fn) {
    var id = setTimeout(fn, Math.max(0, ms));
    timers.push(id);
    return id;
  }
  function clearTimers() {
    while (timers.length) clearTimeout(timers.pop());
  }
  function setStatus(text) {
    if (statusEl) statusEl.textContent = text;
  }
  function add(el, cls) { if (el) el.classList.add(cls); }
  function remove(el, cls) { if (el) el.classList.remove(cls); }
  function asset(name) {
    return MAP[name] || (BASE + name + "?v=" + VERSION);
  }

  // 纸纹背景不阻塞：先保留 CSS 渐变，图片到了再叠上去；快载时不会白下 65KB
  function applyPaper() {
    var img = new Image();
    img.onload = function () {
      boot.style.backgroundImage =
        'linear-gradient(rgba(70, 30, 15, 0.16), rgba(70, 30, 15, 0.16)), url("' + img.src + '")';
      boot.style.backgroundSize = "auto, cover";
      boot.style.backgroundPosition = "center, center";
    };
    img.src = asset("bg-paper.webp");
  }

  /* —— CSS 到达后再插 A/C DOM，避免无样式闪一下 —— */
  function whenCss(cb) {
    var link = document.getElementById("bootCss");
    if (!link || link.sheet || link.getAttribute("data-inline") === "1") { cb(true); return; }
    var settled = false;
    function finish(ok) {
      if (settled) return;
      settled = true;
      cb(ok);
    }
    link.addEventListener("load", function () { finish(true); }, { once: true });
    link.addEventListener("error", function () { finish(false); }, { once: true });
    setTimeout(function () { finish(!!link.sheet); }, 1500);
  }

  function waitAssets(names) {
    return Promise.all(names.map(function (name) {
      return new Promise(function (resolve, reject) {
        var img = new Image();
        var timer = setTimeout(function () { reject(new Error("timeout:" + name)); }, 2500);
        img.onload = function () {
          clearTimeout(timer);
          if (img.decode) {
            img.decode().then(function () { resolve(img); }, function () { resolve(img); });
          } else {
            resolve(img);
          }
        };
        img.onerror = function () {
          clearTimeout(timer);
          reject(new Error("load:" + name));
        };
        img.src = asset(name);
      });
    }));
  }

  /* —— 就绪 ——
     ready 只决定收尾时机，不再用来跳过动画：用户已确认首访 A / 回访 C
     都必须保证可见。0–300ms 仍走静态纸底（由 gate 控制），到点一律启动 A/C。 */
  function markReady() {
    if (ready) return;
    ready = true;
    if (!started) return;            // 等 gate 到点启动 A/C
    if (variant === "a") aReady();
    else if (variant === "c") cReady();
    // variant 未定（CSS 还在加载）：交给 whenCb→startA/startC，它们会读到 ready
  }
  window.addEventListener("chima:app-ready", markReady);
  document.addEventListener("DOMContentLoaded", function () {
    if (window.DB_REAL || window.DB) markReady();
    else after(60, function () { if (window.DB_REAL || window.DB) markReady(); });
  });
  if (document.readyState !== "loading" && (window.DB_REAL || window.DB)) markReady();

  /* —— gate：到点一律启动 A/C，保证动画可见；只有 CSS 加载失败才回退静态 —— */
  var elapsed = now() - T0;
  after(Math.max(0, GATE - elapsed), function () {
    if (done) return;
    startVariant();
  });
  after(8000, function () {
    if (!done && !ready) setStatus("网络有点慢，还在翻菜谱…");
  });
  after(20000, function () { if (!done) reveal(false); });

  function staticReveal() {
    var wait = Math.max(0, MIN_VISIBLE - (now() - T0));
    after(wait, function () { reveal(false); });
  }
  function revealAfter(ms) {
    after(Math.max(ms, MIN_VISIBLE - (now() - T0)), function () { reveal(false); });
  }

  function startVariant() {
    if (started || done) return;
    started = true;
    whenCss(function (cssOK) {
      if (done) return;
      if (!cssOK) { staticReveal(); return; } // 仅 CSS 加载失败才回退静态
      applyPaper();
      if (reduced) {
        variant = "c";
        startC(true);
        return;
      }
      if (seenA) {
        variant = "c";
        startC(false);
      } else {
        variant = "a";
        startA();
      }
    });
  }

  /* —— A：蒸汽饭盒 —— */
  function startA() {
    boot.classList.remove("is-static", "is-c");
    boot.classList.add("is-a");
    waitAssets(["lunchbox.webp", "lunchbox-open.webp", "lunchbox-lid.webp", "smoke.webp"]).then(function (imgs) {
      if (done) return;
      try { localStorage.setItem(SESSION_KEY, todayKey()); }
      catch (e) { try { sessionStorage.setItem(SESSION_KEY, "1"); } catch (e2) { /* 隐私模式忽略 */ } }
      buildA(imgs);
      beginA(imgs);
    }).catch(function () {
      if (done) return;
      boot.classList.remove("is-a");
      variant = "c";
      startC(false);
    });
  }

  function buildA(imgs) {
    var box = document.createElement("div");
    box.className = "lunchbox";
    box.id = "bootLunchbox";
    var closed = document.createElement("img");
    closed.className = "box-img box-closed";
    closed.alt = "";
    closed.src = imgs[0].src;
    var open = document.createElement("img");
    open.className = "box-img box-open";
    open.alt = "";
    open.src = imgs[1].src;
    var lid = document.createElement("img");
    lid.className = "lid-3d";
    lid.alt = "";
    lid.src = imgs[2].src;
    box.appendChild(closed);
    box.appendChild(open);
    box.appendChild(lid);
    stage.insertBefore(box, brand);

    var cloudCanvas = document.createElement("canvas");
    cloudCanvas.className = "boot-cloud";
    cloudCanvas.setAttribute("aria-hidden", "true");
    var smokeCanvas = document.createElement("canvas");
    smokeCanvas.className = "boot-smoke";
    smokeCanvas.setAttribute("aria-hidden", "true");
    boot.appendChild(cloudCanvas);
    boot.appendChild(smokeCanvas);

    clouds = new CloudFX(cloudCanvas, imgs[3]);
    smoke = new SmokeFX(smokeCanvas, box, imgs[3]);
  }

  function beginA(imgs) {
    aStart = now();
    setStatus("正在烹饪…");
    clouds.start();
    smoke.startOrbit(ORBIT);
    after(ORBIT * 0.32, function () { tick(); });
    after(ORBIT * 0.68, function () { tick(); });
    after(ORBIT * 0.55, function () { if (!done) setStatus("快好了…"); });
    if (ready || aPending) aReady();
    void imgs;
  }

  function tick() {
    var box = document.getElementById("bootLunchbox");
    if (!box || done) return;
    add(box, "is-tick");
    after(240, function () { remove(box, "is-tick"); });
  }

  function aReady() {
    if (done) return;
    if (!aStart) { aPending = true; return; }
    if (aClosing || aReadyScheduled) return;
    aReadyScheduled = true;
    if (forcePlay) {
      after(Math.max(0, ORBIT - (now() - aStart)), function () { closeA(); });
      return;
    }
    // 首访：A 到点（gate 300ms）一律启动，ready 只影响收尾时机——保证至少
    // 播到蒸汽环成形（45% ≈ 1035ms）再收尾，不再因 ready 来得早就白雾跳过，
    // 否则真机快载下 A 的蒸汽环绕/开盖永远看不到。
    var formAt = ORBIT * 0.45;
    var t = now() - aStart;
    after(Math.max(0, formAt - t), function () { closeA(); });
  }

  function closeA() {
    if (aClosing || done) return;
    aClosing = true;
    var box = document.getElementById("bootLunchbox");
    if (box) {
      remove(box, "is-tick");
      add(box, "is-rattle-soft");
    }
    setStatus("快好了…");
    after(600, function () {
      if (box) { remove(box, "is-rattle-soft"); add(box, "is-rattle-hard"); }
      setStatus("马上开盖…");
    });
    after(900, function () {
      if (box) {
        remove(box, "is-rattle-soft");
        remove(box, "is-rattle-hard");
        add(box, "is-open");
      }
      setStatus("开盖啦");
      if (smoke) smoke.startReturn(800);
    });
    after(1700, function () {
      setStatus("开饭啦");
      add(mist, "is-burst");
    });
    after(2250, function () { reveal(false); });
  }

  /* —— C：红玺按压 —— */
  function startC(staticMode) {
    cStatic = !!staticMode;
    boot.classList.remove("is-static", "is-a");
    boot.classList.add("is-c");
    setStatus(staticMode ? "开饭啦" : "正在备菜…");
    // 图片先到位再开始按压，避免先看到一个白框
    waitAssets(["seal.webp", "seal-imprint.webp"]).then(function (imgs) {
      if (done) return;
      buildC(imgs);
      cStart = now();
      if (staticMode) {
        if (ready) cReady();
        return;
      }
      after(80, function () { add(boot.querySelector(".seal-stage"), "is-press"); });
      after(900, liftC);
      if (ready || cPending) cReady();
    }).catch(function () {
      if (!done) reveal(false);
    });
  }

  function buildC(imgs) {
    var sealStage = document.createElement("div");
    sealStage.className = "seal-stage";
    sealStage.innerHTML =
      '<div class="seal-wrap">' +
        '<div class="seal-shadow"></div>' +
        '<img class="seal-imprint" alt="" />' +
        '<img class="seal-3d" alt="" />' +
        '<div class="seal-ring"></div>' +
      '</div>';
    sealStage.querySelector(".seal-3d").src = imgs[0].src;
    sealStage.querySelector(".seal-imprint").src = imgs[1].src;
    stage.insertBefore(sealStage, brand);
  }

  function cReady() {
    if (done) return;
    if (!cStart) { cPending = true; return; }
    if (cStatic) {
      revealAfter(300);
      return;
    }
    if (forcePlay) {
      if (cImprinted) {
        after(Math.max(0, 2500 - (now() - cStart)), function () { reveal(false); });
      }
      return;
    }
    var t = now() - cStart;
    if (cImprinted) {
      revealAfter(600);
      return;
    }
    if (cLifted) return;
    if (t < 680) {
      after(680 - t, liftC);
    } else {
      liftC();
    }
  }

  function liftC() {
    if (cLifted || done) return;
    cLifted = true;
    var seal = boot.querySelector(".seal-stage");
    add(seal, "is-lift");
    setStatus("开饭啦");
    after(550, imprintC);
  }

  function imprintC() {
    if (cImprinted || done) return;
    cImprinted = true;
    var seal = boot.querySelector(".seal-stage");
    var imprint = boot.querySelector(".seal-imprint");
    add(seal, "is-imprint");
    after(300, function () {
      add(imprint, "is-imprinted");
      if (forcePlay && ready) {
        after(Math.max(0, 2500 - (now() - cStart)), function () { reveal(false); });
      } else if (ready) {
        revealAfter(600);
      } else {
        add(imprint, "is-waiting");
      }
    });
  }

  /* —— 收尾 —— */
  function reveal(withMist) {
    if (done) return;
    done = true;
    clearTimers();
    if (clouds) clouds.stop();
    if (smoke) smoke.reset();
    if (withMist) add(mist, "is-burst");
    function fade() {
      boot.classList.add("is-revealing");
      document.body.classList.remove("is-booting");
      var app = document.querySelector(".app");
      if (app) app.removeAttribute("aria-busy");
      window.__CHIMA_BOOT_DONE__ = true;
      try { window.dispatchEvent(new Event("chima:boot-done")); } catch (e) { /* 旧浏览器忽略 */ }
      setTimeout(function () {
        boot.hidden = true;
        if (boot.parentNode) boot.parentNode.removeChild(boot);
      }, 520);
    }
    if (withMist && mist) setTimeout(fade, 450);
    else fade();
  }

  /* —— 背景云 —— */
  function CloudFX(canvas, sprite) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.sprite = sprite;
    this.raf = null;
    this.dpr = Math.min(window.devicePixelRatio || 1, 1.25);
    this.clouds = [];
    for (var i = 0; i < 4; i++) {
      this.clouds.push({
        x: 0.08 + Math.random() * 0.84,
        y: 0.1 + Math.random() * 0.8,
        r: 0.2 + Math.random() * 0.24,
        alpha: 0.08 + Math.random() * 0.08,
        phase: Math.random() * Math.PI * 2,
        speed: 0.00018 + Math.random() * 0.00022
      });
    }
    this.resize();
    var self = this;
    window.addEventListener("resize", function () { self.resize(); });
  }
  CloudFX.prototype.resize = function () {
    var w = window.innerWidth;
    if (this.w === w && this.canvas.width) return;
    var h = window.innerHeight;
    this.w = w;
    this.h = h;
    this.canvas.width = Math.round(w * this.dpr);
    this.canvas.height = Math.round(h * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  };
  CloudFX.prototype.start = function () {
    if (this.raf) return;
    var self = this;
    var loop = function (t) { self.draw(t); self.raf = requestAnimationFrame(loop); };
    this.raf = requestAnimationFrame(loop);
  };
  CloudFX.prototype.stop = function () {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = null;
  };
  CloudFX.prototype.draw = function (now) {
    var ctx = this.ctx;
    ctx.clearRect(0, 0, this.w, this.h);
    if (!this.sprite || !this.sprite.complete || !this.sprite.naturalWidth) return;
    for (var i = 0; i < this.clouds.length; i++) {
      var c = this.clouds[i];
      var x = c.x * this.w + Math.sin(now * c.speed + c.phase) * 46;
      var y = c.y * this.h + Math.cos(now * c.speed * 0.8 + c.phase) * 20;
      var size = c.r * Math.min(this.w, this.h) * 1.6;
      ctx.save();
      ctx.globalAlpha = c.alpha;
      ctx.translate(x, y);
      ctx.rotate(c.phase + now * c.speed * 0.18);
      ctx.drawImage(this.sprite, -size / 2, -size / 2, size, size);
      ctx.restore();
    }
  };

  /* —— 蒸汽 —— */
  function SmokeFX(canvas, anchorEl, sprite) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.anchorEl = anchorEl;
    this.sprite = sprite;
    this.dpr = Math.min(window.devicePixelRatio || 1, 1.25);
    this.raf = null;
    this.mode = "idle";
    this.orbitStart = 0;
    this.orbitDur = ORBIT;
    this.returnStart = 0;
    this.returnDur = 700;
    this.burstStart = 0;
    this.ribbon = [];
    this.puffs = [];
    this.all = [];
    this.burstParticles = [];
    this.resize();
    var self = this;
    window.addEventListener("resize", function () { self.resize(); });
  }
  SmokeFX.prototype.resize = function () {
    var w = window.innerWidth;
    if (this.w === w && this.canvas.width) return;
    var h = window.innerHeight;
    this.w = w;
    this.h = h;
    this.canvas.width = Math.round(w * this.dpr);
    this.canvas.height = Math.round(h * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  };
  SmokeFX.prototype.anchor = function () {
    var r = this.anchorEl.getBoundingClientRect();
    this.cx = r.left + r.width / 2;
    this.cy = r.top + r.height / 2;
  };
  SmokeFX.prototype.makeParticles = function () {
    var i;
    this.ribbon = [];
    for (i = 0; i < 32; i++) {
      this.ribbon.push({
        a: (i / 32) * Math.PI * 2 + (Math.random() - 0.5) * 0.1,
        r: 118 + Math.random() * 24,
        size: 110 + Math.random() * 50,
        alpha: 0.24 + Math.random() * 0.1,
        rot: Math.random() * Math.PI * 2,
        wobble: Math.random() * Math.PI * 2,
        emit: (i / 32) * 0.3 + Math.random() * 0.03
      });
    }
    this.puffs = [];
    for (i = 0; i < 5; i++) {
      this.puffs.push({
        a: Math.random() * Math.PI * 2,
        r: 120 + Math.random() * 24,
        size: 160 + Math.random() * 60,
        alpha: 0.1 + Math.random() * 0.06,
        rot: Math.random() * Math.PI * 2,
        wobble: Math.random() * Math.PI * 2,
        emit: 0.04 + Math.random() * 0.24
      });
    }
    this.all = this.ribbon.concat(this.puffs);
  };
  SmokeFX.prototype.startOrbit = function (ms) {
    this.anchor();
    this.mode = "orbit";
    this.orbitStart = performance.now();
    this.orbitDur = ms;
    this.makeParticles();
    this.startLoop();
  };
  SmokeFX.prototype.startReturn = function (ms) {
    this.mode = "return";
    this.returnStart = performance.now();
    this.returnDur = ms;
    this.startLoop();
  };
  SmokeFX.prototype.startLoop = function () {
    if (this.raf) return;
    var self = this;
    var loop = function (t) { self.draw(t); self.raf = requestAnimationFrame(loop); };
    this.raf = requestAnimationFrame(loop);
  };
  SmokeFX.prototype.reset = function () {
    this.mode = "idle";
    this.ribbon = [];
    this.puffs = [];
    this.all = [];
    this.burstParticles = [];
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = null;
    if (this.ctx) this.ctx.clearRect(0, 0, this.w, this.h);
  };
  SmokeFX.prototype.drawSprite = function (x, y, size, alpha, rot) {
    var ctx = this.ctx;
    if (!this.sprite || !this.sprite.complete || !this.sprite.naturalWidth) return;
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
    ctx.translate(x, y);
    ctx.rotate(rot || 0);
    ctx.drawImage(this.sprite, -size / 2, -size / 2, size, size);
    ctx.restore();
  };
  SmokeFX.prototype.draw = function (now) {
    var ctx = this.ctx;
    ctx.clearRect(0, 0, this.w, this.h);
    var i, p, t, e, angle, ringX, ringY, x, y, breathe, local;
    if (this.mode === "orbit") {
      t = Math.max(0, Math.min(1, (now - this.orbitStart) / this.orbitDur));
      var form = 0.45;
      var spin = Math.max(0, Math.min(1, (t - form) / (1 - form)));
      var rot = Math.PI * 2 * (spin < 0.5 ? 4 * spin * spin * spin : 1 - Math.pow(-2 * spin + 2, 3) / 2);
      var ventX = this.cx;
      var ventY = this.cy - 52;
      for (i = 0; i < this.ribbon.length; i++) {
        p = this.ribbon[i];
        local = Math.max(0, Math.min(1, (t - p.emit) / 0.22));
        if (local <= 0) continue;
        e = 1 - Math.pow(1 - local, 3);
        angle = p.a + rot;
        ringX = this.cx + Math.cos(angle) * p.r;
        ringY = this.cy + Math.sin(angle) * p.r * 0.42 + 6;
        x = ventX + (ringX - ventX) * e;
        y = ventY + (ringY - ventY) * e;
        breathe = 0.78 + 0.22 * Math.sin(now * 0.0025 + p.wobble);
        this.drawSprite(x, y, p.size * (0.4 + 0.6 * e), p.alpha * e * breathe, p.rot + angle * 0.06);
      }
      for (i = 0; i < this.puffs.length; i++) {
        p = this.puffs[i];
        local = Math.max(0, Math.min(1, (t - p.emit) / 0.26));
        if (local <= 0) continue;
        e = 1 - Math.pow(1 - local, 3);
        angle = p.a + rot;
        ringX = this.cx + Math.cos(angle) * p.r;
        ringY = this.cy + Math.sin(angle) * p.r * 0.42 + 6;
        x = ventX + (ringX - ventX) * e;
        y = ventY + (ringY - ventY) * e;
        breathe = 0.72 + 0.28 * Math.sin(now * 0.002 + p.wobble);
        this.drawSprite(x, y, p.size * (0.55 + 0.45 * e), p.alpha * e * breathe, p.rot + angle * 0.06);
      }
    } else if (this.mode === "return") {
      t = Math.max(0, Math.min(1, (now - this.returnStart) / this.returnDur));
      e = t * t * t;
      var vx = this.cx;
      var vy = this.cy - 45;
      this.drawSprite(vx, vy - 4, 150, 0.1 + 0.1 * Math.sin(now * 0.004), 0);
      for (i = 0; i < this.all.length; i++) {
        p = this.all[i];
        angle = p.a + Math.PI * 2 + t * 1.8;
        var rr = p.r * (1 - e);
        x = vx + Math.cos(angle) * rr;
        y = vy + Math.sin(angle) * rr * 0.42;
        this.drawSprite(x, y, p.size * (1 - 0.1 * t), p.alpha * (1 - 0.55 * t) * 0.95, p.rot + angle * 0.06);
      }
    }
  };
})();
