import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  sleepDefaults, readSleep, writeSleep, sleepWillingness, sleepIsActive,
  sleepStart, sleepWake, pushSleepLog, sleepReportText, sleepLine
} from '../src/qq-sleep.js';

const at = (h, m = 0) => { const d = new Date(2026, 10, 26, h, m, 0, 0); return d.getTime(); };

test('睡眠意愿：深夜高、白天低，且能解释为什么', () => {
  const night = sleepWillingness({ now: at(3), conf: {} });
  const day = sleepWillingness({ now: at(15) });
  assert.ok(night.score > 0.85, `凌晨应该很困，实际 ${night.score}`);
  assert.ok(day.score < 0.4, `下午不该太困，实际 ${day.score}`);
  assert.ok(night.inNight, '凌晨三点属于夜间');
  assert.ok(night.parts.some((p) => p.includes('凌晨')));
});

test('睡眠意愿：熬夜、疲惫、聊太多都会往上抬，心情好会降', () => {
  const base = sleepWillingness({ now: at(23) }).score;
  const tired = sleepWillingness({ now: at(23), mood: '疲惫' }).score;
  const chatty = sleepWillingness({ now: at(23), msgsLastHour: 50 }).score;
  const happy = sleepWillingness({ now: at(23), mood: '开心' }).score;
  const over = sleepWillingness({ now: at(23), mood: '疲惫', msgsLastHour: 50, lastSpokeAt: at(2) - 86400_000 });
  assert.ok(tired > base);
  assert.ok(chatty > base);
  assert.ok(happy < base);
  assert.ok(over.score <= 1, '上限封死 1');
});

test('睡下 → 记录 → 到点自己醒 → 记录只给一次', () => {
  const T0 = at(23, 40);
  const M = 60_000;
  const s = readSleep(path.join(os.tmpdir(), '__no_such_sleep.json'));
  sleepStart(s, { now: T0, minutes: 60, by: 'her', conf: {} });
  assert.equal(sleepIsActive(s, T0 + 10 * M), true);
  pushSleepLog(s, { key: 'group:1', label: '群 1', name: '阿甲', uid: 1, text: '睡了吗', at: T0 + 5 * M });
  pushSleepLog(s, { key: 'group:1', label: '群 1', name: '小肥鱼', uid: 2, text: '她都不理人', at: T0 + 6 * M });
  assert.equal(s.log.length, 2);
  assert.equal(sleepIsActive(s, T0 + 61 * M), false, '过点就算醒');

  sleepWake(s, { now: T0 + 61 * M, by: 'timer' });
  assert.equal(s.sleeping, false);
  assert.equal(s.reportPending, true);
  assert.equal(s.naps.length, 1);
  assert.equal(s.naps[0].msgs, 2);

  const text = sleepReportText(s, { now: T0 + 61 * M });
  assert.ok(text.includes('你睡着的时候'));
  assert.ok(text.includes('阿甲'));
  assert.ok(text.includes('小肥鱼'));
  assert.ok(text.includes('睡了 60 分钟'), '到期后再处理时，睡眠时长仍按到期时间算');
});

test('主人叫醒：记录保留，状态清干净', () => {
  const s = readSleep(path.join(os.tmpdir(), '__no_such_sleep2.json'));
  sleepStart(s, { now: at(1), minutes: 0, by: 'her' });
  pushSleepLog(s, { name: '阿甲', text: '在吗', at: at(1, 5) });
  sleepWake(s, { by: 'owner' });
  assert.equal(s.sleeping, false);
  assert.equal(s.reportPending, true);
  assert.equal(s.until, 0);
  assert.equal(sleepLine(s, { now: at(1, 10) }).includes('刚醒'), true);
});

test('睡着时那一行：说清楚在睡、还剩多久', () => {
  const s = readSleep(path.join(os.tmpdir(), '__no_such_sleep3.json'));
  sleepStart(s, { now: at(2), minutes: 120, by: 'owner' });
  const line = sleepLine(s, { now: at(2, 30) });
  assert.ok(line.includes('睡着'));
  assert.ok(line.includes('90'));
});

test('记录池有上限，不会无限长', () => {
  const s = readSleep(path.join(os.tmpdir(), '__no_such_sleep4.json'));
  sleepStart(s, {});
  for (let i = 0; i < 250; i++) pushSleepLog(s, { name: `人${i}`, text: `消息${i}`, at: Date.now() }, 200);
  assert.equal(s.log.length, 200);
  assert.equal(s.log.at(-1).text, '消息249');
});

test('读写：文件不在也不炸，写进去能读回来', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qq-sleep-'));
  const file = path.join(dir, 'sleep.json');
  const empty = readSleep(file);
  assert.equal(empty.sleeping, false);
  assert.deepEqual(empty.log, []);
  const s = readSleep(file);
  sleepStart(s, { now: at(23), minutes: 30, by: 'her', reason: '困了' });
  writeSleep(file, s);
  const back = readSleep(file);
  assert.equal(back.sleeping, true);
  assert.equal(back.reason, '困了');
  assert.equal(sleepDefaults({ socialV2: { sleep: { minWillingness: 0.7 } } }).minWillingness, 0.7);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('半路被叫醒：记下"本来打算睡到几点"，好判断还欠多少', () => {
  const s = readSleep(path.join(os.tmpdir(), '__no_such_sleep5.json'));
  // 凌晨 1 点睡，计划睡到 9 点
  sleepStart(s, { now: at(1), minutes: 8 * 60, by: 'her', reason: '困了' });
  assert.equal(s.until, at(9));
  // 1:50 被叫醒
  sleepWake(s, { now: at(1, 50), by: 'owner' });
  const last = s.naps.at(-1);
  assert.equal(last.to, at(1, 50));
  assert.equal(last.plannedTo, at(9), '要被记下原计划，不然不知道还欠多少');
  assert.equal(last.depth, 'deep');
  // 正常睡满的不留 plannedTo（没有"欠"这回事）
  const s2 = readSleep(path.join(os.tmpdir(), '__no_such_sleep6.json'));
  sleepStart(s2, { now: at(1), minutes: 8 * 60 });
  sleepWake(s2, { now: at(9), by: 'timer' });
  assert.equal(s2.naps.at(-1).plannedTo, 0);
  // 白天打盹也记，但深度是 light
  const s3 = readSleep(path.join(os.tmpdir(), '__no_such_sleep7.json'));
  sleepStart(s3, { now: at(14), minutes: 30 });
  assert.equal(s3.depth, 'light');
});
