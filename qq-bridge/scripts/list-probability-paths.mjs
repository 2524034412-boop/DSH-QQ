// Run from any directory. Source locations include inline browser scripts.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const dirs = ['src', 'dsh', 'plugins', 'public', 'webchat', 'voice-src', 'hardware'];
const files = ['_notify.mjs'];
function visit(dir) {
  for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const file = dir + '/' + entry.name;
    if (entry.isDirectory()) {
      if (!['node_modules', 'vendor', 'data', 'dist'].includes(entry.name)) visit(file);
    } else if (/\.(?:[cm]?js|ts|html|py)$/i.test(file) && !/(?:\.min\.js|\.test\.mjs)$/.test(file)) files.push(file);
  }
}
for (const dir of dirs) if (fs.existsSync(path.join(root, dir))) visit(dir);
const kinds = [
  ['直接抽样、随机源', /Math\.random\b|\b(?:rng|rnd|rand|prng|r|random|randomInt|randomUUID|randomBytes|getRandomValues)\s*\(/],
  ['种子、哈希、时间桶', /\b(?:seedOf|mulberry32|dayHash|periodSeverity|seededRandom|sfc32|xorshift32)\s*\(|43758\.|\bhash\w*\([^)]*\)\s*%/i],
  ['分布、选项、事件入口', /\b(?:roll[A-Z]\w*|odds|gauss|longTail|randInt|randFloat|pick\w*|weighted\w*|probRaise|turnCue|legacyChance|participationChance|conversationEvidence|priorDayWeight|continueTrait|maybeGetSick|conversationEventHint|conversationTopicHint)\s*\(/],
  ['门槛、频率配置', /\b(?:\w*Probability|probability|oneIn|rareIn|\w*Chance|chance|MOVE_CHANCE|ignoreRoll)\b/i]
];
const output = ['# QQbridge 概率调用索引', '',
  '按维护中的运行源码逐行扫描，包含页面内嵌脚本。数字为当前文件行号。同一行可以命中数类。候选位置包含定义、调用、配置和 ID，单个命中不代表一次行为或独立事件。模型自由选择、运行时拼接和外部服务内部采样无法从这个静态索引枚举。', '',
  '排除测试、备份、构建产物、用户数据和第三方压缩库。运行 `node scripts/list-probability-paths.mjs` 查看最新索引，加 `--write` 更新本文件。机制与验证见 [概率交接](../PROBABILITY-MAP.md)。', ''];
let matches = 0;
let affected = 0;
for (const file of files.sort()) {
  const lines = fs.readFileSync(path.join(root, file), 'utf8').split(/\r?\n/);
  const found = kinds.map(([name, reg]) => [name, []]);
  let matched = 0;
  lines.forEach((line, i) => {
    if (/^\s*(?:\/\/|\/\*|\*|<!--|import\b)/.test(line)) return;
    let hit = false;
    kinds.forEach(([, reg], k) => {
      if (reg.test(line)) { found[k][1].push(i+1); hit = true; }
    });
    if (hit) matched++;
  });
  if (!matched) continue;
  matches += matched;
  affected++;
  output.push('## ' + file, '');
  for (const [name, nums] of found) if (nums.length) output.push('- ' + name + ' · ' + nums.join(', '));
  output.push('');
}
output.splice(6, 0, '扫描 ' + files.length + ' 份源码，' + affected + ' 份命中，共 ' + matches + ' 个候选行。', '');
const result = output.join('\n');
if (process.argv.includes('--write')) fs.writeFileSync(path.join(root, 'docs/概率调用索引.md'), result);
else process.stdout.write(result);
