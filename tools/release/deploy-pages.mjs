#!/usr/bin/env node
/* 发布到 Cloudflare Pages：node tools/release/deploy-pages.mjs
   只上传运行时文件（data/raw 有 145MB，超过 Pages 单文件 25MB 限制，不能整目录传）。
   认证：wrangler 的 OAuth 刷新默认走 dash.cloudflare.com（国内常被阻断），
   这里固定指向可达的 api.cloudflare.com，无需本地代理。 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const SRC = path.join(ROOT, 'what-to-eat');
const STAGE = path.join(ROOT, 'dist', 'pages');
const PROJECT = process.env.PAGES_PROJECT || 'chima';
const BRANCH = process.env.PAGES_BRANCH || 'main';
const LIMIT = 25 * 1024 * 1024;

// 运行时清单：多一个都不传，少一个页面就白屏
const FILES = [
  'index.html', 'styles.css', 'app.js', 'ai.js', 'api.js', 'mock.js',
  'assets/hero.jpg',
  'data/data.js', 'data/ingredients.js', 'data/cqcst.json',
];

fs.rmSync(STAGE, { recursive: true, force: true });
let total = 0;
for (const rel of FILES) {
  const from = path.join(SRC, rel);
  if (!fs.existsSync(from)) throw new Error('缺少运行时文件：' + rel);
  const size = fs.statSync(from).size;
  if (size > LIMIT) throw new Error(`${rel} 超过 Pages 单文件 25MB 限制（${(size / 1024 / 1024).toFixed(1)}MB）`);
  const to = path.join(STAGE, rel);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
  total += size;
  console.log(`  ${rel.padEnd(24)} ${(size / 1024).toFixed(1)} KB`);
}
console.log(`发布包：${FILES.length} 个文件，共 ${(total / 1024 / 1024).toFixed(2)} MB`);

const env = {
  ...process.env,
  WRANGLER_TOKEN_URL: 'https://api.cloudflare.com/oauth2/token',
};
console.log(`\n开始部署到 Pages 项目「${PROJECT}」分支「${BRANCH}」…\n`);
const r = spawnSync(
  'npx',
  // shell:true 下参数按空格拼接，含空格的路径必须自己加引号（仓库路径里有“项目一  今天吃啥”）
  ['--yes', 'wrangler@4', 'pages', 'deploy', `"${STAGE}"`, '--project-name', PROJECT, '--branch', BRANCH, '--commit-dirty=true'],
  { stdio: 'inherit', env, shell: true, cwd: ROOT }
);
if (r.status !== 0) {
  console.error(`\n部署失败（退出码 ${r.status}）。`);
  process.exit(r.status || 1);
}
console.log('\n部署完成。生产地址：https://chima-4qg.pages.dev/');
