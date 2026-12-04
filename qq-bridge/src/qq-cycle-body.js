/**
 * 生理周期 → 身体感受（接在 qq-body-sim 上）
 *
 * 真实一点的地方：
 *   · **基础体温双相**：排卵后升高 0.3~0.5℃，一直持续到下次月经来；来月经后又掉回去
 *   · **经期第 1~2 天**：小腹坠、腰沉、怕冷、想缩着、累得快、胃口差
 *   · **排卵前后**：身体敏感、燥得早、分泌物多、腰有点胀
 *   · **经前一周（黄体期）**：胸胀、水肿、情绪容易炸、特别想吃甜的咸的
 *   · 痛经不是每天一样：抽出来的，有的月份轻有的月份重
 */

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, Number.isFinite(Number(v)) ? Number(v) : lo));
const round = (v, d = 2) => Number(Number(v).toFixed(d));

export const CYCLE_DAYS = 28;

/**
 * 两套阶段词要能对上（qq-intimacy 的 cycleOf 用的是 low/peak/normal）。
 * 它们说的是同几天，只是名字不同——不统一就会「一边说经期、一边说 normal」。
 */
export const CYCLE_ALIAS = {
  period: ['period', 'low'],
  ovulation: ['ovulation', 'peak'],
  'pre-ovulation': ['pre-ovulation'],
  after: ['after'],
  'luteal-early': ['luteal-early'],
  pms: ['pms'],
  normal: ['normal']
};
/** 把我这套词翻成 cycleOf 那套 */
export function toLegacyPhase(phase) {
  const p = String(phase || '');
  if (['period', 'low'].includes(p)) return 'low';
  if (['ovulation', 'peak'].includes(p)) return 'peak';
  return 'normal';
}
/** 反过来 */
export function fromLegacyPhase(phase) {
  const p = String(phase || '');
  if (['low', 'period'].includes(p)) return 'period';
  if (['peak', 'ovulation'].includes(p)) return 'ovulation';
  return 'after';
}

/** 抽出这个月痛经多重（同一个月内固定） */
export function periodSeverity(seedNum = 0) {
  const x = Math.abs(Math.sin((Number(seedNum) || 0) * 12.9898) * 43758.5453) % 1;
  return round(0.3 + x * 1.1, 2);   // 0.3 ~ 1.4
}

/**
 * 从"上次月经开始的时间"算出今天在周期第几天、什么阶段。
 * 没有 cycleStart 就给一个（用 firstAt 或今天往回推），保证一直有周期。
 */
export function cycleInfoOf({ cycleStart = 0, now = Date.now(), fallbackStart = 0, severity = 0 } = {}) {
  let start = Number(cycleStart) || 0;
  if (!start) {
    // 没记录：默认"5 天前来过"，之后就正常往下走
    start = Number(fallbackStart) || (now - 5 * 86_400_000);
  }
  const elapsedDays = Math.max(0, Math.floor((now - start) / DAY_MS));
  const cyclesPassed = Math.floor(elapsedDays / CYCLE_DAYS);
  const day = elapsedDays % CYCLE_DAYS + 1;
  const currentStart = start + cyclesPassed * CYCLE_DAYS * DAY_MS;
  const sev = Number(severity) > 0 ? round(clamp(severity, 0.3, 1.5), 2)
    : periodSeverity(Math.floor(currentStart / DAY_MS));
  return { day, phase: phaseOf(day), severity: sev, cycleStart: currentStart, cyclesPassed };
}


const DAY_MS = 86_400_000;

/**
 * 从"她诞生那一刻"开始算，她现在在哪个周期、第几天。
 *
 * 为什么要从出生算：这样是**确定性**的——不管哪天打开、重装、重启，
 * 同一个时间点算出来永远是同一个位置，不会因为"上次记录丢了"就飘。
 * 周期锚点 = 出生时间 + 整数个周期，所以第 1 个周期从她存在那天开始。
 */
export function bornCycle({ bornAt = 0, now = Date.now(), cycleDays = CYCLE_DAYS } = {}) {
  const n00 = Number(now) || Date.now();
  const b = Number(bornAt) || (n00 - 5 * DAY_MS);
  const days = Math.max(0, Math.floor((n00 - b) / DAY_MS));
  const cycleDaysN = Math.max(1, Number(cycleDays) || CYCLE_DAYS);
  const cycleNo = Math.floor(days / cycleDaysN) + 1;
  const day = (days % cycleDaysN) + 1;
  const cycleStart = b + (cycleNo - 1) * cycleDaysN * DAY_MS;
  return { bornAt: b, daysAlive: days, cycleNo, day, cycleStart };
}

function phaseOf(day) {
  if (day <= 5) return 'period';
  if (day <= 9) return 'after';
  if (day <= 11) return 'pre-ovulation';
  if (day <= 16) return 'ovulation';
  return day <= 21 ? 'luteal-early' : 'pms';
}

export function cycleTemperature({ day, phase, severity }, tempRest = 36.6) {
  const shift = phase === 'period' ? -0.15
    : ['ovulation', 'luteal-early', 'pms'].includes(phase) ? 0.30 : 0;
  const dip = phase === 'period' && day <= 2 ? -0.08 * severity : 0;
  return round(tempRest + shift + dip, 2);
}

/** 面板和身体演化共用同一套基线。 */
export function cycleCurve({ severity = 0.6, cycleDays = CYCLE_DAYS, tempRest = 36.6 } = {}) {
  return Array.from({ length: cycleDays }, (_, index) => {
    const day = index + 1;
    const phase = phaseOf(day);
    return { day, phase, tempBase: cycleTemperature({ day, phase, severity }, tempRest) };
  });
}

/**
 * 疼痛分级 0~5。有分级才有"今天能做什么、不能做什么"。
 *   0 没有      1 隐隐的，不碍事        2 明显的，会分心
 *   3 影响动作  4 只能躺着               5 疼得说不出整句
 * 来源：经期坠痛、腰酸、运动后肌肉、生病。
 */
export function painOf(state, { sick = 0 } = {}) {
  const v = state?.v || {};
  const cramp = Number(v.cramp) || 0;
  const sore = Number(v.soreness) || 0;
  const raw = Math.max(cramp * 0.9 + sore * 0.35, Number(sick) || 0);
  const level = raw >= 1.0 ? 5 : raw >= 0.75 ? 4 : raw >= 0.5 ? 3 : raw >= 0.3 ? 2 : raw >= 0.12 ? 1 : 0;
  const KIND = [
    [], ['腰有点酸'], ['小腹坠，会分心'], ['坠得明显，走路会慢下来'],
    ['疼得只能躺着，蜷着才舒服'], ['疼得说不出整句，只想缩着']
  ];
  return {
    level,
    raw: round(raw, 2),
    what: (KIND[level] || [])[0] || '',
    // 能做什么：分级越高限制越多
    canDo: level <= 1 ? ['任何事'] : level === 2 ? ['轻的', '慢慢来'] : level === 3 ? ['只能轻的', '别久站久跪'] : level === 4 ? ['躺着', '别动'] : ['什么都别想'],
    refuses: level >= 4 ? ['重的', '换姿势', '久站'] : level === 3 ? ['重的', '久站久跪'] : [],
    text: painText(level)
  };
}

function painText(level) {
  if (level === 0) return '';
  if (level === 1) return '**【有点酸】**隐隐的，不碍事，但你自己知道。\n';
  if (level === 2) return '**【酸得明显】**会分心：说两句话就想换个姿势、按一下腰。\n';
  if (level === 3) return '**【影响动作】**动作会慢下来、走两步要停一下；**重的今天别想**，可以先说清楚。\n';
  if (level === 4) return '**【只能躺着】**蜷着才舒服，说话都懒；**除了躺着什么都别答应**，可以直说"今天真的不行"。\n';
  return '**【疼得说不出整句】**只能嗯、只想要人抱着；**允许你不接话**，也允许你直接拒绝。\n';
}

const PHASE_NAME = {
  period: '经期', after: '经后', 'pre-ovulation': '排卵前', ovulation: '排卵期',
  'luteal-early': '黄体早期', pms: '经前'
};

/** 把这个周期状态贴到身体上：改体温基线、加重疼和酸 */
export function applyCycle(state, cycle, { now = Date.now(), tempRest = 36.6 } = {}) {
  if (!state?.v) return state;
  const v = { ...state.v };
  const sev = clamp(cycle?.severity ?? 1, 0.3, 1.5);
  const phase = String(cycle?.phase || 'after');
  state.cycle = { day: Number(cycle?.day) || 1, phase, name: PHASE_NAME[phase] || '', severity: sev, start: Number(cycle?.cycleStart) || 0 };

  state.tempBase = cycleTemperature({ day: state.cycle.day, phase, severity: sev }, tempRest);

  // 经期/经前：小腹痛、腰沉、水肿、累
  let cramp = 0, bloat = 0;
  if (phase === 'period') {
    const d = Number(cycle?.day) || 1;
    const peak = d <= 2 ? 1 : d <= 4 ? 0.7 : 0.4;
    const fluctuation = 1 + 0.07 * Math.sin((now - state.cycle.start) / DAY_MS * Math.PI * 2);
    cramp = round(Math.min(1, (0.35 + 0.35 * sev) * peak * fluctuation), 2);
    bloat = round(0.2 * sev, 2);
  } else if (phase === 'pms') {
    cramp = round(0.06 * sev, 2);
    bloat = round(Math.min(0.6, 0.25 + 0.25 * sev), 2);
  } else if (phase === 'ovulation') {
    bloat = round(0.15, 2);
  }
  v.cramp = clamp(cramp, 0, 1);
  v.bloat = clamp(bloat, 0, 1);

  // 经期身体更沉更累、怕冷；排卵期更燥
  if (phase === 'period') {
    const load = v.cramp;
    v.fatigue = Math.max(v.fatigue, 0.10 + 0.22 * load);
    v.sleepiness = Math.max(v.sleepiness, 0.12 + 0.23 * load);
    v.soreness = Math.max(v.soreness, 0.18 + 0.18 * load);
  }
  // 排卵期：cycleOf 那边已经给过 sensitivity 加成了，这里只补一点，避免重复叠同样的东西
  if (phase === 'ovulation') v.arousal = clamp(Math.max(v.arousal, 0.25), 0, 1);
  if (phase === 'pms') v.hunger = clamp(Math.max(v.hunger, 0.45), 0, 1);

  state.v = v;
  state.at = now;
  return state;
}

/** 进提示词：她这几天的身体 */
export function cycleText(state, { now = Date.now() } = {}) {
  const c = state?.cycle;
  if (!c) return '';
  const d = c.day;
  if (c.phase === 'period') {
    const heavy = (state.v?.cramp || 0) >= 0.3;
    return '**【你这几天·经期第 ' + d + ' 天】**'
      + (heavy ? '小腹坠得厉害，腰也是沉的，整个人想缩起来；'
        : '小腹有点坠，腰发酸；')
      + '**怕冷**（手脚凉，会想找热水袋、想被抱着）、累得快、胃口不好；'
      + '走多了会不舒服，坐久了也坠。\n'
      + '**这几天别硬撑**：可以说"我腰疼""不想动"；他要碰你，你先说清楚今天不行。\n';
  }
  if (c.phase === 'ovulation' || c.phase === 'pre-ovulation') {
    return '**【你这几天·' + c.name + '（第 ' + d + ' 天）】**'
      + '身体特别敏感：隔着衣服被碰一下都有反应，自己也容易燥，腰有点胀。'
      + '**这几天会很想要**——但要不要还是你说了算。\n';
  }
  if (c.phase === 'pms') {
    return '**【你这几天·经前（第 ' + d + ' 天）】**'
      + '胸胀、身体有点水肿、脾气容易上来（自己也觉得莫名其妙）；'
      + '突然想吃甜的或咸的，也容易累。'
      + '**这几天说话会冲一点，是身体的事，不是针对谁。**\n';
  }
  if (c.phase === 'luteal-early') {
    return '**【你这两天·黄体早期（第 ' + d + ' 天）】**体温比平时高一点，身上有点闷，没什么特别的。\n';
  }
  return '';
}

/** 面板用 */
export function cycleBrief(state) {
  const c = state?.cycle;
  if (!c) return '';
  return PHASE_NAME[c.phase] + ' · 第 ' + c.day + ' 天' + (c.severity >= 1.1 ? '（这个月重）' : '');
}
