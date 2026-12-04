#!/usr/bin/env node
/**
 * 闹钟脚本：到了她自己定的醒来时间，Windows 计划任务（WakeToRun）叫醒机器后跑这个。
 *
 * 做四件事：
 *   1) 记一条日志
 *   2) 把该起的东西拉起来（复用 scripts/autostart.mjs：DSH / QQ / SnowLuma / 桥接）
 *   3) 等桥接的 3100 端口活过来
 *   4) POST /api/power/woke —— 让桥接翻状态、把她"刚醒"这件事写进提示词
 *
 * 设计成"什么都能失败、但一定要记下来"：叫醒这件事出岔子必须留证据，
 * 否则第二天只会看到"她今天很安静"而不知道是闹钟没生效。
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STATE = path.join(ROOT, 'state');
const LOG = path.join(STATE, 'power.log');
const BRIDGE = path.join(ROOT, 'src', 'bridge.js');
const PORT = Number(process.env.BRIDGE_PORT || 3100);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function log(msg) {
  const line = `[${new Date().toLocaleString('zh-CN', { hour12: false })}] ${msg}\n`;
  try { fs.appendFileSync(LOG, line, 'utf8'); } catch {}
  try { process.stdout.write(line); } catch {}
}

function readToken() {
  for (const f of [path.join(STATE, 'console-token')]) {
    try {
      const t = fs.readFileSync(f, 'utf8').trim();
      if (t) return t;
    } catch {}
  }
  return '';
}

async function portAlive() {
  try {
    const ctl = AbortSignal.timeout ? AbortSignal.timeout(1500) : undefined;
    // /ping 是公开路由（不需要令牌）；/api/* 会被 401 挡掉，别用那个当探活
    const r = await fetch(`http://127.0.0.1:${PORT}/ping`, { signal: ctl });
    return r.ok;
  } catch {
    return false;
  }
}

function launchDetached(file, args, cwd) {
  try {
    const child = spawn(file, args, { cwd, detached: true, stdio: 'ignore', windowsHide: true });
    child.unref();
    return child.pid;
  } catch (e) {
    log(`拉起失败 ${file} ${args.join(' ')}：${e?.message ?? e}`);
    return 0;
  }
}

async function main() {
  // --dry：只验证"到点能跑起来 + 桥接能找到"，不做 woke（不会让她冒出一句"我刚醒"）
  const DRY = process.argv.includes('--dry');
  log(`──────── 闹钟触发${DRY ? '（dry：不通知桥接）' : ''} ────────`);
  const t0 = Date.now();

  // 1) 让开机自启把该起的东西拉起来（它自己会判断谁没在跑）
  const auto = path.join(ROOT, 'scripts', 'autostart.mjs');
  if (fs.existsSync(auto)) {
    log('调用 autostart.mjs');
    launchDetached(process.execPath, [auto], ROOT);
  }

  // 2) 等桥接活过来（最多 120 秒；它通常只是被睡眠挂起，几秒就回来）
  let alive = false;
  for (let i = 0; i < 60; i += 1) {
    if (await portAlive()) { alive = true; break; }
    await sleep(2000);
  }
  if (!alive) {
    log('桥接 120 秒还没活，手动拉一次 bridge.js（如果本来就在跑，会 EADDRINUSE 退出，无副作用）');
    launchDetached(process.execPath, [BRIDGE], ROOT);
    for (let i = 0; i < 30; i += 1) {
      if (await portAlive()) { alive = true; break; }
      await sleep(2000);
    }
  }
  if (!alive) {
    log('✗ 桥接始终没起来——这次叫醒失败，需要人工看 state/bridge.log');
    process.exitCode = 2;
    return;
  }
  log(`桥接已在线（用了 ${Math.round((Date.now() - t0) / 1000)} 秒）`);

  // 3) 通知桥接：她醒了
  const token = readToken();
  if (DRY) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/api/power`, { headers: { 'x-console-token': token } });
      const j = await r.json().catch(() => ({}));
      log(`dry：桥接在线，/api/power → ${r.status}「${j.summary || j.text || ''}」（不做 woke）`);
    } catch (e) {
      log(`dry：桥接在线但 /api/power 失败：${e?.message ?? e}`);
      process.exitCode = 3;
    }
    log('──────── 闹钟结束（dry）────────');
    return;
  }
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}/api/power/woke`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-console-token': token },
      body: JSON.stringify({ by: 'wake-task', at: Date.now() })
    });
    const j = await r.json().catch(() => ({}));
    log(`woke 接口：${r.status} ${JSON.stringify(j).slice(0, 300)}`);
  } catch (e) {
    log(`woke 接口失败：${e?.message ?? e}`);
    process.exitCode = 3;
  }
  log('──────── 闹钟结束 ────────');
}

main().catch((e) => {
  log(`闹钟崩了：${e?.stack ?? e}`);
  process.exitCode = 1;
});
