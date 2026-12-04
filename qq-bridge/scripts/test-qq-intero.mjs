// 内感受向量 / 稳态驱动 / 反射弧
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { interoceptionOf, driveOf, driveLine, reflexOf, reflexLine } from '../src/qq-intero.js';

const body = (v = {}, room = null) => ({ v: { tempC: 36.6, hr: 68, breath: 14, fatigue: 0, soreness: 0, hunger: 0, thirst: 0, sleepiness: 0, arousal: 0, tension: 0, cramp: 0, bloat: 0, ...v }, room });

test('内感受：六个维度 + 主导那一维 + 紧凑向量', () => {
  const i = interoceptionOf(body({ fatigue: 0.8, hunger: 0.3 }), null);
  assert.equal(i.top.name, '乏');
  assert.ok(i.vec.includes('乏0.8'));
  assert.ok(i.strong);
  for (const k of ['乏', '饿', '燥', '痛', '困', '绷']) assert.ok(k in i.dim, `缺 ${k}`);
});

test('内感受：冷房间会加痛和绷，经期加痛，排卵加燥', () => {
  const cold = interoceptionOf(body({}, { feel: 'cold' }), null);
  assert.ok(cold.dim.痛 > 0.1);
  const period = interoceptionOf(body({ cramp: 0.4 }), { phase: 'period' });
  assert.ok(period.dim.痛 > 0.5);
  const ov = interoceptionOf(body({}), { phase: 'ovulation' });
  assert.ok(ov.dim.燥 > 0.1);
});

test('驱动：乏透了 → 想躺着、不想撩', () => {
  const i = interoceptionOf(body({ fatigue: 0.85 }));
  const d = driveOf(i);
  assert.ok(d.w.rest > d.w.approach, '累了应该更想躺着');
  assert.ok(d.w.talk <= 0.5, '累了不想多说');
  assert.equal(d.top[0].key, 'rest');
});

test('驱动：燥起来 → 想靠近他、不想躺', () => {
  const i = interoceptionOf(body({ arousal: 0.8 }));
  const d = driveOf(i);
  assert.ok(d.w.approach > d.w.rest);
  assert.equal(d.top[0].key, 'approach');
});

test('驱动：又饿又渴 → 想找吃的喝的，顺带抱怨两句', () => {
  const i = interoceptionOf(body({ hunger: 0.85, thirst: 0.8 }));
  const d = driveOf(i);
  assert.ok(d.w.eat > 0.4);
  assert.ok(d.w.drink > 0.3);
  assert.ok(d.w.complain > 0.15);
});

test('驱动：痛 → 想被抱、想躺着、不想主动', () => {
  const i = interoceptionOf(body({ cramp: 0.6, soreness: 0.6 }), { phase: 'period' });
  const d = driveOf(i);
  assert.ok(d.w.care > 0.3);
  assert.ok(d.w.rest > 0.3);
  assert.ok(d.w.approach < 0.3);
});

test('提示词：给倾向不是下命令，而且允许她压着', () => {
  const i = interoceptionOf(body({ fatigue: 0.8 }));
  const t = driveLine(i, driveOf(i));
  assert.match(t, /你现在更想干什么/);
  assert.match(t, /倾向，不是命令/);
  assert.match(t, /压着会有代价/);
  assert.match(t, /身体向量/);
  assert.match(t, /别说出来/);
});

test('提示词：什么都不明显时不要念', () => {
  const i = interoceptionOf(body({ fatigue: 0.1, hunger: 0.1, arousal: 0.05, tension: 0.1 }));
  assert.equal(driveLine(i, driveOf(i)), '');
});

test('反射弧：贴片脉冲 → 身体先动', () => {
  const r = reflexOf({ pulse: { active: true, patternName: '揉', spotName: '后颈' } });
  assert.equal(r.hit, true);
  assert.equal(r.top.kind, 'pulse');
  const t = reflexLine(r);
  assert.match(t, /先动，再想/);
  assert.match(t, /身体先动/);
  assert.match(t, /不要先分析/);
});

test('反射弧：刚被碰（20 秒内）也要从身体接', () => {
  const r = reflexOf({ sinceAct: 8000 });
  assert.equal(r.hit, true);
  assert.equal(r.top.kind, 'touch');
});

test('反射弧：刚被强行 → 先僵/抖/躲，不许配合', () => {
  const r = reflexOf({ assault: true });
  assert.equal(r.top.kind, 'assault');
  assert.match(reflexLine(r), /不许配合/);
});

test('反射弧：房间骤变、被吓到都会命中；平静时不给', () => {
  assert.equal(reflexOf({ roomJump: 4 }).top.kind, 'room');
  assert.equal(reflexOf({ startle: true }).top.kind, 'startle');
  assert.equal(reflexOf({}), null);
  assert.equal(reflexLine(null), '');
});

test('反射弧：多个刺激叠加，按紧急度排序', () => {
  const r = reflexOf({ pulse: { active: true }, sinceAct: 3000, roomJump: 5 });
  assert.equal(r.hits.length, 3);
  assert.equal(r.top.kind, 'pulse', '脉冲最急');
});
