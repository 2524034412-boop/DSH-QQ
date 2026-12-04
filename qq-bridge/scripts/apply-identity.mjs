import fs from 'node:fs';
import path from 'node:path';

const ID_FILE = 'D:\\DSH\\qq-bridge\\persona\\her-identity.md';
const PRESETS = [
  process.env.USERPROFILE + '\\.dsh\\plugins\\qq-agent-presets\\presets\\qq-chat-v2.patch.yml',
];
const OLD_FIRST = 'You are a coding agent powered by the {{model}} model.';
const INDENT = ' '.repeat(16);

// 身份正文：去掉 markdown 标题和引用，只留正文段落
const raw = fs.readFileSync(ID_FILE, 'utf8');
const body = raw
  .split('\n')
  .filter((l) => !l.startsWith('#') && !l.startsWith('>'))
  .join('\n')
  .replace(/\n{3,}/g, '\n\n')
  .trim();

const block = body.split('\n').map((l) => (l.trim() ? INDENT + l : '')).join('\n');

for (const p of PRESETS) {
  if (!fs.existsSync(p)) { console.error('✗ 找不到 presets 文件:', p); continue; }
  const src = fs.readFileSync(p, 'utf8');
  const bak = p + '.bak-identity-' + new Date().toISOString().slice(0, 10);
  if (!fs.existsSync(bak)) fs.writeFileSync(bak, src, 'utf8');

  if (!src.includes(INDENT + OLD_FIRST)) {
    console.log('  ' + path.basename(p) + ' → 第一行已经不是 coding agent 句，跳过（可能已改过）');
    continue;
  }
  const out = src.replace(INDENT + OLD_FIRST, block);
  fs.writeFileSync(p, out, 'utf8');
  console.log('✓ 已写入身份：' + path.basename(p));
  console.log('  备份：' + path.basename(bak));
  // 打印改完后 prefix 的前 6 行，肉眼确认缩进
  const i = out.indexOf('prefix: |-');
  console.log('--- 改完后的开头 ---');
  console.log(out.slice(i, i + 420));
}