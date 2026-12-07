// 构建期营养预计算：对每道菜做多次原料拆解，取共识后写入 data/nutrition.js
// 运行时零 AI 调用，点开「AI计算热量」瞬间出结果。
//
// 用法（三选一）：
//   node tools/build-nutrition.mjs --base https://api.siliconflow.cn/v1 --key sk-xxx --model Qwen/Qwen3.6-35B-A3B
//   node tools/build-nutrition.mjs --worker https://chima-ai.chima-ai.workers.dev
//   AI_KEY=sk-xxx node tools/build-nutrition.mjs
//
// 可选参数：--samples 3  --concurrency 6  --limit 50  --out <路径>  --report <路径>
// 断点续跑：默认读取已有 nutrition.js，跳过已算过的 id（--no-resume 关闭）。

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { sanitizeItems } from './nutrition-rules.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const SRC = path.join(ROOT, 'what-to-eat');

const args = {};
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (!a.startsWith('--')) continue;
  const k = a.slice(2);
  const v = process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[++i] : 'true';
  args[k] = v;
}

// 本地密钥文件（已 gitignore）：ai-worker/.dev.vars，格式 AI_KEY=sk-xxx
function readDevVars() {
  const f = path.join(ROOT, 'ai-worker', '.dev.vars');
  if (!fs.existsSync(f)) return {};
  const out = {};
  for (const line of fs.readFileSync(f, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return out;
}
const DEV = readDevVars();

const BASE = args.base || process.env.AI_BASE || DEV.AI_BASE || 'https://api.siliconflow.cn/v1';
const KEY = args.key || process.env.AI_KEY || process.env.SILICONFLOW_API_KEY || DEV.AI_KEY || DEV.SILICONFLOW_API_KEY || '';
const MODEL = args.model || process.env.NUTRITION_MODEL || DEV.NUTRITION_MODEL || 'Qwen/Qwen3.6-35B-A3B';
const WORKER = args.worker || '';
const SAMPLES = Math.max(1, Number(args.samples) || 3);
const CONCURRENCY = Math.max(1, Number(args.concurrency) || 4);
const LIMIT = Number(args.limit) || 0;
const OUT = path.resolve(ROOT, args.out || 'what-to-eat/data/nutrition.js');
const REPORT = path.resolve(ROOT, args.report || 'tools/nutrition-report.json');
const RESUME = args['no-resume'] !== 'true';

if (!WORKER && !KEY) {
  console.error('缺少凭据：把 AI_KEY=sk-xxx 写进 ai-worker/.dev.vars（已 gitignore），或传 --key / 设置环境变量 AI_KEY。');
  console.error('如果本机连不上 api.siliconflow.cn，可改用 --worker <已部署的 Worker 地址>。');
  process.exit(1);
}

// 与 ai-worker/index.js 的 NUTRITION_SYSTEM 保持一致的份量口径
const SYSTEM = `你是大学食堂的营养拆解助手。用户给你一道真实在售的菜品，你估算它的主要原料与可食部克数。
规则：
0. 菜名里直接出现的食材必须出现在结果里（番茄炒蛋 → 番茄、鸡蛋；牛肉面 → 牛肉、面条），不要套用通用模板。
1. 只输出 JSON，不要任何解释。
2. 4-6 项原料，按克数从大到小排列。
3. 克数是「一份」的熟重，取 5 的倍数，普通单人份总重 200-500g。菜名带数量（如《8个》、（4个））时先估单个再乘数量：饺子/锅贴 20-25g/个，馄饨/云吞 15-20g/个，小笼包 25-30g/个，包子 60-90g/个，汤圆 20g/个；不要为了凑总重放大单只重量。
4. 食用油按做法给：蒸/煮/炖/卤/汤粥 0-5g，炒 8-15g，煎/炸 15-20g，干锅/麻辣 20-25g；白砂糖不超过 10g。
5. 肉类单份 80-150g，不要超过 150g；菜名点名的肉、蛋、豆腐必须出现。
6. name 必须是常见食材名（如 米饭、面条、猪五花、鸡蛋、番茄、食用油），不要写菜名，不要写品牌和调味料名。
7. 绝对不要输出热量数值——热量由系统用食物成分表计算，你只负责给克数。
输出格式：{"items":[{"name":"米饭","g":250}]}`;

// ---------- 载入数据与成分表 ----------
function loadSandbox() {
  const ctx = { console, navigator: { onLine: false }, localStorage: { getItem: () => null, setItem: () => {} } };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  for (const f of ['data/data.js', 'data/ingredients.js']) {
    vm.runInContext(fs.readFileSync(path.join(SRC, f), 'utf8'), ctx, { filename: f });
  }
  return ctx;
}
const ctx = loadSandbox();
const dishes = ctx.window.DB_REAL.dishes;
const FOOD = ctx.window.FOOD;

// ---------- 读取已有结果（断点续跑） ----------
function readExisting() {
  if (!RESUME || !fs.existsSync(OUT)) return {};
  try {
    const code = fs.readFileSync(OUT, 'utf8');
    const w = {};
    vm.runInNewContext(code, { window: w, console });
    return (w.NUTRI_PRE && w.NUTRI_PRE.items) || {};
  } catch (e) {
    console.warn('已有结果读取失败，按空处理：' + e.message);
    return {};
  }
}
const done = readExisting();

// ---------- 模型调用 ----------
// 不再把 menuCal 传给模型：data.js 里的 cal 是按品类补的粗略值，不是真实菜单热量，传进去只会误导份量
function dishPayload(d) {
  return { name: d.name, category: d.category, stall: d.stall, price: d.price };
}

async function callOnce(d) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 45000);
  try {
    if (WORKER) {
      const res = await fetch(WORKER.replace(/\/+$/, '') + '/nutrition', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ dish: dishPayload(d) }),
        signal: ctrl.signal,
      });
      if (!res.ok) { const e = new Error('HTTP_' + res.status); e.status = res.status; e.retryAfter = res.headers.get('retry-after'); throw e; }
      const j = await res.json();
      return Array.isArray(j.items) ? j.items : [];
    }
    const res = await fetch(BASE.replace(/\/+$/, '') + '/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + KEY },
      body: JSON.stringify({
        model: MODEL,
        temperature: 0.4,
        max_tokens: 400,
        response_format: { type: 'json_object' },
        // Qwen3 系列默认会输出大段 reasoning，拆解这种结构化小任务关掉思考可把 30s 压到 2s
        ...(/^Qwen\//i.test(MODEL) ? { enable_thinking: false } : {}),
        messages: [
          { role: 'system', content: SYSTEM },
          { role: 'user', content: JSON.stringify(dishPayload(d)) },
        ],
      }),
      signal: ctrl.signal,
    });
    if (!res.ok) { const e = new Error('HTTP_' + res.status); e.status = res.status; e.retryAfter = res.headers.get('retry-after'); throw e; }
    const j = await res.json();
    const text = j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
    const parsed = JSON.parse(String(text || '{}'));
    return Array.isArray(parsed.items) ? parsed.items : [];
  } finally {
    clearTimeout(timer);
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 429/5xx/网络错误退避重试：限流是批量跑最大的坑
async function callWithRetry(d) {
  const max = Number(args.retries) || 5;
  for (let attempt = 1; ; attempt++) {
    try {
      return await callOnce(d);
    } catch (e) {
      const retriable = e.status === 429 || e.status >= 500 || e.name === 'AbortError' || /fetch failed|network/i.test(e.message);
      if (!retriable || attempt >= max) throw e;
      const retryAfter = Number(e.retryAfter);
      const wait = retryAfter > 0 ? retryAfter * 1000 : Math.min(30000, 1500 * Math.pow(2, attempt - 1)) + Math.floor(Math.random() * 800);
      await sleep(wait);
    }
  }
}

// ---------- 共识 ----------
function canon(items) {
  const out = {};
  for (const it of items || []) {
    const f = FOOD.match(it && it.name);
    if (!f) continue;
    const g = Math.max(0, Math.round(Number(it.g) || 0));
    if (!g) continue;
    out[f.name] = (out[f.name] || 0) + g;
  }
  return out;
}

function agreeScore(a, b) {
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (!ka.length || !kb.length) return 0;
  const common = ka.filter((k) => kb.includes(k));
  if (!common.length) return 0;
  const jac = common.length / new Set([...ka, ...kb]).size;
  const gramOk = common.filter((k) => Math.abs(a[k] - b[k]) <= Math.max(15, Math.max(a[k], b[k]) * 0.35)).length / common.length;
  return jac * gramOk;
}

function pickConsensus(samples) {
  const valid = samples.map((raw) => ({ raw, c: canon(raw) })).filter((x) => Object.keys(x.c).length);
  if (!valid.length) return null;
  let best = null;
  for (const s of valid) {
    let peers = 0;
    let sum = 0;
    for (const o of valid) {
      if (o === s) continue;
      const v = agreeScore(s.c, o.c);
      if (v >= 0.6) { peers++; sum += v; }
    }
    const score = peers * 10 + sum;
    if (!best || score > best.score) best = { ...s, peers, score };
  }
  const items = Object.entries(best.c)
    .map(([name, g]) => ({ name, g }))
    .sort((a, b) => b.g - a.g);
  return { items, peers: best.peers, validCount: valid.length };
}

// ---------- 写文件 ----------
function serialize(map) {
  const head = '// 构建期预计算结果（tools/build-nutrition.mjs 生成）。空 items = 未预计算，运行时自动回退。\n';
  return head + 'window.NUTRI_PRE = ' + JSON.stringify({ v: 1, items: map }) + ';\n';
}
function flush(map) {
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, serialize(map), 'utf8');
}

// ---------- 主循环 ----------
const queue = dishes.filter((d) => !(RESUME && done[d.id]));
const work = LIMIT ? queue.slice(0, LIMIT) : queue;
console.log(`待处理 ${work.length} 道（已有 ${Object.keys(done).length}，总计 ${dishes.length}），每道 ${SAMPLES} 次采样，并发 ${CONCURRENCY}`);

const result = { ...done };
const report = [];
const errors = [];
let cursor = 0;
let okCount = 0;
let failCount = 0;

async function worker() {
  while (cursor < work.length) {
    const d = work[cursor++];
    const samples = [];
    for (let i = 0; i < SAMPLES; i++) {
      try { samples.push(await callWithRetry(d)); } catch (e) {
        if (errors.length < 5) errors.push(`${d.name}: ${e.message}`);
      }
    }
    const picked = pickConsensus(samples);
    if (!picked) {
      failCount++;
      report.push({ id: d.id, name: d.name, status: 'fail', samples: samples.length });
      continue;
    }
    // 份量体检：油/糖/肉/主食按食堂单份封顶，按个卖的按个数封顶，超总热量再等比缩小
    const clean = sanitizeItems(d, picked.items, FOOD);
    result[d.id] = { items: clean.items, agree: picked.peers, of: picked.validCount, at: new Date().toISOString().slice(0, 10) };
    okCount++;
    if (picked.peers < picked.validCount - 1) report.push({ id: d.id, name: d.name, status: 'low-agree', agree: picked.peers, of: picked.validCount, items: clean.items });
    if ((okCount + failCount) % 20 === 0) {
      flush(result);
      console.log(`进度 ${okCount + failCount}/${work.length}  一致 ${okCount}  失败 ${failCount}`);
    }
  }
}

await Promise.all(Array.from({ length: CONCURRENCY }, worker));
flush(result);

fs.mkdirSync(path.dirname(REPORT), { recursive: true });
fs.writeFileSync(REPORT, JSON.stringify({
  generatedAt: new Date().toISOString(),
  model: WORKER ? 'worker:' + WORKER : MODEL,
  samples: SAMPLES,
  total: dishes.length,
  filled: Object.keys(result).length,
  fail: failCount,
  lowAgree: report.filter((r) => r.status === 'low-agree'),
  failed: report.filter((r) => r.status === 'fail'),
}, null, 2), 'utf8');

console.log(`完成：新增 ${okCount}，失败 ${failCount}，累计 ${Object.keys(result).length}/${dishes.length}`);
if (errors.length) console.log('前几条错误：\n  ' + errors.join('\n  '));
console.log(`输出 ${OUT}`);
console.log(`报告 ${REPORT}`);
