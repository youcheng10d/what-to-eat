#!/usr/bin/env node
/* 生成离线单文件版：node tools/release/build-offline.mjs
   产物：dist/吃嘛-离线版.html
   把 styles.css / mock.js / data.js / ingredients.js / ai.js / api.js / app.js / 首图 全部内联，
   手机用浏览器直接打开 file:// 即可，不需要服务器、不需要联网（AI 解签会走本地签文兜底）。 */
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

let html = read('index.html');

// 外链 CSS / 数据加载失败的提示脚本只在线上有意义，单文件版移除，避免误报
html = html.replace(
  /<script>\s*window\.addEventListener\("load", function \(\) \{[\s\S]*?<\/script>/,
  '<!-- 离线单文件版：外链加载提示已移除 -->'
);

// 样式内联（函数式替换，避免源码里的 $$ 被当成替换模式）
const css = read('styles.css');
html = html.replace(
  /<link rel="stylesheet" href="styles\.css[^"]*"\s*\/?>/,
  () => `<style>\n${escStyle(css)}\n</style>`
);

// 首图转 base64
const img = fs.readFileSync(path.join(SRC, 'assets/hero.jpg'));
html = html.replace('src="assets/hero.jpg"', () => `src="data:image/jpeg;base64,${img.toString('base64')}"`);

// 脚本按原顺序内联
for (const name of ['mock.js', 'data/data.js', 'data/ingredients.js', 'ai.js', 'api.js', 'app.js']) {
  const code = read(name);
  const re = new RegExp(`<script src="${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^"]*"\\s*defer><\\/script>`);
  if (!re.test(html)) throw new Error('未匹配到脚本：' + name);
  html = html.replace(re, () => `<script>\n${escScript(code)}\n</script>`);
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

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.writeFileSync(OUT, html, 'utf8');
const kb = (fs.statSync(OUT).size / 1024).toFixed(0);
console.log(`离线版已生成：${OUT}（${kb} KB，构建于 ${stamp}）`);
