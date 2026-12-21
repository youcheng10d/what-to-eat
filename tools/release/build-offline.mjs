#!/usr/bin/env node
/* 生成离线单文件版：node tools/release/build-offline.mjs
   产物：dist/吃嘛-离线版.html
   把全部本地资源内联：styles.css / features/*.css / boot.css / mock.js / data.js /
   nutrition.js / ingredients.js / ai.js / api.js / app.js / features/*.js / boot.js /
   首图与 boot 图片（__BOOT_ASSET_MAP__），手机用浏览器直接打开 file:// 即可，
   不需要服务器、不需要联网（AI 解签会走本地签文兜底）。 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const SRC = path.join(ROOT, 'what-to-eat');
const OUT_DIR = path.join(ROOT, 'dist');
const OUT = path.join(OUT_DIR, '吃嘛-离线版.html');

const read = (p) => fs.readFileSync(path.join(SRC, p), 'utf8');
const escScript = (s) => s.replace(/<\/script/gi, '<\\/script');
const escStyle = (s) => s.replace(/<\/style/gi, '<\\/style');
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

let html = read('index.html');

// 外链 CSS / 数据加载失败的提示脚本只在线上有意义，单文件版移除，避免误报
html = html.replace(
  /<script>\s*window\.addEventListener\("load", function \(\) \{[\s\S]*?<\/script>/,
  '<!-- 离线单文件版：外链加载提示已移除 -->'
);

// 样式内联（函数式替换，避免源码里的 $$ 被当成替换模式）
for (const name of ['styles.css', 'features/pk.css', 'features/diary.css', 'features/menu.css']) {
  const re = new RegExp(`<link rel="stylesheet" href="${escRe(name)}(?:\\?[^"]*)?"\\s*\\/?>`);
  if (!re.test(html)) throw new Error('未匹配到样式：' + name);
  html = html.replace(re, () => `<style>\n${escStyle(read(name))}\n</style>`);
}

// boot.css 保留 id 与 data-inline，boot.js 的 whenCss 才会立即继续
{
  const re = /<link id="bootCss" rel="stylesheet" href="assets\/boot\/boot\.css(?:\?[^"]*)?"\s*\/?>/;
  if (!re.test(html)) throw new Error('未匹配到样式：assets/boot/boot.css');
  html = html.replace(re, () => `<style id="bootCss" data-inline="1">\n${escStyle(read('assets/boot/boot.css'))}\n</style>`);
}

// 首图转 base64
const img = fs.readFileSync(path.join(SRC, 'assets/hero.jpg'));
html = html.replace('src="assets/hero.jpg"', () => `src="data:image/jpeg;base64,${img.toString('base64')}"`);

// 脚本按原顺序内联（data/nutrition.js 必须与 index.html 同序，features 在 app.js 之后）
const scripts = [
  'mock.js', 'data/data.js', 'data/nutrition.js', 'data/ingredients.js',
  'ai.js', 'api.js', 'app.js', 'features/pk.js', 'features/diary.js', 'features/menu.js',
];
for (const name of scripts) {
  const re = new RegExp(`<script src="${escRe(name)}(?:\\?[^"]*)?"(?:\\s+defer)?><\\/script>`);
  if (!re.test(html)) throw new Error('未匹配到脚本：' + name);
  html = html.replace(re, () => `<script>\n${escScript(read(name))}\n</script>`);
}

// boot 图片转 data URI，boot.js 会优先读 window.__BOOT_ASSET_MAP__
const bootAssets = ['lunchbox.webp', 'lunchbox-open.webp', 'lunchbox-lid.webp', 'smoke.webp', 'seal.webp', 'seal-imprint.webp'];
const bootMap = {};
for (const name of bootAssets) {
  const buf = fs.readFileSync(path.join(SRC, 'assets/boot', name));
  bootMap[name] = `data:image/webp;base64,${buf.toString('base64')}`;
}
{
  const re = /<script src="assets\/boot\/boot\.js(?:\?[^"]*)?"><\/script>/;
  if (!re.test(html)) throw new Error('未匹配到脚本：assets/boot/boot.js');
  html = html.replace(re, () => `<script>window.__BOOT_ASSET_MAP__ = ${JSON.stringify(bootMap)};</script>\n<script>\n${escScript(read('assets/boot/boot.js'))}\n</script>`);
}

// file:// 下部分浏览器禁用 localStorage：注入内存兜底，避免收藏/偏好直接崩
const shim = `<script>
(function () {
  try { window.localStorage.getItem("__probe"); }
  catch (e) {
    var mem = {};
    var fake = {
      getItem: function (k) { return Object.prototype.hasOwnProperty.call(mem, k) ? mem[k] : null; },
      setItem: function (k, v) { mem[k] = String(v); },
      removeItem: function (k) { delete mem[k]; },
      clear: function () { mem = {}; }
    };
    try { Object.defineProperty(window, "localStorage", { value: fake, configurable: true }); } catch (e2) {}
  }
})();
</script>`;
html = html.replace(/(<body[^>]*>)/, (m) => `${m}\n${shim}`);

// 构建标记
const stamp = new Date().toLocaleString('zh-CN', { hour12: false });
html = html.replace('</head>', () => `<!-- 离线单文件版 · 构建于 ${stamp} -->\n</head>`);

// 兜底自检：页面标签里不能再残留任何本地相对资源引用（脚本里的模板字符串不算）
const markup = html
  .replace(/<script[\s\S]*?<\/script>/gi, '')
  .replace(/<style[\s\S]*?<\/style>/gi, '');
const leftover = [...markup.matchAll(/(?:src|href)="([^"]+)"/g)]
  .map((m) => m[1])
  .filter((u) => !/^(data:|#|https?:|mailto:)/.test(u));
if (leftover.length) throw new Error('仍有未内联的外部资源：' + leftover.join(', '));

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.writeFileSync(OUT, html, 'utf8');
const kb = (fs.statSync(OUT).size / 1024).toFixed(0);
console.log(`离线版已生成：${OUT}（${kb} KB，构建于 ${stamp}）`);
