// 生理周期 → 身体感受（体温双相、经期坠痛、排卵敏感、经前）
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cycleInfoOf, applyCycle, cycleText, cycleBrief, periodSeverity, CYCLE_DAYS } from '../src/qq-cycle-body.js';
import { readBodySim } from '../src/qq-body-sim.js';

const DAY = 86_400_000;
const mk = () => readBodySim('D:/DSH/tmp/__nope_body.json');

test('周期推算：第 1~5 天是经期，12~16 排卵，最后一周经前', () => {
  const now = Date.now();
  const at = (day) => cycleInfoOf({ cycleStart: now - (day - 1) * DAY - 1000, now });
  assert.equal(at(1).phase, 'period');
  assert.equal(at(3).phase, 'period');
  assert.equal(at(5).phase, 'period');
  assert.equal(at(8).phase, 'after');
  assert.equal(at(10).phase, 'pre-ovulation');
  assert.equal(at(14).phase, 'ovulation');
  assert.equal(at(19).phase, 'luteal-early');
  assert.equal(at(24).phase, 'pms');
  // 超过一个周期会绕回来
  assert.ok(at(CYCLE_DAYS + 2).day <= 28);
});

test('没有 cycleStart 也给一个（不会没有周期）', () => {
  const info = cycleInfoOf({ cycleStart: 0, now: Date.now() });
  assert.ok(info.day >= 1 && info.day <= 28);
  assert.ok(info.cycleStart > 0);
});

test('**基础体温双相**：排卵后 +0.4℃，经期掉回去', () => {
  const now = Date.now();
  const s1 = mk();
  applyCycle(s1, cycleInfoOf({ cycleStart: now - 1 * DAY, now }), { now });   // 经期
  const s2 = mk();
  applyCycle(s2, cycleInfoOf({ cycleStart: now - 14 * DAY, now }), { now });  // 排卵期
  assert.ok(s2.tempBase > s1.tempBase, `排卵期基础体温应该更高：${s1.tempBase} vs ${s2.tempBase}`);
  assert.ok(s2.tempBase - s1.tempBase >= 0.4, '差值应该在 0.4℃ 以上');
});

test('经期第 1~2 天：坠痛最重、累、酸', () => {
  const now = Date.now();
  const s = mk();
  applyCycle(s, cycleInfoOf({ cycleStart: now - 1 * DAY, now }), { now });
  assert.ok(s.v.cramp > 0.2, `坠痛应该明显，得到 ${s.v.cramp}`);
  assert.ok(s.v.soreness >= 0.2, '腰应该是酸的');
  // 第 4 天会轻一些
  const s2 = mk();
  applyCycle(s2, cycleInfoOf({ cycleStart: now - 4 * DAY, now }), { now });
  assert.ok(s2.v.cramp < s.v.cramp, '第 4 天应该比第 1 天轻');
});

test('排卵期：身体更敏感（燥），经前：容易饿', () => {
  const now = Date.now();
  const ov = mk();
  applyCycle(ov, cycleInfoOf({ cycleStart: now - 14 * DAY, now }), { now });
  assert.ok(ov.v.arousal >= 0.25, '排卵期应该燥一点');
  const pms = mk();
  applyCycle(pms, cycleInfoOf({ cycleStart: now - 24 * DAY, now }), { now });
  assert.ok(pms.v.hunger >= 0.45, '经前容易饿');
  assert.ok(pms.v.bloat > 0.1, '经前会水肿');
});

test('痛经强度不是每天一样（抽出来的）', () => {
  const a = periodSeverity(1);
  const b = periodSeverity(7);
  assert.notEqual(a, b);
  assert.ok(a >= 0.3 && a <= 1.4);
});

test('提示词：经期写坠痛怕冷想缩起来，还写"今天不行"', () => {
  const now = Date.now();
  const s = mk();
  applyCycle(s, cycleInfoOf({ cycleStart: now - 1 * DAY, now }), { now });
  const t = cycleText(s);
  assert.match(t, /经期第 \d+ 天/);
  assert.match(t, /小腹(坠|有点坠)/);
  assert.match(t, /怕冷/);
  assert.match(t, /今天不行/);
});

test('提示词：排卵期写敏感 + 要不要还是她说了算', () => {
  const now = Date.now();
  const s = mk();
  applyCycle(s, cycleInfoOf({ cycleStart: now - 14 * DAY, now }), { now });
  const t = cycleText(s);
  assert.match(t, /敏感/);
  assert.match(t, /要不要还是你说了算/);
});

test('提示词：经前写脾气容易上来，是身体的事', () => {
  const now = Date.now();
  const s = mk();
  applyCycle(s, cycleInfoOf({ cycleStart: now - 24 * DAY, now }), { now });
  const t = cycleText(s);
  assert.match(t, /经前/);
  assert.match(t, /胸胀|水肿/);
  assert.match(t, /不是针对谁/);
});

test('面板摘要', () => {
  const now = Date.now();
  const s = mk();
  applyCycle(s, cycleInfoOf({ cycleStart: now - 2 * DAY, now }), { now });
  const br = cycleBrief(s);
  assert.match(br, /经期/);
  assert.match(br, /第 3 天/);
});
