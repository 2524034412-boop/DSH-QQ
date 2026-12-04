// 房间温度（传感器）→ 她的体感
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readBodySim, stepBody, herBodyText } from '../src/qq-body-sim.js';

const mk = () => readBodySim('D:/DSH/tmp/__nope_body.json');

test('传感器给的温度会记进 state.room，来源是 sensor', () => {
  const s = mk();
  stepBody(s, { dtMin: 5, env: { tempC: 24.8, humidity: 53, at: Date.now(), source: 'sensor' }, asleep: false });
  assert.equal(s.room.tempC, 24.8);
  assert.equal(s.room.humidity, 53);
  assert.equal(s.room.source, 'sensor');
  assert.equal(s.room.feel, 'comfort');
});

test('没有传感器：按 22℃ 算，来源标 default', () => {
  const s = mk();
  stepBody(s, { dtMin: 5, env: null, asleep: false });
  assert.equal(s.room.tempC, 22);
  assert.equal(s.room.source, 'default');
});

test('分档：冷 / 凉 / 舒服 / 有点热 / 闷热', () => {
  const feel = (t) => { const s = mk(); stepBody(s, { dtMin: 1, env: { tempC: t }, asleep: false }); return s.room.feel; };
  assert.equal(feel(12), 'cold');
  assert.equal(feel(17), 'cool');
  assert.equal(feel(22), 'comfort');
  assert.equal(feel(26), 'warm');
  assert.equal(feel(31), 'hot');
});

test('屋里冷：更酸更绷（缩着）', () => {
  const a = mk(); stepBody(a, { dtMin: 120, env: { tempC: 22 }, asleep: false });
  const b = mk(); stepBody(b, { dtMin: 120, env: { tempC: 12 }, asleep: false });
  assert.ok(b.v.soreness >= a.v.soreness, '冷的屋里应该更酸');
  assert.ok(b.v.tension >= a.v.tension, '冷会更绷');
});

test('屋里闷热：心跳快一点、更困、更烦躁', () => {
  const a = mk(); stepBody(a, { dtMin: 120, env: { tempC: 22 }, asleep: false });
  const b = mk(); stepBody(b, { dtMin: 120, env: { tempC: 30 }, asleep: false });
  assert.ok(b.v.hr >= a.v.hr, '热的屋里心率该略高');
  assert.ok(b.v.sleepiness >= a.v.sleepiness, '热更犯困');
});

test('提示词：冷会说手脚凉想缩着，热会说闷热黏', () => {
  const cold = mk(); stepBody(cold, { dtMin: 30, env: { tempC: 15 }, asleep: false });
  assert.match(herBodyText(cold), /屋里冷|想缩着/);
  const hot = mk(); stepBody(hot, { dtMin: 30, env: { tempC: 30 }, asleep: false });
  assert.match(herBodyText(hot), /闷热|黏/);
});

test('舒服的 24℃：不因为房间多说废话', () => {
  const s = mk();
  s.v = { tempC: 36.6, hr: 68, breath: 14, fatigue: 0.1, soreness: 0.05, hunger: 0.2, thirst: 0.2, sleepiness: 0.2, arousal: 0.1, tension: 0.15 };
  stepBody(s, { dtMin: 5, env: { tempC: 24 }, asleep: false });
  const t = herBodyText(s);
  assert.ok(!/屋里冷|闷热/.test(t), '舒适温度不该让她抱怨房间');
});
