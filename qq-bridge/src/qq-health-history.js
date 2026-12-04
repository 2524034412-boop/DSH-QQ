/**
 * 他的身体数据本地存档：只留最近 N 条（默认 300，30 分钟一条 ≈ 6 天），多了删最早的。
 *
 * 为什么本地还要存：
 *   日本那个中转只留"最新一份"，历史就没了。有了本地存档，
 *   她才能说"你这三天都睡得少""上周静息心率 62，今天 71"——而不是只知道今天。
 *
 * 为什么要压缩：50 条里每条都带 26 个指标的数值，纯文本几万字节；
 * gzip 之后通常只剩几百字节到几 KB，长期挂着也不占地方。
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib'; 

const MAGIC = [0x1f, 0x8b];

/** 读：自动认出是 gzip 还是纯 JSON（老文件也能读） */
export function readHistory(file, { now = Date.now() } = {}) {
  let raw = null;
  try { raw = fs.readFileSync(file); } catch { return { items: [], updatedAt: now, gz: true }; }
  if (!raw || !raw.length) return { items: [], updatedAt: now, gz: true };
  let txt = '';
  try {
    txt = (raw[0] === MAGIC[0] && raw[1] === MAGIC[1])
      ? zlib.gunzipSync(raw).toString('utf8')
      : raw.toString('utf8');
  } catch { return { items: [], updatedAt: now, gz: true }; }
  let j = {};
  try { j = JSON.parse(txt || '{}'); } catch { j = {}; }
  const items = Array.isArray(j?.items) ? j.items.filter((x) => x && typeof x === 'object') : [];
  return { items, updatedAt: Number(j?.updatedAt) || now, gz: true };
}

/** 写：永远 gzip 落盘，权限 600 */
export function writeHistory(file, state) {
  const out = { items: Array.isArray(state.items) ? state.items : [], updatedAt: Date.now() };
  const gz = zlib.gzipSync(Buffer.from(JSON.stringify(out), 'utf8'), { level: 9 });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, gz, { mode: 0o600 });
  fs.renameSync(tmp, file);
  try { fs.chmodSync(file, 0o600); } catch {}
  return { bytes: gz.length, count: out.items.length };
}

/**
 * 加一条：只留最近 max 条，超了删最早的。
 * 每条只存"数值 + 单位"，不存原始报文（报文几十万个字节，存 50 条会撑爆）。
 */
/**
 * 加一条快照。
 * minGapMin：**同一个时间桶里只留最新的一条**。
 *   为什么需要：他把推送频率设成 30 分钟，但 HAE 实际可能 5 分钟推一次。
 *   如果每次都存一条，300 条只够 25 小时；按 25 分钟合并后，300 条就是 5 天多。
 *   合并时保留最新那份数值（更接近"现在"）。
 */
export function appendSnapshot(state, reading, { now = Date.now(), max = 300, source = '', minGapMin = 25 } = {}) {
  if (!reading) return state;
  const entry = {
    at: Number(reading.at) || now,
    gotAt: now,
    source: String(source || reading.source || '').slice(0, 20),
    m: { ...(reading.m || {}) },          // 8 个主力指标（她直接用的）
    all: { ...(reading.all || {}) },      // 全部 26 个指标（存档用，按需查）
    w: Number(reading.workouts) || 0
  };
  const items = [...(state.items || [])];
  const last = items[items.length - 1];
  const gapMs = Math.max(1, Number(minGapMin) || 0) * 60_000;
  // 同一个时间桶里已经有记录了：替换掉它（不新增一条）
  if (last && Number(minGapMin) > 0 && entry.at - Number(last.at) < gapMs) {
    items[items.length - 1] = entry;
    state.items = items;
    return state;
  }
  items.push(entry);
  state.items = items.length > max ? items.slice(-max) : items;
  return state;
}

/** 最近几条的精简视图（给接口看） */
export function historyBrief(state, { max = 10 } = {}) {
  return (state.items || []).slice(-max).map((x) => ({
    at: x.at,
    time: new Date(Number(x.at) || 0).toLocaleString('zh-CN', { hour12: false }),
    m: x.m,
    metrics: Object.keys(x.all || {}).length
  }));
}

/** 几天内的趋势（只在他主动问/她主动提的时候用） */
export function trendOf(state, { days = 7, now = Date.now() } = {}) {
  const since = now - days * 86_400_000;
  const items = (state.items || []).filter((x) => Number(x.at) >= since);
  if (!items.length) return null;
  const avg = (k) => {
    const v = items.map((x) => Number(x?.m?.[k])).filter((x) => Number.isFinite(x) && x > 0);
    return v.length ? Number((v.reduce((a, b) => a + b, 0) / v.length).toFixed(2)) : null;
  };
  return {
    n: items.length,
    days: Number(days),
    sleepH: avg('sleepH'),
    restingHr: avg('restingHr'),
    hrv: avg('hrv'),
    steps: avg('steps'),
    firstAt: items[0].at,
    lastAt: items[items.length - 1].at
  };
}
