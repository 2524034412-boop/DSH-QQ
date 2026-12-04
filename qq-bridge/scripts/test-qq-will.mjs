// 精神 > 身体：累了还想要，是硬撑不是满血
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { willOf, willLine } from '../src/qq-will.js';
import { interoceptionOf, driveOf, driveLine } from '../src/qq-intero.js';

const body = (v = {}) => ({ v: { tempC: 36.6, hr: 68, fatigue: 0, soreness: 0, hunger: 0, thirst: 0, sleepiness: 0, arousal: 0, tension: 0, cramp: 0, bloat: 0, ...v }, room: null });

test('停不下来那种日子 + 又累又痛 → 精神赢（硬撑也要）', () => {
  const intero = interoceptionOf(body({ fatigue: 0.8, cramp: 0.5 }));
  const w = willOf({ drive: 1.4, rare: 'insatiable', interestTop: 'sex', mood: '开心', tolerance: 0.6 }, intero);
  assert.equal(w.mode, 'mind-wins');
  assert.ok(w.will > 0.7, `意志应该很强，得到 ${w.will}`);
  assert.match(willLine(w), /精神压着身体/);
  assert.match(willLine(w), /硬撑，不是满血/);
});

test('普通日子 + 又累又痛 → 身体赢（今天真的不行）', () => {
  const intero = interoceptionOf(body({ fatigue: 0.8, cramp: 0.5 }));
  const w = willOf({ drive: 0.7, tolerance: 0.1 }, intero);
  assert.equal(w.mode, 'body-wins');
  assert.match(willLine(w), /今天真的不行/);
  assert.match(willLine(w), /不用觉得抱歉/);
});

test('精神赢时，"想撩"会被从身体压制里捞回来', () => {
  const intero = interoceptionOf(body({ fatigue: 0.8, cramp: 0.5 }));
  const tiredOnly = driveOf(intero, { will: willOf({ drive: 0.7 }, intero) });
  const hotDay = driveOf(intero, { will: willOf({ drive: 1.4, rare: 'insatiable' }, intero) });
  assert.ok(hotDay.w.approach > tiredOnly.w.approach, '停不下来那种日子应该更想靠近');
});

test('身体赢时，想撩被继续压低', () => {
  const intero = interoceptionOf(body({ fatigue: 0.85 }));
  const w = willOf({ drive: 0.5 }, intero);
  const d = driveOf(intero, { will: w });
  assert.ok(d.w.approach < 0.3);
});

test('精神好 + 身体也好：不写硬撑那套废话', () => {
  const intero = interoceptionOf(body({}));
  const w = willOf({ drive: 0.9, mood: '开心' }, intero);
  assert.equal(willLine(w), '', '身体没事就别演"硬撑"');
});

test('提示词里带出意志那段（跟内感受一起）', () => {
  const intero = interoceptionOf(body({ fatigue: 0.75, cramp: 0.4 }));
  const w = willOf({ drive: 1.35, rare: 'insatiable' }, intero);
  const t = driveLine(intero, driveOf(intero, { will: w }), w);
  assert.match(t, /精神压着身体/);
  assert.match(t, /身体向量/);
});

test('概率抽的那套真的会改结果（同身体，不同日子）', () => {
  const intero = interoceptionOf(body({ fatigue: 0.6 }));
  const a = willOf({ drive: 1.5, rare: 'insatiable' }, intero);
  const b = willOf({ drive: 0.45, sleepiness: 0.9 }, intero);
  assert.ok(a.will > b.will, '同身体，抽到的底子不同结果就该不同');
  assert.notEqual(a.mode, b.mode);
});
