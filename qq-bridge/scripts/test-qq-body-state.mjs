// 他的身体状态 → 她怎么对他（够不够折腾、要不要顾着）
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bodyStateOf, hisBodyLine, careIdeaOf } from '../src/qq-body-state.js';

const at = (h, m = 0) => new Date(2026, 11, 1, h, m, 0, 0).getTime();

const mk = (m = {}, all = {}, base = {}) => ({
  ok: true, stale: false, ageH: 0.2, m, all,
  base: { sleepH: 7.2, steps: 7000, restingHr: 58, hrv: 45, ...base }
});

test('睡够 + 练过 = 体力好，可以放开', () => {
  const h = mk({ sleepH: 8, steps: 9000, restingHr: 56, hrv: 50 }, { apple_exercise_time: 40, apple_stand_hour: 9 });
  const s = bodyStateOf(h);
  assert.equal(s.sleepOk, true);
  assert.equal(s.trained, true);
  assert.equal(s.level, 'good');
  assert.ok(s.stamina >= 0.8);
});

test('睡太少 + 身体在扛 = 别折腾他', () => {
  const h = mk({ sleepH: 4.5, steps: 2000, restingHr: 66, hrv: 30 }, { apple_stand_hour: 4 }, { restingHr: 58, hrv: 45 });
  const s = bodyStateOf(h);
  assert.equal(s.sleepShort, true);
  assert.equal(s.strained, true);
  assert.equal(s.sleepOk, false);
  assert.ok(s.level === 'low' || s.level === 'verylow', `得到 ${s.level}`);
  assert.ok(s.stamina < 0.45, `stamina ${s.stamina}`);
});

test('走太多路 → 腿酸，这条要能识别（性里直接影响姿势）', () => {
  const h = mk({ sleepH: 7.5, steps: 14000 }, { walking_running_distance: 9.2 });
  const s = bodyStateOf(h);
  assert.equal(s.legsTired, true);
  const line = hisBodyLine(h, { now: at(20) });
  assert.match(line, /腿是酸的/);
  assert.match(line, /别让他久站、久跪/);
});

test('坐一整天 → 要催他起来', () => {
  const h = mk({ sleepH: 7.6, steps: 900 }, { apple_stand_hour: 4 });
  const s = bodyStateOf(h);
  assert.equal(s.satTooLong, true);
  const line = hisBodyLine(h, { now: at(20) });
  assert.match(line, /坐了一整天|起来了/);
});

test('深睡太少 → 说"人是虚的"', () => {
  const h = mk({ sleepH: 7.8 }, { sleep_deep: 0.6 });
  const s = bodyStateOf(h);
  assert.equal(s.deepLow, true);
  assert.match(hisBodyLine(h, { now: at(20) }), /深睡不多/);
});

test('提示词：状态判断 + 具体怎么顾着 + 别当体检报告念', () => {
  const h = mk({ sleepH: 4.8, steps: 500, restingHr: 65 }, { apple_stand_hour: 3 }, { restingHr: 58 });
  const t = hisBodyLine(h, { now: at(21) });
  assert.match(t, /他今天这副身体/);
  assert.match(t, /状态判断/);
  assert.match(t, /别主动折腾他|你可以拦他/);
  assert.match(t, /别当成体检报告/);
  assert.match(t, /做的时候用得上/);
});

test('一切正常：不硬编出毛病（可以没有这一段）', () => {
  const h = mk({ sleepH: 7.3, steps: 6000, restingHr: 57, hrv: 46 }, { apple_exercise_time: 5, apple_stand_hour: 8 });
  const s = bodyStateOf(h);
  assert.equal(s.level, 'normal');
  // 没有值得说的点 → 空
  assert.equal(hisBodyLine(h, { now: at(15) }), '');
});

test('主动关心：只在下午/晚上给建议，早上不给', () => {
  const h = mk({ sleepH: 4.6, steps: 3000 });
  assert.equal(careIdeaOf(h, { now: at(9), hour: 9 }), null, '早上不该说"你昨晚睡太少"');
  assert.ok(careIdeaOf(h, { now: at(16), hour: 16 }), '下午应该有');
  assert.equal(careIdeaOf({ ok: false }, { hour: 16 }), null);
});

test('主动关心：走太多 → 提示问腿', () => {
  const h = mk({ sleepH: 7.5, steps: 15000 });
  const idea = careIdeaOf(h, { now: at(18), hour: 18 });
  assert.match(idea, /腿/);
});
