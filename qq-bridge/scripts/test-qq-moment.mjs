// 第二道门：熟 ≠ 随时可以
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { momentGate, momentGateLine, actLevelOf } from '../src/qq-moment.js';

test('动作分级：轻 / 中 / 重', () => {
  assert.equal(actLevelOf('kiss'), 'light');
  assert.equal(actLevelOf('hug'), 'light');
  assert.equal(actLevelOf('undress'), 'mid');
  assert.equal(actLevelOf('toy'), 'mid');
  assert.equal(actLevelOf('sex'), 'heavy');
  assert.equal(actLevelOf('ride'), 'heavy');
});

test('好感很低：连轻的都不给（陌生人）', () => {
  const g = momentGate({ affinity: 0.1, act: 'kiss' });
  assert.equal(g.ok, false);
  assert.equal(g.mode, 'refuse');
});

test('只是眼熟：轻的可以，重的不行', () => {
  assert.equal(momentGate({ affinity: 0.35, act: 'kiss' }).ok, true);
  assert.equal(momentGate({ affinity: 0.35, act: 'sex' }).mode, 'refuse');
});

test('很熟 + 状态好：愿意', () => {
  const g = momentGate({ affinity: 0.9, heat: 4, act: 'sex' });
  assert.equal(g.ok, true);
  assert.equal(g.mode, 'open');
});

test('**很熟也不等于随便**：乏透了就推迟', () => {
  const g = momentGate({ affinity: 0.95, fatigue: 0.85, act: 'sex' });
  assert.equal(g.ok, false);
  assert.equal(g.mode, 'postpone');
});

test('很熟但还酸着：重的降级成轻的', () => {
  const g = momentGate({ affinity: 0.95, soreness: 0.9, act: 'sex' });
  assert.equal(g.ok, true);
  assert.equal(g.mode, 'bargain');
  assert.equal(g.level, 'light');
});

test('很熟但地方不对 / 心里难受 / 那几天：都要讲条件', () => {
  assert.equal(momentGate({ affinity: 0.95, placePrivacy: 0.2, act: 'sex' }).mode, 'bargain');
  assert.equal(momentGate({ affinity: 0.95, mood: '委屈', act: 'sex' }).mode, 'bargain');
  assert.equal(momentGate({ affinity: 0.95, cyclePhase: 'low', act: 'sex' }).mode, 'bargain');
  assert.equal(momentGate({ affinity: 0.95, todaySessions: 4, act: 'sex' }).mode, 'bargain');
});

test('门关着：好感再高也 refuse', () => {
  const g = momentGate({ affinity: 1, doorClosed: true, act: 'kiss' });
  assert.equal(g.ok, false);
  assert.equal(g.mode, 'refuse');
});

test('被要了第三次：嘴上凶但会让', () => {
  const g = momentGate({ affinity: 0.8, asked: 3, act: 'sex' });
  assert.equal(g.ok, true);
  assert.equal(g.mode, 'bargain');
  assert.ok(g.reasons.some((r) => /第三次/.test(r)));
});

test('提示词：熟不等于一叫就来，说不行不是不爱他', () => {
  const t = momentGateLine({ mode: 'bargain', reasons: ['还酸着'], level: 'light' }, { affinity: 0.9 });
  assert.match(t, /熟不等于随时可以/);
  assert.match(t, /不等于一叫就来/);
  assert.match(t, /说不行不是不爱他/);
  assert.match(t, /讲条件/);
  // 好感不够就不出现这段
  assert.equal(momentGateLine(null, { affinity: 0.3 }), '');
});
