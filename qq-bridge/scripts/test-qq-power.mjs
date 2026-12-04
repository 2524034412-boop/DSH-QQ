// 她自己关机和预订开机：硬约束在纯逻辑层就拦住，别等到真的执行电源指令才发现。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  powerDefaults, parseClock, setPlan, cancelPlan, isSleepDue, guardOf,
  markSlept, markWoke, powerCapabilityText, powerPlanText, powerWakeText,
  powerStateText, wakeTaskXml, wakeTaskXmlBytes, wakeSupportOf, powerSummary, hhmm
} from '../src/qq-power.js';

// 固定一个"晚上 22:40"的基准，别让测试依赖真实时间
const AT = new Date(2026, 11, 1, 22, 40, 0, 0).getTime();

test('默认是关的：真会关机的功能不默认打开', () => {
  const c = powerDefaults({});
  assert.equal(c.enabled, false);
  assert.equal(c.mode, 'sleep');
  assert.equal(c.minLeadMin, 10);
  assert.ok(c.allowHerToDecide);
});

test('解析她说的醒来时间', () => {
  assert.equal(parseClock('7:20', AT).clock, '07:20');
  assert.equal(parseClock('07:20', AT).clock, '07:20');
  assert.equal(parseClock('7点20', AT).clock, '07:20');
  assert.equal(parseClock('7点半', AT).clock, '07:30');
  assert.equal(parseClock('7点', AT).clock, '07:00');
  assert.equal(parseClock('7：20', AT).clock, '07:20');
  // 明天
  const tmr = parseClock('明天7:20', AT);
  assert.equal(tmr.dayOffset, 1);
  assert.ok(tmr.at > AT);
  // 已经过去的点：顺延到明天，不会定到一个过去时刻
  const passed = parseClock('21:00', AT);
  assert.ok(passed.at > AT, '过去的钟点要顺延');
  assert.equal(passed.clock, '21:00');
  // 看不懂的
  assert.equal(parseClock('', AT).ok, false);
  assert.equal(parseClock('睡觉', AT).ok, false);
  assert.equal(parseClock('25:00', AT).ok, false);
});

test('没有醒来时间就不许睡（睡着没人叫 = 失联）', () => {
  const st = {};
  const r = setPlan(st, { sleepAt: AT + 30 * 60_000, wakeAt: 0 }, { now: AT, conf: {} });
  assert.equal(r.ok, false);
  assert.match(r.error, /醒来时间/);
  assert.equal(st.planned, undefined);
});

test('醒来时间比睡下去还早 / 太近：拦住', () => {
  const st = {};
  const backwards = setPlan(st, { sleepAt: AT + 60 * 60_000, wakeAt: AT + 60 * 60_000 - 1 }, { now: AT, conf: {} });
  assert.equal(backwards.ok, false);
  // 提前量不够
  const soon = setPlan(st, { sleepAt: AT + 2 * 60_000, wakeAt: AT + 9 * 60 * 60_000 }, { now: AT, conf: {} });
  assert.equal(soon.ok, false);
  assert.match(soon.error, /提前/);
});

test('醒来时间落在允许区间外：拦住（不然一觉睡到天黑）', () => {
  const st = {};
  const night = setPlan(st, { sleepAt: AT + 30 * 60_000, wakeAt: new Date(2026, 11, 2, 15, 0).getTime() }, { now: AT, conf: {} });
  assert.equal(night.ok, false);
  assert.match(night.error, /醒来时间要在/);
});

test('睡太久：拦住', () => {
  const st = {};
  // 22:40 说 23:10 睡，明天 11:30 醒 = 12.3 小时 > 默认上限 12
  const r = setPlan(st, {
    sleepAt: new Date(2026, 11, 1, 23, 10).getTime(),
    wakeAt: new Date(2026, 11, 2, 11, 30).getTime()
  }, { now: AT, conf: {} });
  assert.equal(r.ok, false);
  assert.match(r.error, /最多睡/);
});

test('正常定一个：23:00 睡 → 7:20 醒', () => {
  const st = {};
  const r = setPlan(st, {
    sleepAt: new Date(2026, 11, 1, 23, 0).getTime(),
    wakeAt: new Date(2026, 11, 2, 7, 20).getTime(),
    reason: '困了'
  }, { now: AT, conf: {} });
  assert.equal(r.ok, true);
  assert.equal(r.sleepText, '23:00');
  assert.equal(r.wakeText, '07:20');
  assert.equal(r.hours, 8.33);
  assert.equal(st.planned.mode, 'sleep');
  assert.equal(st.planned.by, 'her');
  assert.equal(st.planned.fired, false);
});

test('取消：计划和闹钟一起撤', () => {
  const st = {};
  setPlan(st, {
    sleepAt: new Date(2026, 11, 1, 23, 0).getTime(),
    wakeAt: new Date(2026, 11, 2, 7, 20).getTime()
  }, { now: AT, conf: {} });
  const r = cancelPlan(st, { why: '还想聊' });
  assert.equal(r.ok, true);
  assert.equal(st.planned, null);
  assert.equal(st.history.at(-1).kind, 'cancel');
  // 没计划时取消要老实报错
  assert.equal(cancelPlan(st, {}).ok, false);
});

test('到点判定：没到 / 到了 / 已经执行过', () => {
  const st = {};
  const sleepAt = new Date(2026, 11, 1, 23, 0).getTime();
  setPlan(st, { sleepAt, wakeAt: new Date(2026, 11, 2, 7, 20).getTime() }, { now: AT, conf: {} });
  assert.equal(isSleepDue(st, sleepAt - 60_000).due, false);
  assert.equal(isSleepDue(st, sleepAt - 60_000).leftMin, 1);
  assert.equal(isSleepDue(st, sleepAt).due, true);
  st.planned.fired = true;
  assert.equal(isSleepDue(st, sleepAt + 60_000).due, false, '执行过的不再重复触发');
});

test('安全阀：十分钟内说过话就不许关', () => {
  const now = AT;
  const recent = guardOf({ now, lastMsgAt: now - 2 * 60_000, conf: {} });
  assert.equal(recent.ok, false);
  assert.match(recent.reason, /还在说话/);
  const old = guardOf({ now, lastMsgAt: now - 30 * 60_000, conf: {} });
  assert.equal(old.ok, true);
  const none = guardOf({ now, conf: {} });
  assert.equal(none.ok, true);
  // 她的回复也算"在说话"
  const replied = guardOf({ now, lastMsgAt: 0, lastReplyAt: now - 60_000, conf: {} });
  assert.equal(replied.ok, false);
});

test('睡了 / 醒了：时长算得出来', () => {
  const st = {};
  const sleepAt = new Date(2026, 11, 1, 23, 0).getTime();
  const wakeAt = new Date(2026, 11, 2, 7, 20).getTime();
  setPlan(st, { sleepAt, wakeAt }, { now: AT, conf: {} });
  markSlept(st, { now: sleepAt, mode: 'sleep' });
  assert.equal(st.planned.fired, true);
  assert.equal(st.lastSleep.at, sleepAt);
  markWoke(st, { now: wakeAt });
  assert.equal(st.wokeAt, wakeAt);
  assert.equal(st.sleptMs, wakeAt - sleepAt);
  assert.equal(st.planned, null);
  assert.equal(st.history.at(-1).kind, 'wake');
});

test('计划任务 XML 带 WakeToRun（睡眠里也能被叫醒）', () => {
  const wakeAt = new Date(2026, 11, 2, 7, 20, 0).getTime();
  const xml = wakeTaskXml({
    wakeAt, taskName: 'HerWake',
    nodeExe: 'C:\\node\\node.exe',
    script: '"D:\\DSH\\qq-bridge\\scripts\\wake-her.mjs"',
    workdir: 'D:\\DSH\\qq-bridge'
  });
  assert.match(xml, /<WakeToRun>true<\/WakeToRun>/);
  assert.match(xml, /<StartBoundary>2026-12-02T07:20:00<\/StartBoundary>/);
  assert.match(xml, /<DisallowStartIfOnBatteries>false<\/DisallowStartIfOnBatteries>/, '笔记本用电池时也要叫');
  assert.match(xml, /<StopIfGoingOnBatteries>false<\/StopIfGoingOnBatteries>/);
  assert.match(xml, /wake-her\.mjs/);
  // UTF-16LE + BOM：schtasks /xml 吃 UTF-8 会把中文描述搞坏
  const bytes = wakeTaskXmlBytes(xml);
  assert.equal(bytes[0], 0xff);
  assert.equal(bytes[1], 0xfe);
  assert.ok(bytes.length > 200);
});

test('S5 完整关机唤不醒：要明说，不能假装能', () => {
  assert.equal(wakeSupportOf('sleep').ok, true);
  assert.equal(wakeSupportOf('hibernate').ok, true);
  const sd = wakeSupportOf('shutdown');
  assert.equal(sd.ok, false);
  assert.match(sd.how, /BIOS|外部设备/);
  assert.match(sd.hint, /睡眠/);
});

test('进提示词的几段：该有的一句都不能少', () => {
  const cap = powerCapabilityText({});
  assert.match(cap, /没有醒来时间就不许睡/, '硬约束要写进提示词');
  assert.match(cap, /关/);
  assert.match(cap, /还没放开/, '默认没开时要说清楚只是计划');

  const st = {};
  setPlan(st, {
    sleepAt: new Date(2026, 11, 1, 23, 0).getTime(),
    wakeAt: new Date(2026, 11, 2, 7, 20).getTime(),
    reason: '困了'
  }, { now: AT, conf: {} });
  const plan = powerPlanText(st, { now: AT, conf: {} });
  assert.match(plan, /23:00/);
  assert.match(plan, /07:20/);
  assert.match(plan, /困了/);
  assert.match(plan, /还没放开/);

  // 刚醒：要写清楚"真睡了一觉"、QQ 断过、别装作满血
  const st2 = {};
  markSlept(st2, { now: AT, mode: 'sleep' });
  markWoke(st2, { now: AT + 8 * 3_600_000 });
  const woke = powerWakeText(st2, { now: AT + 8 * 3_600_000 + 5 * 60_000 });
  assert.match(woke, /真的睡了一觉/);
  assert.match(woke, /QQ 是断的/);
  assert.match(woke, /脑子慢半拍/);

  // 醒来一个半小时后不用再提
  assert.equal(powerWakeText(st2, { now: AT + 8 * 3_600_000 + 120 * 60_000 }), '');
});

test('状态文本和摘要', () => {
  const st = {};
  assert.match(powerStateText(st, { conf: {} }), /没有睡眠计划/);
  setPlan(st, {
    sleepAt: new Date(2026, 11, 1, 23, 0).getTime(),
    wakeAt: new Date(2026, 11, 2, 7, 20).getTime()
  }, { now: AT, conf: {} });
  const t = powerStateText(st, { now: AT, conf: {} });
  assert.match(t, /23:00/);
  assert.match(t, /07:20/);
  assert.match(t, /还有 20 分钟/);
  assert.match(powerSummary(st, { now: AT }), /23:00 睡/);
});

test('她说的钟点会显示成 24 小时制两位数', () => {
  assert.equal(hhmm(new Date(2026, 11, 2, 7, 5).getTime()), '07:05');
  assert.equal(hhmm(new Date(2026, 11, 2, 23, 30).getTime()), '23:30');
});
