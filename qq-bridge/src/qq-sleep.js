/**
 * 她自己的作息：睡觉潜水模式。
 *
 * 设计目标（和「潜水（wakeConfig）」是两件不同的事）：
 *   潜水 = 她醒着，但选择不看消息；被 @/叫名字还会应。
 *   睡觉 = 她真的睡了：除了主人，谁喊都不醒；消息只记录，醒来一并给她看。
 *
 * 这里只放纯逻辑与文件读写，不依赖 bridge.js 的运行时（cfg 由调用方传进来），
 * 方便单测与将来拆分。
 */
import fs from 'node:fs';
import path from 'node:path';

/** 北京时间偏移：机器时区可能是东京，所有"几点"一律按这个算 */
const BJ_OFFSET = 8 * 3600e3;

const SLEEP_HISTORY_LIMIT = 256;

// ── 默认值 ───────────────────────────────────────────────────────────────
// 所有字段都可以在 config.json 的 socialV2.sleep 里覆盖。
export function sleepDefaults(conf) {
  const c = conf?.socialV2?.sleep ?? {};
  return {
    enabled: c.enabled !== false,
    // 夜间窗口：只有落在这个区间才允许「自己想睡」。主人随时可以让她睡。
    nightStart: Number.isFinite(Number(c.nightStart)) ? Number(c.nightStart) : 23,
    nightEnd: Number.isFinite(Number(c.nightEnd)) ? Number(c.nightEnd) : 7,
    // 睡眠意愿下限：低于这个值，她自己不能开睡（会觉得「还不困」）
    minWillingness: Number.isFinite(Number(c.minWillingness)) ? Number(c.minWillingness) : 0.55,
    // 默认睡多久（分钟）；0/负 = 不定时，等主人叫或自己醒
    defaultMinutes: Number.isFinite(Number(c.defaultMinutes)) ? Number(c.defaultMinutes) : 480,
    // 只认主人：别人 @ 也不醒
    ownerOnly: c.ownerOnly !== false,
    // 醒来时最多把多少条记录带给她
    reportMax: Number.isFinite(Number(c.reportMax)) ? Number(c.reportMax) : 40,
    // 记录池上限（跨会话合计）
    logMax: Number.isFinite(Number(c.logMax)) ? Number(c.logMax) : 200
  };
}

// ── 读写 ─────────────────────────────────────────────────────────────────
export function readSleep(file, now = Date.now()) {
  let raw = null;
  try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { raw = null; }
  const s = raw && typeof raw === 'object' ? raw : {};
  const until = Number(s.until) || 0;
  return {
    sleeping: s.sleeping === true,
    // deep = 夜里那一觉（真的睡下去，谁叫都不醒）
    // light = 白天打盹（浅睡：能补一点，但有人叫你，你会半醒）
    depth: s.depth === 'light' ? 'light' : 'deep',
    lieInUntil: Number(s.lieInUntil) || 0,
    since: Number(s.since) || 0,
    until,
    by: String(s.by || ''),
    reason: String(s.reason || ''),
    reportPending: s.reportPending === true,
    wokeAt: Number(s.wokeAt) || 0,
    log: Array.isArray(s.log) ? s.log.filter((e) => e && typeof e.text === 'string').slice(-400) : [],
    naps: Array.isArray(s.naps) ? s.naps.slice(-SLEEP_HISTORY_LIMIT) : [],
    updatedAt: Number(s.updatedAt) || now
  };
}

export function writeSleep(file, state) {
  const out = { ...state, updatedAt: Date.now() };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(out, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

// ── 睡眠意愿 ─────────────────────────────────────────────────────────────
// 不是一个随机数，而是几件能解释的事叠出来的：几点、昨天熬没熬、心情、
// 这一小时被说了多少话、刚睡醒多久。返回的 parts 会写进日志，方便事后核对
// 「她为什么这个点想睡」。
export function sleepWillingness({ now = Date.now(), conf = {}, mood = '', lastSpokeAt = 0, msgsLastHour = 0, fatigue = 0, spentToday = 0 } = {}) {
  const c = sleepDefaults(conf);
  // 一律按北京时间判钟点：机器可能跑在东京（UTC+9），getHours() 会整体晚一小时
  const d = new Date(Number(now) + BJ_OFFSET);
  const h = d.getUTCHours() + d.getUTCMinutes() / 60;
  const parts = [];
  let score = 0;

  // ① 时辰：深夜最困，清晨欠着，白天基本不困
  // 夜间窗口跨零点（23 → 7）时是「或」，不跨时是「与」——两个方向都判，别只判一半。
  const inNight = c.nightStart <= c.nightEnd
    ? (h >= c.nightStart && h < c.nightEnd)
    : (h >= c.nightStart || h < c.nightEnd);
  if (h >= 1 && h < 5) { score += 0.9; parts.push('凌晨最困 +0.90'); }
  else if (h >= 23 || h < 1) { score += 0.8; parts.push('深夜 +0.80'); }
  else if (h >= 5 && h < 7) { score += 0.55; parts.push('快天亮 +0.55'); }
  else if (h >= 7 && h < 9) { score += 0.15; parts.push('早上 +0.15'); }
  else if (h >= 13 && h < 15) { score += 0.2; parts.push('午后困 +0.20'); }
  else { score += 0.1; parts.push('白天 +0.10'); }

  // ② 昨晚熬没熬：凌晨 1 点后还在说话，今天整天都欠着
  if (lastSpokeAt) {
    const ly = new Date(Number(now) + BJ_OFFSET);
    ly.setUTCDate(ly.getUTCDate() - 1);
    const lyKey = ly.toISOString().slice(0, 10);
    const t = new Date(Number(lastSpokeAt) + BJ_OFFSET);
    const sameDayAsYesterday = t.toISOString().slice(0, 10) === lyKey;
    const lh = t.getUTCHours();
    if (sameDayAsYesterday && (lh >= 1 && lh < 5)) { score += 0.2; parts.push('昨晚熬夜 +0.20'); }
  }

  // ③ 心情：疲惫/难过的时候更想躲起来
  const m = String(mood || '');
  if (/疲惫|累/.test(m)) { score += 0.2; parts.push('心情疲惫 +0.20'); }
  else if (/难过|委屈|害怕/.test(m)) { score += 0.1; parts.push('情绪低落 +0.10'); }
  else if (/开心|得意|好奇/.test(m)) { score -= 0.1; parts.push('心情好 −0.10'); }

  // ④ 聊累了：这一小时被说了很多话，人会乏
  if (msgsLastHour >= 40) { score += 0.15; parts.push('一小时四十来条 +0.15'); }
  else if (msgsLastHour >= 15) { score += 0.08; parts.push('聊得不少 +0.08'); }

  // ⑤ 身体乏：激战/连着做之后白天也会困——这不是熬夜，是真累
  const f = Math.max(0, Math.min(1, Number(fatigue) || 0));
  if (f >= 0.75) { score += 0.5; parts.push('身体乏透了 +0.50'); }
  else if (f >= 0.5) { score += 0.32; parts.push('身上乏 +0.32'); }
  else if (f >= 0.3) { score += 0.15; parts.push('有点乏 +0.15'); }
  // ⑥ 今天已经做过好几次：人是散的，白天也可能倒头就睡
  const st = Number(spentToday) || 0;
  if (st >= 3) { score += 0.3; parts.push('今天做太多 +0.30'); }
  else if (st >= 2) { score += 0.18; parts.push('今天做了两回 +0.18'); }

  const rawScore = score;
  score = Math.max(0, Math.min(1, Number(score.toFixed(2))));
  // 真的乏的时候，白天也能睡——不给"必须等到夜里"的限制
  const exhausted = f >= 0.6 || st >= 3;
  return { score, inNight, parts, exhausted, rawScore };
}

// ── 状态迁移 ─────────────────────────────────────────────────────────────
export function sleepIsActive(state, now = Date.now()) {
  if (!state?.sleeping) return false;
  if (state.until && state.until > 0 && now >= state.until) return false;
  return true;
}

export function sleepStart(state, { now = Date.now(), minutes = 0, by = 'her', reason = '', conf = {}, depth = '' } = {}) {
  const c = sleepDefaults(conf);
  const m = Number(minutes) > 0 ? Number(minutes) : c.defaultMinutes;
  const continuing = sleepIsActive(state, now);
  state.lieInUntil = 0;
  state.sleeping = true;
  // 没显式给就看时长：四小时以上才算夜里那一觉，否则是打盹
  state.depth = depth === 'light' || depth === 'deep'
    ? depth
    : (m >= 240 ? 'deep' : 'light');
  state.since = continuing ? state.since : now;
  state.until = m > 0 ? now + m * 60_000 : 0;
  state.by = by;
  state.reason = String(reason || '').slice(0, 60);
  if (!continuing) {
    state.reportPending = false;
    state.log = [];
  }
  return state;
}

export function sleepWake(state, { now = Date.now(), by = 'timer' } = {}) {
  const hadLog = Array.isArray(state.log) && state.log.length > 0;
  let end = now;
  if (state.sleeping) {
    const start = Number(state.since) || now;
    const until = Number(state.until) || now;
    end = Math.max(start, Math.min(now, until));
    state.naps = [...(state.naps || []), {
      from: start, to: end, msgs: (state.log || []).length, by, depth: state.depth,
      // 本来打算睡到什么时候。被半路叫醒时靠它判断"这一觉还欠多少"，
      // 好让她隔一会儿自己接着睡回去（不然一次意外唤醒就把整夜拆成一小段）。
      plannedTo: until > end ? until : 0
    }].slice(-SLEEP_HISTORY_LIMIT);
  }
  state.sleeping = false;
  state.until = 0;
  state.wokeAt = end;
  state.reportPending = hadLog;
  if (!hadLog) state.log = [];
  return state;
}

/** Completed and ongoing sleep share the same timeline, including after a restart. */
export function sleepIntervals(state, now = Date.now()) {
  const rows = [...(state?.naps || [])];
  if (state?.sleeping) {
    rows.push({ from: state.since, to: Number(state.until) || now, depth: state.depth });
  }
  const periods = rows.map(row => ({
    from: Number(row?.from),
    to: Math.min(now, Number(row?.to)),
    depth: row?.depth ?? (Number(row?.to) - Number(row?.from) >= 4 * 3_600_000 ? 'deep' : 'light')
  })).filter(row => row.from > 0 && row.to > row.from).sort((a, b) => a.from - b.from);
  let coveredUntil = 0;
  return periods.flatMap(row => {
    const from = Math.max(coveredUntil, row.from);
    if (row.to <= from) return [];
    coveredUntil = row.to;
    return [{ ...row, from }];
  });
}

/**
 * 这一觉能补多少（0–1）：从"身上有多乏"里扣掉这么多。
 *
 * 为什么要分档：白天打盹和夜里那一觉不是一回事。
 *   · 深睡（夜里）：每小时补 0.16，睡六七小时基本补满（封顶 0.9）。
 *   · 浅睡（打盹）：每小时只有 0.10，而且**最多按一个半小时算**（封顶 0.15）——
 *     浅睡本来就是"缓一口气"，不是"补回来"；睡两小时和睡半小时效果差不多。
 * 同样时长下浅睡一定补得比深睡少，这就是"白天有恢复效果，但不如晚上"的机制化。
 */
export function napRecovery({ depth = 'deep', minutes = 0 } = {}) {
  const h = Math.max(0, Number(minutes) || 0) / 60;
  if (depth === 'light') return Number(Math.min(0.15, Math.min(h, 1.5) * 0.10).toFixed(3));
  return Number(Math.min(0.9, h * 0.16).toFixed(3));
}

/** 浅睡：有人叫你，你会半醒（夜里那一觉不会） */
export function isLightSleep(state) {
  return state?.sleeping === true && state?.depth === 'light';
}

export function pushSleepLog(state, entry, max = 200) {  if (!entry || !entry.text) return state;
  const e = {
    key: String(entry.key || ''),
    label: String(entry.label || entry.key || '').slice(0, 40),
    name: String(entry.name || '').slice(0, 40),
    uid: entry.uid != null ? String(entry.uid) : '',
    text: String(entry.text).slice(0, 200),
    at: Number(entry.at) || Date.now()
  };
  state.log = [...(state.log || []), e];
  if (state.log.length > max) state.log = state.log.slice(-max);
  state.reportPending = true;
  return state;
}

// ── 给她看的文本 ─────────────────────────────────────────────────────────
const pad2 = (n) => String(n).padStart(2, '0');
const hhmm = (t) => { const d = new Date(Number(t) + BJ_OFFSET); return `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`; };

/**
 * 醒来时塞进提示词的那一段：睡觉期间谁说了什么。
 * 只给「谁、几点、说了什么」，不给结论——接不接、要不要补一句，她自己定。
 */
export function sleepReportText(state, { now = Date.now(), max = 40 } = {}) {
  const log = Array.isArray(state?.log) ? state.log : [];
  if (!log.length) return '';
  const since = Number(state.since) || Number(log[0]?.at) || now;
  const took = Math.max(0, Math.round(((Number(state.wokeAt) || now) - since) / 60000));
  // 按会话聚合，会话内按时间；超长的只留最后 max 条
  const shown = log.slice(-Math.max(5, max));
  const lines = shown.map((e) => `${hhmm(e.at)} ${e.name || '有人'}${e.label ? `（${e.label}）` : ''}：${e.text}`);
  const head = `【你睡着的时候】你 ${hhmm(since)} 睡的，${took >= 1 ? `睡了 ${took} 分钟` : '刚睡下就醒了'}。这期间有人说了话，一共 ${log.length} 条`
    + `${shown.length < log.length ? `（下面是最后 ${shown.length} 条）` : ''}。`
    + '这些你没回——睡着了没法回，正常。现在醒了，想接就接一句，不想接就跳过；别一条条复述，也别道歉说"抱歉没看到"，你只是在睡觉。';
  return `${head}\n${lines.join('\n')}\n\n`;
}

/** 当前睡眠状态的一行（醒着时如果还有没看的记录，也在这里提醒一句） */
export function sleepLine(state, { now = Date.now() } = {}) {
  if (sleepIsActive(state, now)) {
    const left = state.until ? Math.max(0, Math.round((state.until - now) / 60000)) : 0;
    if (state.depth === 'light') {
      return `**【在打盹·浅睡】**你只是眯一会儿${left ? `（还剩约 ${left} 分钟）` : ''}：`
        + '眼睛闭着，脑子没停——外面说话你听得见，手机响你也听得见。\n'
        + '**这叫浅睡不叫睡着**：有人叫你、或者有人跟你说话，你会半醒，迷迷糊糊应一声也正常；'
        + '但脑子是糊的，别装清醒，也别一下子跳起来。'
        + '**浅睡补不了多少**：醒了还是有点乏，只是没那么沉了。别硬撑着接话。\n\n';
    }
    return `【睡着】你现在在睡${left ? `（还剩约 ${left} 分钟）` : ''}：除了主人，谁说话都不醒，消息只记下来，醒了再一起看。别硬撑着接话。\n\n`;
  }
  if (state?.reportPending) {
    return '【刚醒】你刚才在睡觉，睡着的时候的消息在下面「你睡着的时候」里；先看那个，再决定接不接。\n\n';
  }
  return '';
}

/** 意愿的短句描述，给她自己判断用（也进状态接口） */
export function willingnessText(w) {
  const s = Number(w?.score) || 0;
  if (s >= 0.8) return '很困';
  if (s >= 0.6) return '有点撑不住';
  if (s >= 0.4) return '还行';
  return '精神';
}
