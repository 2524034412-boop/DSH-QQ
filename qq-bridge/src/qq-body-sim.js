/**
 * 她自己的身体模拟（初版）
 *
 * 目的：让"她有身体"这件事不再是散落在各个模块里的数字，而是**一套会自己变化的活体状态**。
 *   累了会心跳快一点、屋里冷她体温会掉、饿了会没力气、渴了嗓子干、被撩了会热、
 *   经期那几天体温略高——这些都是**她自己**的，和你的数据无关。
 *
 * 设计取舍（初版）：
 *   · 字段少而直观：体温 / 心率 / 呼吸 / 累 / 酸 / 饿 / 渴 / 困 / 唤起 / 情绪张力
 *   · 每 5 分钟 tick 一次，按真实时间衰减和恢复（关机期间不开机就"跳过"，醒来按补算处理）
 *   · 事件接口：吃、喝、睡、醒、洗澡、运动、被撩、到高潮
 *   · 只做"能感觉到的"：不堆医疗指标，能写进对话的才有意义
 */
import fs from 'node:fs';
import path from 'node:path';
import { applyCycle, cycleTemperature } from './qq-cycle-body.js';
import { circadianOf } from './qq-rhythm-body.js';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, Number.isFinite(Number(v)) ? Number(v) : lo));
const round = (v, d = 2) => Number(Number(v).toFixed(d));

export function bodySimDefaults(conf) {
  const c = conf?.socialV2?.herBody ?? {};
  const n = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);
  return {
    // 静息基线
    hrRest: n(c.hrRest, 68),
    breathRest: n(c.breathRest, 14),
    tempRest: n(c.tempRest, 36.6),
    // 每小时变化速率
    hungerPerH: n(c.hungerPerH, 0.11),
    thirstPerH: n(c.thirstPerH, 0.16),
    fatiguePerWakeH: n(c.fatiguePerWakeH, 0.045),
    fatigueRecoverPerSleepH: n(c.fatigueRecoverPerSleepH, 0.16),
    // 记录点数（面板曲线）
    points: n(c.points, 240)
  };
}

const empty = () => ({
  at: 0,
  v: {
    tempC: 36.6, hr: 68, breath: 14,
    fatigue: 0.15, soreness: 0.08, hunger: 0.2, thirst: 0.2,
    sleepiness: 0.25, arousal: 0, tension: 0.2
  },
  lastEvent: null,
  points: [],
  updatedAt: 0
});

export function readBodySim(file, now = Date.now()) {
  let raw = null;
  try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { raw = null; }
  const s = raw && typeof raw === 'object' ? raw : {};
  const base = empty();
  const v = { ...base.v, ...(s.v && typeof s.v === 'object' ? s.v : {}) };
  for (const [key, fallback] of Object.entries(base.v)) {
    const value = v[key] == null || !Number.isFinite(Number(v[key])) ? fallback : Number(v[key]);
    v[key] = round(clamp(value, 0, ['tempC', 'hr', 'breath'].includes(key) ? 200 : 1), 4);
  }
  return {
    ...s,
    at: Number(s.at) || 0,
    v,
    lastEvent: s.lastEvent && typeof s.lastEvent === 'object' ? s.lastEvent : null,
    points: Array.isArray(s.points) ? s.points.filter((p) => p && Number(p.at)).slice(-400) : [],
    updatedAt: Number(s.updatedAt) || now
  };
}

export function writeBodySim(file, state) {
  const out = { ...state, updatedAt: Date.now() };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(out), 'utf8');
  fs.renameSync(tmp, file);
}

function roomReading(env, previous) {
  const hasSensor = env?.tempC != null && Number.isFinite(Number(env.tempC));
  // 这一轮没拿到新读数（传感器断流/桥接刚起来）：保留上一次真实读数，别伪造 22℃。
  // 以前这里会退回"默认 22℃ / 湿度 null"，面板上就变成「22℃ 0%」，看着像坏了。
  if (!hasSensor) {
    if (previous && Number.isFinite(Number(previous.tempC)) && previous.source !== 'default') {
      return { ...previous, stale: true };
    }
    return {
      tempC: 22, humidity: null, at: 0, source: 'default', feel: 'comfort', stale: true
    };
  }
  const tempC = Number(env.tempC);
  const at = Number(env.at) || 0;
  return {
    tempC: round(tempC, 1),
    humidity: env?.humidity != null && Number.isFinite(Number(env.humidity)) ? round(env.humidity, 0) : null,
    at,
    source: hasSensor ? String(env?.source || 'sensor') : 'default',
    stale: false,
    feel: tempC >= 28 ? 'hot' : tempC >= 25.5 ? 'warm' : tempC >= 19 ? 'comfort' : tempC >= 16 ? 'cool' : 'cold',
    prevTempC: hasSensor && previous?.source === 'sensor' && at > previous.at
      ? previous.tempC : hasSensor ? previous?.prevTempC : undefined
  };
}

/**
 * 时间演化。
 * @param dtMin   过去多少分钟
 * @param env     { tempC, humidity } 室内温度（没有就按 22℃）
 * @param asleep  是否在睡觉
 */
export function stepBody(state, { now = Date.now(), dtMin = 5, env = null, asleep = false,
  depth = 'deep', cycle = null, circadian = null, debt = null, conf = {} } = {}) {
  const c = bodySimDefaults(conf);
  const v = { ...state.v };
  const rawMin = Math.max(0, Number(dtMin) || 0);
  // ── "没观测到" ≠ "一直醒着" ──
  // 桥接关机/断档时，gap 可能是几小时甚至几天；按全程醒着累加会把疲劳直接顶满，
  // 而且**永远不会恢复**（只有 asleep 才恢复）。这里做两件事：
  //   ① 单次最多按 90 分钟累加（超出部分视为未观测）
  //   ② 间隔超过 4 小时且不是在睡 → 把"未观测的那段"按睡过处理（保守 30% 恢复）
  const EFFECTIVE_MAX_MIN = 90;
  const UNOBSERVED_FROM_MIN = 240;
  const observedMin = asleep ? rawMin : Math.min(rawMin, EFFECTIVE_MAX_MIN);   // 睡觉按完整时长，醒着才设上限
  const unobservedMin = Math.max(0, rawMin - observedMin);
  const impliedSleep = !asleep && rawMin >= UNOBSERVED_FROM_MIN;
  const h = observedMin / 60;
  const hUnobserved = unobservedMin / 60;
  if (rawMin <= 0) return state;

  state.room = roomReading(env, state.room);
  const room = state.room.tempC;

  // 饿/渴：醒着才涨，睡着几乎不涨
  const awakeK = asleep ? 0.15 : 1;
  v.hunger = clamp(v.hunger + c.hungerPerH * h * awakeK, 0, 1);
  v.thirst = clamp(v.thirst + c.thirstPerH * h * awakeK, 0, 1);

  // 累/酸：醒着涨，睡着恢复；饿到一定程度累得更快
  if (asleep) {
    const recover = (depth === 'light' ? 0.625 : 1) * (debt?.recoverMul ?? 1);
    v.fatigue = Math.max(Math.min(v.fatigue, debt?.fatigueFloor ?? 0),
      clamp(v.fatigue - c.fatigueRecoverPerSleepH * h * recover, 0, 1));
    v.sleepiness = clamp(v.sleepiness - 0.2 * h * recover, 0, 1);
  } else {
    const starve = v.hunger > 0.7 ? 1.4 : 1;
    v.fatigue = clamp(v.fatigue + c.fatiguePerWakeH * h * starve, 0, 1);
    v.sleepiness = clamp(v.sleepiness + (0.028 + 0.022 * (circadian?.pressure ?? 0.4)) * h, 0, 1);
    // 未观测的那段：按"大概睡过"保守恢复，别让断档把人活活累死
    if (impliedSleep && hUnobserved > 0) {
      const partial = 0.3 * Math.min(hUnobserved, 12);   // 最多按 12 小时算
      v.fatigue = clamp(v.fatigue - c.fatigueRecoverPerSleepH * partial, 0, 1);
      v.sleepiness = clamp(v.sleepiness - 0.2 * partial, 0, 1);
      v.hunger = clamp(v.hunger - 0.05 * Math.min(hUnobserved, 12), 0, 1);
      v.thirst = clamp(v.thirst - 0.06 * Math.min(hUnobserved, 12), 0, 1);
    }
  }
  v.soreness = clamp(v.soreness - (asleep ? 0.06 : 0.015) * h, 0, 1);

  // 体温：向房间温度靠（慢），累/饿/唤起会略微升高
  const drift = clamp((room - 22) * 0.025, -0.35, 0.35);
  const up = v.fatigue * 0.08 + v.hunger * 0.05 + v.arousal * 0.22;
  const tempBase = cycle ? cycleTemperature(cycle, c.tempRest) : c.tempRest;
  const tempTarget = tempBase + (circadian?.tempOffset ?? 0) + drift + up;
  v.tempC = round(clamp(v.tempC + (tempTarget - v.tempC) * (1 - Math.exp(-1.2 * h)), 35.8, 38.2), 4);

  // 屋里太热/太冷：心跳快一点、更犯困、更难受
  const feel = state.room?.feel || 'comfort';
  if (feel === 'hot') { v.hr = round(clamp(v.hr + 1.5 * h, 52, 150), 1); v.sleepiness = clamp(v.sleepiness + 0.03 * h, 0, 1); v.tension = clamp(v.tension + 0.02 * h, 0, 1); }
  else if (feel === 'cold') { v.soreness = clamp(v.soreness + 0.04 * h, 0, 1); v.tension = clamp(v.tension + 0.02 * h, 0, 1); }

  // 心率/呼吸：向基线回落，但被累/饿/唤起/情绪抬着
  const hrTarget = c.hrRest
    + v.fatigue * 14 + v.hunger * 10 + v.thirst * 6
    + v.arousal * 38 + v.tension * 10 + (asleep ? -6 : 0);
  v.hr = round(clamp(v.hr + (hrTarget - v.hr) * Math.min(1, 0.6 * h), 52, 150), 1);
  const brTarget = c.breathRest + v.fatigue * 2 + v.arousal * 8 + (asleep ? -2 : 0);
  v.breath = round(clamp(v.breath + (brTarget - v.breath) * Math.min(1, 0.6 * h), 9, 40), 1);

  // 唤起：醒来后自然回落
  if (!asleep) v.arousal = clamp(v.arousal - 0.08 * h, 0, 1);
  else v.arousal = clamp(v.arousal - 0.3 * h, 0, 1);
  // 情绪张力：慢慢归零
  v.tension = clamp(v.tension - 0.06 * h, 0, 1);

  state.v = v;
  state.at = now;
  if (cycle) applyCycle(state, cycle, { now, tempRest: c.tempRest });
  return state;
}

/** Advance in bounded steps and split at the actual start/end of recorded sleep. */
export function advanceBody(state, { now, intervals = [], cycleAt, debt, env, conf }) {
  const minute = 60_000;
  let cursor = Math.max(Number(state.at) || now - minute, now - 24 * 60 * minute);
  const previousRoom = state.room;
  const sampleAt = (time) => [env, previousRoom].find(item => item?.source === 'sensor' &&
    time >= item.at && time - item.at <= 30 * minute);
  let index = 0;
  while (cursor < now) {
    while (intervals[index]?.to <= cursor) index += 1;
    const sleep = intervals[index];
    const asleep = Boolean(sleep && sleep.from <= cursor);
    const transition = asleep ? sleep.to : (sleep?.from ?? now);
    const end = Math.min(now, cursor + 5 * minute, transition);
    const mid = cursor + (end - cursor) / 2;
    const clock = new Date(mid + 8 * 3600e3);   // 北京时间的钟点（机器可能是东京）
    stepBody(state, {
      now: end, dtMin: (end - cursor) / minute, env: sampleAt(end), asleep, depth: sleep?.depth,
      conf, debt, cycle: cycleAt(end),
      circadian: circadianOf({ hour: clock.getUTCHours(), minute: clock.getUTCMinutes() })
    });
    cursor = end;
  }
  state.room ??= roomReading(sampleAt(now), null);
  const cycle = cycleAt(now);
  if (state.cycle?.start !== cycle.cycleStart || state.cycle.day !== cycle.day || state.cycle.severity !== cycle.severity) {
    applyCycle(state, cycle, { now, tempRest: bodySimDefaults(conf).tempRest });
  }
  return state;
}

/** 事件：吃、喝、睡、醒、洗澡、动、被撩、到 */
export function bodyEvent(state, type, { now = Date.now(), amount = 1 } = {}) {
  const v = { ...state.v };
  const a = clamp(amount, 0, 2);
  switch (String(type)) {
    case 'eat': v.hunger = clamp(v.hunger - 0.55 * a, 0, 1); v.tension = clamp(v.tension - 0.05, 0, 1); break;
    case 'drink': v.thirst = clamp(v.thirst - 0.6 * a, 0, 1); break;
    case 'coffee': v.sleepiness = clamp(v.sleepiness - 0.25 * a, 0, 1); v.hr = round(clamp(v.hr + 6 * a, 52, 150), 1); v.thirst = clamp(v.thirst + 0.1 * a, 0, 1); break;
    case 'shower': v.soreness = clamp(v.soreness - 0.25 * a, 0, 1); v.fatigue = clamp(v.fatigue - 0.06 * a, 0, 1); v.tempC = round(clamp(v.tempC + 0.15 * a, 35.8, 38.2), 2); break;
    case 'exercise': v.fatigue = clamp(v.fatigue + 0.18 * a, 0, 1); v.soreness = clamp(v.soreness + 0.2 * a, 0, 1); v.hr = round(clamp(v.hr + 30 * a, 52, 170), 1); v.thirst = clamp(v.thirst + 0.12 * a, 0, 1); break;
    case 'aroused': v.arousal = clamp(v.arousal + 0.25 * a, 0, 1); v.hr = round(clamp(v.hr + 10 * a, 52, 150), 1); break;
    case 'climax': v.arousal = clamp(v.arousal - 0.5 * a, 0, 1); v.fatigue = clamp(v.fatigue + 0.12 * a, 0, 1); v.hr = round(clamp(v.hr + 16, 52, 170), 1); break;
    case 'sleep': case 'wake': v.sleepiness = type === 'sleep' ? clamp(v.sleepiness + 0.2, 0, 1) : clamp(v.sleepiness - 0.25, 0, 1); break;
    case 'upset': v.tension = clamp(v.tension + 0.3 * a, 0, 1); v.hr = round(clamp(v.hr + 5, 52, 150), 1); break;
    case 'happy': v.tension = clamp(v.tension - 0.15 * a, 0, 1); break;
    default: break;
  }
  state.v = v;
  state.at = now;
  state.lastEvent = { type: String(type), at: now, amount: a };
  return state;
}

const DAILY_ACTIVITIES = new Map([
  ['eat', { label: '吃了点东西', cooldownMin: 30 }],
  ['drink', { label: '喝了水', cooldownMin: 5 }],
  ['coffee', { label: '喝了咖啡', cooldownMin: 45 }],
  ['shower', { label: '洗了澡', cooldownMin: 30 }],
  ['exercise', { label: '运动了一会儿', cooldownMin: 20 }]
]);

export function recordBodyActivity(state, activity, now = Date.now()) {
  const item = DAILY_ACTIVITIES.get(activity);
  if (!item) return { error: '未知的日常活动', status: 400 };
  const prior = Number(state.activityAt?.[activity]) || 0;
  const retryMs = prior ? prior + item.cooldownMin * 60_000 - now : 0;
  if (retryMs > 0) return { error: '刚记录过这项活动', status: 409, retryMs };
  const updated = { ...state, activityAt: { ...state.activityAt, [activity]: now } };
  bodyEvent(updated, activity, { now });
  return { state: updated, label: item.label };
}

export function dailyBodyText(state, { privateChat = false, activityAvailable = false, now = Date.now() } = {}) {
  const v = state?.v;
  if (!v) return '';
  const cues = [
    [Math.max(v.fatigue, v.sleepiness), 0.68, '有点累或困，想歇一会儿'],
    [v.thirst, 0.65, '嗓子有点干，想喝点水'],
    [v.hunger, 0.68, '有点饿，想找点吃的'],
    [privateChat ? Number(v.cramp) || 0 : 0, 0.50, '小腹有点不舒服，想坐着缓一会儿']
  ];
  const strongest = cues.filter(([value, threshold]) => value >= threshold).sort((a, b) => b[0] - a[0])[0];
  const last = DAILY_ACTIVITIES.get(state.lastEvent?.type);
  const recent = privateChat && last && now - state.lastEvent.at >= 0 && now - state.lastEvent.at < 60 * 60_000 ? last.label : '';
  const room = state.room?.source === 'sensor' && now - state.room.at <= 30 * 60_000
    ? { cold: '屋里冷，手脚有点凉', hot: '屋里有点闷热' }[state.room.feel] : '';
  if (!strongest && !recent && !room) return '';
  return '【这会儿的身体感受】' + [strongest?.[2] || room, recent ? '最近' + recent : ''].filter(Boolean).join('，')
    + '。接着聊眼前的事，有关时可以随口提一句。'
    + (activityAvailable && strongest ? '确实要完成喝水、吃东西等动作时用 qq_body_activity 记录，想做或打算做可以先等等。' : '')
    + '\n';
}

/** 记一个曲线点（面板用），只留最近 N 个 */
export function pushPoint(state, { now = Date.now(), points = 240 } = {}) {
  const v = state.v;
  const history = state.points || [];
  const previous = history.at(-1)?.at === now ? history.slice(0, -1) : history;
  state.points = [...previous, {
    at: now, hr: v.hr, tempC: v.tempC,
    fatigue: round(v.fatigue, 2), hunger: round(v.hunger, 2),
    thirst: round(v.thirst, 2), sleepiness: round(v.sleepiness, 2),
    arousal: round(v.arousal, 2)
  }].slice(-points);
  return state;
}

/** 进提示词：**她自己的**身体感觉（不是他的数据） */
export function herBodyText(state, { now = Date.now() } = {}) {
  if (!state?.v) return '';
  const v = state.v;
  const bits = [];
  if (v.fatigue >= 0.7) bits.push('身上很乏，动作会慢半拍');
  else if (v.fatigue >= 0.45) bits.push('有点累');
  if (v.soreness >= 0.6) bits.push('腰腿是酸的');
  else if (v.soreness >= 0.35) bits.push('身上还留着酸');
  if (v.hunger >= 0.7) bits.push('饿了，胃里空空的');
  else if (v.hunger >= 0.45) bits.push('有点饿');
  if (v.thirst >= 0.7) bits.push('嗓子干，想喝水');
  if (v.sleepiness >= 0.7) bits.push('困得厉害，眼睛发涩');
  if (v.arousal >= 0.6) bits.push('身上热、心跳快，坐着也不安分');
  else if (v.arousal >= 0.3) bits.push('有点燥');
  if (v.tension >= 0.6) bits.push('心里绷着，说话会冲');
  if (v.tempC >= 37.3) bits.push('身上发烫，脸也热');
  if (v.hr >= 100) bits.push('心跳快得自己能听见');
  const room = state.room;
  if (room && room.source !== 'default') {
    if (room.feel === 'cold') bits.push('屋里冷，手脚是凉的，想缩着');
    else if (room.feel === 'cool') bits.push('屋里有点凉');
    else if (room.feel === 'hot') bits.push('屋里闷热，身上黏，坐不住');
    else if (room.feel === 'warm') bits.push('屋里有点热');
  }
  if (!bits.length) return '';
  return '**【你自己现在什么感觉】**' + bits.join('；') + '（心率 ' + v.hr + '、体温 ' + v.tempC + '℃）'
    + '——**这是你的身体，不是他手机上的数据**。该累就累、该饿就饿，别硬撑成没事人；'
    + '想让他知道你难受，就用身体说，不用报数字。\n';
}

/** 面板用的一行 */
export function herBodyBrief(state) {
  if (!state?.v) return '';
  const v = state.v;
  return `心率 ${v.hr} · 体温 ${round(v.tempC, 2)}℃ · 累 ${Math.round(v.fatigue * 100)}% · 饿 ${Math.round(v.hunger * 100)}% · 渴 ${Math.round(v.thirst * 100)}%`;
}
