// 周期和概率层不打架：口径统一、不重复叠
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cycleInfoOf, toLegacyPhase, fromLegacyPhase, CYCLE_ALIAS } from '../src/qq-cycle-body.js';
import { momentGate } from '../src/qq-moment.js';

const DAY = 86_400_000;
const now = Date.now();

test('两套阶段词能对上（period ↔ low，ovulation ↔ peak）', () => {
  assert.equal(toLegacyPhase('period'), 'low');
  assert.equal(toLegacyPhase('ovulation'), 'peak');
  assert.equal(toLegacyPhase('pms'), 'normal');
  assert.equal(fromLegacyPhase('low'), 'period');
  assert.equal(fromLegacyPhase('peak'), 'ovulation');
  assert.deepEqual(CYCLE_ALIAS.period, ['period', 'low']);
});

test('经期强度只用一套：外面给了就用外面的（不会两个模块各抽一个数）', () => {
  const a = cycleInfoOf({ cycleStart: now - 2 * DAY, now, severity: 1.2 });
  assert.equal(a.severity, 1.2);
  assert.equal(a.phase, 'period');
  // 不给就用自己抽的
  const b = cycleInfoOf({ cycleStart: now - 2 * DAY, now });
  assert.ok(b.severity >= 0.3 && b.severity <= 1.5);
});

test('momentGate：那几天不管用哪套词，重的都要先讲条件', () => {
  const a = momentGate({ affinity: 0.95, cyclePhase: 'low', act: 'sex' });
  const b = momentGate({ affinity: 0.95, cyclePhase: 'period', act: 'sex' });
  assert.equal(a.mode, 'bargain');
  assert.equal(b.mode, 'bargain', '换成新词汇也要认得');
  assert.ok(a.reasons.some((r) => /那几天/.test(r)));
});

test('不双重叠：排卵期的敏感只加一次（燥最多到 0.35 附近）', () => {
  const s = { v: { tempC: 36.6, hr: 68, fatigue: 0, soreness: 0, hunger: 0, thirst: 0, sleepiness: 0, arousal: 0, tension: 0, cramp: 0, bloat: 0 }, room: null };
  const info = cycleInfoOf({ cycleStart: now - 13 * DAY, now });
  // 直接调 applyCycle 看结果
  return import('../src/qq-cycle-body.js').then((m) => {
    m.applyCycle(s, info, { now });
    assert.ok(s.v.arousal <= 0.35, `燥不该被叠到很高，得到 ${s.v.arousal}`);
  });
});

test('经期也会让她更容易困（之前只有 day-roll 管困）', () => {
  const s = { v: { tempC: 36.6, hr: 68, fatigue: 0, soreness: 0, hunger: 0, thirst: 0, sleepiness: 0.2, arousal: 0, tension: 0, cramp: 0, bloat: 0 }, room: null };
  return import('../src/qq-cycle-body.js').then((m) => {
    m.applyCycle(s, cycleInfoOf({ cycleStart: now - 2 * DAY, now, severity: 1 }), { now });
    assert.ok(s.v.sleepiness > 0.2, '经期应该更容易困');
  });
});
