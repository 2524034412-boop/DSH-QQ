// 本地存档：只留最近 50 条、gzip、超了删最早的。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import { readHistory, writeHistory, appendSnapshot, historyBrief, trendOf } from '../src/qq-health-history.js';

const TMP = 'D:/DSH/tmp/__hist_unit.json.gz';

const mk = (i) => ({
  at: 1796000000000 + i * 3_600_000,
  m: { sleepH: 6.5 + i * 0.05, steps: 3000 + i * 100, restingHr: 60 + (i % 5), hrv: 40 + (i % 7) },
  all: { heart_rate: 80, step_count: 3000 + i * 100 },
  workouts: 0
});

test('存 60 条只留 50 条，而且删的是最早的', () => {
  const st = { items: [] };
  for (let i = 0; i < 60; i += 1) appendSnapshot(st, mk(i), { max: 50 });
  assert.equal(st.items.length, 50);
  assert.equal(st.items[0].at, mk(10).at, '第一条应该是第 11 次进来的（前 10 条被删）');
  assert.equal(st.items[49].at, mk(59).at, '最后一条是最新的');
});

test('gzip 落盘，而且读回来一模一样', () => {
  const st = { items: [] };
  for (let i = 0; i < 5; i += 1) appendSnapshot(st, mk(i), { max: 50 });
  const w = writeHistory(TMP, st);
  assert.ok(w.bytes > 0);
  const buf = fs.readFileSync(TMP);
  assert.equal(buf[0], 0x1f, '应该是 gzip 魔数');
  assert.equal(buf[1], 0x8b);
  const back = readHistory(TMP);
  assert.equal(back.items.length, 5);
  assert.equal(back.items[4].m.steps, st.items[4].m.steps);
  assert.equal(back.items[0].all.heart_rate, 80, '归档的全量指标也要在');
});

test('50 条的全量数据也只占几 KB（不会撑爆空间）', () => {
  const st = { items: [] };
  const big = { at: Date.now(), m: { sleepH: 7.2, steps: 8000 }, all: {} };
  for (let i = 0; i < 26; i += 1) big.all[`metric_${i}`] = i * 1.234;
  for (let i = 0; i < 50; i += 1) appendSnapshot(st, { ...big, at: big.at + i * 1000 }, { max: 50 });
  const w = writeHistory(TMP, st);
  assert.ok(w.bytes < 20000, `50 条全量数据应该 < 20KB，实际 ${w.bytes}`);
});


test('时间桶：25 分钟内的多次推送只留最后一条（防 5 分钟一推把历史刷爆）', () => {
  const st = { items: [] };
  const base = 1796000000000;
  // 模拟 HAE 每 5 分钟推一次，连续 2 小时 = 24 次
  for (let i = 0; i < 24; i += 1) {
    appendSnapshot(st, { at: base + i * 5 * 60_000, m: { steps: i } }, { max: 300, minGapMin: 25 });
  }
  assert.ok(st.items.length <= 6, `2 小时 5 分钟一推，应该只剩几条（实际 ${st.items.length}）`);
  // 最后一条一定是最新的那次
  assert.equal(st.items[st.items.length - 1].m.steps, 23);
  // 间隔都 >= 25 分钟
  for (let i = 1; i < st.items.length; i += 1) {
    assert.ok(st.items[i].at - st.items[i - 1].at >= 25 * 60_000, '相邻两条必须隔开至少 25 分钟');
  }
});

test('时间桶：间隔够久就正常新增（不是无脑合并）', () => {
  const st = { items: [] };
  const base = 1796000000000;
  for (let i = 0; i < 5; i += 1) {
    appendSnapshot(st, { at: base + i * 40 * 60_000, m: { steps: i } }, { max: 300, minGapMin: 25 });
  }
  assert.equal(st.items.length, 5, '40 分钟间隔应该都单独存');
});

test('300 条 × 30 分钟 ≈ 6 天多', () => {
  const st = { items: [] };
  const base = 1796000000000;
  for (let i = 0; i < 400; i += 1) {
    appendSnapshot(st, { at: base + i * 30 * 60_000, m: { steps: i } }, { max: 300, minGapMin: 25 });
  }
  assert.equal(st.items.length, 300);
  const spanH = (st.items[299].at - st.items[0].at) / 3_600_000;
  assert.ok(spanH > 140 && spanH < 160, `覆盖时长应约 150 小时（6.25 天），实际 ${spanH.toFixed(1)}`);
});

test('文件不存在 / 空文件 / 坏文件：都不炸', () => {
  assert.deepEqual(readHistory('D:/DSH/tmp/__nope.json.gz').items, []);
  fs.writeFileSync(TMP, '', 'utf8');
  assert.deepEqual(readHistory(TMP).items, []);
  fs.writeFileSync(TMP, 'not gzip and not json', 'utf8');
  assert.deepEqual(readHistory(TMP).items, []);
});

test('7 天趋势：只算窗口内的，算平均值', () => {
  const now = 1796000000000 + 100 * 3_600_000;
  const st = { items: [] };
  for (let i = 0; i < 40; i += 1) appendSnapshot(st, mk(i), { max: 50 });
  const t = trendOf(st, { days: 7, now });
  assert.ok(t);
  assert.ok(t.n > 0 && t.n <= 40);
  assert.ok(t.sleepH > 6 && t.sleepH < 9);
  assert.ok(t.restingHr > 55 && t.restingHr < 70);
  // 空存档返回 null
  assert.equal(trendOf({ items: [] }, { days: 7, now }), null);
});

test('historyBrief 只给摘要，不把 all 全吐出来（接口响应要小）', () => {
  const st = { items: [] };
  for (let i = 0; i < 3; i += 1) appendSnapshot(st, mk(i), { max: 50 });
  const b = historyBrief(st, { max: 10 });
  assert.equal(b.length, 3);
  assert.ok(b[0].m.sleepH > 0);
  assert.equal(typeof b[0].metrics, 'number', '只给"归档了几个指标"，不给全部数值');
});
