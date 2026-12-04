#!/usr/bin/env node
// 重启 DSH 之后跑一次：确认 QQ 那边的新会话，系统提示第一段已经是「她」。
// 只读，不改任何东西。
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const HOME = process.env.DSH_HOME || (process.env.USERPROFILE + '\\.dsh');
const SESS = path.join(HOME, 'sessions');

function frames(buf) {
  const MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);
  const out = [];
  let i = 0;
  while (i < buf.length) {
    const j = buf.indexOf(MAGIC, i + 1);
    const end = j < 0 ? buf.length : j;
    try { out.push(zlib.zstdDecompressSync(buf.subarray(i, end))); } catch {}
    i = end;
  }
  return out;
}
function rowsOf(f) {
  const rows = [];
  for (const fr of frames(fs.readFileSync(f))) {
    for (const line of fr.toString('utf8').split('\n')) {
      if (!line.trim()) continue;
      try { rows.push(JSON.parse(line)); } catch {}
    }
  }
  return rows;
}
function sysText(sm) {
  try {
    const c = sm.data;
    return c?.message?.content?.[0]?.text || c?.text || '';
  } catch { return ''; }
}

const files = [];
for (const ws of fs.readdirSync(SESS, { withFileTypes: true })) {
  if (!ws.isDirectory() || !ws.name.includes('qq-bridge')) continue;
  const d = path.join(SESS, ws.name);
  for (const s of fs.readdirSync(d, { withFileTypes: true })) {
    if (!s.isDirectory()) continue;
    const f = path.join(d, s.name, 'session.v4.jsonl.zstd');
    if (fs.existsSync(f)) files.push({ f, m: fs.statSync(f).mtimeMs, sid: s.name });
  }
}
files.sort((a, b) => b.m - a.m);

let checked = 0;
let ok = 0;
for (const x of files.slice(0, 8)) {
  const rows = rowsOf(x.f);
  const sm = rows.find((r) => r.type === 'system/message');
  if (!sm) continue;
  const txt = sysText(sm);
  if (!txt) continue;
  checked++;
  const head = txt.trimStart().slice(0, 40).replace(/\n/g, ' ');
  const hers = txt.includes('我是小鲸鱼');
  const oldLine = txt.includes('You are a coding agent');
  if (hers && !oldLine) ok++;
  console.log(`\n[${x.sid.slice(0, 12)}] ${new Date(x.m).toLocaleString('zh-CN')}`);
  console.log('  开头：' + head);
  console.log(`  含「我是小鲸鱼」=${hers}  仍有「You are a coding agent」=${oldLine}`);
}
console.log(`\n检查 ${checked} 个会话，通过 ${ok} 个。`);
if (ok === 0) {
  console.log('⚠️ 还没有新身份。原因通常两个：');
  console.log('   1) DSH 还没重启（系统提示在会话创建时固定）');
  console.log('   2) 重启了，但 QQ 那边还在用旧会话——需要让它开新会话');
} else {
  console.log('✅ 新身份已生效。');
}