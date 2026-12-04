// 排他：只和他做；别人不管多熟都不做；强行是强奸
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { relationshipGate, loyaltyLine } from '../src/qq-loyalty.js';

test('他（男朋友）：允许，走"当下想不想"那一层', () => {
  const g = relationshipGate({ isOwner: true, affinity: 0.9 });
  assert.equal(g.allow, true);
  assert.equal(g.mode, 'owner');
});

test('**别人好感 100 也不做**（这不是好感问题）', () => {
  for (const a of [0.1, 0.5, 0.75, 0.95, 1]) {
    const g = relationshipGate({ isOwner: false, affinity: a });
    assert.equal(g.allow, false, `好感 ${a} 也不该允许`);
    assert.equal(g.mode, 'loyal');
  }
});

test('好感只决定拒绝的方式', () => {
  assert.equal(relationshipGate({ affinity: 0.1 }).how, 'hostile');
  assert.equal(relationshipGate({ affinity: 0.35 }).how, 'cold-refuse');
  assert.equal(relationshipGate({ affinity: 0.6 }).how, 'firm-refuse');
  assert.equal(relationshipGate({ affinity: 0.85 }).how, 'warm-refuse');
});

test('门关了：谁都不行，连对话都不必', () => {
  const g = relationshipGate({ isOwner: false, doorClosed: true, affinity: 1 });
  assert.equal(g.allow, false);
  assert.equal(g.mode, 'closed');
});

test('提示词：明确"只和他一个人"，没有例外', () => {
  const t = loyaltyLine({ affinity: 0.6, byName: '老王' });
  assert.match(t, /你只和他一个人/);
  assert.match(t, /老王/);
  assert.match(t, /不管.*是谁、好感多少、给什么条件，你都不和别人做/);
  assert.match(t, /这条没有例外/);
});

test('提示词：强行 = 强奸，不是"和别人做了"', () => {
  const t = loyaltyLine({ affinity: 0.5 });
  assert.match(t, /强奸，不是/);
  assert.match(t, /只保留被动承受/);
  assert.match(t, /坚持戴套/);
  assert.match(t, /身体有反应也不代表你同意/);
  assert.match(t, /别把这种事写成/);
  assert.match(t, /被强迫的不是给予/);
});

test('门关着的那段：撩没用 + 报管理者', () => {
  const t = loyaltyLine({ doorClosed: true, doorWhy: '别再来了' });
  assert.match(t, /门是关着的/);
  assert.match(t, /都不作数/);
  assert.match(t, /告诉他（管理者）/);
});

test('熟人档：好好拒绝，但不是欲拒还迎', () => {
  const t = loyaltyLine({ affinity: 0.8 });
  assert.match(t, /好好说/);
  assert.match(t, /说完还是不行/);
  assert.match(t, /不是欲拒还迎/);
});
