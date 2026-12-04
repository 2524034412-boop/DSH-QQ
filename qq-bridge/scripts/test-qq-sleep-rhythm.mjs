// 她的作息：时间是北京时间、睡前不会定到过去、醒来落在合理区间；
// 性致/疲劳/咖啡/那几天/明天有事都要真的把答案挪动。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  shanghaiNow, bjClock, bjAt, nightRhythmOf, nightRhythmText, nightRhythmLine, rhythmDefaults
} from '../src/qq-sleep-rhythm.js';

// 固定一个"北京 14:00"的时刻（机器时区是东京 +9，用它来证明不跟机器时区走）
const NOW = Date.UTC(2026, 11, 1, 6, 0, 0); // 2026-12-01 14:00 北京

test('时间是北京时间，不跟机器时区走', () => {
  const s = shanghaiNow(NOW);
  assert.equal(s.hh, 14);
  assert.equal(s.mm, 0);
  assert.equal(bjClock(NOW), '14:00');
  // 同一个绝对时刻，机器在哪儿都一样
  assert.equal(bjClock(Date.UTC(2026, 11, 1, 16, 30, 0)), '00:30');
  // 北京当天某个钟点 → 绝对时间，再解析回来必须还是那个钟点
  assert.equal(bjClock(bjAt(NOW, 0, 23 * 60)), '23:00');
  assert.equal(bjClock(bjAt(NOW, 0, 23 * 60 + 40)), '23:40');
  assert.equal(bjClock(bjAt(NOW, 1, 7 * 60 + 20)), '07:20');
});

test('普通的一天：晚上睡、早上起，时长合理', () => {
  const r = nightRhythmOf({ now: NOW });
  assert.equal(r.bedClock, '23:00');
  assert.ok(r.hours >= 6 && r.hours <= 9.6, `时长 ${r.hours} 要落在 6-9.6 小时`);
  assert.ok(r.wakeAt > r.bedAt);
  assert.ok(r.bedAt > NOW, '不能定到一个已经过去的睡觉时间');
  assert.equal(r.loose, true, '这是"顺着身体的答案"，不是规定');
});

test('今天做过几场：身体散了要早睡；做太多还要多睡', () => {
  const base = nightRhythmOf({ now: NOW });
  const one = nightRhythmOf({ now: NOW, todaySessions: 1 });
  const three = nightRhythmOf({ now: NOW, todaySessions: 3, fatigue: 0.8 });
  assert.ok(one.bedAt < base.bedAt, '做过一场要早于普通日子');
  assert.ok(three.bedAt < base.bedAt, '三场要更早');
  assert.ok(three.hours > base.hours, '做太多要补回来（睡更久）');
  assert.ok(three.reasons.some((x) => /场/.test(x)));
});

test('正烧着 / 停不下来那种日子：躺不下去，往后拖', () => {
  const base = nightRhythmOf({ now: NOW });
  const hot = nightRhythmOf({ now: NOW, libido: 0.85 });
  const insatiable = nightRhythmOf({ now: NOW, drive: 1.35 });
  assert.ok(hot.bedAt > base.bedAt, '刚被点着要晚于普通日子');
  assert.ok(insatiable.bedAt > base.bedAt, '性致底子高要晚');
  assert.ok(hot.reasons.some((x) => /烧着|睡不着/.test(x)));
});

test('长期忍受度：不是新手了，会想多磨一会儿', () => {
  const base = nightRhythmOf({ now: NOW });
  const tol = nightRhythmOf({ now: NOW, tolerance: 0.6 });
  assert.ok(tol.bedAt > base.bedAt);
  assert.ok(tol.reasons.some((x) => /不够劲|多磨/.test(x)));
});

test('咖啡还在劲儿上：不许比它更早躺下', () => {
  const stimUntil = NOW + 6 * 3_600_000; // 撑到北京 20:00
  const r = nightRhythmOf({ now: NOW, stimUntil, stimName: '咖啡' });
  // 23:00 本来就晚于 20:30，所以不该被改；换个更晚的再来一次
  assert.equal(r.bedClock, '23:00');
  const late = nightRhythmOf({ now: NOW, stimUntil: NOW + 10 * 3_600_000, stimName: '浓茶' }); // 到 00:00
  assert.ok(late.bedAt >= NOW + 10 * 3_600_000, '睡着时间不能早于提神结束');
  assert.ok(late.reasons.some((x) => /还在劲儿上/.test(x)));
});

test('那几天难受：早睡、多睡', () => {
  const base = nightRhythmOf({ now: NOW });
  const low = nightRhythmOf({ now: NOW, cycle: { active: true, phase: 'low' } });
  assert.ok(low.bedAt < base.bedAt);
  assert.ok(low.hours > base.hours);
});

test('明天上午有事：会赶在事情前面醒', () => {
  const r = nightRhythmOf({ now: NOW, tomorrowEarly: [{ at: 9, what: '约了人' }] });
  const wakeBj = shanghaiNow(r.wakeAt);
  assert.ok(wakeBj.hour <= 9, `要在 9 点前醒（现在 ${wakeBj.hh}:${String(wakeBj.mm).padStart(2, '0')}）`);
  assert.ok(r.reasons.some((x) => /明天 09:00 有事/.test(x)));
  // 六点就要出门：醒来时间要提早，且不能早于允许的下限
  const early = nightRhythmOf({ now: NOW, tomorrowEarly: [{ at: 6, what: '赶车' }] });
  assert.ok(shanghaiNow(early.wakeAt).hour <= 6);
  assert.ok(shanghaiNow(early.wakeAt).hour >= 5, '不能早过 05:00');
});

test('今晚还有没做完的事：手上这事没完，躺不下去', () => {
  const base = nightRhythmOf({ now: NOW });
  const late = nightRhythmOf({ now: NOW, lateTonight: [{ at: 22, what: '收拾屋子' }] });
  assert.ok(late.bedAt > base.bedAt);
  assert.ok(late.reasons.some((x) => /没做完/.test(x)));
});

test('最想干的排行：书/视频看到一半会晚睡', () => {
  const base = nightRhythmOf({ now: NOW });
  const read = nightRhythmOf({ now: NOW, topInterest: 'read' });
  const video = nightRhythmOf({ now: NOW, topInterest: 'video' });
  assert.ok(read.bedAt > base.bedAt);
  assert.ok(video.bedAt > base.bedAt);
});

test('周末夜可以晚一点', () => {
  // 2026-12-04 是周五（北京）；用周五 14:00
  const friday = Date.UTC(2026, 11, 4, 6, 0, 0);
  assert.equal(shanghaiNow(friday).weekday, 5);
  const fri = nightRhythmOf({ now: friday });
  const tue = nightRhythmOf({ now: NOW });
  assert.equal(shanghaiNow(NOW).weekday, 2);
  // 注意不能比字符串：00:20 在字典序上比 23:00 小，但它是更晚的时刻
  assert.ok(fri.bedAt > tue.bedAt, `周末夜（${fri.bedClock}）要晚于工作日（${tue.bedClock}）`);
  assert.equal(fri.bedClock, '00:20');
  assert.equal(fri.weekendNight, true);
});

test('任何输入下：睡下去不会在过去，醒来不会落在 05:00-11:30 之外', () => {
  const c = rhythmDefaults({});
  const rnd = (i) => ((Math.sin(i * 12.9898) * 43758.5453) % 1 + 1) % 1;
  for (let i = 0; i < 120; i += 1) {
    const now = NOW + i * 3_600_000; // 跨一整天逐小时
    const r = nightRhythmOf({
      now,
      drive: 0.5 + rnd(i) * 1.1,
      sleepiness: rnd(i + 7),
      tolerance: rnd(i + 13),
      libido: rnd(i + 21),
      todaySessions: Math.floor(rnd(i + 31) * 5),
      fatigue: rnd(i + 41),
      stimUntil: rnd(i + 51) > 0.6 ? now + rnd(i + 55) * 12 * 3_600_000 : 0,
      cycle: rnd(i + 61) > 0.5 ? { active: true, phase: rnd(i + 71) > 0.5 ? 'peak' : 'low' } : null,
      topInterest: ['read', 'video', 'sex', 'idle', ''][Math.floor(rnd(i + 81) * 5)],
      lateTonight: rnd(i + 91) > 0.5 ? [{ at: 21, what: '那件事' }] : []
    });
    assert.ok(r.bedAt > now, `第 ${i} 个：睡觉时间在过去（${r.bedClock}）`);
    const wm = shanghaiNow(r.wakeAt).hour;
    assert.ok(wm >= 5 && wm <= 11.5 + 1e-9, `第 ${i} 个：醒来落在 ${r.wakeClock}，超出区间`);
    assert.ok(r.wakeAt - r.bedAt >= 6 * 3_600_000 - 1000, `第 ${i} 个：只睡了 ${r.hours} 小时`);
    assert.ok(r.wakeAt > r.bedAt);
  }
});

test('提示词：给数字，但决定权明确写在她手里', () => {
  const r = nightRhythmOf({ now: NOW, todaySessions: 2, fatigue: 0.5 });
  const t = nightRhythmText(r, { now: NOW });
  assert.match(t, /你自己定/);
  assert.match(t, /不是规定/);
  assert.match(t, /qq_power/);
  assert.match(t, /睡前记得先跟他说一句/);
  assert.match(t, new RegExp(r.bedClock));
  assert.match(t, new RegExp(r.wakeClock));
  // 一行摘要
  assert.match(nightRhythmLine(r), /睡 → .* 起/);
});
