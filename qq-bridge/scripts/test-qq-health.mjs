// 他的身体数据：归一、记账、分析、以及"她该怎么用"。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  normalizeHealth, ingestHealth, readHealth, healthOf, analysisOf, healthLine, healthBrief, baselineOf
} from '../src/qq-health.js';

const at = (h, m = 0) => new Date(2026, 11, 1, h, m, 0, 0).getTime();

test('扁平的上报能认', () => {
  const r = normalizeHealth({ hr: 72, steps: 8100, sleepH: 6.2, restingHr: 58, hrv: 44 });
  assert.equal(r.ok, true);
  assert.equal(r.reading.m.hr, 72);
  assert.equal(r.reading.m.sleepH, 6.2);
});

test('Health Auto Export 的形状能认（data.metrics）', () => {
  const payload = {
    data: {
      metrics: [
        { name: 'heart_rate', units: 'bpm', data: [{ avg: 71 }] },
        { name: 'resting_heart_rate', units: 'bpm', data: [{ qty: 57 }] },
        { name: 'step_count', units: 'count', data: [{ qty: 9234 }] },
        { name: 'heart_rate_variability', units: 'ms', data: [{ avg: 41 }] },
        { name: 'sleep_analysis', units: 'hr', data: [{ asleep: 4.9 }] }
      ]
    }
  };
  const r = normalizeHealth(payload);
  assert.equal(r.ok, true);
  assert.equal(Math.round(r.reading.m.hr), 71);
  assert.equal(Math.round(r.reading.m.restingHr), 57);
  assert.equal(Math.round(r.reading.m.steps), 9234);
  assert.equal(Math.round(r.reading.m.hrv), 41);
  assert.equal(r.reading.m.sleepH, 4.9);
});

test('睡眠如果给的是秒，会换成小时', () => {
  const r = normalizeHealth({ metrics: [{ name: 'sleep_analysis', data: [{ asleep: 27000 }] }] });
  assert.equal(r.ok, true);
  assert.ok(r.reading.m.sleepH > 7 && r.reading.m.sleepH < 8, `换算成 ${r.reading.m.sleepH} 小时`);
});

test('一条指标给一串样本：心率取平均、步数相加、睡眠相加', () => {
  const r = normalizeHealth({ data: { metrics: [
    { name: 'heart_rate', data: [{ avg: 120 }, { avg: 80 }, { avg: 70 }] },
    { name: 'step_count', data: [{ qty: 1200 }, { qty: 5400 }, { qty: 9100 }] },
    { name: 'sleep_analysis', data: [{ asleep: 2.1 }, { asleep: 2.6 }] }
  ] } });
  assert.equal(r.ok, true);
  assert.equal(Math.round(r.reading.m.hr), 90, '心率要取平均，不是取最早那条');
  assert.equal(r.reading.m.steps, 15700, '步数要加起来（HAE 按时间段拆分给）');
  assert.equal(r.reading.m.sleepH, 4.7, '分段睡眠要相加');
});

test('分段睡眠以秒上报：加起来再换小时', () => {
  const r = normalizeHealth({ metrics: [{ name: 'sleep_analysis', data: [{ asleep: 9000 }, { asleep: 8100 }] }] });
  assert.equal(r.ok, true);
  assert.ok(r.reading.m.sleepH > 4.7 && r.reading.m.sleepH < 4.8, `应是 4.75 小时，得到 ${r.reading.m.sleepH}`);
});

test('JSONL（一行一条）能认：步数取最大、心率平均、睡眠按时段算', () => {
  const jsonl = [
    '{"name":"step_count","value":3200}',
    '{"name":"step_count","value":7400}',
    '{"name":"heart_rate","value":118}',
    '{"name":"heart_rate","value":72}',
    '{"name":"resting_heart_rate","value":63}',
    '{"name":"sleep_analysis","start":1796086800000,"end":1796100000000}',
    '{"name":"sleep_analysis","start":1796102400000,"end":1796110800000}'
  ].join('\n');
  const r = normalizeHealth(jsonl);
  assert.equal(r.ok, true);
  assert.equal(r.reading.m.steps, 7400, '步数取最大');
  assert.equal(Math.round(r.reading.m.hr), 95, '心率取平均');
  assert.equal(r.reading.m.sleepH, 6, '两个睡眠时段相加（3h40m + 2h20m）');
  assert.equal(r.reading.m.restingHr, 63);
});

test('数组和 {records:[]} 两种包装都认', () => {
  const one = normalizeHealth([{ name: 'heart_rate', value: 66 }]);
  assert.equal(one.ok, true);
  assert.equal(one.reading.m.hr, 66);
  const two = normalizeHealth({ records: [{ name: 'step_count', value: 8800 }] });
  assert.equal(two.ok, true);
  assert.equal(two.reading.m.steps, 8800);
});

test('认不出来就老实报错，不写脏数据', () => {
  assert.equal(normalizeHealth(null).ok, false);
  assert.equal(normalizeHealth({}).ok, false);
  assert.equal(normalizeHealth({ weather: 'sunny' }).ok, false);
});

test('记账：没上报的指标沿用上一次（心跳没送不等于停跳）', () => {
  const st = { latest: null, days: {}, samples: [] };
  ingestHealth(st, { at: at(9), m: { hr: 70, steps: 100 } });
  ingestHealth(st, { at: at(10), m: { steps: 900 } });
  assert.equal(st.latest.m.hr, 70, '心率要沿用');
  assert.equal(st.latest.m.steps, 900, '步数要更新');
  assert.equal(st.days[Object.keys(st.days)[0]].steps, 900, '当天步数取最大值');
});

test('基线只算过去几天，不含今天', () => {
  const st = { latest: null, days: {}, samples: [] };
  // 造三天历史
  for (const [i, k] of ['2026-11-28', '2026-11-29', '2026-11-30'].entries()) {
    st.days[k] = { sleepH: 7 + i * 0.5, steps: 8000, restingHr: 56, hrv: 45, hrAvg: 70, hrN: 3, energy: 0 };
  }
  st.days['2026-12-01'] = { sleepH: 3, steps: 100, restingHr: 70, hrv: 30, hrAvg: 90, hrN: 2, energy: 0 };
  const b = baselineOf(st, { now: at(20) });
  assert.equal(b.days, 3);
  assert.ok(b.sleepH > 7 && b.sleepH < 8, `基线睡眠 ${b.sleepH}`);
  assert.ok(b.restingHr < 60);
});

test('分析：睡太少 / 静息心率高 / 一天没动 / 夜里心率还高', () => {
  const st = { latest: null, days: {}, samples: [] };
  for (const k of ['2026-11-28', '2026-11-29', '2026-11-30']) {
    st.days[k] = { sleepH: 7.5, steps: 9000, restingHr: 55, hrv: 48, hrAvg: 68, hrN: 3, energy: 0 };
  }
  ingestHealth(st, { at: at(20), m: { sleepH: 4.2, restingHr: 66, hrv: 34, steps: 900, hr: 104 } });
  const h = healthOf(st, { now: at(20, 30) });
  const f = analysisOf(h, { now: at(20, 30) });
  const tags = f.map((x) => x.tag);
  assert.ok(tags.includes('sleep'), '要看出睡得少');
  assert.ok(tags.includes('hr'), '要看出静息心率高');
  assert.ok(tags.includes('steps'), '要看出一天没动');
  assert.ok(tags.includes('hrnow'), '要看出这会儿心率还高');
  assert.ok(tags.includes('hrv'), '要看出没恢复');
  // 严重的排前面
  assert.equal(f[0].level >= f[f.length - 1].level, true);
});

test('正常的一天：不硬编出毛病', () => {
  const st = { latest: null, days: {}, samples: [] };
  for (const k of ['2026-11-28', '2026-11-29', '2026-11-30']) {
    st.days[k] = { sleepH: 7.4, steps: 7600, restingHr: 56, hrv: 46, hrAvg: 69, hrN: 3, energy: 0 };
  }
  ingestHealth(st, { at: at(14), m: { sleepH: 7.6, restingHr: 55, hrv: 48, steps: 5200, hr: 71 } });
  const f = analysisOf(healthOf(st, { now: at(14) }), { now: at(14) });
  assert.equal(f.length, 0, `不该有结论，结果是：${JSON.stringify(f)}`);
});

test('数据太旧：要标明"别当现在"', () => {
  const st = { latest: null, days: {}, samples: [] };
  ingestHealth(st, { at: at(2), m: { hr: 60, sleepH: 7 } });
  const h = healthOf(st, { now: at(16) });
  assert.equal(h.stale, true);
  assert.match(healthLine(h, { now: at(16) }), /数据有点旧/);
});

test('提示词：给依据但不许报数值', () => {
  const st = { latest: null, days: {}, samples: [] };
  ingestHealth(st, { at: at(9), m: { sleepH: 4.5, steps: 1200, restingHr: 61 } });
  const t = healthLine(healthOf(st, { now: at(9, 30) }), { now: at(9, 30) });
  assert.match(t, /他的身体/);
  assert.match(t, /别报数值/);
  assert.match(t, /手环的语气/);
  assert.match(t, /别解释来源/);
  assert.match(t, /只在相关时说/);
  assert.match(t, /他妈，不是你/);
  assert.match(t, /4\.5/, '依据里可以出现具体数，方便她把握程度');
});

test('没有数据：什么都不说，不要凭空编', () => {
  assert.equal(healthLine({ ok: false }), '');
  assert.equal(healthBrief({ ok: false }), '还没有他的身体数据');
});

test('一行摘要给面板用', () => {
  const st = { latest: null, days: {}, samples: [] };
  ingestHealth(st, { at: Date.now(), m: { sleepH: 7.1, hr: 66, steps: 4200 } });
  const b = healthBrief(healthOf(st));
  assert.match(b, /睡 7\.1h/);
  assert.match(b, /心率 66/);
  assert.match(b, /4200 步/);
});


// ── 用他手机真推上来的一份报文当样本（2026-12-01 01:58~09:56 那一觉）──
// 这份最值钱：它抓出了三个只有真机才有的坑
//   ① 心率用大写 Avg/Min/Max，不是小写 avg
//   ② sleep_analysis 里 asleep=0、真值在 totalSleep（用 ?? 会取到 0）
//   ③ apple_sleeping_wrist_temperature 名字里带 sleep，不能当睡眠求和
test('真实报文：8 项指标全部读对', async () => {
  const { readFileSync } = await import('node:fs');
  const raw = readFileSync(new URL('./fixtures/hae-real-sample.json', import.meta.url), 'utf8');
  const r = normalizeHealth(raw);
  assert.equal(r.ok, true, r.error);
  const m = r.reading.m;
  // 心率：719 条样本，每条只有 Avg/Min/Max（大写）
  assert.ok(m.hr > 50 && m.hr < 150, `心率应是合理值，得到 ${m.hr}`);
  assert.ok(m.restingHr > 40 && m.restingHr < 100, `静息心率得到 ${m.restingHr}`);
  assert.ok(m.hrv > 5 && m.hrv < 200, `HRV 得到 ${m.hrv}`);
  // 步数：按时间段拆开，要加起来
  assert.ok(m.steps > 500, `步数得到 ${m.steps}（太小说明没累加）`);
  // 睡眠：asleep=0 但 totalSleep=7.94，必须取到后者
  assert.ok(m.sleepH > 6 && m.sleepH < 10, `睡眠得到 ${m.sleepH} 小时（0 就说明踩了 ?? 的坑）`);
  assert.ok(m.spo2 > 80 && m.spo2 < 100, `血氧得到 ${m.spo2}`);
  assert.ok(m.energy > 100, `活动能量得到 ${m.energy}`);
  // 腕温是绝对温度 35.4℃，不是 0.59
  assert.ok(m.wristTemp > 30 && m.wristTemp < 40, `腕温得到 ${m.wristTemp}（0.x 说明被当成睡眠算过）`);
});

test('真实报文：腕温不会被误报成发烧', async () => {
  const { readFileSync } = await import('node:fs');
  const raw = readFileSync(new URL('./fixtures/hae-real-sample.json', import.meta.url), 'utf8');
  const st = { latest: null, days: {}, samples: [] };
  const r = normalizeHealth(raw);
  ingestHealth(st, r.reading, { now: Date.now() });
  const h = healthOf(st, { now: Date.now() });
  const tags = analysisOf(h, { now: Date.now() }).map((x) => x.tag);
  assert.ok(!tags.includes('temp'), '35.4℃ 是正常腕温，不该报发烧');
  assert.ok(!tags.includes('spo2'), '93 的血氧是常见夜间读数，不该报警');
});

test('文件不存在也不炸', () => {
  const s = readHealth('D:/DSH/tmp/__nope_health.json');
  assert.equal(s.latest, null);
  assert.deepEqual(s.days, {});
});
