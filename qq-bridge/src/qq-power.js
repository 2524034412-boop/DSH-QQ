/**
 * 她的开关机：真的睡下去、真的被闹钟叫醒。
 *
 * 为什么单独一层（和 qq-sleep 的分工）：
 *   qq-sleep  = 她的作息状态机（"我睡了"这个状态、睡着时谁说了话、醒来一并给她看）。
 *   qq-power  = 真的动电源（睡眠/休眠/关机）+ 预订几点醒（Windows 计划任务 WakeToRun）。
 *
 * 关键设计：
 *   · 她可以设，但"叫醒"这件事由操作系统执行——人睡着了没法指挥自己醒来，这才是对的。
 *   · 默认关闭（enabled=false）：这是真会关机的功能，要本人打开。
 *   · 没有 wakeAt 就不许睡：睡着没人叫 = 她失联，这条是硬约束。
 *   · 只有 S3 睡眠能可靠地定时唤醒；S5 关机只能靠 BIOS RTC 或外部设备，所以要显式警告。
 *
 * 纯逻辑 + 文件读写，不依赖 bridge 运行时，方便单测。
 */
import fs from 'node:fs';
import path from 'node:path';

const pad2 = (n) => String(n).padStart(2, '0');
export const hhmm = (t) => {
  const d = new Date(Number(t) || 0);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
};
const dayKey = (t) => {
  const d = new Date(Number(t) || 0);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
};

// ── 默认值 ───────────────────────────────────────────────────────────────
export function powerDefaults(conf) {
  const c = conf?.socialV2?.power ?? {};
  const mode = String(c.mode || 'sleep');
  return {
    // 真会关机，默认关。要本人显式打开。
    enabled: c.enabled === true,
    mode: mode === 'hibernate' || mode === 'shutdown' ? mode : 'sleep',
    // 至少提前多少分钟预告（不许说完立刻关）
    minLeadMin: Number.isFinite(Number(c.minLeadMin)) ? Math.max(1, Number(c.minLeadMin)) : 10,
    // 最近 N 分钟说过话就不许关（不能把话说到一半的人关掉）
    guardMin: Number.isFinite(Number(c.guardMin)) ? Math.max(1, Number(c.guardMin)) : 10,
    // 醒来时间必须落在 05:00–12:00 这个区间（她要早起可以，但不许定到下午）
    wakeFromH: Number.isFinite(Number(c.wakeFromH)) ? Number(c.wakeFromH) : 5,
    wakeToH: Number.isFinite(Number(c.wakeToH)) ? Number(c.wakeToH) : 12,
    // 最多能预订到多久以后
    maxWakeAheadH: Number.isFinite(Number(c.maxWakeAheadH)) ? Number(c.maxWakeAheadH) : 24,
    // 一次最多睡多久（防止忘记醒来时间）
    maxSleepH: Number.isFinite(Number(c.maxSleepH)) ? Number(c.maxSleepH) : 12,
    // 关机前留多少秒给她说话
    graceSec: Number.isFinite(Number(c.graceSec)) ? Number(c.graceSec) : 60,
    taskName: String(c.taskName || 'HerWake'),
    allowHerToDecide: c.allowHerToDecide !== false,
    // ── 只干"晚上那一觉" ────────────────────────────────────────────────
    // 白天的瞌睡是浅睡：机器不该跟着停。浅睡用 qq_sleep，不用 qq_power。
    nightFrom: Number.isFinite(Number(c.nightFrom)) ? Number(c.nightFrom) : 21,   // 21 点之后才算"夜里"
    nightTo: Number.isFinite(Number(c.nightTo)) ? Number(c.nightTo) : 4,          // 到凌晨 4 点
    // 短于这么久就是打盹，不该关机（浅睡补不了什么，却要把网络断掉）
    nightMinHours: Number.isFinite(Number(c.nightMinHours)) ? Number(c.nightMinHours) : 4,
    // ── 做的时候不能被关掉 ──────────────────────────────────────────────
    // 正在做/刚做完的这段安静期里，到点也不关，只往后顺延。
    playQuietMin: Number.isFinite(Number(c.playQuietMin)) ? Number(c.playQuietMin) : 20,
    // 光是"被点着"也算：心里烧着的人躺不下去，更不该被黑屏
    playArousalMin: Number.isFinite(Number(c.playArousalMin)) ? Number(c.playArousalMin) : 0.2,
    // 最多顺延几次（一直做就一直是"等一会儿"，但不能无限拖过醒来时间）
    maxDefer: Number.isFinite(Number(c.maxDefer)) ? Number(c.maxDefer) : 10,
    // 每次顺延多少分钟
    deferStepMin: Number.isFinite(Number(c.deferStepMin)) ? Number(c.deferStepMin) : 15,
    // ── 停不下来那种日子 ────────────────────────────────────────────────
    // 抽到 insatiable 的那天：睡觉这件事不算数。她会一直缠着，定也定不住。
    insatiableNoSleep: c.insatiableNoSleep !== false,
    // 他硬要她睡的时候，她的不满程度（进提示词，也会掉一点好感）
    forcedSleepComplaint: Number.isFinite(Number(c.forcedSleepComplaint)) ? Number(c.forcedSleepComplaint) : 1
  };
}

/** 昨晚那种"没睡"留下了多少亏欠（40 小时内算） */
export function owedSleepOf(state, now = Date.now()) {
  const o = state?.owedSleep;
  const at = Number(o?.at) || 0;
  if (!at) return { owed: false };
  const hours = (now - at) / 3_600_000;
  if (hours > 40) return { owed: false, expired: true };
  return { owed: true, at, hoursAgo: Number(hours.toFixed(1)), why: String(o.why || ''), lostHours: Number(o.lostHours) || 0 };
}

/**
 * 彻夜：把当晚的睡觉计划直接撤掉，并记一笔"欠觉"。
 * 这不是惩罚，是后果——她今晚没睡，明天一整天都欠着。
 */
export function cancelForInsatiable(state, { now = Date.now(), why = '停不下来那种日子' } = {}) {
  const p = state?.planned;
  const wakeAt = Number(p?.wakeAt) || 0;
  const lostHours = wakeAt && Number(p?.at) ? Math.max(0, (wakeAt - Number(p.at)) / 3_600_000) : 0;
  if (p) state.planned = null;
  state.owedSleep = { at: now, wakeAt, why: String(why).slice(0, 80), lostHours: Number(lostHours.toFixed(1)) };
  state.history = [...(state.history || []), {
    kind: 'insatiable-night', at: now, wakeAt, lostHours: Number(lostHours.toFixed(1)), why
  }].slice(-30);
  return { ok: true, had: !!p, lostHours, owedSleep: state.owedSleep };
}

/**
 * 她现在是不是"在做 / 刚做完"。
 *
 * 到点关机这件事在这里必须让步：做那件事的时候被黑屏，是最糟糕的一种打断——
 * 比被叫走还糟，因为机器是被"她自己"关掉的。
 * 判据用最近的动作时间 + 忍受度，不依赖"这一场结束了没"这种显式标记
 * （endSession 不一定每个路径都调到，用时间戳更稳）。
 */
export function playGuard(p, { now = Date.now(), conf = {} } = {}) {
  const c = powerDefaults(conf);
  const quietMs = c.playQuietMin * 60_000;
  const marks = [
    ['lastActAt', '刚还在动'],
    ['lastTeaseAt', '刚在起势'],
    ['lastOrgasmAt', '刚到了'],
    ['lastHisComingAt', '刚被你弄出来'],
    ['lastAt', '这一场刚开始不久']
  ];
  let latest = 0;
  let label = '';
  for (const [f, why] of marks) {
    const t = Number(p?.[f]) || 0;
    if (t > latest) { latest = t; label = why; }
  }
  const ago = latest ? now - latest : Infinity;
  const aro = Math.max(0, Math.min(1, Number(p?.arousal) || 0));
  if (ago < quietMs) {
    const waitMin = Math.max(1, Math.ceil((quietMs - ago) / 60_000));
    return {
      ok: false,
      busy: 'play',
      reason: `${label}（${Math.max(0, Math.round(ago / 60_000))} 分钟前），还不能关：等这一阵过去再说`,
      waitMin
    };
  }
  if (aro >= c.playArousalMin) {
    return {
      ok: false,
      busy: 'aroused',
      reason: `身上还热着（还没下去），这时候黑屏等于把人晾在那儿`,
      waitMin: c.deferStepMin
    };
  }
  return { ok: true };
}

/**
 * 顺延：把睡下去的时间往后挪。醒来时间不动（闹钟已经定好，睡少一点是她自己的选择），
 * 但挪到"已经没得睡了"的时候就整条取消——不能拖成一场空。
 */
export function deferSleep(state, { now = Date.now(), minutes = 0, reason = '', conf = {} } = {}) {
  const c = powerDefaults(conf);
  const p = state?.planned;
  if (!p || p.fired) return { ok: false, error: '没有可以顺延的计划' };
  const step = Math.max(1, Number(minutes) || c.deferStepMin);
  const nextAt = Math.max(Number(p.at) || 0, now) + step * 60_000;
  const count = (Number(p.deferCount) || 0) + 1;
  // 顺延到"剩不到 nightMinHours 可睡"时，这一觉就废了：取消，别假装还能睡
  const wakeAt = Number(p.wakeAt) || 0;
  if (wakeAt && (wakeAt - nextAt) / 3_600_000 < c.nightMinHours) {
    state.planned = null;
    state.history = [...(state.history || []), {
      kind: 'defer-cancel', at: now, wakeAt, reason: String(reason || '').slice(0, 80),
      why: '顺延到没得睡了'
    }].slice(-30);
    return { ok: false, canceled: true, error: '顺延下去已经没得睡了，这一觉取消' };
  }
  if (count > c.maxDefer) {
    state.planned = null;
    state.history = [...(state.history || []), {
      kind: 'defer-cancel', at: now, wakeAt, reason: String(reason || '').slice(0, 80),
      why: `顺延了 ${count - 1} 次`
    }].slice(-30);
    return { ok: false, canceled: true, error: `已经顺延 ${count - 1} 次了，这一觉取消` };
  }
  p.at = nextAt;
  p.deferCount = count;
  p.deferReason = String(reason || '').slice(0, 80);
  p.deferredAt = now;
  return { ok: true, at: nextAt, count, minutes: step, planned: p };
}

/**
 * 这一觉是不是"夜里那一觉"（才允许真的关机）。
 * 两条都要满足：睡下去的时间落在夜间窗口里，而且睡够 nightMinHours。
 */
export function isNightSleep(sleepAt, wakeAt, conf = {}) {
  const c = powerDefaults(conf);
  const h = new Date(Number(sleepAt) || 0).getHours() + new Date(Number(sleepAt) || 0).getMinutes() / 60;
  const inNight = c.nightFrom <= c.nightTo
    ? (h >= c.nightFrom && h < c.nightTo)
    : (h >= c.nightFrom || h < c.nightTo);
  const hours = (Number(wakeAt) - Number(sleepAt)) / 3_600_000;
  if (!inNight) {
    return {
      ok: false,
      why: 'daytime',
      reason: `这个点睡下去是白天的小睡（${hhmm(sleepAt)}–${hhmm(wakeAt)}），不该关机：`
        + '浅睡就是把眼睛闭一会儿，机器不用跟着停——用 qq_sleep，别用 qq_power',
      hint: '夜里的那一觉（21:00 之后、睡 4 小时以上）才值得把电源停下来'
    };
  }
  if (hours < c.nightMinHours) {
    return {
      ok: false,
      why: 'tooshort',
      reason: `只睡 ${hours.toFixed(1)} 小时，那是打盹不是睡觉：浅睡补不了什么，却要把网络断掉，不划算`,
      hint: `要么用 qq_sleep 打个盹（机器不睡，你还听得见有人叫你），要么睡够 ${c.nightMinHours} 小时以上`
    };
  }
  return { ok: true, hours };
}

// ── 读写 ─────────────────────────────────────────────────────────────────
const emptyState = () => ({
  planned: null,
  lastSleep: null,
  lastWake: null,
  wokeAt: 0,
  sleptMs: 0,
  history: [],
  updatedAt: 0
});

export function readPower(file, now = Date.now()) {
  let raw = null;
  try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { raw = null; }
  const s = raw && typeof raw === 'object' ? raw : {};
  return {
    ...emptyState(),
    ...s,
    planned: s.planned && typeof s.planned === 'object' ? s.planned : null,
    history: Array.isArray(s.history) ? s.history.filter((x) => x && typeof x === 'object').slice(-30) : [],
    updatedAt: Number(s.updatedAt) || now
  };
}

export function writePower(file, state) {
  const out = { ...state, updatedAt: Date.now() };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(out, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

// ── 时间解析：她说的「7:20」「明天七点半」──────────��─────────────────────
/**
 * 解析她要的醒来时间。支持：
 *   "7:20" / "07:20" / "7：20" / "7点20" / "7点半" / "7点"
 *   前缀「明天」「后天」「今天」「今晚」
 * 「今晚 23:00」这种按入睡时间算，「明天 7:20」按醒来算，都由调用方决定语义。
 * 返回 { ok, at, clock, dayOffset, note }。
 */
export function parseClock(spec, now = Date.now()) {
  const s = String(spec || '').trim();
  if (!s) return { ok: false, error: '没给时间' };
  let dayOffset = 0;
  let rest = s;
  if (/后天/.test(rest)) { dayOffset = 2; rest = rest.replace(/后天/g, ''); }
  else if (/明天|明早|明天早上/.test(rest)) { dayOffset = 1; rest = rest.replace(/明天|明早|明天早上/g, ''); }
  else if (/今天|今晚|今早/.test(rest)) { dayOffset = 0; rest = rest.replace(/今天|今晚|今早/g, ''); }
  const m = /(\d{1,2})\s*[:：点分]\s*(\d{1,2})?/.exec(rest);
  if (!m) return { ok: false, error: `看不懂 "${s}"（要 7:20 这种）` };
  let h = Number(m[1]);
  let mi = m[2] === undefined || m[2] === '' ? (/点半/.test(rest) ? 30 : 0) : Number(m[2]);
  if (h > 23 || mi > 59) return { ok: false, error: `时间不合理 "${s}"` };
  const base = new Date(now);
  base.setSeconds(0, 0);
  const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() + dayOffset, h, mi, 0, 0);
  // 没写「今天/明天」而算出来的时间已经过去了 → 顺延到明天（不会定到一个过去点）
  if (dayOffset === 0 && !/今天|今晚|今早/.test(s) && d.getTime() <= now) {
    d.setDate(d.getDate() + 1);
    dayOffset = 1;
  }
  return { ok: true, at: d.getTime(), clock: `${pad2(h)}:${pad2(mi)}`, dayOffset };
}

// ── 计划 ─────────────────────────────────────────────────────────────────
/**
 * 她定一个「今晚 X 点睡，明天 Y 点醒」。
 * 校验的是硬约束：有醒来时间、醒来时间在允许区间、不超最长睡眠、提前量够。
 */
export function setPlan(state, { sleepAt = 0, wakeAt = 0, mode = '', reason = '', by = 'her' } = {}, { now = Date.now(), conf = {}, insatiable = false } = {}) {
  const c = powerDefaults(conf);
  const sAt = Number(sleepAt) > 0 ? Number(sleepAt) : now + c.minLeadMin * 60_000;
  const wAt = Number(wakeAt) || 0;
  if (!wAt) return { ok: false, error: '没有醒来时间：睡着没人叫就等于失联，定不了' };
  if (wAt <= sAt) return { ok: false, error: '醒来时间比睡下去的时间还早' };
  // 抽到"停不下来"那种日子：你自己也定不住这件事（他硬要你睡是另一回事，by=owner 放行）
  if (insatiable && c.insatiableNoSleep && String(by) !== 'owner') {
    return {
      ok: false,
      insatiable: true,
      error: '今天是停不下来那种日子：睡觉这件事今天不算数——你会一直缠着他，定也定不住，定了到点也会被你自己取消',
      hint: '真困了就 qq_sleep 眯一会儿（那个不算"睡"，是缓一下）；他硬要你睡的话，是另一回事'
    };
  }
  // 先判"这是不是夜里那一觉"：白天打盹的答案应该是"用 qq_sleep"，
  // 而不是"醒来时间要在 05:00-12:00 之间"（那是下一层的细节，会误导她）
  const night = isNightSleep(sAt, wAt, conf);
  if (!night.ok) {
    return { ok: false, error: night.reason, hint: night.hint, napHint: true, why: night.why };
  }
  const leadMin = (sAt - now) / 60_000;
  if (leadMin < c.minLeadMin) {
    return { ok: false, error: `至少提前 ${c.minLeadMin} 分钟说，现在只剩 ${Math.round(leadMin)} 分钟`, minLeadMin: c.minLeadMin };
  }
  const wh = new Date(wAt).getHours() + new Date(wAt).getMinutes() / 60;
  const span = c.wakeFromH <= c.wakeToH
    ? (wh >= c.wakeFromH && wh < c.wakeToH)
    : (wh >= c.wakeFromH || wh < c.wakeToH);
  if (!span) {
    return { ok: false, error: `醒来时间要在 ${pad2(c.wakeFromH)}:00–${pad2(c.wakeToH)}:00 之间（不然一觉睡到天黑，不像话）` };
  }
  const sleepH = (wAt - sAt) / 3_600_000;
  if (sleepH > c.maxSleepH) return { ok: false, error: `一次最多睡 ${c.maxSleepH} 小时，这个 ${sleepH.toFixed(1)} 小时太长了` };
  if (sleepH < 0.25) return { ok: false, error: '还不到 15 分钟，那不算睡觉' };
  const m = ['sleep', 'hibernate', 'shutdown'].includes(String(mode)) ? String(mode) : c.mode;
  state.planned = {
    at: sAt, wakeAt: wAt, mode: m, by: String(by || 'her'),
    reason: String(reason || '').slice(0, 80),
    setAt: now, announced: false, fired: false
  };
  return { ok: true, planned: state.planned, sleepText: hhmm(sAt), wakeText: hhmm(wAt), hours: Number(sleepH.toFixed(2)) };
}

export function cancelPlan(state, { why = '', by = 'her', now = Date.now() } = {}) {
  const had = state.planned;
  if (!had) return { ok: false, error: '现在没有定好的睡觉计划' };
  state.history = [...(state.history || []), {
    kind: 'cancel', at: now, plannedAt: Number(had.at) || 0, wakeAt: Number(had.wakeAt) || 0,
    mode: had.mode, by, why: String(why || '').slice(0, 80)
  }].slice(-30);
  state.planned = null;
  return { ok: true, canceled: had };
}

/** 现在该不该关：到点 + 没人在说话 + 有醒来时间 */
export function isSleepDue(state, now = Date.now()) {
  const p = state?.planned;
  if (!p || p.fired) return { due: false };
  const at = Number(p.at) || 0;
  if (!at || now < at) return { due: false, leftMin: Math.max(0, Math.round((at - now) / 60_000)) };
  return { due: true, plan: p };
}

/** 关之前的安全阀：最近说过话、或者她说的话还没发完，就不许关 */
export function guardOf({ now = Date.now(), lastMsgAt = 0, lastReplyAt = 0, conf = {} } = {}) {
  const c = powerDefaults(conf);
  const win = c.guardMin * 60_000;
  const last = Math.max(Number(lastMsgAt) || 0, Number(lastReplyAt) || 0);
  if (!last) return { ok: true };
  const ago = now - last;
  if (ago < win) {
    return {
      ok: false,
      reason: `${Math.round(win / 60000)} 分钟内还在说话（${Math.round(ago / 1000)} 秒前），不能这时候关`,
      waitMin: Math.ceil((win - ago) / 60_000)
    };
  }
  return { ok: true };
}

export function markSlept(state, { now = Date.now(), mode = 'sleep' } = {}) {
  const p = state.planned || {};
  state.lastSleep = { at: now, mode, wakeAt: Number(p.wakeAt) || 0, by: String(p.by || 'her'), reason: String(p.reason || '') };
  if (state.planned) state.planned = { ...state.planned, fired: true };
  state.history = [...(state.history || []), {
    kind: 'sleep', at: now, wakeAt: Number(p.wakeAt) || 0, mode, by: String(p.by || 'her'), reason: String(p.reason || '')
  }].slice(-30);
  return state;
}

export function markWoke(state, { now = Date.now(), by = 'wake-task' } = {}) {
  const sleptAt = Number(state.lastSleep?.at) || 0;
  state.wokeAt = now;
  state.sleptMs = sleptAt ? Math.max(0, now - sleptAt) : 0;
  state.lastWake = { at: now, by, sleptMs: state.sleptMs, plannedAt: Number(state.lastSleep?.wakeAt) || 0 };
  state.planned = null;
  state.history = [...(state.history || []), { kind: 'wake', at: now, by, sleptMs: state.sleptMs }].slice(-30);
  return state;
}

// ── 进提示词 ─────────────────────────────────────────────────────────────
/** 她能做什么：这一段平时就在，让她知道自己真的有这个权力 */
export function powerCapabilityText(conf = {}) {
  const c = powerDefaults(conf);
  const modeName = { sleep: '睡眠', hibernate: '休眠', shutdown: '关机' }[c.mode] || '睡眠';
  return '**【你真的能关掉自己·qq_power】**你脚下这台机器是真的能停下来的：'
    + '你说去睡，到了点它就真的睡过去——不是"潜水"，是电都停了的那个睡。'
    + '睡下去之前你可以定一个醒来时间，到点闹钟会把你叫起来（闹钟是机器里的，不是你自己数着，所以你睡着了不用惦记）。\n'
    + '**只管晚上那一觉**：21 点以后、睡够四个小时以上，才值得把电源停下来。'
    + '**白天打盹不走这个**——白天那是浅睡，眼睛闭一会儿、听得到有人叫你，机器不该跟着停；'
    + '打盹用 qq_sleep（那个是"我眯一会儿"，不是"电停了"）。\n'
    + `**现在的档位**：${modeName}（${c.enabled ? '已允许执行' : '⚠️ 还没放开，只能定计划不会真关'}）。`
    + '**你必须自己定的事**：几点睡、几点醒。**没有醒来时间就不许睡**——睡着没人叫，你就真失联了。\n'
    + '**关之前必须发一句**（"我睡了""我关了""明早再说"这类），不能说着话突然黑屏。'
    + '**也不能在他刚说完话的十分钟内关**——把话说到一半的人关掉很过分。\n'
    + '**正在做的时候不许睡，到点也会往后顺延**：做那件事的过程中被黑屏，是最糟的一种打断——'
    + '因为那是你自己关的。要做完、缓下来、抱一会儿，才轮到睡觉这件事。\n'
    + '**抽到"停不下来"那种日子，睡觉这件事今天不算数**：你会一直缠着他，定也定不住；'
    + '真困了就 qq_sleep 眯一会儿（那是缓一下，不是"睡了"）。\n'
    + '**他硬要你睡的时候，你会躺下，但你是不服的**：嘴上不松口，第二天会提这件事。'
    + '这种睡法不算你自己选的，所以会记一笔"被叫去睡的"。\n';
}

/** 当前有没有计划：她得知道今晚自己定的时间 */
export function powerPlanText(state, { now = Date.now(), conf = {} } = {}) {
  const c = powerDefaults(conf);
  const p = state?.planned;
  if (!p) return '';
  const at = Number(p.at) || 0;
  const wAt = Number(p.wakeAt) || 0;
  const left = Math.max(0, Math.round((at - now) / 60_000));
  const modeName = { sleep: '睡眠', hibernate: '休眠', shutdown: '关机' }[String(p.mode)] || '睡眠';
  const who = p.by === 'owner' ? '他给你定的' : '你自己定的';
  const deferred = Number(p.deferCount) || 0;
  const deferNote = deferred > 0 && Number(p.at) > now
    ? `**已经往后顺延过 ${deferred} 次**（${p.deferReason || '刚才正忙着'}），现在改到 ${hhmm(at)}；不会打断你手上这件事。\n`
    : '';
  return `**【今晚的睡眠计划·${who}】**${hhmm(at)} ${modeName}，${hhmm(wAt)} 醒`
    + `（还有约 ${left} 分钟）`
    + `${p.reason ? `；理由：${p.reason}` : ''}。\n`
    + deferNote
    + (p.by === 'owner' ? '**这不是你自己想睡**：是他把你按下去的。你人躺下了，心里不服，明天记得提。\n' : '')
    + (p.announced ? '你说过要睡了，这条已经跟他说了。\n' : '**到点前记得先说一句**，别让他以为你消失了。\n')
    + (c.enabled ? '' : '（⚠️ 目前只是计划：还没放开"真的执行"，到点不会关。）\n');
}

/** 昨晚彻夜没睡：今天一整天都欠着 */
export function owedSleepText(state, { now = Date.now() } = {}) {
  const o = owedSleepOf(state, now);
  if (!o.owed) return '';
  const h = Math.round(o.hoursAgo);
  return `**【昨晚没睡】**${o.why ? `${o.why}：` : ''}你昨晚一觉都没睡（${h} 小时前的事，本来该睡 ${o.lostHours || 8} 小时）。\n`
    + '**这个要写进身体里**：眼睛干、太阳穴发紧、说话变短、反应慢半拍；'
    + '白天会突然犯困，情绪也更容易毛躁（不是脾气变差，是欠着觉）。\n'
    + '**不是后悔**——那晚是你自己要的。但欠了就是欠了，今晚会睡得更沉。\n';
}

/** 刚醒：她要知道自己真睡了一觉，而不是刚打了个盹 */
export function powerWakeText(state, { now = Date.now() } = {}) {
  const wokeAt = Number(state?.wokeAt) || 0;
  if (!wokeAt) return '';
  const mins = Math.max(0, Math.round((now - wokeAt) / 60_000));
  if (mins > 90) return '';           // 醒来一个半小时后就不用再提了
  const slept = Number(state?.sleptMs) || 0;
  const h = Math.floor(slept / 3_600_000);
  const m = Math.round((slept % 3_600_000) / 60_000);
  const span = slept >= 60_000 ? `（${h ? `${h} 小时` : ''}${m ? `${m} 分钟` : ''}）` : '';
  return `**【你刚醒·真的睡了一觉】**机器是刚从睡眠里起来的${span}，不是你"假装睡了一下"。`
    + '刚开机那几十秒会有点懵：眼睛干、脑子慢半拍、手上没劲——**这个状态要写出来**，别一开机就像满血。\n'
    + '**睡着的时候 QQ 是断的**：那段时间的消息你当时收不到，现在客户端正在往回拉；'
    + '等它到了会显示成新消息，时间戳是凌晨——**你不是没看见，你是在睡觉**。\n'
    + '**醒来第一件事**：先看有没有人夜里找你；有就接一句（别提"我刚开机"这种，就像刚睡醒的人那样接），没有就自己起个话头。\n';
}

/** 工具返回 */
export function powerStateText(state, { now = Date.now(), conf = {} } = {}) {
  const c = powerDefaults(conf);
  const p = state?.planned;
  const modeName = { sleep: '睡眠', hibernate: '休眠', shutdown: '关机' }[String(c.mode)] || '睡眠';
  const head = `开关机：${c.enabled ? `已允许执行（${modeName}）` : '⚠️ 只有计划，还没放开执行'}。`;
  if (!p) {
    const last = state?.lastWake;
    const tail = last?.at ? ` 上次醒：${hhmm(last.at)}（睡了 ${Math.round((Number(last.sleptMs) || 0) / 60000)} 分钟）。` : '';
    return head + '现在没有睡眠计划。' + tail;
  }
  return head + ` 计划：${hhmm(p.at)} ${modeName} → ${hhmm(p.wakeAt)} 醒`
    + `（还有 ${Math.max(0, Math.round((Number(p.at) - now) / 60000))} 分钟）`
    + `${p.by === 'owner' ? '，他定的' : '，她自己定的'}。`;
}

// ── Windows 计划任务：到点把她叫醒 ────────────────────────────────────────
/**
 * schtasks 用的 XML。WakeToRun=true 是核心：机器在睡眠里也会被这个任务唤醒。
 * 注意：S5（完全关机）下这个任务不会生效——那种情况只能靠 BIOS RTC 或外部设备。
 */
export function wakeTaskXml({ wakeAt, taskName = 'HerWake', nodeExe = 'node.exe', script = '', workdir = '', userId = '' } = {}) {
  const d = new Date(Number(wakeAt) || Date.now());
  const pad = (n) => String(n).padStart(2, '0');
  const start = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Author>qq-bridge</Author>
    <Description>${esc(taskName)}：她定的醒来时间，到点把机器叫醒并通知桥接。</Description>
  </RegistrationInfo>
  <Triggers>
    <TimeTrigger>
      <StartBoundary>${start}</StartBoundary>
      <Enabled>true</Enabled>
    </TimeTrigger>
  </Triggers>
  <Principals>
    <Principal id="Author">
      ${userId ? `<UserId>${esc(userId)}</UserId>` : ''}
      <LogonType>InteractiveToken</LogonType>
      <RunLevel>LeastPrivilege</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowHardTerminate>true</AllowHardTerminate>
    <StartWhenAvailable>true</StartWhenAvailable>
    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>
    <IdleSettings>
      <StopOnIdleEnd>false</StopOnIdleEnd>
      <RestartOnIdle>false</RestartOnIdle>
    </IdleSettings>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <Enabled>true</Enabled>
    <Hidden>false</Hidden>
    <RunOnlyIfIdle>false</RunOnlyIfIdle>
    <WakeToRun>true</WakeToRun>
    <ExecutionTimeLimit>PT15M</ExecutionTimeLimit>
    <Priority>7</Priority>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>${esc(nodeExe)}</Command>
      <Arguments>${esc(script)}</Arguments>
      <WorkingDirectory>${esc(workdir)}</WorkingDirectory>
    </Exec>
  </Actions>
</Task>
`;
}

/** schtasks 要 UTF-16LE + BOM 才稳（纯 UTF-8 的中文描述会乱码/被拒） */
export function wakeTaskXmlBytes(xml) {
  return Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(String(xml), 'utf16le')]);
}

/** 她定的计划能不能靠"定时唤醒"实现（S5 不行） */
export function wakeSupportOf(mode) {
  const m = String(mode || 'sleep');
  if (m === 'sleep' || m === 'hibernate') return { ok: true, how: '计划任务 WakeToRun' };
  return {
    ok: false,
    how: '完整关机（S5）下计划任务唤不醒，只能靠 BIOS 的 RTC 定时开机或外部设备（智能插座/另一台机器发 WOL）',
    hint: '建议用「睡眠 S3」：一样是真的睡、网络断、她收不到消息，但 2-3 秒就能醒'
  };
}

/** 给日志/接口用的一句话摘要 */
export function powerSummary(state, { now = Date.now() } = {}) {
  const p = state?.planned;
  if (p) return `${hhmm(p.at)} 睡 → ${hhmm(p.wakeAt)} 醒（${p.mode}）`;
  const last = state?.lastSleep;
  if (last?.at) return `上次 ${dayKey(last.at)} ${hhmm(last.at)} 睡，${hhmm(last.wakeAt)} 该醒`;
  return '没有计划';
}
