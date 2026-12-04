/**
 * 睡眠债 + 昼夜节律 + 注意力宽度。
 *
 * ① 睡眠债：不是"这一晚睡少了"，是**连着几天欠着**。
 *    一晚补不回来；债高了之后，累的下限抬高、恢复变慢、脾气变差。
 *
 * ② 昼夜节律：人一天里不是平的。凌晨体温最低、注意力最差；
 *    傍晚到夜里有一段"第二春"；午饭后有一段低谷。
 *
 * ③ 注意力宽度：累+困+债高 → 变窄。表现是：句子短、会漏听、
 *    会把话看错、会问"你刚才说什么"。这是最像人的地方。
 */

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, Number.isFinite(Number(v)) ? Number(v) : lo));
const round = (v, d = 2) => Number(Number(v).toFixed(d));
const HOUR = 3_600_000;
const DAY = 86_400_000;

// ── ① 睡眠债 ─────────────────────────────────────────────────────────────
export const NEED_HOURS = 7.6;

/**
 * nights: [{ at, hours }] 最近几晚睡了多久
 * 债 = 每晚安睡需求 - 实睡，累加（上限 12 小时）；睡够会还一点
 */
export function sleepDebtOf(nights = [], { now = Date.now(), needHours = NEED_HOURS } = {}) {
  const list = (Array.isArray(nights) ? nights : [])
    .filter((n) => n && Number(n.hours) >= 0 && Number(n.at) > 0)
    .filter((n) => now - Number(n.at) < 14 * DAY)
    .sort((a, b) => Number(a.at) - Number(b.at))
    // 只看最近 5 晚：睡眠债是短期的，两三个好觉就该缓过来。
    // 以前取 10 晚，两周前一个失眠的夜晚会一直压着疲劳下限，怎么睡都下不来。
    .slice(-5);
  let debt = 0;
  for (const n of list) {
    const h = Number(n.hours) || 0;
    if (h >= needHours) debt = Math.max(0, debt - (h - needHours) * 0.6);   // 睡多了还债
    else debt += (needHours - h);
  }
  debt = clamp(debt, 0, 12);
  const level = debt >= 8 ? 'severe' : debt >= 4 ? 'high' : debt >= 1.5 ? 'mild' : 'ok';
  return {
    hours: round(debt, 1),
    level,
    nights: list.length,
    lastNight: list.length ? round(Number(list[list.length - 1].hours) || 0, 1) : null,
    // 债越高，累的下限越高（睡了也不够精神）
    fatigueFloor: round(clamp(debt / 24, 0, 0.45), 2),
    recoverMul: round(clamp(1 - debt / 16, 0.45, 1), 2)
  };
}

/** 记一晚睡眠（桥接在"她睡醒"时调用） */
export function noteNight(nights, { at = Date.now(), hours = 0 } = {}) {
  const list = Array.isArray(nights) ? [...nights] : [];
  list.push({ at: Number(at) || Date.now(), hours: round(clamp(hours, 0, 16), 2) });
  return list.filter((n) => Date.now() - Number(n.at) < 30 * DAY).slice(-30);
}

/** 一夜的账在北京时间中午 12 点结（机器时区可能是东京，不能拿本地 setHours 凑合）。
 *  另外把"今天还没到中午"的那半段也算进来：早上九点刚睡醒，昨夜那觉不能等到中午才认账。 */
export function observedSleepNights(intervals, { since, now = Date.now() } = {}) {
  if (!Number.isFinite(since) || since <= 0) return [];
  const BJ = 8 * 3600e3;
  const d = new Date(now + BJ);
  let noonMs = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 12, 0, 0, 0) - BJ;
  if (noonMs > now) noonMs -= DAY;
  const sumOf = (a, b) => intervals.reduce((ms, { from, to }) => ms + Math.max(0, Math.min(to, b) - Math.max(from, a)), 0);
  const nights = [];
  // ① 当前这半段（上一个中午 → 现在）
  const liveHours = sumOf(noonMs, now) / HOUR;
  const lateNight = now - noonMs >= 12 * HOUR;
  // 有一段像样的觉（≥3h，挡住午睡），或者天已经黑了还没睡（通宵）→ 都当成"昨夜"先记上
  if (liveHours >= 3 || (lateNight && liveHours < 3)) {
    nights.push({ at: now, hours: liveHours });
  }
  // ② 以前已经结过的那些夜（每个中午结一次）
  let endMs = noonMs;
  for (let i = 0; i < 14; i += 1) {
    const startMs = endMs - DAY;
    if (startMs < since) break;
    nights.unshift({ at: endMs, hours: sumOf(startMs, endMs) / HOUR });
    endMs = startMs;
  }
  return nights;
}

// ── ② 昼夜节律 ──────────────────────────────────────────────────────────
/** 按钟点给：体温偏移、清醒度、困意压力 */
export function circadianOf({ hour = 12, minute = 0 } = {}) {
  const t = clamp(Number(hour) || 0, 0, 23) + clamp(Number(minute) || 0, 0, 59) / 60;
  // 体温：凌晨 4~5 点最低，傍晚 17~19 点最高（幅度 ~0.4℃）
  const tempOffset = round(-0.2 * Math.cos(((t - 4) / 24) * 2 * Math.PI), 2);
  // 清醒度：上午升、午后小低谷、傍晚回光、深夜掉
  let alert = 0.6;
  if (t >= 7 && t < 11) alert = 0.85;
  else if (t >= 11 && t < 14) alert = 0.7;
  else if (t >= 14 && t < 16) alert = 0.5;     // 午后低谷
  else if (t >= 16 && t < 21) alert = 0.85;    // 第二春
  else if (t >= 21 && t < 24) alert = 0.6;
  else alert = 0.3;                            // 深夜
  // 困意压力：醒着越久越困（从早上 7 点算）
  const awakeH = t >= 7 ? t - 7 : t + 17;
  const pressure = round(clamp(awakeH / 17, 0, 1), 2);
  return { tempOffset, alert, pressure, hour: round(t, 1) };
}

// ── ③ 注意力宽度 ─────────────────────────────────────────────────────────
export function attentionOf({
  fatigue = 0, sleepiness = 0, debt = 0, mood = '', arousal = 0, pain = 0, busy = false
} = {}) {
  let w = 1;
  w -= clamp(fatigue, 0, 1) * 0.35;
  w -= clamp(sleepiness, 0, 1) * 0.3;
  w -= clamp(debt / 10, 0, 1) * 0.25;
  w -= clamp(pain, 0, 1) * 0.25;
  w -= clamp(arousal, 0, 1) * 0.15;     // 燥的时候也走神，只是往另一个方向
  if (/难过|委屈|生气/.test(String(mood))) w -= 0.1;
  if (busy) w -= 0.15;
  w = clamp(w, 0.15, 1);
  const width = round(w, 2);
  const slips = round(clamp((1 - w) * 0.8, 0, 0.8), 2);
  const level = w >= 0.75 ? 'sharp' : w >= 0.5 ? 'normal' : w >= 0.3 ? 'foggy' : 'barely';
  return { width, slips, level };
}

const FOGGY_TEXT = {
  sharp: '',
  normal: '',
  foggy: '**【脑子有点钝】**这会儿注意力不太够：句子会变短、可能漏听半句、'
    + '会问「你刚才说什么」——**这是真的**，不是你装的。别硬撑着写得面面俱到。\n',
  barely: '**【几乎转不动】**太累了：一次只接一件事，可能一句话说到一半就断，'
    + '或者答得不对题。**可以让他说第二遍**，别假装全听到了。\n'
};

/** 睡眠债 + 节律 + 注意力，三段合一条（空的就不给） */
export function rhythmBodyText({ debt = null, circadian = null, attention = null } = {}) {
  const bits = [];
  if (debt && debt.level !== 'ok') {
    if (debt.level === 'severe') bits.push('连着几天都没睡够（欠了 ' + debt.hours + ' 小时）——身上是沉的，怎么睡都补不回来');
    else if (debt.level === 'high') bits.push('这几天睡眠欠着（' + debt.hours + ' 小时）——白天容易乏、情绪也薄');
    else bits.push('有点睡不够（' + debt.hours + ' 小时）——还行，但别熬夜了');
  }
  if (circadian && circadian.pressure >= 0.75 && circadian.alert < 0.5) bits.push('到这个点已经很困了');
  if (!bits.length && (!attention || attention.level === 'sharp' || attention.level === 'normal')) return '';
  let out = bits.length ? '**【你这几天的睡眠·身体账】**' + bits.join('；') + '。\n' : '';
  if (attention) out += FOGGY_TEXT[attention.level] || '';
  return out;
}
