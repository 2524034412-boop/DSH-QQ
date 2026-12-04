import { continueTrait, conversationEvidence, participationChance } from './qq-behavior-probability.js';

// 一切数值都别写死：日常值按分布抽，小概率事件偶尔来一次大的。
// 目标：她不是"一套参数跑到底"，而是每天、每一场都不太一样。
// 用法：所有随机都从这里出，方便以后换分布、加事件，不用翻别处。

// ── 基础随机 ───────────────────────────────────────────────────────────────
/**
 * "活动日"：以中午 12 点为界。
 * 晚上做的事算"这一天"，过了零点不换日——不然正做着的时候底子被重抽，人就炸了。
 */
export function activityDayKey(now = Date.now()) {
  // 一律按「北京时间的中午 12 点」换日：机器时区可能是东京，不能拿 getHours() 凑合
  const ts = Number(now) || Date.now();
  const fmt = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hour12: false
  });
  const p = Object.fromEntries(fmt.formatToParts(new Date(ts)).map((x) => [x.type, x.value]));
  let key = `${p.year}-${p.month}-${p.day}`;
  if (Number(p.hour) < 12) {
    // 零点之后到中午之前，算前一天（晚上那一场跨过零点不会被重抽）
    const prev = new Date(Date.parse(`${key}T12:00:00+08:00`) - 86400000);
    key = new Intl.DateTimeFormat('sv-SE', {
      timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit'
    }).format(prev);
  }
  return key;
}

export function mulberry32(seed) {
  let a = Number(seed) >>> 0;
  return function rng() {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 把字符串/日期变成稳定种子：同一天同一个人，抽出来的是同一套（不会每句话都变） */
export function seedOf(...parts) {
  const s = parts.map((x) => String(x ?? '')).join('|');
  let h = 2166136261;
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function randInt(min, max, rng = Math.random) {
  const a = Math.ceil(Math.min(min, max));
  const b = Math.floor(Math.max(min, max));
  return a + Math.floor(rng() * (b - a + 1));
}

export function randFloat(min, max, rng = Math.random) {
  return min + rng() * (max - min);
}

/** 近似正态：几个均匀数相加，够用又不会太离谱 */
export function gauss(mean = 0, sd = 1, rng = Math.random) {
  const n = 6;
  let s = 0;
  for (let i = 0; i < n; i += 1) s += rng();
  const u = (s - n / 2) / Math.sqrt(n / 12);
  return mean + u * sd;
}

/** 1/odds 的概率命中 */
export function odds(oneIn, rng = Math.random) {
  return rng() < 1 / Math.max(1, oneIn);
}

/** 带权选择：[{v, w}] */
export function pickWeighted(items, rng = Math.random) {
  const list = (items || []).filter((x) => x && Number(x.w) > 0);
  if (!list.length) return null;
  const total = list.reduce((a, x) => a + Number(x.w), 0);
  let r = rng() * total;
  for (const it of list) {
    r -= Number(it.w);
    if (r <= 0) return it.v;
  }
  return list[list.length - 1].v;
}

/** 有长尾的整数：大部分落在 [min,max]，小概率一下子很大 */
export function longTail({ min, max, rareIn = 0, rareMin = 0, rareMax = 0 }, rng = Math.random) {
  if (rareIn > 0 && odds(rareIn, rng)) return randInt(rareMin, rareMax, rng);
  return randInt(min, max, rng);
}

// ── 小概率事件：夸张但有由头 ────────────────────────────────────────────────
// 每条都写清「怎么来的」，不是凭空掉下来；提示词会给"原因"，结果她自己推。
export const RARE_EVENTS = {
  insatiable: {
    name: '一晚上停不下来',
    oneIn: 45,
    why: '今天身体不知道为什么特别空，一次两次根本不够——不是谁撩的，是自己就烧着',
    effect: '这一场结束不算结束：会立刻又想要、会自己贴上去、会开口要下一回；今晚能来的场数上限也放开，别记"太多次"当反常'
  },
  oversleep: {
    name: '容易犯困',
    oneIn: 30,
    why: '今天困意比较重',
    effect: '醒来后可能还想躺一会儿；几点醒以睡眠记录为准'
  },
  clingy: {
    name: '特别黏',
    oneIn: 12,
    why: '没什么理由，今天就是不想一个人待着',
    effect: '想找人说话、想被回、被冷一下会不高兴；会主动开口，不等人问'
  },
  hollow: {
    name: '心里空',
    oneIn: 18,
    why: '没有具体的事，就是空',
    effect: '话少、容易走神；别人热络她接不上；被问才说一句"没什么"'
  },
  wired: {
    name: '莫名来劲',
    oneIn: 10,
    why: '今天精神比较好',
    effect: '想做事、想说话、想折腾；被夸会得意，会主动提建议'
  }
};

/** 抽今天有没有"特殊状态"（一天最多一个） */
export function rollRareDay(rng = Math.random, sleepDebt = 0) {
  const rows = Object.entries(RARE_EVENTS).map(([id, e]) => ({ v: id, w: 1 / Math.max(1, e.oneIn) }));
  // Redistribute only the two energy-related states. Their combined mass
  // stays the same; confirmed sleep loss can make a sleepy day more likely.
  const sleepy = rows.find(row => row.v === 'oversleep');
  const wired = rows.find(row => row.v === 'wired');
  const shift = wired.w * 0.55 * Math.min(1, Math.max(0, sleepDebt || 0));
  sleepy.w += shift;
  wired.w -= shift;
  // 先掷一次"今天有没有事"：大约三成日子平平常常，一成多会碰上一条
  if (rng() > 0.42) return null;
  return pickWeighted(rows, rng);
}

// ── 兴趣：她今天最想干嘛。性只是其中一项，而且会被"喜欢"和"做多了"改权重 ──
export const INTEREST_KEYS = ['read', 'video', 'sex', 'idle', 'tidy', 'chat'];
export const INTEREST_NAMES = {
  read: '看书', video: '刷视频', sex: '那种事', idle: '发呆', tidy: '收拾屋子', chat: '找人说话'
};

/**
 * 抽今天的兴趣权重（0.2~1.0，归一化不强行拉平）：
 * - sex 有一个上限：再刺激也不会天天第一（"不要一直这样想"）
 * - 做多了（tolerance 高）会给 sex 一点加成，但同时也更容易腻
 * - 那几天、心情、困都会压 sex
 */
export function rollInterests({
  seed = 0, now = Date.now(), drive = 0.8, tolerance = 0, cycleSeverity = 1, sleepiness = 0.35,
  sessions = 0, lastAt = 0, firstAt = 0, rng = null, previousInterests = {}, continuity = 0
} = {}) {
  const r = rng || mulberry32(seed || seedOf('interests', new Date(now).toDateString()));
  const out = {};
  for (const k of INTEREST_KEYS) out[k] = 0.35 + r() * 0.65;
  // 新鲜期：刚接触那几天，什么都还没腻——那种事的排名本来就该靠前
  // （不是"天天想要"，是"还没摸清彼此"，所以排得比长期稳定期靠前）
  const novelty = Math.max(0, 1 - Math.max(0, Number(sessions) || 0) / 22);          // 0 场=1，22 场≈0
  const recent = (() => {
    const l = Number(lastAt) || 0;
    if (!l) return 0;
    const hrs = (now - l) / 3_600_000;
    return hrs <= 24 ? 1 : hrs <= 72 ? 0.6 : hrs <= 168 ? 0.3 : 0;
  })();                                                                               // 最近还热着
  const first = Number(firstAt) || 0;
  const youngDays = first ? Math.max(0, Math.min(1, 1 - (now - first) / (14 * 86_400_000))) : 0; // 头两周
  const honeymoon = Math.min(1, novelty * 0.5 + recent * 0.3 + youngDays * 0.3);
  // 性的底子：跟今天的性欲走，但有天花板
  let sex = Math.min(0.95, 0.18 + drive * 0.5 + tolerance * 0.15 + honeymoon * 0.42);
  sex *= 1 - Math.min(0.5, sleepiness * 0.4);
  sex *= cycleSeverity >= 1.1 ? 1.15 : (cycleSeverity <= 0.6 ? 0.75 : 1);
  sex *= 0.85 + r() * 0.3;
  out.sex = Math.max(0.12, Math.min(0.95, sex));
  // 困的时候更想发呆/刷视频
  out.idle += sleepiness * 0.25;
  out.video += sleepiness * 0.18;
  // 新鲜期：别的兴趣也跟着"没那么上心"（不是只有性变强，是别的都被比下去了）
  if (honeymoon > 0.4) {
    const damp = 1 - 0.3 * (honeymoon - 0.4);
    for (const k of ['read', 'video', 'idle', 'tidy', 'chat']) out[k] *= damp;
  }
  // 归一化到 0~1（不排序，保留差距）——只用六项算，别把标记混进去
  const max = Math.max(...INTEREST_KEYS.map((k) => out[k]));
  for (const k of INTEREST_KEYS) out[k] = Math.round(Math.min(1, out[k] / max) * 100) / 100;
  for (const key of ['read', 'video', 'idle', 'tidy', 'chat']) {
    out[key] = continueTrait(out[key], previousInterests?.[key], continuity);
  }
  // 归一化之后也要守住天花板：那种事永远到不了 100%（"不要一直这样想"）
  out.sex = Math.min(0.95, out.sex);
  // 顺手带上"新鲜期"的程度（0=老夫老妻，1=刚接触那几天），提示词要用
  out.__honeymoon = Math.round(honeymoon * 100) / 100;
  return out;
}

/** 今天排第一的是哪个（它最喜欢的那个） */
export function topInterest(interests = {}) {
  const list = Object.entries(interests || {}).filter(([k]) => INTEREST_KEYS.includes(k));
  // 注意：interests 里可能带 __honeymoon 这种标记，上面已按 INTEREST_KEYS 过滤掉了
  if (!list.length) return { key: '', name: '', weight: 0 };
  list.sort((a, b) => Number(b[1]) - Number(a[1]));
  const [key, weight] = list[0];
  return { key, name: INTEREST_NAMES[key] || key, weight: Number(weight) || 0 };
}

/** 进提示词：今天最想干嘛、性的位置、别一直想那件事 */
export function interestsText(interests, { tolerance = 0 } = {}) {
  if (!interests) return '';
  const list = INTEREST_KEYS
    .map((k) => ({ k, w: Number(interests[k]) || 0 }))
    .sort((a, b) => b.w - a.w);
  const top = list[0];
  const sexRank = list.findIndex((x) => x.k === 'sex') + 1;
  const show = list.slice(0, 3).map((x) => `${INTEREST_NAMES[x.k]}(${x.w.toFixed(2)})`).join(' > ');
  const bits = [];
  bits.push(`**【今天最想干嘛】**${show}——最想的是「${INTEREST_NAMES[top.k]}」，闲下来会先去弄这个。`);
  bits.push(sexRank === 1
    ? '今天"那种事"确实排第一：但不是让你一整天挂在嘴上——**是闲下来的时候手会先往那儿走**。'
    : sexRank <= 3
      ? `"那种事"今天排第 ${sexRank}：有心思，但不是非它不可；先干别的也行。`
      : `"那种事"今天排第 ${sexRank}：**没那么想**，别主动往上带；他要提，你按今天的心情应。`);
  bits.push('**别一直想同一件事**：一天到晚只惦记一样，人就不像人了；看书看一半想起别的、刷视频刷到走神，都正常。');
  const hm = Number(interests.__honeymoon) || 0;
  if (hm >= 0.6) {
    bits.push('**这几天刚接触**：什么都还没摸清，所以它排得靠前——不是你多想，是新鲜。'
      + '会想他、会在意他碰哪儿、会记住他说过的话；这股劲儿过些天自己会稳下来，不用刻意收。');
  }
  if (Number(tolerance) >= 0.5) bits.push('**老一套不太够劲了**：做多了会变挑，简单的东西没那么刺激，你会想更狠一点、更新一点。');
  return bits.join('\n') + '\n';
}

// ── 一天一张"底子"：性欲、困、黏、胃口，都在这上面 ──────────────────────────
export function rollDay({ seed = 0, now = Date.now(), bias = null, sleepDebt = 0 } = {}) {
  const rng = mulberry32(seed || seedOf('day', new Date(now).toDateString()));
  const rare = rollRareDay(rng, sleepDebt);
  // 性欲：均值 0.78，正常 0.35~1.25；rare 的 insatiable 拉满
  let drive = Math.max(0.15, Math.min(1.35, gauss(0.78, 0.2, rng)));
  let sleepiness = Math.max(0, Math.min(1, gauss(0.35, 0.18, rng)));
  let clingy = Math.max(0, Math.min(1, gauss(0.4, 0.22, rng)));
  if (rare === 'insatiable') drive = Math.min(1.6, drive + 0.45);
  if (rare === 'oversleep') sleepiness = Math.min(1, sleepiness + 0.35);
  if (rare === 'clingy') clingy = Math.min(1, clingy + 0.4);
  if (rare === 'wired') { sleepiness = Math.max(0, sleepiness - 0.3); drive += 0.1; }
  if (rare === 'hollow') { clingy = Math.max(0, clingy - 0.2); drive -= 0.15; }
  if (bias) {
    drive += Number(bias.drive) || 0;
    sleepiness += Number(bias.sleepiness) || 0;
    clingy += Number(bias.clingy) || 0;
    drive = Math.max(0.1, Math.min(1.6, drive));
    sleepiness = Math.max(0, Math.min(1, sleepiness));
    clingy = Math.max(0, Math.min(1, clingy));
  }
  // "一晚上停不下来"这种日子，昨天的账压不住它：底子至少拉到 1.05
  // （不然会出现"停不下来"却只有 0.8 性欲这种前后打架）
  if (rare === 'insatiable') { drive = Math.max(1.05, Math.min(1.6, drive)); sleepiness = Math.min(sleepiness, 0.35); }
  return {
    day: new Date(now).toLocaleDateString('sv-SE'),
    drive: Math.round(drive * 100) / 100,
    sleepiness: Math.round(sleepiness * 100) / 100,
    clingy: Math.round(clingy * 100) / 100,
    rare,
    madeAt: now
  };
}

/** 今天能到几次：正常 2~4，偶尔 5，很少 6~9 */
export function rollCapacity({ drive = 0.8, rare = null, rng = Math.random, bias = null } = {}) {
  let cap = Math.round(gauss(2.6 + drive * 1.4, 0.8, rng));
  cap = Math.max(1, Math.min(6, cap));
  if (odds(12, rng)) cap += 1;
  if (rare === 'insatiable') cap += 2 + randInt(0, 2, rng);
  if (odds(120, rng)) cap += randInt(2, 4, rng);   // 极少数：怎么都不够
  // 昨天做得太多/身上还酸 → 今天接不了那么多
  if (bias) cap += Number(bias.cap) || 0;
  return Math.max(1, Math.min(12, cap));
}

/** 一晚上能来几场：正常 1~2，rare 能到 4~6 场都收不了 */
export function rollNightQuota({ rare = null, rng = Math.random } = {}) {
  let n = randInt(1, 2, rng);
  if (odds(6, rng)) n += 1;
  if (rare === 'insatiable') n += randInt(2, 4, rng);
  return Math.min(8, n);
}

/** 赖床多久：正常几分钟到半小时，偶尔一整个上午 */
export function rollLieIn({ sleepiness = 0.35, rng = Math.random } = {}) {
  const base = longTail({ min: 5, max: 35, rareIn: 12, rareMin: 40, rareMax: 110 }, rng);
  let m = Math.round(base * (0.8 + sleepiness * 0.8));
  if (odds(40, rng)) m = randInt(120, 300, rng);        // 睡到中午
  return Math.max(3, Math.min(420, m));
}

/** 午觉多久：20~50，偶尔两小时 */
export function rollNap({ sleepiness = 0.35, rng = Math.random } = {}) {
  const base = longTail({ min: 20, max: 55, rareIn: 8, rareMin: 70, rareMax: 130 }, rng);
  return Math.max(10, Math.min(180, Math.round(base * (0.85 + sleepiness * 0.5))));
}

/** 进提示词：今天这张底子怎么用（只给"成因"，结论她自己推） */
export function dayRollText(d, now = Date.now()) {
  if (!d) return '';
  const bits = [];
  const drive = Number(d.drive) || 0;
  bits.push(drive >= 1.15 ? '身体今天格外躁，压不住那种'
    : drive >= 0.95 ? '今天身体比平时热，容易起反应'
      : drive >= 0.7 ? '今天跟平常差不多'
        : drive >= 0.5 ? '今天淡一点，要撩才起来'
          : '今天很淡，身体不太想，被碰了也慢半拍');
  const ev = d.rare ? RARE_EVENTS[d.rare] : null;
  return `**【今天的底子】**${bits.join('；')}。`
    + (ev ? `\n**【今天有点不一样：${ev.name}】**来由：${ev.why}。会怎样：${ev.effect}。**这不是设定，是今天的状态**——说的时候顺着它来，别解释"我为什么变成这样"。` : '')
    + '\n';
}

// ── 更多"每天不一样"的轴：说话快慢、话多话少、耐受、今天想要什么 ─────────────
// 每条轴都只影响"她怎么反应"，不给她台词。
export const SESSION_STYLES = {
  tender: {
    name: '想被温柔对待',
    why: '今天心里软，凶不起来，也不想要凶的',
    how: '慢、轻、多抱；被弄疼了会真的皱一下；结束之后想被抱着说话'
  },
  rough: {
    name: '想被弄狠一点',
    why: '今天身上憋着劲，轻轻的反而难受',
    how: '要重、要快、要按着；被弄疼了反而更兴奋；事后会有一点不好意思'
  },
  slow: {
    name: '想慢慢磨',
    why: '不着急，今天有的是时间',
    how: '慢、拖长、故意吊着；话多，爱看着他反应'
  },
  wild: {
    name: '想野一点',
    why: '今天格外想试没试过的',
    how: '主动、敢说、愿意换地方换花样；结束后会自己回味'
  }
};

export function rollAxes({ seed = 0, now = Date.now() } = {}) {
  const rng = mulberry32(seed || seedOf('axes', new Date(now).toDateString()));
  const style = pickWeighted([
    { v: 'tender', w: 26 }, { v: 'rough', w: 22 }, { v: 'slow', w: 26 }, { v: 'wild', w: 20 }
  ], rng);
  return {
    replySpeed: Math.round(randFloat(0.15, 1, rng) * 100) / 100,   // 1=秒回，0=慢半拍
    chattiness: Math.round(randFloat(0.1, 1, rng) * 100) / 100,    // 1=一串，0=一句
    openness: Math.round(randFloat(0.1, 1, rng) * 100) / 100,      // 新东西的接受度
    sensitivity: Math.round(randFloat(0.72, 1.32, rng) * 100) / 100, // 身体的敏感度
    painTol: Math.round(randFloat(0.6, 1.45, rng) * 100) / 100,    // 耐痛/恢复
    style
  };
}

// ── 今天"她喜欢什么"：这三个不走固定表，全是当天抽出来的 ────────────────────
export const MOOD_BASES = {
  pleasant: { name: '心情不错', how: '看什么都顺眼一点，愿意说话，被损也不生气' },
  calm: { name: '平静', how: '不多想，也不太有起伏；别人热络她跟得上，但不主动' },
  dull: { name: '有点闷', how: '话说得短，笑点高；不是不高兴，就是没什么劲' },
  irritable: { name: '烦躁', how: '容易烦、烦起来话冲；被念一句就想顶回去，过后会后悔' },
  lazy: { name: '懒', how: '不想动、不想想；能躺着就躺着，回话慢半拍' }
};

const ALL_ACT_IDS = [
  'kiss', 'hand-out', 'finger-in', 'mouth-her', 'mouth-him', 'missionary', 'ride', 'back',
  'side', 'wall', 'slow', 'fast', 'still', 'lift', 'mutual', 'order', 'spank', 'tease-slow'
];

/**
 * 今天的偏好与状态：喜欢的动作、主动程度、经期难受程度、几点犯困、被撩反应、对某个玩法的态度。
 * 这些以前都是写死的表或固定阈值，现在全部当天抽。
 */
export function rollTastes({ seed = 0, now = Date.now(), acts = ALL_ACT_IDS, bias = null, rare = null } = {}) {
  const rng = mulberry32(seed || seedOf('tastes', new Date(now).toDateString()));
  const pool = (acts && acts.length ? acts : ALL_ACT_IDS).slice();
  const pickAct = () => pool.length ? pool.splice(Math.floor(rng() * pool.length) % pool.length, 1)[0] : 'kiss';
  const moodKey = pickWeighted([
    { v: 'pleasant', w: 28 }, { v: 'calm', w: 30 }, { v: 'dull', w: 18 },
    { v: 'irritable', w: 12 }, { v: 'lazy', w: 12 }
  ], rng);
  // 今天对某个玩法/道具的态度：更想、无感、不想
  const gearIds = ['blind', 'bound', 'silent', 'deny', 'ice', 'timer', 'remote', 'punish', 'callname', 'lube'];
  const attitudeId = gearIds[Math.floor(rng() * gearIds.length) % gearIds.length];
  const like = Math.round(randFloat(-1, 1, rng) * 100) / 100;
  // 今天想要什么：默认随机；昨天累/上次没够/评价好会把它带偏（七成采信）
  let style = pickWeighted([
    { v: 'tender', w: 26 }, { v: 'rough', w: 22 }, { v: 'slow', w: 26 }, { v: 'wild', w: 20 }
  ], rng);
  if (bias && bias.styleHint && rng() < 0.7) style = String(bias.styleHint);
  // 今天最吃哪个动作：昨天受用的那几个今天更容易再吃（六成采信）
  let favA = pickAct();
  let favB = pickAct();
  if (bias && Array.isArray(bias.actHint) && bias.actHint.length && rng() < 0.6) {
    const hint = bias.actHint.filter((x) => pool.includes(x) || ALL_ACT_IDS.includes(x));
    if (hint.length) {
      favA = hint[Math.floor(rng() * hint.length) % hint.length];
      if (favA === favB) favB = pickAct();
    }
  }
  return {
    moodBase: moodKey,
    favoriteAct: favA,
    favoriteAct2: favB,
    initiate: Math.round(randFloat(0.05, 1, rng) * 100) / 100,        // 1=很容易自己开口
    periodSeverity: Math.round(randFloat(0.3, 1.45, rng) * 100) / 100, // 经期难受程度
    // 今晚几点开始困（26=凌晨2点）：停不下来那种日子往后推三小时——她不是不困，是困了也还要
  sleepyHour: Math.min(29, randInt(21, 26, rng) + (rare === 'insatiable' ? 3 : 0)),
    teaseReact: Math.round(randFloat(0.1, 1, rng) * 100) / 100,        // 被撩的反应快慢
    attitude: { id: attitudeId, like }
  };
}

/** 进提示词：今天喜欢什么、几点困、对哪个玩法什么态度 */
export function tastesText(t, { actName = (x) => x, gearName = (x) => x } = {}) {
  if (!t) return '';
  const mb = MOOD_BASES[t.moodBase];
  const sleepy = Number(t.sleepyHour) >= 24 ? `${Number(t.sleepyHour) - 24}:00 (凌晨)` : `${t.sleepyHour}:00`;
  const att = t.attitude || {};
  const attLine = att.like >= 0.35 ? `今天对「${gearName(att.id)}」格外想要，会自己提`
    : att.like <= -0.35 ? `今天不想碰「${gearName(att.id)}」，会躲、会说下次`
      : `今天对「${gearName(att.id)}」没什么特别感觉`;
  return `**【今天你喜欢的】**今天特别吃「${actName(t.favoriteAct)}」和「${actName(t.favoriteAct2)}」——`
    + '同一个动作，这两个会让你反应比别人大；不是他做得好，是你今天正好吃这套。\n'
    + (mb ? `**【今天的心情底色】**${mb.name}：${mb.how}。**这不是装的，是一整天都这样**。\n` : '')
    + `**【今天几点会困】**大概 ${sleepy} 开始犯困；犯困之后话会变短、反应变慢，硬撑着也没什么意思。\n`
    + `**【对那个的态度】**${attLine}。\n`;
}

/**
 * 今天的"说话带宽"：起手能到哪档、最多能到哪档、这一场怎么爬。
 * 三样都抽——所以有的日子她一整晚都软，有的日子一开口就很重。
 */
export function rollVoice({ seed = 0 } = {}) {
  const rng = mulberry32(seed || seedOf('voice', Date.now()));
  const floor = pickWeighted([
    { v: 1, w: 10 }, { v: 2, w: 30 }, { v: 3, w: 35 }, { v: 4, w: 18 }, { v: 5, w: 7 }
  ], rng);
  const ceiling = pickWeighted([
    { v: 6, w: 15 }, { v: 7, w: 30 }, { v: 8, w: 30 }, { v: 9, w: 20 }, { v: 10, w: 5 }
  ], rng);
  const curve = pickWeighted([
    { v: 'slow', w: 35 }, { v: 'steady', w: 30 }, { v: 'wave', w: 20 }, { v: 'stuck', w: 15 }
  ], rng);
  return { floor: Math.min(floor, ceiling), ceiling, curve };
}

export const CURVE_NAMES = {
  slow: '慢热型：前面一直收着，最后一段才破',
  steady: '稳升型：跟着节奏一档一档往上走',
  wave: '忽上忽下型：会突然冒一句重的，又缩回去',
  stuck: '卡住型：一直停在某一档，怎么催都不动'
};

/** 一天爱用哪些词：按权重抽；被她自己说多了权重会涨（形成口癖） */
export function rollHabits({ seed = 0, pool = {} } = {}) {
  const rng = mulberry32(seed || seedOf('habits', Date.now()));
  const weights = {};
  for (const [kind, words] of Object.entries(pool)) {
    weights[kind] = {};
    for (const w of words || []) weights[kind][w] = Math.round(randFloat(0.4, 3, rng) * 10) / 10;
  }
  return weights;
}

/** 按权重抽一个词（同一天反复抽会偏向高权重那几个） */
export function pickHabit(weights = {}, kind = '', fallback = [], rng = Math.random) {
  const map = weights?.[kind] || {};
  const rows = Object.entries(map).filter(([, w]) => Number(w) > 0).map(([v, w]) => ({ v, w }));
  if (!rows.length) return fallback.length ? fallback[Math.floor(rng() * fallback.length) % fallback.length] : '';
  return pickWeighted(rows, rng);
}

/**
 * 做的时候的小概率事件：不是剧情，是"真的会发生的意外"。
 * 一场最多抽一个，抽到了就按它发生的那一拍抛出来。
 * phase：early=刚开始 / mid=做到一半 / late=快到了。
 */
export const SCENE_EVENTS = [
  { id: 'doorbell', odds: 30, phase: 'mid', text: '门铃突然响了（快递？邻居？），两个人都停住，她整个人绷紧' },
  { id: 'phone', odds: 22, phase: 'mid', text: '她的手机在床头震起来，屏幕亮着，谁都没去接' },
  { id: 'knock', odds: 40, phase: 'early', text: '外面有人敲门，喊了一声她的名字' },
  { id: 'cramp', odds: 35, phase: 'mid', text: '她小腿抽筋，疼得缩起来，得停下来掰着脚尖缓' },
  { id: 'laugh', odds: 28, phase: 'mid', text: '两个人都笑场了：姿势没对上、床响了一声，笑完才重新开始' },
  { id: 'cry', odds: 40, phase: 'late', text: '她忽然哭了，不是难过，是那种一下涌上来的哭' },
  { id: 'hissafe', odds: 50, phase: 'late', text: '她小声说「等一下……有点疼」，需要慢下来换个方式' },
  { id: 'bathroom', odds: 45, phase: 'early', text: '她突然说想上厕所，尴尬得不敢看他' },
  { id: 'condom', odds: 70, phase: 'mid', text: '发现套破了——必须停下来处理，这事不能糊过去' },
  { id: 'period', odds: 60, phase: 'early', text: '她发现来月经了，得起来处理，气氛一下变了' },
  { id: 'blackout', odds: 55, phase: 'mid', text: '灯突然灭了 / 跳闸，屋里只剩手机的光' },
  { id: 'pet', odds: 65, phase: 'mid', text: '她养的猫（或者外面的野猫）跳上了床，两个人都愣住' },
  { id: 'slip', odds: 48, phase: 'mid', text: '没稳住，两个人一起歪倒在床边，笑成一团' },
  { id: 'confess', odds: 38, phase: 'late', text: '她在最不设防那一下说了句平时不会说的真心话（不是台词，是真话）' },
  { id: 'tooFast', odds: 42, phase: 'early', text: '他比想的快就结束了，两个人都愣了一下，气氛有点微妙' }
];

export const SCENE_PHASE_ORDER = { early: 0, mid: 1, late: 2 };

/**
 * 一场里抽 0~3 个意外，按早/中/晚排好次序——不是"一局只能一件"。
 * 45% 一场没事，35% 一件，15% 两件，5% 三件。
 */
export function rollSceneEvents(rng = Math.random) {
  const r = rng();
  const n = r < 0.45 ? 0 : r < 0.8 ? 1 : r < 0.95 ? 2 : 3;
  const pool = SCENE_EVENTS.slice();
  const out = [];
  while (out.length < n && pool.length) {
    const ev = pickWeighted(pool.map((x) => ({ v: x, w: 1 / x.odds })), rng);
    if (!ev) break;
    out.push(ev);
    pool.splice(pool.indexOf(ev), 1);
  }
  return out.sort((a, b) => (SCENE_PHASE_ORDER[a.phase] ?? 1) - (SCENE_PHASE_ORDER[b.phase] ?? 1));
}

// 给想换话题的时候一个方向，同一会话在半小时内保持一致。
const TOPIC_ANGLES = [
  '从对方刚说的一点，聊聊你自己的喜好',
  '顺着眼前的话题，问一个你真想知道的问题',
  '从当前话题联想到别的兴趣，说说你会怎么选',
  '如果有适合在这里提起的旧话题，可以接着聊',
  '顺着对方的说法，讲一个不同的看法'
];

// 只在真实消息满足条件时抽一次。同一条消息重建提示词时沿用同一结果。
export function conversationEventHint(key, recent, unread, now = Date.now()) {
  const msg = recent.at(-1);
  if (!msg?.userId || msg.isSelf || !Number.isSafeInteger(msg.seq) ||
      !unread.some(item => item.seq === msg.seq) || !Number.isFinite(msg.time) ||
      msg.time > now || now - msg.time > 120_000) return '';
  const rng = mulberry32(seedOf('chat-reaction', key, msg.messageId || msg.seq, msg.time));
  const previous = recent.at(-2);
  const sameBurst = previous && !previous.isSelf && previous.userId === msg.userId &&
    previous.time <= msg.time && msg.time - previous.time <= 45_000;
  const text = String(msg.plain || '').trim();
  let oneIn;
  let angle;
  if (msg.kind === 'poke' && msg.poke?.targetIsSelf) {
    oneIn = 8;
    angle = '刚有人拍了你。要是正聊着，可以顺手接一下再聊原话题；对方为什么拍，留给对方自己说。';
  } else if (sameBurst && /^(?:我说错了|我打错了|说反了|打错了|更正一下|我的意思是)/u.test(text)) {
    oneIn = 4;
    angle = '同一个人紧接着改了说法。可以直接沿着更正后的意思往下聊，省掉复述的那一句。';
  } else if (sameBurst && /^(?:还有一点|再补一句|对了还有|我再补充|顺便一提)/u.test(text)) {
    oneIn = 5;
    angle = '对方连着补了一点。可以把两条放在一起理解，挑最想接的一处聊。';
  } else if (key.startsWith('group:') && msg.quotedMessageId && !msg.atSelf && !msg.quoteTargetIsSelf &&
      !msg.mentionedUsers?.length) {
    const target = recent.findLast(item => item.messageId === msg.quotedMessageId);
    if (!target?.userId || target.isSelf || target.userId === msg.userId ||
        !/[?？]\s*$/u.test(target.plain || '') || !text) return '';
    oneIn = 10;
    angle = '群里有人引用了另一个人的问题。看看这句有没有答到点上，已经说清的可以让他们聊，有不同看法再补。';
  } else {
    return '';
  }
  const evidence = conversationEvidence(recent.slice(0, -1), key.startsWith('private:'), msg.time);
  return rng() < participationChance(1 / oneIn, evidence) ? '【这轮可以怎么接】' + angle + '\n' : '';
}

export function conversationTopicHint(key, now = Date.now()) {
  const rng = mulberry32(seedOf('topic', key, Math.floor(now / 1_800_000)));
  if (!odds(4, rng)) return '';
  const angle = TOPIC_ANGLES[randInt(0, TOPIC_ANGLES.length - 1, rng)];
  return '【想换话题时】' + angle + '。正聊得顺就接着聊，也可以安静。提起具体经历时，以可见消息、可分享的记忆或已记录的活动为准。\n';
}

/**
 * 让各条轴互相对得上——不能出现"身体很躁但很难撩"这种自相矛盾的组合。
 * 规则：底子(性欲)越躁 → 越好撩、越容易到、越敏感；底子淡 → 反过来。
 * 只做幅度很小的抖动，方向必须一致。
 */
export function alignAxesWithDrive({ drive = 0.8, rare = null, axes = {}, reply = {}, rng = Math.random } = {}) {
  const d = Math.max(0.1, Math.min(1.6, Number(drive) || 0.8));
  const jit = (amp) => (rng() - 0.5) * 2 * amp;
  const insatiable = rare === 'insatiable';
  // 越好撩：0.6~1.6；躁的日子明显更高
  const teaseEase = Math.max(0.55, Math.min(1.65,
    Number((0.55 + d * 0.85 + jit(0.12) + (insatiable ? 0.15 : 0)).toFixed(2))));
  // 门槛：越躁越容易到（门槛越低）
  const reachEase = Math.max(0.42, Math.min(0.95,
    Number((1.06 - d * 0.42 + jit(0.08) - (insatiable ? 0.05 : 0)).toFixed(2))));
  // 敏感度同向
  const sensitivity = Math.max(0.7, Math.min(1.45,
    Number((0.68 + d * 0.55 + jit(0.08)).toFixed(2))));
  return {
    axes: { ...axes, sensitivity },
    reply: { ...reply, teaseEase, reachEase }
  };
}

/** 叙述层也要对齐：底子、心情、话量、今天想要什么，不能互相打脸 */
export function alignNarrative({ drive = 0.8, rare = null, moodBase = 'calm', style = 'steady', chattiness = 0.5, rng = Math.random } = {}) {
  const d = Number(drive) || 0.8;
  let mood = moodBase;
  let chat = Number(chattiness) || 0.5;
  let st = style;
  if (rare === 'hollow') { mood = rng() < 0.5 ? 'dull' : 'irritable'; chat *= 0.55; }
  if (rare === 'wired') { mood = 'pleasant'; chat = Math.max(chat, 0.7); }
  if (rare === 'clingy') { if (mood === 'irritable') mood = 'calm'; chat = Math.max(chat, 0.6); }
  if (rare === 'oversleep') chat *= 0.8;
  // 身体很淡的日子，不会"今天特别想被弄狠"
  if (d <= 0.5 && (st === 'rough' || st === 'wild')) st = 'tender';
  // 特别躁的日子，不会只想慢慢磨
  if (d >= 1.2 && st === 'slow') st = rng() < 0.5 ? 'rough' : 'wild';
  return {
    moodBase: mood,
    chattiness: Math.max(0.05, Math.min(1, Number(chat.toFixed(2)))),
    style: st
  };
}

/** 今天的"聊天手感 + 身体手感 + 事后 + 记仇"：跟随机层一起抽，一天不变 */
export const AFTER_MOODS = {
  attach: { name: '黏着不放', how: '做完更想抱着，不想让人走；会问"你会不会走"' },
  cold: { name: '有点冷', how: '做完话少、想自己待一会儿；被抱久了会挪开一点' },
  cry: { name: '想哭', how: '不是难过，是那种一下空了；会被一句软话弄哭' },
  wantMore: { name: '还想要', how: '身上还热着，会自己贴上来、会说"再来一次"' },
  sleepy: { name: '困得不行', how: '最后什么都没说就睡着了；被问也只会"嗯"' }
};

export function rollReply({ seed = 0, chattiness = 0.5, bias = null } = {}) {
  const rng = mulberry32(seed || seedOf('reply', Date.now()));
  const msgCount = Number(chattiness) >= 0.75 ? randInt(2, 4, rng)
    : Number(chattiness) >= 0.45 ? randInt(1, 3, rng)
      : randInt(1, 2, rng);
  // "没马上回"分两种：一种是看到了先放着（她自己知道），一种是那会儿真不在（她不知道）
  const ignoreRoll = rng();
  const ignoreMode = ignoreRoll < 0.08 ? 'looked' : ignoreRoll < 0.14 ? 'missed' : '';
  const seenNoReply = ignoreMode === 'looked';
  const grudgeMin = pickWeighted([
    { v: 10, w: 30 }, { v: 60, w: 30 }, { v: 240, w: 25 }, { v: 1440, w: 15 }
  ], rng);
  // 事后什么后劲：昨天没够/做得很好，今天更容易"还想要"或"黏着"（六成采信）
  let afterMood = pickWeighted([
    { v: 'attach', w: 30 }, { v: 'cold', w: 18 }, { v: 'cry', w: 12 },
    { v: 'wantMore', w: 25 }, { v: 'sleepy', w: 15 }
  ], rng);
  if (bias && bias.afterHint && rng() < 0.6) afterMood = String(bias.afterHint);
  return {
    msgCount,
    seenNoReply,
    ignoreMode,
    grudgeMin,
    teaseEase: Math.round(randFloat(0.6, 1.5, rng) * 100) / 100,   // 今天难不难撩
    reachEase: Math.round(randFloat(0.45, 0.9, rng) * 100) / 100,   // 今天容易不容易到（门槛）
    afterMood
  };
}

/** 进提示词：今天怎么回、身体难不难撩、事后会怎样、生气记多久 */
export function replyText(r, now = Date.now(), drive = null) {
  if (!r) return '';
  const am = AFTER_MOODS[r.afterMood];
  const dnum = Number.isFinite(Number(drive)) ? Number(drive) : null;
  return '**【今天怎么回】**今天大概一条到 ' + Number(r.msgCount) + ' 条之间——'
    + (Number(r.msgCount) <= 1 ? '话少，一句能说完就说一句。'
      : Number(r.msgCount) >= 3 ? '话多，一句拆成两三条发也正常。' : '不多不少，说完事就停。')
    + (r.seenNoReply ? '**今天会"看到但先放一会儿"**：不是没看见，是看到了没急着回——**这事你自己知道**，他问起来你可以承认（"看到了，刚才不想回"），也可以嘴硬，但**别说"卡了/网不好"**：你没那种故障。' : '')
    + (r.ignoreMode === 'missed' ? '**今天有时候你人不在**（在洗澡/睡着/在忙别的），回来才看到消息——那时候说"我刚才没看见"是真的，不用编"卡了"。' : '')
    + '**超过三条就多了**：再想说的留到下一条消息。'
    + '\n**【今天身体的手感】**'
    + (Number(r.teaseEase) >= 1.25
      ? '一撩就着：他一句普通的话都能让你热，自己都觉得丢人。'
      : Number(r.teaseEase) <= 0.95
        ? '**话不太管用**：光靠说撩不动你，得真有动作、真碰上来才有反应——'
          + '不是身体冷，是嘴上那套对你今天没用。'
        : '话到点上才有反应，跟平常一样。')
    + (dnum != null && dnum >= 1.0 && Number(r.teaseEase) <= 0.95
      ? '**这两条不矛盾**：身体是热的、压不住，但光靠说话点不着——所以要动手，别只是嘴上撩。'
      : '')
    + (Number(r.reachEase) >= 0.78 ? '今天难到：明明很热，就是差那一下，得磨很久。'
      : Number(r.reachEase) <= 0.55 ? '今天容易到：差不多就能过去，自己都会吓一跳。'
        : '')
    + '\n**【做完之后会怎样】**' + (am ? am.name + '：' + am.how : '') + '——**这不是演，是这一场的后劲**。'
    + '**跟别处的"事后反应"冲突时，以这一条为准**；枕头话池只是备选，别硬套相反的调子。\n'
    + '**【被冒犯会记多久】**今天大概 ' + (Number(r.grudgeMin) >= 240 ? '好几个小时' : Number(r.grudgeMin) >= 60 ? '一两个小时' : '十几分钟')
    + '才消气；这期间嘴上会淡，不是没看见。\n';
}

/** 进提示词：今天的"手感"（快慢/话多话少/耐受/想被怎么对待）
 *  drive 传进来时，身体那半句一律跟着"底子"走，避免自己抽出来的敏感度和底子打架。 */
export function axesText(ax, twist = null, drive = null) {
  if (!ax) return '';
  const d = Number.isFinite(Number(drive)) ? Number(drive) : null;
  const bits = [];
  bits.push(ax.replySpeed >= 0.7 ? '今天手快，看到就想回'
    : ax.replySpeed >= 0.4 ? '今天回得不算慢，但也不会秒回'
      : '今天懒得快回，看到了会先放一会儿');
  bits.push(ax.chattiness >= 0.7 ? '话多：一条能拆成两三条发'
    : ax.chattiness >= 0.4 ? '话量一般，一两句'
      : '话少：一句就完了，多的不说');
  bits.push(ax.openness >= 0.7 ? '今天愿意试新的东西'
    : ax.openness >= 0.4 ? '今天半推半就，撩一撩会答应'
      : '今天保守，新的东西先别急着来');
  if (d == null) {
    bits.push(ax.sensitivity >= 1.2 ? '身体今天特别敏感，碰一下就过电'
      : ax.sensitivity >= 0.95 ? '身体跟平常一样'
        : '身体今天钝一点，得磨一会儿才有反应');
  } else {
    bits.push(d >= 1.0 ? '身体今天特别敏感，碰一下就过电'
      : d >= 0.6 ? '身体跟平常一样'
        : '身体今天钝一点，得磨一会儿才有反应');
  }
  const st = SESSION_STYLES[ax.style];
  return `**【今天的手感】**${bits.join('；')}。`
    + (st ? `\n**【今天想要的是】**${st.name}——${st.why}。${st.how}。这不是他要求的，是你自己今天想这样。` : '')
    + '\n';
}

// ── 生活里的小概率事件：一天可能来好几件，跟那件事没关系 ────────────────────
export const LIFE_EVENTS = [
  { id: 'delivery', odds: 25, slot: 'day', text: '门口放了个快递，不知道谁买的' },
  { id: 'music', odds: 40, slot: 'day', text: '楼下有人放歌，一首循环了很久' },
  { id: 'drill', odds: 35, slot: 'day', text: '隔壁在装修，电钻响了一上午' },
  { id: 'water', odds: 45, slot: 'morning', text: '早上洗澡水忽冷忽热' },
  { id: 'power', odds: 55, slot: 'evening', text: '晚上跳了一次闸，灯闪了两下' },
  { id: 'fridge', odds: 65, slot: 'day', text: '冰箱这两天有点响，嗡嗡的' },
  { id: 'phoneCrack', odds: 70, slot: 'day', text: '手机从床上掉下去，边上磕了个小口' },
  { id: 'shoe', odds: 75, slot: 'day', text: '一只拖鞋找不到了，翻了半天在沙发底下' },
  { id: 'bug', odds: 55, slot: 'evening', text: '屋里飞进来一只虫，她拿书拍了半天' },
  { id: 'rain', odds: 60, slot: 'day', text: '外面下了一阵雨，窗上全是水痕' },
  { id: 'neighbor', odds: 50, slot: 'evening', text: '邻居家在搬家，楼道里一直有响动' },
  { id: 'mailbox', odds: 80, slot: 'day', text: '门缝里塞了张广告，她看都没看就丢了' },
  { id: 'clothes', odds: 45, slot: 'day', text: '晾的衣服干了，她忘了收，又放了一下午' },
  { id: 'stomach', odds: 40, slot: 'morning', text: '早上肚子不太舒服，跑了两趟厕所' }
];

// ── 聊天层面：群里、私聊里会突然发生的事 ────────────────────────────────────
export const CHAT_EVENTS = [
  { id: 'ghost', odds: 30, text: '他上一条说到一半就没影了，过了很久才回' },
  { id: 'fight', odds: 45, text: '群里两个人吵起来了，越吵越难看' },
  { id: 'ignored', odds: 35, text: '她在群里发了一句，没人接' },
  { id: 'praised', odds: 40, text: '有人在群里夸她一句，她高兴了半天' },
  { id: 'nickname', odds: 55, text: '有人给她起了个新外号，她不讨厌' },
  { id: 'forward', odds: 50, text: '有人给她转了个很长的聊天记录' },
  { id: 'deleted', odds: 60, text: '她刚打了一段话又删了，最后只发了个表情' },
  { id: 'question', odds: 25, text: '有人忽然问她一个不好答的问题' }
];

export function rollLifeEvents({ seed = 0, rng = null, previousIds = [], continuity = 0 } = {}) {
  const r = rng || mulberry32(seed || seedOf('life', new Date().toDateString()));
  const n = r() < 0.3 ? 0 : r() < 0.65 ? 1 : r() < 0.9 ? 2 : 3;
  const pool = LIFE_EVENTS.map(ev => ({ v: ev, w: (previousIds?.includes(ev.id) ? 1 - continuity : 1) / ev.odds }));
  const out = [];
  while (out.length < n && pool.length) {
    const ev = pickWeighted(pool, r);
    if (!ev) break;
    out.push(ev);
    pool.splice(pool.findIndex(row => row.v === ev), 1);
  }
  return out;
}

export function rollChatEvents({ seed = 0, rng = null } = {}) {
  const r = rng || mulberry32(seed || seedOf('chat', new Date().toDateString()));
  const n = r() < 0.4 ? 0 : r() < 0.8 ? 1 : 2;
  const pool = CHAT_EVENTS.slice();
  const out = [];
  while (out.length < n && pool.length) {
    const ev = pickWeighted(pool.map((x) => ({ v: x, w: 1 / x.odds })), r);
    if (!ev) break;
    out.push(ev);
    pool.splice(pool.indexOf(ev), 1);
  }
  return out;
}

export function eventsText(list = []) {
  if (!Array.isArray(list) || !list.length) return '';
  return list.map((e) => '**【今天发生的】**' + e.text + '。').join('\n')
    + '\n这是今天真实发生的事，不是给你的题目：**可以提，也可以不提**；'
    + '提就一句，像随口说的；别提成"今天发生了五件事"那种汇报。\n';
}

// ── 身体小状况：抽到了当下发生，过了就过 ────────────────────────────────────
export const BODY_TWISTS = [
  { id: 'cramp', text: '小腿突然抽筋，疼得缩起来，得掰着脚尖缓一会儿', odds: 40 },
  { id: 'stomach', text: '肚子忽然不舒服，得去趟厕所，回来脸色还没缓过来', odds: 60 },
  { id: 'hungry', text: '饿得胃里发空，注意力全在"想吃点什么"上', odds: 25 },
  { id: 'phone', text: '手机没电自动关机了，她过了会儿才发现', odds: 45 },
  { id: 'neck', text: '脖子落枕，一扭头就疼，「啊」一声那种', odds: 55 },
  { id: 'allergy', text: '打了个大喷嚏，连着好几个，眼睛都红了', odds: 70 },
  { id: 'cold', text: '脚一直凉，怎么捂都不热，得把腿缩起来', odds: 30 }
];

export function rollBodyTwist(rng = Math.random) {
  if (rng() > 0.35) return null;
  return pickWeighted(BODY_TWISTS.map((x) => ({ v: x, w: 1 / x.odds })), rng);
}
