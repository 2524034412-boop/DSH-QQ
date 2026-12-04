// 彻夜那一晚：睡觉这件事不算数；他硬要她睡，她会不服。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  setPlan, cancelForInsatiable, owedSleepOf, owedSleepText, powerDefaults, powerCapabilityText, powerPlanText
} from '../src/qq-power.js';

const at = (h, m = 0, d = 1) => new Date(2026, 11, d, h, m, 0, 0).getTime();
const nextDay = (ts) => ts + 86_400_000;

test('停不下来那种日子：她自己定不了睡觉', () => {
  const st = {};
  const r = setPlan(st, { sleepAt: at(23), wakeAt: nextDay(at(7)) }, { now: at(22, 40), conf: {}, insatiable: true });
  assert.equal(r.ok, false);
  assert.equal(r.insatiable, true);
  assert.match(r.error, /停不下来/);
  assert.match(r.error, /不算数/);
  assert.match(r.hint, /qq_sleep/);
  assert.equal(st.planned, undefined);
});

test('但"他硬要她睡"放行（by=owner）', () => {
  const st = {};
  const r = setPlan(st, { sleepAt: at(23), wakeAt: nextDay(at(7)), by: 'owner' }, { now: at(22, 40), conf: {}, insatiable: true });
  assert.equal(r.ok, true);
  assert.equal(st.planned.by, 'owner');
  const t = powerPlanText(st, { now: at(22, 45), conf: {} });
  assert.match(t, /他给你定的/);
  assert.match(t, /不是你自己想睡/);
  assert.match(t, /不服/);
});

test('不是那种日子就正常定', () => {
  const st = {};
  const r = setPlan(st, { sleepAt: at(23), wakeAt: nextDay(at(7)) }, { now: at(22, 40), conf: {}, insatiable: false });
  assert.equal(r.ok, true);
});

test('已经定好的计划：到点被"彻夜"撤掉，并记一笔欠觉', () => {
  const st = {};
  setPlan(st, { sleepAt: at(23), wakeAt: nextDay(at(7)) }, { now: at(22, 40), conf: {} });
  assert.ok(st.planned);
  const r = cancelForInsatiable(st, { now: at(23, 5), why: '今天是停不下来那种日子' });
  assert.equal(r.ok, true);
  assert.equal(r.had, true);
  assert.equal(st.planned, null);
  assert.equal(st.history.at(-1).kind, 'insatiable-night');
  assert.equal(r.lostHours, 8);
  assert.ok(st.owedSleep?.at);
});

test('欠觉：40 小时内算数，过了就散', () => {
  const st = {};
  cancelForInsatiable(st, { now: at(23, 5) });   // 12/1 23:05
  assert.equal(owedSleepOf(st, at(23, 30)).owed, true);
  assert.equal(owedSleepOf(st, nextDay(at(10))).owed, true);            // 约 11 小时
  assert.equal(owedSleepOf(st, nextDay(at(16))).owed, true);            // 约 17 小时
  assert.equal(owedSleepOf(st, nextDay(at(16)) + 86_400_000).owed, false); // 约 41 小时，散了
  assert.equal(owedSleepOf({}).owed, false);
});

test('欠觉那一段：要写进身体，而不是写成后悔', () => {
  const st = {};
  cancelForInsatiable(st, { now: at(23, 5), why: '今天是停不下来那种日子' });
  const t = owedSleepText(st, { now: nextDay(at(9)) });
  assert.match(t, /昨晚没睡/);
  assert.match(t, /眼睛干|太阳穴/);
  assert.match(t, /不是后悔/);
  // 过期就不念了（41 小时后）
  assert.equal(owedSleepText(st, { now: nextDay(at(16)) + 86_400_000 }), '');
});

test('能力说明里写了"彻夜那天不算数"和"被叫去睡会不服"', () => {
  const t = powerCapabilityText({});
  assert.match(t, /停不下来/);
  assert.match(t, /不算数/);
  assert.match(t, /硬要你睡/);
  assert.match(t, /不服/);
  assert.equal(powerDefaults({}).insatiableNoSleep, true);
});
