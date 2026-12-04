// 做的时候不能被关掉：到点也要顺延，而且顺延不能拖成一场空。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { powerDefaults, playGuard, deferSleep, setPlan, powerPlanText, powerCapabilityText } from '../src/qq-power.js';

const at = (h, m = 0, d = 1) => new Date(2026, 11, d, h, m, 0, 0).getTime();
const nextDay = (ts) => ts + 86_400_000;

test('默认：做完之后二十分钟内不许关', () => {
  const c = powerDefaults({});
  assert.equal(c.playQuietMin, 20);
  assert.equal(c.playArousalMin, 0.2);
  assert.equal(c.deferStepMin, 15);
  assert.ok(c.maxDefer >= 5);
});

test('刚有动作：拦，并算出还要等多久', () => {
  const now = at(23, 0);
  const g = playGuard({ lastActAt: now - 5 * 60_000 }, { now, conf: {} });
  assert.equal(g.ok, false);
  assert.equal(g.busy, 'play');
  assert.equal(g.waitMin, 15);        // 还差 15 分钟才满 20
  assert.match(g.reason, /刚还在动/);
});

test('刚到了 / 刚被你弄出来 / 这一场刚开：都算在做', () => {
  const now = at(23, 0);
  for (const f of ['lastOrgasmAt', 'lastHisComingAt', 'lastAt', 'lastTeaseAt']) {
    const g = playGuard({ [f]: now - 60_000 }, { now, conf: {} });
    assert.equal(g.ok, false, `${f} 应该拦住`);
    assert.equal(g.busy, 'play');
  }
});

test('动作过去够久了，但身上还热着：也拦', () => {
  const now = at(23, 0);
  const g = playGuard({ lastActAt: now - 40 * 60_000, arousal: 0.45 }, { now, conf: {} });
  assert.equal(g.ok, false);
  assert.equal(g.busy, 'aroused');
  assert.match(g.reason, /还热着/);
});

test('什么都不做：放行', () => {
  const now = at(23, 0);
  assert.equal(playGuard({}, { now, conf: {} }).ok, true);
  assert.equal(playGuard({ lastActAt: now - 3 * 3_600_000, arousal: 0.05 }, { now, conf: {} }).ok, true);
  assert.equal(playGuard(null, { now, conf: {} }).ok, true);
});

test('顺延：睡下去时间往后挪，醒来时间不动', () => {
  const st = {};
  const bed = at(23, 0);
  const wake = nextDay(at(7, 0));
  setPlan(st, { sleepAt: bed, wakeAt: wake }, { now: at(22, 40), conf: {} });
  const now = at(23, 0);
  const d = deferSleep(st, { now, minutes: 15, reason: '正在做', conf: {} });
  assert.equal(d.ok, true);
  assert.equal(d.count, 1);
  assert.equal(st.planned.at, now + 15 * 60_000);
  assert.equal(st.planned.wakeAt, wake, '闹钟不许跟着挪');
  assert.equal(st.planned.deferReason, '正在做');
});

test('顺延到"没得睡了"就取消，不留一条假计划', () => {
  const st = {};
  const bed = at(23, 0);
  const wakeTs = nextDay(at(5, 0));      // 23:00 睡到 05:00，正好 6 小时
  setPlan(st, { sleepAt: bed, wakeAt: wakeTs }, { now: at(22, 40), conf: {} });
  assert.ok(st.planned, '这一觉本来该定得下来');
  const now = at(23, 0);
  const d = deferSleep(st, { now, minutes: 180, reason: '还在做', conf: {} });
  assert.equal(d.ok, false);
  assert.equal(d.canceled, true, '挪到 02:00 就剩 3 小时，不够 nightMinHours，该取消');
  assert.equal(st.planned, null);
  assert.equal(st.history.at(-1).kind, 'defer-cancel');
});

test('顺延次数有上限：一直做也不会无限拖', () => {
  const st = {};
  setPlan(st, { sleepAt: at(23, 0), wakeAt: nextDay(at(7)) }, { now: at(22, 40), conf: {} });
  let last = null;
  let guard = 0;
  while (guard < 30) {
    const now = Number(st.planned?.at) || at(23, 0);
    last = deferSleep(st, { now, minutes: 5, reason: '一直在做', conf: {} });
    guard += 1;
    if (!last.ok) break;
  }
  assert.equal(last.ok, false);
  assert.equal(last.canceled, true);
  assert.equal(st.planned, null);
});

test('提示词：计划里会写出"已经顺延过几次"', () => {
  const st = {};
  setPlan(st, { sleepAt: at(23, 0), wakeAt: nextDay(at(7)) }, { now: at(22, 40), conf: {} });
  deferSleep(st, { now: at(23, 0), minutes: 20, reason: '正在做', conf: {} });
  const t = powerPlanText(st, { now: at(23, 5), conf: {} });
  assert.match(t, /顺延过 1 次/);
  assert.match(t, /正在做/);
  assert.match(t, /不会打断/);
});

test('能力说明里写死了"正在做的时候不许睡"', () => {
  const t = powerCapabilityText({});
  assert.match(t, /正在做的时候不许睡/);
  assert.match(t, /往后顺延/);
  assert.match(t, /自己关的/);
});
