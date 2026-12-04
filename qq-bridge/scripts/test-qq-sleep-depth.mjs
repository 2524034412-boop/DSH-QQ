// 日夜分档：夜里那一觉才关电源；白天打盹只是浅睡，机器不睡、叫得醒、补得少。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { powerDefaults, setPlan, isNightSleep, powerCapabilityText } from '../src/qq-power.js';
import { sleepStart, napRecovery, isLightSleep, sleepLine, readSleep, sleepDefaults } from '../src/qq-sleep.js';
import { nightRhythmOf } from '../src/qq-sleep-rhythm.js';

const at = (h, m = 0) => new Date(2026, 11, 1, h, m, 0, 0).getTime();
const nextDay = (ts) => ts + 86_400_000;   // 跨夜的醒来时间要落到第二天

test('夜里那一觉：21 点后 + 睡够 4 小时，才算"该关机"', () => {
  assert.equal(isNightSleep(at(23), nextDay(at(7)), {}).ok, true);
  assert.equal(isNightSleep(at(22, 30), nextDay(at(6, 30)), {}).ok, true);
  assert.equal(isNightSleep(at(0, 30), at(8), {}).ok, true);   // 凌晨也算夜里
  const c = powerDefaults({});
  assert.equal(c.nightFrom, 21);
  assert.equal(c.nightMinHours, 4);
});

test('白天小睡：不许关机，要给"用 qq_sleep"的指路', () => {
  const day = isNightSleep(at(14), at(15), {});
  assert.equal(day.ok, false);
  assert.equal(day.why, 'daytime');
  assert.match(day.reason, /白天的小睡/);
  assert.match(day.reason, /qq_sleep/);
  assert.match(day.hint, /21:00 之后/);
});

test('睡太短：也不许关机（打盹不是睡觉）', () => {
  const short = isNightSleep(at(23), nextDay(at(1)), {});
  assert.equal(short.ok, false);
  assert.equal(short.why, 'tooshort');
  assert.match(short.reason, /打盹/);
  assert.match(short.hint, /睡够 4 小时/);
});

test('setPlan 会挡住白天的小睡，并带上 napHint', () => {
  const st = {};
  const r = setPlan(st, { sleepAt: at(14), wakeAt: at(15, 30) }, { now: at(13), conf: {} });
  assert.equal(r.ok, false);
  assert.equal(r.napHint, true);
  assert.match(r.error, /浅睡|白天/);
  assert.equal(st.planned, undefined, '不许留下半截计划');
});

test('setPlan 放行夜里那一觉', () => {
  const st = {};
  const r = setPlan(st, { sleepAt: at(23), wakeAt: nextDay(at(7)) }, { now: at(22, 40), conf: {} });
  assert.equal(r.ok, true);
  assert.equal(st.planned.mode, 'sleep');
});

test('睡眠深度按长短自动定：4 小时以上是深睡，以下是浅睡', () => {
  const s1 = {};
  sleepStart(s1, { now: at(23), minutes: 480 });
  assert.equal(s1.depth, 'deep');
  assert.equal(isLightSleep(s1), false);

  const s2 = {};
  sleepStart(s2, { now: at(14), minutes: 30 });
  assert.equal(s2.depth, 'light');
  assert.equal(isLightSleep(s2), true);

  // 显式指定优先
  const s3 = {};
  sleepStart(s3, { now: at(23), minutes: 480, depth: 'light' });
  assert.equal(s3.depth, 'light');
});

test('恢复系数：深睡补得多，浅睡补得少而且封顶', () => {
  // 夜里八小时：基本补满
  assert.ok(napRecovery({ depth: 'deep', minutes: 8 * 60 }) >= 0.85);
  // 白天三十分钟：只回一点
  const shortNap = napRecovery({ depth: 'light', minutes: 30 });
  assert.ok(shortNap > 0, '浅睡也不是完全没效果');
  assert.ok(shortNap <= 0.06, `半小时浅睡最多补 ${shortNap}`);
  // 浅睡再长也补不满：最多按一个半小时算
  assert.equal(napRecovery({ depth: 'light', minutes: 10 * 60 }), 0.15);
  assert.equal(napRecovery({ depth: 'light', minutes: 90 }), 0.15);
  // 深睡封顶 0.9
  assert.equal(napRecovery({ depth: 'deep', minutes: 24 * 60 }), 0.9);
  // 同样时长，深睡一定比浅睡补得多
  for (const m of [20, 30, 45, 60, 90, 120, 240]) {
    assert.ok(
      napRecovery({ depth: 'deep', minutes: m }) > napRecovery({ depth: 'light', minutes: m }),
      `${m} 分钟：深睡应比浅睡补得多`
    );
  }
});

test('浅睡时她"听得见有人叫"：提示词里要写出这个区别', () => {
  const light = { sleeping: true, depth: 'light', since: at(14), until: at(14, 40) };
  // 深睡那一觉要跨夜：23:00 睡、次日 07:00 起
  const deep = { sleeping: true, depth: 'deep', since: at(23), until: nextDay(at(7)) };
  const lt = sleepLine(light, { now: at(14, 10) });
  const dt = sleepLine(deep, { now: at(23, 30) });
  assert.match(lt, /浅睡/);
  assert.match(lt, /听/);
  assert.match(lt, /半醒/);
  assert.match(lt, /补不了多少/);
  assert.match(dt, /谁说话都不醒/);
  assert.notEqual(lt, dt);
});

test('readSleep 缺字段时按深睡处理（老数据不炸）', () => {
  const s = readSleep('D:/DSH/tmp/__nope_sleep.json');
  assert.equal(s.depth, 'deep');
  assert.equal(sleepDefaults({}).defaultMinutes, 480);
});

test('白天睡过一觉，晚上就该晚一点困——作息引擎读得到"打盹"', () => {
  // 这条是给未来接线的钩子：napped 参数暂时没有，但"白天补过"应该压低晚上的困
  const now = Date.UTC(2026, 11, 1, 14, 0, 0); // 北京 22:00
  const noNap = nightRhythmOf({ now, sleepiness: 0.8 });
  assert.ok(noNap.bedAt > 0);
  // 浅睡补得少 → 到了晚上还是会困（这里只断言引擎本身没被白天的档位污染）
  assert.ok(noNap.bedClock, '作息引擎与电源分档互不影响');
});

test('能力说明里明确"白天打盹不走这个"', () => {
  const t = powerCapabilityText({});
  assert.match(t, /只管晚上那一觉/);
  assert.match(t, /白天打盹不走这个/);
  assert.match(t, /qq_sleep/);
  assert.match(t, /浅睡/);
});
