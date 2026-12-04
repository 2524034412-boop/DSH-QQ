import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { bridgeHarness } from './audit-bridge-harness.mjs';
import { advanceBody, readBodySim } from '../src/qq-body-sim.js';
import { cycleInfoOf } from '../src/qq-cycle-body.js';
import { maybeGetSick } from '../src/qq-bind-sex.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const key = 'private:123';
const bed = new Date(2026, 11, 1, 23).getTime();
const wake = bed + 8 * HOUR;
const noon = wake + 5 * HOUR;
const birth = bed - 7 * DAY;
const pct = (v) => Math.round(v * 100);
const initial = () => ({
  at: bed,
  sleepTrackedSince: bed - 11 * HOUR,
  v: { fatigue: 0.7, sleepiness: 0.8, hunger: 0.2, thirst: 0.2 }
});

async function fixture({ time, files = {}, bornAt = birth }, run) {
  let now = time;
  class TestDate extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  }
  const h = await bridgeHarness({
    files, globals: { Date: TestDate }, config: { socialV2: { herBornAt: bornAt } }
  });
  h.setMode('reserved2');
  const server = h.startConsoleServer();
  if (!server.listening) await new Promise(resolve => server.once('listening', resolve));
  const request = async (url, payload, token) => {
    const response = await fetch('http://127.0.0.1:' + server.address().port + url, {
      method: payload ? 'POST' : 'GET',
      headers: { 'x-console-token': 'fixture-console-token', 'content-type': 'application/json',
        ...(token ? { 'x-agent-call': '1', 'x-agent-token': token } : {}) },
      body: payload ? JSON.stringify(payload) : undefined, signal: AbortSignal.timeout(3000)
    });
    const data = await response.json();
    return { status: response.status, data };
  };
  try {
    return await run({
      h, request, setTime: (time) => { now = time; },
      body: async () => {
        const { status, data } = await request('/api/her/body');
        assert.equal(status, 200, data.error);
        return data;
      },
      read: (name) => JSON.parse(fs.readFileSync(path.join(h.temp, 'state', name), 'utf8'))
    });
  } finally {
    await new Promise(resolve => server.close(resolve));
    await h.close();
  }
}

test('通宵和正常睡眠按实际区间区分，桥接掉线后从睡眠账本补算', async (t) => {
  const sleeping = { sleeping: true, depth: 'deep', since: bed, until: wake };
  const runAtWake = (record) => fixture({
    time: wake, files: { 'state/her-body.json': initial(), 'state/sleep.json': record }
  }, async ({ body, h, read, setTime }) => {
    h.buildWakePromptV2(key, 'replyCheck');
    const first = await body();
    assert.equal((await body()).v.fatigue, first.v.fatigue);
    if (record.sleeping) {
      const sleep = read('sleep.json');
      assert.equal(sleep.naps.length, 1);
      assert.equal(sleep.naps[0].from, bed);
      assert.equal(sleep.naps[0].to, wake);
    }
    setTime(noon);
    return { first, final: await body() };
  });
  const [awake, slept] = await Promise.all([runAtWake({}), runAtWake(sleeping)]);
  assert.ok(awake.first.v.fatigue > slept.first.v.fatigue);
  assert.ok(awake.first.v.sleepiness > slept.first.v.sleepiness);
  assert.equal(awake.final.debt.lastNight, 0);
  assert.equal(awake.final.debt.hours, 7.6);
  assert.equal(slept.final.debt.lastNight, 8);
  assert.equal(slept.final.debt.hours, 0);
  const lateBoot = await fixture({
    time: noon, files: { 'state/her-body.json': initial(), 'state/sleep.json': sleeping }
  }, async ({ body, h, read }) => {
    const beforeNotice = await body();
    h.buildWakePromptV2(key, 'replyCheck');
    const afterNotice = await body();
    assert.equal(read('sleep.json').naps[0].to, wake);
    assert.equal(beforeNotice.v.fatigue, afterNotice.v.fatigue);
    return afterNotice;
  });
  assert.equal(lateBoot.debt.lastNight, 8);
  assert.ok(Math.abs(lateBoot.v.fatigue - slept.final.v.fatigue) < 0.01);
  t.diagnostic(`早上 07:00 疲劳：通宵 ${pct(awake.first.v.fatigue)}%，睡 8 小时 ${pct(slept.first.v.fatigue)}%；中午睡眠债：${awake.final.debt.hours} vs ${slept.final.debt.hours} 小时`);
  t.diagnostic(`只在中午重启的补算：睡眠 ${lateBoot.debt.lastNight} 小时，疲劳 ${pct(lateBoot.v.fatigue)}%`);
});

test('经期休息可恢复，同一周期强度一致，图表和运行状态共用体温基线', async (t) => {
  const state = readBodySim('missing-body-fixture.json', bed);
  state.at = bed;
  state.v.fatigue = .7;
  state.v.sleepiness = .8;
  const cycleAt = (now) => cycleInfoOf({ cycleStart: bed, now, severity: 1 });
  advanceBody(state, { now: bed + HOUR, intervals: [{ from: bed, to: bed + HOUR, depth: 'deep' }], cycleAt });
  assert.ok(state.v.fatigue < .7);
  assert.ok(state.v.sleepiness < .8);
  assert.ok(state.v.cramp > 0);
  t.diagnostic(`经期睡 1 小时：疲劳 70% → ${pct(state.v.fatigue)}%，困意 80% → ${pct(state.v.sleepiness)}%，坠痛 ${pct(state.v.cramp)}%`);
  await fixture({ time: bed, bornAt: bed - 17 * DAY }, async ({ body, read, setTime }) => {
    const first = await body();
    assert.equal(first.cycle.day, 18);
    assert.equal(first.curve[17].tempBase, read('her-body.json').tempBase);
    assert.equal(read('intimacy.json').partners['123'].cycleStart, first.cycle.start);
    setTime(bed + DAY);
    const next = await body();
    assert.equal(next.cycle.day, 19);
    assert.equal(next.cycle.severity, first.cycle.severity);
    assert.equal(next.curve[18].tempBase, read('her-body.json').tempBase);
    t.diagnostic(`第 18 天曲线与模型基线均为 ${first.curve[17].tempBase}℃`);
  });
});

test('喝水会更新面板和聊天状态，同一动作重试只生效一次且重启后保留', async (t) => {
  const state = { ...initial(), v: { fatigue: .18, sleepiness: .17, thirst: .9 } };
  const sensor = { tempC: 15, humidity: 48, at: bed };
  const persisted = await fixture({ time: bed, files: { 'state/her-body.json': state, 'state/environment.json': sensor } },
    async ({ body, h, request, read }) => {
      const before = await body();
      assert.equal(before.room.source, 'sensor');
      assert.equal(before.room.tempC, 15);
      assert.match(h.buildWakePromptV2(key, 'replyCheck'), /嗓子有点干，想喝点水/);
      const token = h.getSocialV2State(key).agentToken;
      const route = '/api/socialV2/body-activity';
      assert.equal((await request(route, { key: 'group:456', activity: 'drink' }, token)).status, 403);
      assert.equal((await request(route, { key, activity: 'drink' }, token)).status, 200);
      assert.equal((await request(route, { key, activity: 'drink' }, token)).status, 409);
      const after = await body();
      assert.equal(after.lastActivity.type, 'drink');
      assert.ok(after.v.thirst < before.v.thirst);
      assert.match(h.buildWakePromptV2(key, 'replyCheck'), /最近喝了水/);
      assert.doesNotMatch(h.buildWakePromptV2('group:456', 'replyCheck'), /最近喝了水/);
      t.diagnostic(`喝水完成后口渴 ${pct(before.v.thirst)}% → ${pct(after.v.thirst)}%`);
      return read('her-body.json');
    });
  await fixture({ time: bed, files: { 'state/her-body.json': persisted } }, async ({ body, h, request, setTime }) => {
    const reloaded = await body();
    assert.deepEqual(reloaded.cycle, persisted.cycle);
    assert.deepEqual(reloaded.room, persisted.room);
    assert.equal(reloaded.lastActivity.type, 'drink');
    const retry = await request('/api/socialV2/body-activity', { key, activity: 'drink' }, h.getSocialV2State(key).agentToken);
    assert.equal(retry.status, 409);
    setTime(bed + HOUR);
    // 一小时后仍然没有新读数：保留上一次实测值并标 stale，而不是伪造 22℃/0%
    //（以前退回 default，面板上看着像传感器坏了）
    const stale = await body();
    assert.equal(stale.room.source, 'sensor');
    assert.equal(stale.room.stale, true);
    assert.equal(stale.room.tempC, 15);
  });
});

test('同一天恢复后不会用同一个随机数再次生病', () => {
  const risk = { cyclePhase: 'period', roomFeel: 'cold', fatigue: .9 };
  let matched = false;
  for (let day = 0; day < 300 && !matched; day++) {
    const state = {};
    const date = new Date(2026, 11, 1 + day).getTime();
    const sick = maybeGetSick(state, { ...risk, now: date });
    if (!sick.level) continue;
    matched = true;
    const recoveredAt = date + (8 * sick.level + 1) * HOUR;
    assert.equal(new Date(recoveredAt).toDateString(), new Date(date).toDateString());
    assert.equal(maybeGetSick(state, { ...risk, now: recoveredAt }).level, 0);
    assert.equal(state.sick.at, date);
  }
  assert.ok(matched);
});
