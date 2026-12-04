import assert from 'node:assert/strict';
import test from 'node:test';
import { learnStyle, styleBriefText, learnStyleText } from '../src/qq-style-learn.js';

const mk = (arr, gap = 5000) => arr.map((x, i) => ({ t: 1000 + i * gap, u: '1', me: false, x }));

test('量得出形状：短句多、爱连发、不爱收句号', () => {
  const rows = mk(['行', '那就这样', '不是', '我跟你说', ''],
    ).concat(mk(['嗯', '好', '？', '可以', '草']));
  const p = learnStyle(rows, { minLines: 3 });
  assert.equal(p.ok, true);
  assert.ok(p.shortPct >= 80, `短句占比应该很高，实际 ${p.shortPct}`);
  assert.ok(p.punctEndPct <= 20, `不该带句号收尾，实际 ${p.punctEndPct}`);
  assert.ok(p.burstPct >= 40, `应该量出连发，实际 ${p.burstPct}`);
  assert.ok(p.avgLen < 6);
});

test('样本太少就明说不够，不硬凑', () => {
  const p = learnStyle(mk(['嗯', '好']), { minLines: 20 });
  assert.equal(p.ok, false);
  assert.equal(p.need, 20);
  assert.equal(styleBriefText('他', p), '');
});

test('提示词里只写形状，并明确"别搬他的话"', () => {
  const rows = mk(['不是', '我跟你说', '这个不行', '行吧', '嗯', '好', '你先看', '我这边搞定', '？', '可以']);
  const p = learnStyle(rows, { minLines: 3 });
  const t = styleBriefText('只帆船', p);
  assert.match(t, /学他怎么打字/);
  assert.match(t, /学的是形状，不是内容/);
  assert.match(t, /别搬他的话/);
  assert.ok(t.length <= 520, `这段不能太长，实际 ${t.length}`);
});

test('两个人合成一段', () => {
  const rows = mk(['不是', '我跟你说', '这个不行', '行吧', '嗯', '好', '你先看', '我这边搞定']);
  const p = learnStyle(rows, { minLines: 3 });
  const t = learnStyleText({ owner: p, ownerName: '只帆船', friend: p, friendName: 'EHRE' });
  assert.match(t, /这两个人打字的样子/);
  assert.match(t, /只帆船/);
  assert.match(t, /EHRE/);
});
