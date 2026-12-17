#!/usr/bin/env node
/* 推送并盯部署：node tools/release/push.mjs [分支]
 *
 * 为什么需要它（都是实际踩过的坑）：
 * 1) 本机到 github.com:443 的 HTTPS 握手会间歇被重置，报 Empty reply / Connection was reset /
 *    connect timeout。git push 自己不会重试，以前只能人工反复执行。这里带退避重试，
 *    并在 SSH 通道也失败时自动切备用远程 origin-https（如果配置了）。
 * 2) GitHub 的 Pages artifact 服务偶发返回 "No artifacts named github-pages"，
 *    这是 GitHub 侧故障，Actions 不会自动重跑。这里检测到 Deploy Pages 失败会自动 rerun。
 *
 * 前置：git 远程 origin 指向 SSH（ssh://git@ssh.github.com:443/...），gh 已登录。
 */
import { spawnSync } from 'node:child_process';

const BRANCH = process.argv[2] || 'main';
const WORKFLOW = 'Deploy Pages';
const PUSH_TRIES = 3;
const RUN_WAIT_MS = 10 * 60 * 1000;
const POLL_MS = 10000;

function run(cmd, args, timeout = 180000) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', timeout });
  return { code: r.status, out: `${r.stdout || ''}${r.stderr || ''}`.trim() };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (msg) => console.log(`[push] ${msg}`);

function remoteExists(name) {
  return run('git', ['remote']).out.split(/\s+/).includes(name);
}

async function push() {
  const remotes = ['origin'];
  if (remoteExists('origin-https')) remotes.push('origin-https');
  for (let attempt = 1; attempt <= PUSH_TRIES; attempt++) {
    for (const remote of remotes) {
      log(`推送 ${remote} ${BRANCH}（第 ${attempt} 次）`);
      const r = run('git', ['push', remote, BRANCH]);
      if (r.code === 0) {
        log(`推送成功：${r.out.split('\n').pop()}`);
        return true;
      }
      log(`失败：${r.out.split('\n').slice(-1)[0]}`);
    }
    if (attempt < PUSH_TRIES) await sleep(attempt * 15000);
  }
  return false;
}

function listRuns() {
  const r = run('gh', ['run', 'list', '--workflow', WORKFLOW, '--branch', BRANCH, '--limit', '10', '--json', 'databaseId,headSha,status,conclusion,url,createdAt']);
  if (r.code !== 0) {
    log('gh 不可用，跳过部署跟踪');
    return null;
  }
  try {
    return JSON.parse(r.out);
  } catch {
    return null;
  }
}

async function waitForRun(sha) {
  const deadline = Date.now() + RUN_WAIT_MS;
  let seen = null;
  while (Date.now() < deadline) {
    const runs = listRuns();
    if (!runs) return null;
    // 同一个 commit 可能有多次（首次失败 + 重跑），取最新一次
    const mine = runs.filter((x) => x.headSha === sha);
    if (mine.length) {
      seen = mine[0];
      if (seen.status === 'completed') return seen;
    }
    await sleep(POLL_MS);
  }
  return seen;
}

// 推送后工作流要几秒才出现在列表里，先等它注册，别急着判定“没触发”
async function findRunSoon(sha, waitMs = 60000) {
  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    const runs = listRuns();
    if (!runs) return null;
    const mine = runs.filter((x) => x.headSha === sha);
    if (mine.length) return mine[0];
    await sleep(5000);
  }
  return null;
}

// 本地就能判断这次推送会不会触发 Pages：只有站点目录和 workflow 本身在 paths 里
function changedFiles(prev, head) {
  if (!prev || prev === head) return null;
  const r = run('git', ['diff', '--name-only', prev, head]);
  if (r.code !== 0) return null;
  return r.out.split(/\r?\n/).filter(Boolean);
}
function shouldDeploy(files) {
  if (!files) return true; // 拿不到变更就先按“会触发”处理
  return files.some((f) => f.startsWith('what-to-eat/') || f === '.github/workflows/pages.yml');
}

async function main() {
  const head = run('git', ['rev-parse', 'HEAD']).out;
  const prev = run('git', ['rev-parse', 'origin/main']).out;
  if (!(await push())) process.exit(1);

  if (!shouldDeploy(changedFiles(prev, head))) {
    log('改动里没有站点文件，Deploy Pages 不会触发，无需等待');
    return;
  }

  let deploy = await findRunSoon(head);
  if (!deploy) {
    log('60 秒内没看到 Deploy Pages 运行，请到 Actions 页确认：https://github.com/youcheng10d/what-to-eat/actions');
    process.exit(1);
  }
  deploy = await waitForRun(head);
  if (!deploy) {
    log(`等待部署超时：https://github.com/youcheng10d/what-to-eat/actions`);
    process.exit(1);
  }
  log(`部署结束：${deploy.conclusion} ${deploy.url}`);

  if (deploy.conclusion !== 'success') {
    log('Deploy Pages 失败，自动重跑一次（多为 GitHub artifact 服务抖动）');
    run('gh', ['run', 'rerun', String(deploy.databaseId)]);
    await sleep(POLL_MS);
    deploy = await waitForRun(head);
    log(`重跑结果：${deploy && deploy.conclusion} ${deploy ? deploy.url : ''}`);
    if (!deploy || deploy.conclusion !== 'success') process.exit(1);
  }
  log('完成。线上地址：https://youcheng10d.github.io/what-to-eat/');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
