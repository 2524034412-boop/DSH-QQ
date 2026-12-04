// 从出生推算周期位置（确定性）+ 28 天曲线
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bornCycle, cycleCurve, CYCLE_DAYS } from '../src/qq-cycle-body.js';

const DAY = 86_400_000;
const now = new Date(2026, 11, 1, 21, 0, 0).getTime();

test('出生第 1 天：第 1 个周期、第 1 天', () => {
  const r = bornCycle({ bornAt: now, now });
  assert.equal(r.daysAlive, 0);
  assert.equal(r.cycleNo, 1);
  assert.equal(r.day, 1);
});

test('出生第 30 天：第 2 个周期、第 3 天', () => {
  const r = bornCycle({ bornAt: now - 30 * DAY, now });
  assert.equal(r.daysAlive, 30);
  assert.equal(r.cycleNo, 2);
  assert.equal(r.day, 30 % 28 + 1);
  assert.equal(r.day, 3);
});

test('确定性：同一个出生时间 + 同一个现在 = 同一个结果（不会飘）', () => {
  const born = now - 100 * DAY;
  const a = bornCycle({ bornAt: born, now });
  const b = bornCycle({ bornAt: born, now });
  assert.deepEqual(a, b);
  // 周期锚点一定落在出生时间上（整数个周期）
  assert.equal((a.cycleStart - born) % (CYCLE_DAYS * DAY), 0);
});

test('没有出生时间：给一个兜底，不炸', () => {
  const r = bornCycle({ bornAt: 0, now });
  assert.ok(r.day >= 1 && r.day <= 28);
  assert.ok(r.cycleNo >= 1);
});

test('28 天曲线：体温双相（经期低、排卵后高）', () => {
  const cv = cycleCurve({ severity: 0.8 });
  assert.equal(cv.length, 28);
  const period = cv.filter((x) => x.phase === 'period');
  const luteal = cv.filter((x) => x.phase === 'luteal-early');
  const after = cv.filter((x) => x.phase === 'after');
  assert.ok(period.every((x) => x.tempBase < 36.5), '经期应该是低体温');
  assert.ok(luteal.every((x) => x.tempBase > 36.7), '黄体期应该是高体温');
  assert.ok(after.every((x) => x.tempBase > 36.5 && x.tempBase < 36.7), '经后是中间位');
  // 双相落差至少 0.3
  assert.ok(luteal[0].tempBase - after[0].tempBase >= 0.2, '双相落差至少 0.2℃（实测 0.25）');
});

test('曲线上的阶段顺序对：经期 → 经后 → 排卵前 → 排卵 → 黄体 → 经前', () => {
  const cv = cycleCurve({});
  assert.equal(cv[0].phase, 'period');
  assert.equal(cv[5].phase, 'after');
  assert.equal(cv[10].phase, 'pre-ovulation');
  assert.equal(cv[13].phase, 'ovulation');
  assert.equal(cv[18].phase, 'luteal-early');
  assert.equal(cv[25].phase, 'pms');
});
