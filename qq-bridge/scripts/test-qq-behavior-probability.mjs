import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import { startSpaceAutonomy } from '../src/space-autonomy.mjs';
import { maybeGetSick } from '../src/qq-bind-sex.js';
import path from 'node:path';
import test from 'node:test';
import { conversationEvidence, participationChance, priorDayWeight } from '../src/qq-behavior-probability.js';
import { mulberry32, rollRareDay } from '../src/qq-chance.js';
import { rollAdopt } from '../src/qq-agenda-adopt.js';
import { bridgeHarness } from './audit-bridge-harness.mjs';

const minute = 60000;
const now = Date.UTC(2026, 11, 2, 8);
function turns(answered) {
  return Array.from({ length: 4 }, (_, i) => {
    const time = now - (4 - i) * 60 * minute;
    return [{ time, isSelf: true }, { time: time + minute, isSelf: true },
      { time: time + 2 * minute, atSelf: answered }];
  }).flat();
}

test('接话、未回应、隔天衰减与连发，以可观察到的一次开口为单位', () => {
  const engaged = turns(true);
  const quiet = turns(false).filter(m => m.isSelf);
  const p = (rows, privateChat, at = now) => participationChance(.2, conversationEvidence(rows, privateChat, at));
  const expected = [p(engaged, true), p([], true), p(quiet, true)];
  assert.ok(expected[0] > .30 && expected[1] === .2 && expected[2] < .13);
  assert.equal(p(engaged, true), p(engaged.filter((_, i) => i % 3 !== 1), true));
  assert.equal(p(turns(false), false), p(quiet, false));
  assert.equal(p(quiet.concat({ time: now - minute, isSelf: true }), true), expected[2]);
  assert.equal(p(engaged.map(m => ({ ...m, bot: true })), true), .2);
  assert.ok(p(engaged, true, now + 3 * 86400000) < expected[0]);
  assert.equal(p(engaged, true, now + 15 * 86400000), .2);
  assert.equal(participationChance(0, 1), 0);
  assert.equal(participationChance(1, -1), 1);
  console.log('四轮反馈的下次参与率（接话 / 空历史 / 无回应）', expected.map(v => (100*v).toFixed(1)+'%').join(' / '));
});

test('小屋在刚换房间和睡着时均停留', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qq-room-chance-'));
  const stateDir = path.join(root, 'state');
  const roomsDir = path.join(root, 'public/space');
  fs.mkdirSync(stateDir);
  fs.mkdirSync(roomsDir, { recursive: true });
  const file = path.join(stateDir, 'space.json');
  fs.writeFileSync(path.join(roomsDir, 'rooms.json'), JSON.stringify({ rooms: ['书房','厨房','厕所','卧室'].map(label => ({ label })) }));
  let sleeping = false;
  const timer = startSpaceAutonomy({ root, stateDir, log() {}, getContext: () => ({ sleeping }) });
  try {
    for (const minutes of [1, 150]) {
      sleeping = minutes === 150;
      const before = JSON.stringify({ place: '书房', since: Date.now() - minutes * minute });
      fs.writeFileSync(file, before);
      for (let i = 0; i < 10; i++) timer.tick();
      assert.equal(fs.readFileSync(file, 'utf8'), before);
    }
  } finally { timer.stop(); fs.rmSync(root, { recursive: true }); }
});

test('持续疲劳的已观测时长增加虚拟小毛病的机会，重复采样一个时刻没有累积效果', () => {
  let prolonged = 0;
  for (let i = 0; i < 500; i++) {
    const at = now + i * 86400000;
    const points = Array.from({length: 48}, (_, j) => ({ at: at - (48 - j) * 5 * minute, fatigue: 1 }));
    prolonged += Number(maybeGetSick({ points }, { now: at }).level > 0);
    assert.equal(maybeGetSick({ points: points.map(p => ({ ...p, at })) }, { now: at }).level, 0);
  }
  assert.ok(prolonged > 0);
});

test('同类建议的历史改变四项权重，数字及函数 RNG 均可用', () => {
  const options = { now, what: '早点睡', rng: () => .99 };
  const baseline = rollAdopt(options);
  assert.equal(baseline.outcome, 'refuse');
  assert.equal(rollAdopt({ ...options, rng: .99 }).outcome, 'refuse');
  const history = Array.from({ length: 4 }, (_, i) => ({ at: now - i * 86400000, slot: 23, outcome: 'half' }));
  const updated = rollAdopt({ ...options, history });
  assert.ok(updated.p.half > baseline.p.half);
  assert.deepEqual(updated.p, rollAdopt({ ...options, history: history.concat(history) }).p);
  assert.deepEqual(baseline.p, rollAdopt({ ...options, history: history.map(it => ({ ...it, slot: 12 })) }).p);
  assert.ok(Math.abs(Object.values(updated.p).reduce((a,b)=>a+b,0) - 1) < 1e-12);
});

test('固定种子模拟两万天，睡眠债只在犯困日与精神日间转移权重', () => {
  const sample = debt => {
    const rng = mulberry32(927);
    const counts = {};
    for (let i = 0; i < 20000; i++) {
      const event = rollRareDay(rng, debt);
      counts[event] = (counts[event] || 0) + 1;
    }
    return counts;
  };
  const rested = sample(0), tired = sample(1);
  assert.equal(rested.null, tired.null);
  assert.equal(rested.insatiable, tired.insatiable);
  assert.ok(tired.oversleep > rested.oversleep * 1.8 && tired.wired < rested.wired * .6);
  console.log('模拟两万天的犯困日', rested.oversleep, tired.oversleep);
});

test('真实桥接入口读取旧日档，跨群共享日底色，重复渲染不再抽，建议存来源', async () => {
  const h = await bridgeHarness({ files: { 'state/day-roll.json': JSON.stringify({
    'person:123': { day: '2026-12-01', axes: { chattiness: .85, replySpeed: .72 }, tastes: { moodBase: 'calm' } }
  }) } });
  try {
    const day = h.dayRollFor('private:123', now);
    assert.equal(day.previousTraits.chattiness, .85);
    assert.equal(day.day, '2026-12-02');
    assert.equal(priorDayWeight(day.previousTraits.day, day.day), .45);
    assert.equal(h.dayRollFor('group:1234', now), day);
    const file = path.join(h.temp, 'state/day-roll.json');
    assert.equal(JSON.parse(fs.readFileSync(file))['person:123'].axes.replySpeed, day.axes.replySpeed);
    const key = 'group:1234';
    const state = h.getSocialV2State(key);
    state.lastIncomingAt = Date.now();
    state.lastUnreadSeq = 1;
    assert.equal(h.turnCue(key, 'voice', .5).draw, h.turnCue(key, 'voice', .5).draw);
    const record = h.detectAdopt(key, '要不早点睡', { isOwner: true, byId: '123' });
    assert.equal(record.key, key);
    assert.equal(record.byId, '123');
    const t = Date.now() - 120000;
    h.appendTranscript(key, { time: t, me: true, text: '刚回来' });
    h.appendTranscript(key, { time: t+1000, directed: true, uid: '42', sender: '甲', text: '嗯' });
    assert.ok(h.legacyChance(key, .2) > .2);
    assert.equal(h.legacyChance('group:987', .2), .2);
  } finally { await h.close(); }
});
