// 睡眠债 / 昼夜节律 / 注意力 / 等待 / 疼痛分级
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sleepDebtOf, noteNight, circadianOf, attentionOf, rhythmBodyText } from '../src/qq-rhythm-body.js';
import { waitingOf, WAIT_STAGES } from '../src/qq-waiting.js';
import { painOf } from '../src/qq-cycle-body.js';

const DAY = 86_400_000;
const now = Date.now();

// ── 睡眠债 ──
test('睡眠债：连着几晚睡不够会欠起来', () => {
  const nights = [5, 5.5, 6].map((h, i) => ({ at: now - (3 - i) * DAY, hours: h }));
  const d = sleepDebtOf(nights, { now });
  assert.ok(d.hours > 5, `应该欠 5 小时以上，得到 ${d.hours}`);
  assert.ok(['high', 'severe'].includes(d.level));
  assert.ok(d.recoverMul < 1, '恢复速度应该变慢');
});

test('睡眠债：睡够了就还清、还有余', () => {
  const nights = [{ at: now - DAY, hours: 9.5 }, { at: now - 2 * DAY, hours: 8 }];
  const d = sleepDebtOf(nights, { now });
  assert.ok(d.hours < 1);
});

test('睡眠债：会随着睡够慢慢还（不是一次清零也不会永远欠）', () => {
  let nights = [4, 4, 4].map((h, i) => ({ at: now - (3 - i) * DAY, hours: h }));
  const bad = sleepDebtOf(nights, { now });
  nights = noteNight(nights, { at: now, hours: 9 });
  const better = sleepDebtOf(nights, { now });
  assert.ok(better.hours < bad.hours, '补一觉之后债应该降');
});

// ── 昼夜节律 ──
test('昼夜：凌晨体温最低、傍晚最高', () => {
  const dawn = circadianOf({ hour: 4 });
  const eve = circadianOf({ hour: 18 });
  assert.ok(eve.tempOffset > dawn.tempOffset, '傍晚体温应该高于凌晨');
  assert.ok(eve.tempOffset - dawn.tempOffset >= 0.3);
});

test('昼夜：午后有低谷、傍晚回光、深夜很困', () => {
  assert.ok(circadianOf({ hour: 15 }).alert < circadianOf({ hour: 10 }).alert, '午后低谷');
  assert.ok(circadianOf({ hour: 18 }).alert > circadianOf({ hour: 15 }).alert, '傍晚回光');
  assert.ok(circadianOf({ hour: 3 }).pressure > 0.7, '深夜应该很困');
});

// ── 注意力 ──
test('注意力：累+困+债高会明显变窄', () => {
  const good = attentionOf({ fatigue: 0.1, sleepiness: 0.2, debt: 0 });
  const bad = attentionOf({ fatigue: 0.85, sleepiness: 0.8, debt: 8 });
  assert.equal(good.level, 'sharp');
  assert.ok(['foggy', 'barely'].includes(bad.level), `应该很钝，得到 ${bad.level}`);
  assert.ok(bad.width < good.width / 2);
});

test('注意力：痛也会占脑子；燥也会走神', () => {
  const base = attentionOf({});
  assert.ok(attentionOf({ pain: 0.9 }).width < base.width);
  assert.ok(attentionOf({ arousal: 0.9 }).width < base.width);
});

test('注意力窄时，提示词允许她漏听、问第二遍', () => {
  const t = rhythmBodyText({ attention: attentionOf({ fatigue: 0.9, sleepiness: 0.9, debt: 9 }) });
  assert.match(t, /脑子有点钝|几乎转不动/);
  assert.match(t, /你刚才说什么|说第二遍/);
});

test('一切正常：不啰嗦', () => {
  const t = rhythmBodyText({ debt: sleepDebtOf([], { now }), attention: attentionOf({ fatigue: 0.1 }) });
  assert.equal(t, '');
});

// ── 等待与失望 ──
test('等待：十分钟内正常、10 分钟瞟一眼、30 分钟问一句、2 小时有点落、半天冷静', () => {
  const at = (min) => waitingOf({ lastOwnerAt: now - min * 60_000, now });
  assert.equal(at(2).stage, 0);
  assert.equal(at(15).name, 'glance');
  assert.equal(at(45).name, 'ask');
  assert.equal(at(180).name, 'letdown');
  assert.equal(at(600).name, 'cool');
});

test('等待：她睡觉/忙着的时候不算等（人不会一边睡一边等）', () => {
  assert.equal(waitingOf({ lastOwnerAt: now - 600 * 60_000, now, asleep: true }).stage, 0);
  assert.equal(waitingOf({ lastOwnerAt: now - 600 * 60_000, now, busy: true }).stage, 0);
});

test('等待：那句话要"只问一句、别追"', () => {
  const t = waitingOf({ lastOwnerAt: now - 45 * 60_000, now }).text;
  assert.match(t, /就一句/);
  assert.match(t, /别追/);
});

test('等待：半天没消息是"算了"不是冷战', () => {
  const t = waitingOf({ lastOwnerAt: now - 600 * 60_000, now }).text;
  assert.match(t, /冷静|算了/);
  assert.match(t, /别演成冷战/);
});

// ── 疼痛分级 ──
test('疼痛 0~5 分级：没感觉 / 隐隐 / 明显 / 影响动作 / 只能躺 / 说不出整句', () => {
  const mk = (cramp, sore) => ({ v: { cramp, soreness: sore } });
  assert.equal(painOf(mk(0, 0)).level, 0);
  assert.equal(painOf(mk(0.15, 0.1)).level, 1);
  assert.equal(painOf(mk(0.3, 0.2)).level, 2);
  assert.equal(painOf(mk(0.5, 0.4)).level, 3);
  assert.equal(painOf(mk(0.7, 0.6)).level, 4);
  assert.equal(painOf(mk(0.9, 0.9)).level, 5);
});

test('疼痛分级会限制她能做什么', () => {
  const s = { v: { cramp: 0.7, soreness: 0.6 } };
  const p = painOf(s);
  assert.ok(p.refuses.includes('重的'), '4 级应该拒绝重的');
  assert.match(p.text, /只能躺/);
  assert.equal(painOf({ v: { cramp: 0, soreness: 0 } }).refuses.length, 0);
});

test('疼痛 0~1 级不给废话', () => {
  assert.equal(painOf({ v: { cramp: 0.05, soreness: 0.05 } }).text, '');
});

test('他在旁边（传感器感到有人）：不算"没回"，也不催', () => {
  const w = waitingOf({ lastOwnerAt: now - 600 * 60_000, now, near: true });
  assert.equal(w.near, true);
  assert.ok(w.stage <= 1);
  assert.equal(w.text, '', '人在旁边就别写"没人影"');
});

test('人在旁边时，哪怕很久没发消息也不会变成"算了"', () => {
  const far = waitingOf({ lastOwnerAt: now - 600 * 60_000, now });
  const near = waitingOf({ lastOwnerAt: now - 600 * 60_000, now, near: true });
  assert.equal(far.name, 'cool');
  assert.notEqual(near.name, 'cool');
});

test('刚被他哄过：气没全消，但不会演"算了"', () => {
  const w = waitingOf({ lastOwnerAt: now - 600 * 60_000, now, soothedMin: 5 });
  assert.equal(w.name, 'soothed');
  assert.match(w.text, /气没全消/);
  assert.match(w.text, /别立刻笑得跟没事一样/);
});

test('哄过但太久（30 分钟以上）就不算数了', () => {
  const w = waitingOf({ lastOwnerAt: now - 600 * 60_000, now, soothedMin: 60 });
  assert.equal(w.name, 'cool');
});
