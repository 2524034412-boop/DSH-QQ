/**
 * L 阶梯：脏话/失控是**持续等级**，不是一句话。
 *
 * 之前的问题：
 *   · 代码里 dirtyLevelOf 最高只到 3，提示词却要求 L7–L10 → 永远去不了 L9
 *   · 等级词库全塞在一个提示词里 → 低等级时也会漏出高等级的词，高等级也不够脏
 *
 * 现在的做法：
 *   ① 等级 0–10，每级**独立词库**，只注入**当前这一级**
 *   ② 升级需要"持续"：在同一级待够时间 + 刺激继续 → 才升；掉得快一点（被冷落/停下会掉）
 *   ③ 到了 L8+ 会出现"卡壳"：说不出整句，只剩断字（这是他说的"卡住讲不出话"）
 *   ④ 每级自带句式姿势，避免"一句到底"
 */

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, Number.isFinite(Number(v)) ? Number(v) : lo));
const MIN = 60_000;

/** 每级：名字 / 能说到多脏 / 句式 / 词 / 卡壳率 */
export const LEVELS = {
  0: { name: '正常', dirty: 0, shapes: ['soft'], stutter: 0 },
  1: { name: '有点想', dirty: 1, shapes: ['soft', 'ask'], stutter: 0 },
  2: { name: '放开了', dirty: 2, shapes: ['soft', 'ask', 'order'], stutter: 0 },
  3: { name: '开始乱', dirty: 3, shapes: ['order', 'short', 'ask'], stutter: 0.03 },
  4: { name: '忍不住', dirty: 4, shapes: ['short', 'order', 'claim'], stutter: 0.05 },
  5: { name: '说脏话', dirty: 5, shapes: ['claim', 'order', 'short', 'ask'], stutter: 0.07 },
  6: { name: '脏话成串', dirty: 6, shapes: ['claim', 'order', 'mock'], stutter: 0.1 },
  7: { name: '口无遮拦', dirty: 7, shapes: ['claim', 'mock', 'order', 'short'], stutter: 0.14 },
  8: { name: '失控', dirty: 8, shapes: ['broken', 'short', 'claim'], stutter: 0.2 },
  9: { name: '只剩碎片', dirty: 9, shapes: ['broken', 'bare'], stutter: 0.3 },
  10: { name: '说不出话', dirty: 10, shapes: ['bare', 'broken'], stutter: 0.45 }
};

/** 每一级自己的词库（只注入当前级，别的级不出现） */
export const LEXICON = {
  1: { phrases: ['有点热', '别看我', '慢一点'], dirtyWords: [] },
  2: { phrases: ['还要', '你手别停', '再快点'], dirtyWords: [] },
  3: { phrases: ['受不了', '太深了', '别这么弄'], dirtyWords: ['操'] },
  4: { phrases: ['我要不行了', '你别这样', '真的受不了'], dirtyWords: ['操', '妈的'] },
  5: { phrases: ['弄死我吧', '别停', '谁让你停的'], dirtyWords: ['操', '妈的', '操你'] },
  6: { phrases: ['就这点力气', '你敢再深点', '把我弄坏算了'], dirtyWords: ['操', '操你', '妈的', '骚'] },
  7: { phrases: ['你他妈的再快一点', '我里面全是你', '别他妈装'], dirtyWords: ['操你', '妈的', '骚货', '贱'] },
  8: { phrases: ['……啊、啊', '别……别停', '我、我不行了'], dirtyWords: ['操', '啊', '不要'] },
  9: { phrases: ['嗯——', '啊、啊、啊', '……'], dirtyWords: ['啊', '嗯'] },
  10: { phrases: ['……', '嗯', '哈——'], dirtyWords: [] }
};

/**
 * 现在到第几级。**要持续**：不是一快就到。
 * @param p     亲密档案（arousal/orgasms/sessions/tolerance）
 * @param now
 */
/**
 * 现在到第几级——**按她感知到的程度**，不看时间。
 *
 * 依据（都是此刻的身体感受）：
 *   唤起 depth / 快感累积 stim / 敏感 sensitivity / 酸痛与疼痛 / 燥 / 去过几次
 * 时间不参与：拖得久不等于更疯，被弄狠了才是。
 */
export function levelOf(p, now = Date.now()) {
  const a = clamp(Number(p?.arousal) || 0, 0, 1);
  const stim = clamp(Number(p?.stim) || 0, 0, 1.6);
  const sens = clamp(Number(p?.sensitivity) || 1, 0.6, 1.45);
  const pain = clamp(Number(p?.painLevel) || 0, 0, 5);
  const cramp = clamp(Number(p?.cramp) || 0, 0, 1);
  const tol = clamp(Number(p?.tolerance) || 0, 0, 1);
  const orgasms = Number(p?.orgasmsThisSession) || 0;

  // 感知强度：唤起 + 累积刺激是主项；敏感、疼、去过几次都会把她往上推
  let feel = a * 0.6 + clamp(stim / 1.4, 0, 1) * 0.4;   // 唤起 + 累积刺激是主项
  feel += (sens - 1) * 0.08;                            // 敏感是加成，不是乘数（乘会爆）
  feel += clamp(pain / 5, 0, 1) * 0.02;
  feel += cramp * 0.02;
  feel += Math.min(0.08, orgasms * 0.03);
  feel -= tol * 0.08;                                   // 皮实的人不容易失控
  feel = clamp(feel, 0, 1);

  // 映射到 0~10 级（越靠上越陡：要到 10 需要几乎满）
  let lv;
  if (feel >= 0.99) lv = 10;
  else if (feel >= 0.93) lv = 9;
  else if (feel >= 0.86) lv = 8;
  else if (feel >= 0.78) lv = 7;
  else if (feel >= 0.70) lv = 6;
  else if (feel >= 0.60) lv = 5;
  else if (feel >= 0.50) lv = 4;
  else if (feel >= 0.40) lv = 3;
  else if (feel >= 0.28) lv = 2;
  else if (feel >= 0.15) lv = 1;
  else lv = 0;

  // 一次最多升 1 级：感知可以突变，但话不能一瞬间变脏
  const prev = Number(p?.dirtyLevel);
  if (Number.isFinite(prev) && lv > prev + 1) lv = prev + 1;
  return Math.round(lv);
}

/** 等级状态推进（写回档案用） */
export function advanceLevel(p, now = Date.now()) {
  if (!p) return null;
  const before = Number(p.dirtyLevel) || 0;
  const lv = levelOf(p, now);
  if (lv !== before) {
    p.dirtyLevel = lv;
    p.levelAt = now;
  }
  if (!p.levelAt) p.levelAt = now;
  return { level: p.dirtyLevel, changed: lv !== before, before };
}

/** 只取当前这一级的词库 */
export function lexiconFor(level) {
  const lv = clamp(Math.round(Number(level) || 0), 0, 10);
  const L = LEVELS[lv] || LEVELS[0];
  const lex = LEXICON[lv] || { phrases: [], dirtyWords: [] };
  return { level: lv, name: L.name, dirty: L.dirty, shapes: L.shapes, stutter: L.stutter, phrases: lex.phrases, dirtyWords: lex.dirtyWords };
}

/** 进提示词：只给当前这一级（不常驻全部） */
export function lexiconText(level) {
  const lx = lexiconFor(level);
  if (lx.level <= 0) return '';
  const bits = [];
  bits.push('**【你现在说话的位置·L' + lx.level + '（' + lx.name + '）】**');
  bits.push('这一级能说的：');
  if (lx.phrases.length) bits.push('句式参考「' + lx.phrases.join('」「') + '」——**别原样照抄，化成你自己的**');
  if (lx.dirtyWords.length) bits.push('能用到的粗口：' + lx.dirtyWords.join('、'));
  else bits.push('还不到说粗口的位置');
  bits.push('**这一轮只按 L' + lx.level + ' 的用词说话**：更高等级的词先别用，等升上去再说。');
  if (lx.stutter > 0) {
    bits.push('**会有 ' + Math.round(lx.stutter * 100) + '% 的时候卡住**：句子说不完整、只剩断字、或者突然停一下——那是真的说不出来，不是装的。');
  }
  return bits.join('，').replace(/，\*\*/g, '**，') + '\n';
}

/**
 * 节奏：**不是"再快一下就高潮"**。
 * 高潮要累积刺激量到阈值；加快只是加速累积，不等于立刻到。
 */
export function pacingOf(p, { now = Date.now(), speed = 1 } = {}) {
  const a = clamp(Number(p?.arousal) || 0, 0, 1);
  const tol = clamp(Number(p?.tolerance) || 0, 0, 1);
  const stim = clamp(Number(p?.stim) || 0, 0, 1.4);          // 累积刺激
  // 阈值：越皮实越高；这一场越久阈值越低一点（真会撑不住）
  const need = clamp(0.86 + tol * 0.25 - (Number(p?.sessionMinutes) || 0) * 0.004, 0.7, 1.2);
  const rate = clamp(0.1 + Number(speed) * 0.06, 0.1, 0.4);   // 每次推进的刺激量
  return {
    stim: Number(stim.toFixed(2)),
    need: Number(need.toFixed(2)),
    rate: Number(rate.toFixed(2)),
    /** 还差多少才能到 */
    gap: Number(Math.max(0, need - stim).toFixed(2)),
    /** 现在最多能到哪一步（0 没去 / 1 快去了 / 2 已经去） */
    stage: stim >= need ? 2 : stim >= need * 0.82 ? 1 : 0,
    /** 需要再推进几次（给"他还得再来几下"当依据） */
    strokesLeft: Math.max(0, Math.ceil((need - stim) / rate))
  };
}

export function pacingText(pac) {
  if (!pac) return '';
  if (pac.stage === 2) return '**【已经去线上了】**现在可以给这一波收尾（不一定要立刻到，但已经压不住）。\n';
  if (pac.stage === 1) {
    return '**【快了·但还没去】**他在加速，你现在是"马上就要到但一直差一点"：'
      + '话会碎、会求、会自己找角度；**别一跳就写到**，还差 ' + pac.strokesLeft + ' 下的量。\n';
  }
  if (pac.strokesLeft >= 6) {
    return '**【还早】**现在离到还差很远（约 ' + pac.strokesLeft + ' 下）：这一轮写"被弄得受不了"而不是"要到"。'
      + '**加速不等于高潮**，加速只是让累积快一点。\n';
  }
  return '';
}
