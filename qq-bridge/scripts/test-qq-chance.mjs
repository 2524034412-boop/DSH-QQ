// 随机底子：同一个种子一天不变；数值是分布不是定值；小概率事件偶尔来一次大的
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  seedOf, mulberry32, randInt, gauss, odds, pickWeighted, longTail,
  rollDay, rollRareDay, rollCapacity, rollNightQuota, rollLieIn, rollNap, dayRollText, RARE_EVENTS,
  rollInterests, topInterest, interestsText, INTEREST_KEYS
} from '../src/qq-chance.js';

test('同一个种子抽出同一套（一天之内不会每句话都变）', () => {
  const day = '2026-11-30';
  const a = rollDay({ seed: seedOf('day', 'private:123', day) });
  const b = rollDay({ seed: seedOf('day', 'private:123', day) });
  assert.deepEqual({ ...a, madeAt: 0 }, { ...b, madeAt: 0 });
  const c = rollDay({ seed: seedOf('day', 'private:123', '2026-12-01') });
  assert.notDeepEqual({ ...a, madeAt: 0 }, { ...c, madeAt: 0 }, '换一天要不一样');
});

test('数值是分布，不是定值', () => {
  const drives = new Set();
  const caps = new Set();
  for (let i = 0; i < 200; i += 1) {
    const d = rollDay({ seed: seedOf('x', i) });
    drives.add(d.drive);
    caps.add(rollCapacity({ drive: d.drive, rare: d.rare }));
  }
  assert.ok(drives.size > 30, `性欲底子应该有多种取值（现在 ${drives.size} 种）`);
  assert.ok(caps.size >= 4, `次数上限应该有多种（现在 ${caps.size} 种）`);
});

test('小概率事件：有，但不常来；insatiable 会把次数上限拉高', () => {
  let hit = 0;
  const seen = new Set();
  for (let i = 0; i < 600; i += 1) {
    const r = rollRareDay(mulberry32(i + 1));
    if (r) { hit += 1; seen.add(r); }
  }
  const rate = hit / 600;
  assert.ok(rate > 0.15 && rate < 0.6, `特殊日子应该有点但不多（现在 ${(rate * 100).toFixed(0)}%）`);
  assert.ok(seen.size >= 3, '至少几种不同的事件');
  for (const id of seen) assert.ok(RARE_EVENTS[id], `事件 ${id} 要有定义`);

  const normal = [];
  const hot = [];
  for (let i = 0; i < 200; i += 1) {
    normal.push(rollCapacity({ drive: 0.8, rare: null, rng: mulberry32(i) }));
    hot.push(rollCapacity({ drive: 0.8, rare: 'insatiable', rng: mulberry32(i) }));
  }
  const avg = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  assert.ok(avg(hot) > avg(normal) + 1.5, `停不下来那晚次数要明显更多（${avg(normal).toFixed(1)} vs ${avg(hot).toFixed(1)}）`);
  assert.ok(Math.max(...hot) >= 8, '偶尔能到 8 次以上');
});

test('赖床时长也是分布：大多几分钟到半小时，偶尔睡过头', () => {
  const mins = [];
  for (let i = 0; i < 400; i += 1) mins.push(rollLieIn({ sleepiness: 0.4, rng: mulberry32(i) }));
  const avg = mins.reduce((a, b) => a + b, 0) / mins.length;
  assert.ok(avg > 8 && avg < 70, `平均赖床应该在十几二十分钟量级（现在 ${avg.toFixed(1)}）`);
  assert.ok(Math.max(...mins) >= 120, '偶尔要能睡到中午');
  assert.ok(Math.min(...mins) >= 3);
  const nap = [];
  for (let i = 0; i < 200; i += 1) nap.push(rollNap({ sleepiness: 0.4, rng: mulberry32(i) }));
  assert.ok(Math.max(...nap) > 60, '午觉偶尔两小时');
});

test('今天这张底子进提示词：给成因，不给台词', () => {
  const d = { day: '2026-11-30', drive: 1.2, sleepiness: 0.2, clingy: 0.5, rare: 'insatiable', madeAt: Date.now() };
  const t = dayRollText(d);
  assert.ok(t.includes('今天的底子'));
  assert.ok(t.includes('一晚上停不下来'), '特殊事件要说出来');
  assert.ok(t.includes('来由'), '要有原因');
  assert.ok(t.includes('别解释'), '不许把它当解释拿出来讲');
});

test('工具有没有边界：随机数不会越界', () => {
  const rng = mulberry32(7);
  for (let i = 0; i < 300; i += 1) {
    const n = randInt(1, 6, rng);
    assert.ok(n >= 1 && n <= 6);
    const g = gauss(0.8, 0.2, rng);
    assert.ok(Number.isFinite(g));
    assert.equal(typeof odds(10, rng), 'boolean');
    const w = pickWeighted([{ v: 'a', w: 1 }, { v: 'b', w: 0 }], rng);
    assert.equal(w, 'a', '权重 0 的不会被抽到');
    const lt = longTail({ min: 5, max: 10, rareIn: 0 }, rng);
    assert.ok(lt >= 5 && lt <= 10);
  }
});

test('兴趣权重：抽的、有天花板、不总排第一', () => {
  const a = rollInterests({ seed: 4242, drive: 0.9 });
  const b = rollInterests({ seed: 4242, drive: 0.9 });
  assert.deepEqual(a, b, '同种子一样');
  for (const k of INTEREST_KEYS) assert.ok(a[k] > 0 && a[k] <= 1, `${k} 越界`);
  const hot = rollInterests({ seed: 777, drive: 1.6, tolerance: 0.9 });
  assert.ok(hot.sex <= 0.95, '性权重要有天花板');
  let sexTop = 0;
  for (let i = 0; i < 200; i += 1) {
    if (topInterest(rollInterests({ seed: 1000 + i, drive: 0.8 })).key === 'sex') sexTop += 1;
  }
  assert.ok(sexTop < 160, `别每次都性排第一（200 次里 ${sexTop}）`);
  const sleepy = rollInterests({ seed: 88, drive: 0.8, sleepiness: 0.9 });
  const awake = rollInterests({ seed: 88, drive: 0.8, sleepiness: 0.05 });
  assert.ok(sleepy.idle >= awake.idle && sleepy.video >= awake.video, '困的时候更想发呆刷视频');
  const t = interestsText({ read: 1, video: 0.9, sex: 0.3, idle: 0.5, tidy: 0.4, chat: 0.6 }, { tolerance: 0.6 });
  assert.ok(t.includes('【今天最想干嘛】') && t.includes('别一直想同一件事'));
});
