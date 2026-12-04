/**
 * 他的身体数据：iPhone + Apple Watch → 桥接。
 *
 * 为什么要这一层：她原来只能"说"给他听（Bark 单向），听不到他。
 * 有了这份数据，她能反推他的生活：昨晚只睡五小时、今天只走一千步、静息心率比上周高——
 * 这些她能拿来关心，而不是每句都问"你在干嘛"。
 *
 * 设计原则（很重要）：
 *   · **不报数值**。她不是仪表盘。"你昨晚睡了 4 小时 52 分" 是手环的语气；
 *     "你是不是没睡啊" 才是人的语气。数值只用来判断，不用来说。
 *   · **不解释来源**。她怎么知道的——她可以含糊（"你今天回话慢"），
 *     也可以坦白（"你手表告诉我的"），由她挑；别每句都声明一次数据来源。
 *   · **只在相关时说**。他说累，她正好知道他昨晚没睡 → 那就有话可说；
 *     他说饿了，这时候念心率很奇怪。
 *
 * 纯逻辑 + 文件读写，不依赖 bridge 运行时。
 */
import fs from 'node:fs';
import path from 'node:path';

const HOUR = 3_600_000;
const DAY = 86_400_000;

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : null);

/** 睡眠数字的单位换算：优先看 units，没有就按量级猜（秒/分/小时差得太远） */
function sleepToHours(v, units) {
  const x = Number(v);
  if (!Number.isFinite(x) || x <= 0) return null;
  const u = String(units || '').toLowerCase();
  if (/sec|second/.test(u)) return Number((x / 3600).toFixed(2));
  if (/min/.test(u)) return Number((x / 60).toFixed(2));
  if (/hr|hour/.test(u)) return Number(x.toFixed(2));
  // 没给单位：一天睡眠不可能超过 1500 分钟，所以 >1500 基本就是秒
  if (x > 1500) return Number((x / 3600).toFixed(2));
  if (x > 30) return Number((x / 60).toFixed(2));
  return Number(x.toFixed(2));
}

/** 取第一个有效的正数：0 不算（HAE 的 asleep 常是 0，真值在 totalSleep） */
function firstPositive(...vals) {
  for (const v of vals) {
    const x = num(v);
    if (x != null && x > 0) return x;
  }
  return null;
}

/**
 * 从一条样本里掏出一个数。
 * 注意：HAE 对心率的样本用的是**大写** Avg / Min / Max，其它指标用小写 qty，
 * 睡眠用 totalSleep —— 三种都要认，少一个就整项读空。
 */
function sampleNum(d) {
  if (!d) return null;
  return num(d.avg ?? d.Avg ?? d.qty ?? d.Qty ?? d.sum ?? d.Sum ?? d.value ?? d.Value ?? d.avgQty ?? d.totalSleep ?? d.asleep ?? d.Min);
}

/**
 * HAE 的一条指标：data 里可能是**一整天的多个样本**（默认就可能给一串）。
 * 只取 data[0] 是错的——那不是当下，那是最早的一条。
 * 按指标类型聚合：
 *   · 计数类（步数/活动能量）：整天取最大（HAE 常给当天累计）
 *   · 比率类（心率/HRV/静息心率）：取平均，比取某一秒稳
 *   · 睡眠：整天求和（分段睡眠本来就该加起来）
 */
function metricValue(m) {
  const arr = Array.isArray(m?.data) ? m.data : [];
  const vals = arr.map(sampleNum).filter((v) => v != null && Number.isFinite(v));
  if (!vals.length) return null;
  const name = String(m?.name || '').toLowerCase();
  if (/sleep/.test(name) && !/temp/.test(name)) return sleepToHours(vals.reduce((a, b) => a + b, 0), m?.units);
  // 计数类：HAE 按时间段拆成很多条小样本（每段几十步），整天的量是**加起来**
  // 单条汇总时（聚合选 Days），求和也等于它自己，两种设置都对
  // 只让「累计量」求和。注意 walking_step_length（步长）、walking_speed 名字里也有 step，
  // 但它们是平均值类，不能求和 —— 之前步长被算成 1391cm 就是这个坑。
  if (/^step_count$|^active_energy$|^basal_energy_burned$|_distance$|^flights_climbed$|^apple_exercise_time$|^apple_stand_time$|^apple_stand_hour$|^time_in_daylight$|^physical_effort$/.test(name)) {
    return Number(vals.reduce((a, b) => a + b, 0).toFixed(2));
  }
  return Number((vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(2));
}

/**
 * 把「一条一条的记录」归成指标集合。
 * 为什么要这个：HealthMirror 这类 App 给的是 JSONL（一行一条），
 * 每条长这样 {name/type/metric, start, end, value/qty/amount}，
 * 而且睡眠是按时段分的（开场到收场），不能当成一个数看。
 * 字段名各家不一样，所以这里用「能猜就猜」的方式认。
 */
export function normalizeHealthRecords(records, now = Date.now()) {
  const list = (Array.isArray(records) ? records : []).filter((x) => x && typeof x === 'object');
  if (!list.length) return { ok: false, error: '没有记录' };
  const acc = { hr: [], restingHr: [], hrv: [], steps: [], sleepH: [], spo2: [], energy: [], respRate: [], wristTemp: [], weight: [] };
  let sleepMs = 0;
  const push = (slot, v) => { const x = Number(v); if (Number.isFinite(x) && x >= 0) acc[slot].push(x); };
  const nameOf = (r) => String(r.name || r.type || r.metric || r.identifier || r.key || '').toLowerCase();
  const valOf = (r) => r.value ?? r.qty ?? r.amount ?? r.avg ?? r.total ?? r.sum;
  for (const r of list) {
    const nm = nameOf(r);
    // 睡眠：有起止时间就按时长加，没有就看 asleep 字段
    if (/sleep/.test(nm)) {
      const s = Number(r.start ?? r.startDate ?? r.from ?? 0);
      const e = Number(r.end ?? r.endDate ?? r.to ?? 0);
      if (s && e && e > s) sleepMs += (e - s);
      else {
        const v = Number(r.asleep ?? r.value ?? r.qty ?? 0);
        if (Number.isFinite(v) && v > 0) push('sleepH', v > 1500 ? v / 3600 : (v > 30 ? v / 60 : v));
      }
      continue;
    }
    if (/resting.*heart|resting_hr/.test(nm)) { push('restingHr', valOf(r)); continue; }
    if (/heart.*variab|hrv/.test(nm)) { push('hrv', valOf(r)); continue; }
    if (/heart|pulse|bpm/.test(nm)) { push('hr', valOf(r)); continue; }
    if (/step/.test(nm)) { push('steps', valOf(r)); continue; }
    if (/oxygen|spo2/.test(nm)) { push('spo2', valOf(r)); continue; }
    if (/energy|calorie|burn/.test(nm)) { push('energy', valOf(r)); continue; }
    if (/respirat/.test(nm)) { push('respRate', valOf(r)); continue; }
    if (/wrist.*temp|temperatur/.test(nm)) { push('wristTemp', valOf(r)); continue; }
    if (/weight|body.*mass/.test(nm)) { push('weight', valOf(r)); continue; }
  }
  const avg = (a) => (a.length ? Number((a.reduce((x, y) => x + y, 0) / a.length).toFixed(2)) : null);
  const m = {};
  const set = (k, v) => { if (v != null && Number.isFinite(v)) m[k] = v; };
  set('hr', avg(acc.hr));
  set('restingHr', avg(acc.restingHr));
  set('hrv', avg(acc.hrv));
  set('steps', acc.steps.length ? Math.max(...acc.steps) : null);
  set('spo2', avg(acc.spo2));
  set('energy', acc.energy.length ? Math.max(...acc.energy) : null);
  set('respRate', avg(acc.respRate));
  set('wristTemp', avg(acc.wristTemp));
  set('weight', avg(acc.weight));
  const sleepH = sleepMs > 0 ? Number((sleepMs / 3_600_000).toFixed(2)) : avg(acc.sleepH);
  set('sleepH', sleepH);
  if (!Object.keys(m).length) return { ok: false, error: '这些记录里没有认识的指标' };
  return { ok: true, reading: { at: Number(now) || Date.now(), m, source: 'records', workouts: 0 } };
}

/**
 * 把各种形状的上报归一。
 * 支持：
 *   ① 扁平的：{hr:70, steps:8000, sleepH:7.2}
 *   ② HAE REST：{data:{metrics:[{name:'heart_rate', data:[{avg:70}]}]}}
 *   ③ 只有 metrics 数组的：{metrics:[...]}
 */
export function normalizeHealth(raw, now = Date.now()) {
  const out = { at: Number(now) || Date.now(), source: 'apple', raw: null };
  // ① 文本：可能是 JSONL（一行一条），也可能是一整个 JSON
  if (typeof raw === 'string') {
    const txt = raw.trim();
    if (!txt) return { ok: false, error: '空数据' };
    const lines = txt.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (lines.length > 1) {
      const recs = [];
      for (const l of lines) { try { recs.push(JSON.parse(l)); } catch {} }
      if (recs.length) return normalizeHealthRecords(recs, now);
    }
    try { return normalizeHealth(JSON.parse(txt), now); } catch { return { ok: false, error: '这段文本不是 JSON/JSONL' }; }
  }
  // ② 数组：当成一串记录
  if (Array.isArray(raw)) return normalizeHealthRecords(raw, now);
  if (!raw || typeof raw !== 'object') return { ok: false, error: '空数据' };
  // ③ 带 records 的包装
  if (Array.isArray(raw.records)) return normalizeHealthRecords(raw.records, now);

  const flat = {
    hr: num(raw.hr ?? raw.heartRate ?? raw.heart_rate),
    restingHr: num(raw.restingHr ?? raw.restingHeartRate ?? raw.resting_heart_rate),
    hrv: num(raw.hrv ?? raw.HRV ?? raw.heart_rate_variability),
    steps: num(raw.steps ?? raw.stepCount ?? raw.step_count),
    sleepH: num(raw.sleepH ?? raw.sleepHours ?? raw.sleep_hours),
    spo2: num(raw.spo2 ?? raw.oxygenSaturation ?? raw.oxygen_saturation),
    energy: num(raw.energy ?? raw.activeEnergy ?? raw.active_energy),
    respRate: num(raw.respRate ?? raw.respiratoryRate ?? raw.respiratory_rate),
    wristTemp: num(raw.wristTemp ?? raw.appleSleepingWristTemperature ?? raw.sleeping_wrist_temperature),
    weight: num(raw.weight ?? raw.body_mass)
  };

  const metrics = Array.isArray(raw?.data?.metrics) ? raw.data.metrics
    : Array.isArray(raw?.metrics) ? raw.metrics : [];
  const byName = new Map();
  for (const m of metrics) {
    const n = String(m?.name || '').toLowerCase();
    if (!n) continue;
    byName.set(n, m);
  }
  const fromMetric = (names) => {
    for (const n of names) {
      const m = byName.get(n);
      if (!m) continue;
      // 睡眠：可能分了好几段（清醒/浅睡/深睡分开报），全加起来才是总睡眠
      // 注意：apple_sleeping_wrist_temperature 名字里也有 sleep —— 它是温度，不是睡眠
      if (/sleep/.test(n) && !/temp/.test(n)) {
        const arr = Array.isArray(m.data) ? m.data : [];
        let sum = 0;
        for (const d of arr) {
          const v = firstPositive(d.totalSleep, d.asleep, d.sleepDuration, d.qty, d.Qty, d.avg, d.Avg);
          if (v != null) sum += v;
        }
        if (sum > 0) return sleepToHours(sum, m?.units);
        continue;
      }
      const v = metricValue(m);
      if (v != null) return v;
    }
    return null;
  };

  if (flat.hr == null) flat.hr = fromMetric(['heart_rate', 'heartrate']);
  if (flat.restingHr == null) flat.restingHr = fromMetric(['resting_heart_rate', 'restingheartrate']);
  if (flat.hrv == null) flat.hrv = fromMetric(['heart_rate_variability', 'hrv', 'heartratevariability']);
  if (flat.steps == null) flat.steps = fromMetric(['step_count', 'steps', 'stepcount']);
  if (flat.sleepH == null) flat.sleepH = fromMetric(['sleep_analysis', 'sleep', 'sleepanalysis']);
  if (flat.spo2 == null) flat.spo2 = fromMetric(['blood_oxygen_saturation', 'oxygen_saturation', 'oxygensaturation', 'spo2']);
  if (flat.energy == null) flat.energy = fromMetric(['active_energy', 'activeenergy']);
  if (flat.respRate == null) flat.respRate = fromMetric(['respiratory_rate', 'respiratoryrate']);
  if (flat.wristTemp == null) flat.wristTemp = fromMetric(['apple_sleeping_wrist_temperature', 'sleeping_wrist_temperature', 'wrist_temperature']);
  if (flat.weight == null) flat.weight = fromMetric(['body_mass', 'weight']);

  // 全部指标都收一份：26 个指标全部归档，按需再查
  const all = {};
  for (const [nm, m] of byName.entries()) {
    if (/temp/.test(nm) && /sleep/.test(nm)) { /* 腕温下面单独按数值算 */ }
    const v = metricValue(m);
    if (v != null && Number.isFinite(v)) all[nm] = v;
  }
  // 睡眠拆细：深睡 / REM / 浅睡 / 夜里醒着多久，加上**上床和起床时间**
  // 情侣最想知道的其实不是"睡了几小时"，是"你几点睡的、几点起的"
  let sleepWindow = null;
  {
    const sm = byName.get('sleep_analysis') || byName.get('sleep');
    const sd = Array.isArray(sm?.data) ? sm.data[0] : null;
    if (sd && typeof sd === 'object') {
      const pick = (...ks) => { for (const k of ks) { const v = num(sd[k]); if (v != null && v > 0) return v; } return null; }
      const deep = pick('deep');
      const rem = pick('rem');
      const core = pick('core');
      const awake = pick('awake');
      if (deep != null) all.sleep_deep = deep;
      if (rem != null) all.sleep_rem = rem;
      if (core != null) all.sleep_core = core;
      if (awake != null) all.sleep_awake = awake;
      const start = sd.inBedStart || sd.sleepStart || '';
      const end = sd.inBedEnd || sd.sleepEnd || '';
      if (start || end) sleepWindow = { start: String(start), end: String(end) };
    }
  }

  const clean = {};
  for (const [k, v] of Object.entries(flat)) {
    if (v == null) continue;
    if (!Number.isFinite(v)) continue;
    if (v < 0) continue;
    clean[k] = v;
  }
  if (!Object.keys(clean).length) return { ok: false, error: '没认出任何指标（心率/步数/睡眠…）' };
  out.m = clean;
  out.all = all;
  out.sleepWindow = sleepWindow;
  out.workouts = Array.isArray(raw?.data?.workouts) ? raw.data.workouts.length : (Array.isArray(raw?.workouts) ? raw.workouts.length : 0);
  return { ok: true, reading: out };
}

// ── 读写 ─────────────────────────────────────────────────────────────────
const empty = () => ({ latest: null, days: {}, samples: [], updatedAt: 0 });

export function readHealth(file, now = Date.now()) {
  let raw = null;
  try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { raw = null; }
  const s = raw && typeof raw === 'object' ? raw : {};
  return {
    latest: s.latest && typeof s.latest === 'object' ? s.latest : null,
    days: s.days && typeof s.days === 'object' ? s.days : {},
    samples: Array.isArray(s.samples) ? s.samples.slice(-500) : [],
    updatedAt: Number(s.updatedAt) || now
  };
}

export function writeHealth(file, state) {
  const out = { ...state, updatedAt: Date.now() };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(out, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

const dayKeyOf = (t) => {
  const d = new Date(Number(t) || Date.now());
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/**
 * 收一条读数：更新最新值、当天汇总（取当天最大步数 / 最近睡眠）、留 30 天。
 * 同一天多次上报：步数取当天最大值（HAE 常给当天累计），睡眠取最新那条。
 */
export function ingestHealth(state, reading, { now = Date.now() } = {}) {
  if (!reading?.m) return state;
  const prev = state.latest?.m || {};
  // 一个指标可能这次没带：沿用上一次的值（避免"心跳没上报就以为停跳"）
  const merged = { ...prev, ...reading.m };
  state.latest = {
    at: Number(reading.at) || now,
    m: merged,
    all: { ...(state.latest?.all || {}), ...(reading.all || {}) },
    sleepWindow: reading.sleepWindow || state.latest?.sleepWindow || null,
    workouts: reading.workouts || 0,
    source: reading.source || 'apple'
  };
  const k = dayKeyOf(now);
  const d = state.days[k] || { steps: 0, sleepH: 0, hrAvg: 0, hrN: 0, energy: 0, restingHr: null, hrv: null };
  if (Number.isFinite(reading.m.steps)) d.steps = Math.max(Number(d.steps) || 0, reading.m.steps);
  if (Number.isFinite(reading.m.sleepH)) d.sleepH = reading.m.sleepH;
  if (Number.isFinite(reading.m.hr)) {
    d.hrAvg = ((Number(d.hrAvg) || 0) * (Number(d.hrN) || 0) + reading.m.hr) / ((Number(d.hrN) || 0) + 1);
    d.hrN = (Number(d.hrN) || 0) + 1;
  }
  if (Number.isFinite(reading.m.energy)) d.energy = Math.max(Number(d.energy) || 0, reading.m.energy);
  if (Number.isFinite(reading.m.restingHr)) d.restingHr = reading.m.restingHr;
  if (Number.isFinite(reading.m.hrv)) d.hrv = reading.m.hrv;
  state.days[k] = d;
  state.samples = [...(state.samples || []), { at: Number(reading.at) || now, m: reading.m }].slice(-500);
  // 只留 30 天
  const keys = Object.keys(state.days).sort();
  while (keys.length > 30) delete state.days[keys.shift()];
  return state;
}

/** 最近 N 天的基线（不含今天） */
export function baselineOf(state, { now = Date.now(), days = 7 } = {}) {
  const today = dayKeyOf(now);
  const keys = Object.keys(state.days || {}).filter((k) => k < today).sort().slice(-days);
  const pick = (f) => {
    const vals = keys.map((k) => Number(state.days[k]?.[f])).filter((v) => Number.isFinite(v) && v > 0);
    if (!vals.length) return null;
    return vals.reduce((a, b) => a + b, 0) / vals.length;
  };
  return { sleepH: pick('sleepH'), steps: pick('steps'), restingHr: pick('restingHr'), hrv: pick('hrv'), days: keys.length };
}

/** 现在这份数据还新鲜吗（超过 6 小时就当"今天没同步"） */
export function healthOf(state, { now = Date.now(), staleHours = 6 } = {}) {
  const l = state?.latest;
  if (!l || !l.m) return { ok: false, reason: '还没有他的身体数据' };
  const ageH = (now - Number(l.at || 0)) / HOUR;
  return {
    ok: true,
    stale: ageH > staleHours,
    ageH: Number(ageH.toFixed(1)),
    m: l.m,
    all: l.all || {},
    sleepWindow: l.sleepWindow || null,
    at: l.at,
    base: baselineOf(state, { now }),
    today: state.days?.[dayKeyOf(now)] || null
  };
}

// ── 分析：从数字推出"他的生活" ────────────────────────────────────────────
/**
 * 返回一组"能说出口的事"，每条都带依据。
 * 注意：findings 里的 text 是给**她**看的方向，不是让她照念的句子。
 */
export function analysisOf(h, { now = Date.now() } = {}) {
  const out = [];
  if (!h?.ok) return out;
  const m = h.m || {};
  const b = h.base || {};
  const hourNow = new Date(now).getHours() + new Date(now).getMinutes() / 60;

  // ① 睡眠
  if (Number.isFinite(m.sleepH)) {
    if (m.sleepH < 5) out.push({ tag: 'sleep', level: 3, text: `昨晚只睡了 ${m.sleepH.toFixed(1)} 小时，很少` });
    else if (m.sleepH < 6.5) out.push({ tag: 'sleep', level: 2, text: `昨晚睡得偏少（${m.sleepH.toFixed(1)} 小时）` });
    else if (m.sleepH > 9.5) out.push({ tag: 'sleep', level: 1, text: `昨晚睡了 ${m.sleepH.toFixed(1)} 小时，比平时多——要么补觉，要么睡得不好` });
  } else if (b.sleepH) {
    // 今天没报睡眠就别猜
  }

  // ② 静息心率：比基线高，是身体在扛
  if (Number.isFinite(m.restingHr) && Number.isFinite(b.restingHr) && b.restingHr > 0) {
    const diff = m.restingHr - b.restingHr;
    if (diff >= 6) out.push({ tag: 'hr', level: 3, text: `静息心率比这周平均高 ${Math.round(diff)}，身体在扛什么（累、喝酒、着凉都有可能）` });
    else if (diff >= 3) out.push({ tag: 'hr', level: 1, text: '静息心率比平时高一点' });
    else if (diff <= -5) out.push({ tag: 'hr', level: 1, text: '静息心率比平时低，是休息得不错' });
  }

  // ③ HRV：恢复得怎么样
  if (Number.isFinite(m.hrv) && Number.isFinite(b.hrv) && b.hrv > 0) {
    const ratio = m.hrv / b.hrv;
    if (ratio <= 0.8) out.push({ tag: 'hrv', level: 2, text: '心率变异掉下来了，没恢复过来' });
    else if (ratio >= 1.2) out.push({ tag: 'hrv', level: 1, text: '恢复得不错（心率变异比平时高）' });
  }

  // ④ 步数：一天动没动
  if (Number.isFinite(m.steps)) {
    if (hourNow >= 17 && m.steps < 1500) out.push({ tag: 'steps', level: 2, text: `天快黑了才 ${Math.round(m.steps)} 步，一整天基本没出门` });
    else if (m.steps >= 12000) out.push({ tag: 'steps', level: 1, text: `走了 ${Math.round(m.steps)} 步，今天挺能走` });
  }

  // ⑤ 此刻心率：高得不正常（不是在运动）
  if (Number.isFinite(m.hr) && m.hr >= 100 && !(h.workouts > 0)) {
    out.push({ tag: 'hrnow', level: 2, text: `这会儿心率还 ${Math.round(m.hr)}，要么在忙，要么心里有事` });
  }

  // ⑥ 血氧 / 呼吸 / 腕温：只在明显异常时说
  if (Number.isFinite(m.spo2) && m.spo2 < 90) out.push({ tag: 'spo2', level: 3, text: '血氧偏低，这不是"累了"能解释的' });
  if (Number.isFinite(m.respRate) && (m.respRate > 20 || m.respRate < 10)) out.push({ tag: 'resp', level: 2, text: '呼吸频率不在正常范围' });
  // 腕温：有的版本给绝对温度（35~37℃），有的给相对偏移（+0.3）—— 两种都要判对
  if (Number.isFinite(m.wristTemp)) {
    const wt = m.wristTemp;
    const absolute = wt > 20;
    if (absolute ? wt >= 37.0 : wt > 0.3) {
      out.push({ tag: 'temp', level: 2, text: '睡眠时手腕温度偏高，像在起烧' });
    }
  }

  // ⑦ 睡眠质量：深睡太少 / 夜里醒得多
  const A = h.all || {};
  const deep = Number(A.sleep_deep) || 0;
  const awakeH = Number(A.sleep_awake) || 0;
  if (Number.isFinite(m.sleepH) && m.sleepH > 5) {
    if (deep > 0 && deep < 0.9) out.push({ tag: 'deep', level: 2, text: '昨晚深睡才 ' + deep.toFixed(1) + ' 小时，睡是睡了但没睡沉' });
    if (awakeH >= 0.5) out.push({ tag: 'awake', level: 1, text: '夜里醒了差不多 ' + Math.round(awakeH * 60) + ' 分钟，断断续续的' });
  }

  // ⑧ 几点睡的（这个比时长更像"关心"）
  const win = h.sleepWindow || null;
  const clockOf = (s) => { const mm = /(\d{1,2}):(\d{2})/.exec(String(s || '')); return mm ? String(mm[1]).padStart(2, '0') + ':' + mm[2] : ''; };
  if (win && win.start) {
    const hb = Number((String(win.start).match(/(\d{1,2}):/) || [])[1]);
    if (Number.isFinite(hb)) {
      if (hb >= 1 && hb < 5) out.push({ tag: 'late', level: 2, text: '差不多 ' + clockOf(win.start) + ' 才睡，又熬夜了' });
      else if (hb === 23 || hb === 0) out.push({ tag: 'late', level: 1, text: '睡得不算早（' + clockOf(win.start) + ' 才躺下）' });
    }
  }

  // ⑨ 今天动没动：锻炼、站立、距离
  const ex = Number(A.apple_exercise_time);
  const standH = Number(A.apple_stand_hour);
  const distKm = Number(A.walking_running_distance);
  if (Number.isFinite(ex)) {
    if (ex >= 30) out.push({ tag: 'exercise', level: 1, text: '今天练了 ' + Math.round(ex) + ' 分钟，可以夸一句' });
    else if (ex < 10 && hourNow >= 17) out.push({ tag: 'exercise', level: 1, text: '今天几乎没锻炼（' + Math.round(ex) + ' 分钟）' });
  }
  if (Number.isFinite(standH) && standH > 0 && standH <= 5 && hourNow >= 17) {
    out.push({ tag: 'sit', level: 1, text: '一整天只起来了 ' + standH + ' 个小时，坐太久了' });
  }
  if (Number.isFinite(distKm) && distKm >= 5) out.push({ tag: 'walk', level: 1, text: '今天走了 ' + distKm.toFixed(1) + ' 公里' });

  // ⑩ 见没见太阳
  const dl = Number(A.time_in_daylight);
  if (Number.isFinite(dl) && dl < 10 && hourNow >= 17) out.push({ tag: 'daylight', level: 1, text: '一整天没怎么见太阳（' + Math.round(dl) + ' 分钟）' });

  // ⑪ 耳朵：耳机音量和环境噪音
  const hp = Number(A.headphone_audio_exposure);
  if (Number.isFinite(hp) && hp >= 80) out.push({ tag: 'ears', level: 2, text: '耳机音量偏大（' + Math.round(hp) + ' 分贝），听久了耳朵会累' });
  const noise = Number(A.environmental_audio_exposure);
  if (Number.isFinite(noise) && noise >= 75) out.push({ tag: 'noise', level: 1, text: '周围环境挺吵（' + Math.round(noise) + ' 分贝）' });

  // 按严重程度排
  return out.sort((x, y) => (Number(y.level) || 0) - (Number(x.level) || 0));
}

// ── 进提示词 ─────────────────────────────────────────────────────────────
/**
 * 她看到的一段。
 * 关键：给她"判断依据"和"说话方式"，不给她要念的句子，也不给她报数值的许可。
 */
export function healthLine(h, { now = Date.now(), withRules = true } = {}) {
  if (!h?.ok) return '';
  const findings = analysisOf(h, { now });
  // 数据旧、又没什么可说的：仍然要给一句"这数据旧了"，否则她会拿昨天的当现在
  if (!findings.length && !h.stale) {
    // 一切正常时不装哑巴：给一行中性事实，让她知道"数据在这儿"，他想聊的时候有得接
    const m0 = h.m || {};
    const bits = [];
    const A2 = h.all || {};
    const clock2 = (s) => { const mm = /(\d{1,2}):(\d{2})/.exec(String(s || '')); return mm ? String(mm[1]).padStart(2, '0') + ':' + mm[2] : ''; };
    const win2 = h.sleepWindow || null;
    if (Number.isFinite(m0.sleepH)) {
      let s2 = `昨晚睡了 ${m0.sleepH.toFixed(1)} 小时`;
      if (win2 && win2.start && win2.end) s2 += `（${clock2(win2.start)} 到 ${clock2(win2.end)}）`;
      const deep2 = Number(A2.sleep_deep);
      if (Number.isFinite(deep2) && deep2 > 0) s2 += `，其中深睡 ${deep2.toFixed(1)} 小时`;
      bits.push(s2);
    }
    if (Number.isFinite(m0.restingHr)) bits.push(`静息心率 ${Math.round(m0.restingHr)}`);
    if (Number.isFinite(m0.steps)) bits.push(`走了 ${Math.round(m0.steps)} 步`);
    if (Number.isFinite(m0.hrv)) bits.push(`HRV ${Math.round(m0.hrv)}`);
    const ex2 = Number(A2.apple_exercise_time);
    if (Number.isFinite(ex2)) bits.push(`锻炼 ${Math.round(ex2)} 分钟`);
    const stand2 = Number(A2.apple_stand_hour);
    if (Number.isFinite(stand2)) bits.push(`站立 ${stand2} 小时`);
    const dl2 = Number(A2.time_in_daylight);
    if (Number.isFinite(dl2)) bits.push(`户外日照 ${Math.round(dl2)} 分钟`);
    const dist2 = Number(A2.walking_running_distance);
    if (Number.isFinite(dist2)) bits.push(`步行 ${dist2.toFixed(1)} 公里`);
    if (!bits.length) return '';
    return `**【他的身体·今天】**${bits.join('，')}——都平常，没什么可担心的。`
      + '**别主动念这些数字**，但他说累、说没睡好、说自己状态差的时候，你手里是有依据的；'
      + '也可以用一句"你今天走了不少路啊"这种轻的接上去。\n';
  }
  const head = h.stale
    ? `**【他的身体·数据有点旧】**最后一次同步是 ${h.ageH} 小时前，别拿它当"现在"。\n`
    : '**【他的身体·手表同步过来的】**\n';
  let body = '';
  if (findings.length) {
    body += findings.map((f) => `· ${f.text}`).join('\n') + '\n';
  } else {
    body += '（今天各项都平常：睡眠、心率、活动都没什么可说的）\n';
  }
  if (!withRules) return head + body;
  return head + body
    + '**怎么用**：这些是**判断的依据，不是要说的话**。**别报数值**——'
    + '"你昨晚睡了 4 小时 52 分"是手环的语气；"你是不是又没睡"才是人的语气。\n'
    + '**别解释来源**：你怎么知道的，你可以含糊（"你今天回话都慢半拍"），'
    + '也可以坦白（"你手表告诉我的"）——按你当时的脾气挑，别每句声明一次。\n'
    + '**只在相关时说**：他说累、说困、说不想动，正好撞上你知道的事，那就有话可接；'
    + '他说饿了，这时候念心率很奇怪。\n'
    + '**关心不等于管他**：看出他昨晚没睡，说一句就够了；'
    + '他不当回事，你也别追着念——那是他妈，不是你。\n';
}

/** 面板/接口用的一行 */
export function healthBrief(h) {
  if (!h?.ok) return '还没有他的身体数据';
  const m = h.m || {};
  const bits = [];
  const win3 = h.sleepWindow;
  const clock3 = (s) => { const mm = /(\d{1,2}):(\d{2})/.exec(String(s || '')); return mm ? String(mm[1]).padStart(2, '0') + ':' + mm[2] : ''; };
  if (Number.isFinite(m.sleepH)) bits.push(`睡 ${m.sleepH.toFixed(1)}h` + (win3 && win3.start ? `（${clock3(win3.start)}–${clock3(win3.end)}）` : ''));
  // 这个 hr 是全天平均（HAE 给的是各段平均再平均），标清楚，别被当成"此刻心率"
  if (Number.isFinite(m.hr)) bits.push(`日均心率 ${Math.round(m.hr)}`);
  if (Number.isFinite(m.restingHr)) bits.push(`静息 ${Math.round(m.restingHr)}`);
  if (Number.isFinite(m.steps)) bits.push(`${Math.round(m.steps)} 步`);
  if (Number.isFinite(m.hrv)) bits.push(`HRV ${Math.round(m.hrv)}`);
  return `${bits.join(' · ')}（${h.ageH} 小时前同步）`;
}
