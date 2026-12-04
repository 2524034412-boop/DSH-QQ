// 她自己的身体模拟（初版）：会累会饿会热，跟自己会变
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readBodySim, writeBodySim, stepBody, bodyEvent, pushPoint, herBodyText, herBodyBrief, bodySimDefaults } from '../src/qq-body-sim.js';

const mk = () => readBodySim('D:/DSH/tmp/__nope_body.json');

test('默认状态：一个正常的人', () => {
  const s = mk();
  assert.ok(s.v.tempC > 36 && s.v.tempC < 37);
  assert.ok(s.v.hr > 55 && s.v.hr < 90);
  assert.ok(s.v.fatigue >= 0 && s.v.fatigue <= 1);
});

test('醒着 6 小时（按 5 分钟一 tick 连续跑）：更累、更饿、更渴、更困', () => {
  const s = mk();
  const a = { ...s.v };
  for (let i = 0; i < 72; i += 1) stepBody(s, { dtMin: 5, env: { tempC: 22 }, asleep: false });
  assert.ok(s.v.fatigue > a.fatigue, '应该更累');
  assert.ok(s.v.hunger > a.hunger, '应该更饿');
  assert.ok(s.v.thirst > a.thirst, '应该更渴');
  assert.ok(s.v.sleepiness > a.sleepiness, '应该更困');
});

test('睡 8 小时：累和酸都下去了', () => {
  const s = mk();
  s.v.fatigue = 0.8; s.v.soreness = 0.7;
  stepBody(s, { dtMin: 8 * 60, env: { tempC: 22 }, asleep: true });
  assert.ok(s.v.fatigue < 0.3, `累应该降下来，得到 ${s.v.fatigue}`);
  assert.ok(s.v.soreness < 0.5, `酸应该降一点，得到 ${s.v.soreness}`);
});

test('冷的房间：体温往下走', () => {
  const s = mk();
  const before = s.v.tempC;
  stepBody(s, { dtMin: 3 * 60, env: { tempC: 10 }, asleep: false });
  assert.ok(s.v.tempC < before, `应该降一点，${before} → ${s.v.tempC}`);
});

test('热/被撩：心率和体温上去', () => {
  const s = mk();
  const hr0 = s.v.hr;
  bodyEvent(s, 'aroused', { amount: 2 });
  stepBody(s, { dtMin: 10, env: { tempC: 24 } });
  assert.ok(s.v.hr > hr0, `心率该上升，${hr0} → ${s.v.hr}`);
  assert.ok(s.v.arousal > 0.3);
});

test('吃东西/喝水/洗澡/咖啡：各自有效果', () => {
  const s = mk();
  s.v.hunger = 0.8; s.v.thirst = 0.8; s.v.soreness = 0.7; s.v.sleepiness = 0.8;
  bodyEvent(s, 'eat'); bodyEvent(s, 'drink'); bodyEvent(s, 'shower'); bodyEvent(s, 'coffee');
  assert.ok(s.v.hunger < 0.4, '吃完了该不那么饿');
  assert.ok(s.v.thirst < 0.4, '喝完该不那么渴');
  assert.ok(s.v.soreness < 0.6, '洗完该松一点');
  assert.ok(s.v.sleepiness < 0.7, '咖啡该提神');
});

test('运动：更累更酸、心跳快、更渴', () => {
  const s = mk();
  const f0 = s.v.fatigue;
  bodyEvent(s, 'exercise', { amount: 1.5 });
  assert.ok(s.v.fatigue > f0);
  assert.ok(s.v.soreness > 0.2);
  assert.ok(s.v.hr > 90);
});

test('提示词：写的是她自己的感觉，而且不许报数字当报告', () => {
  const s = mk();
  s.v.fatigue = 0.8; s.v.hunger = 0.7; s.v.thirst = 0.75; s.v.arousal = 0.65;
  const t = herBodyText(s);
  assert.match(t, /你自己现在什么感觉/);
  assert.match(t, /乏/);
  assert.match(t, /饿/);
  assert.match(t, /嗓子干/);
  assert.match(t, /热/);
  assert.match(t, /这是你的身体，不是他手机上的数据/);
  assert.match(t, /不用报数字/);
});

test('一切正常：不硬编出毛病', () => {
  const s = mk();
  s.v = { tempC: 36.6, hr: 68, breath: 14, fatigue: 0.1, soreness: 0.05, hunger: 0.2, thirst: 0.2, sleepiness: 0.2, arousal: 0.1, tension: 0.15 };
  assert.equal(herBodyText(s), '');
});

test('曲线只留最近 N 个点', () => {
  const s = mk();
  for (let i = 0; i < 30; i += 1) pushPoint(s, { now: Date.now() + i * 1000, points: 10 });
  assert.equal(s.points.length, 10);
  assert.ok(s.points[9].at > s.points[0].at);
});

test('读写：没有文件也不炸，写得进去读得出来', () => {
  const F = 'D:/DSH/tmp/__body_unit.json';
  const s = mk();
  s.v.tempC = 37.1; s.v.hr = 88;
  writeBodySim(F, s);
  const back = readBodySim(F);
  assert.equal(back.v.tempC, 37.1);
  assert.equal(back.v.hr, 88);
  assert.ok(bodySimBrief(back).includes('88'));
});

function bodySimBrief(s) { return herBodyBrief(s); }
