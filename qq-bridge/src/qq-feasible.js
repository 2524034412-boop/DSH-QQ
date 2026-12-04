/**
 * 动作可行性：她提一个动作之前，先看自己现在做不做得到。
 *
 * 为什么要这个：模型很容易写出"她跳起来骑上去"——可她这会儿 4 级痛、经期第 2 天、屋里还冷。
 * 所以先算一遍，再让她选：能做 / 勉强 / 不行（并给替代方案）。
 *
 * 判断依据都是已有数据：疲劳、酸痛、疼痛 0-5、经期、穿着、地点、这一场多久。
 */

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, Number.isFinite(Number(v)) ? Number(v) : lo));

/** 动作的"生理需求"画像（不认得的动作按 medium 处理） */
export const ACT_NEEDS = {
  // 体力型
  ride: { stamina: 0.7, space: 0.5, legs: 0.8, prone: false },
  lift: { stamina: 0.9, space: 0.4, legs: 0.4, prone: false, partner: true },
  wall: { stamina: 0.8, space: 0.3, legs: 0.9, prone: false, partner: true },
  standing: { stamina: 0.7, space: 0.4, legs: 0.9, prone: false },
  // 需要空间/地方
  back: { stamina: 0.5, space: 0.6, legs: 0.5, prone: true },
  missionary: { stamina: 0.4, space: 0.5, legs: 0.4, prone: true },
  side: { stamina: 0.3, space: 0.4, legs: 0.3, prone: true },
  // 轻的
  kiss: { stamina: 0.05, space: 0.1, legs: 0, prone: false },
  hand: { stamina: 0.1, space: 0.2, legs: 0.1, prone: false },
  touch: { stamina: 0.1, space: 0.1, legs: 0, prone: false },
  'finger-in': { stamina: 0.2, space: 0.3, legs: 0.3, prone: false },
  // 口
  mouth: { stamina: 0.3, space: 0.2, legs: 0.2, prone: true },
  throat: { stamina: 0.4, space: 0.2, legs: 0.2, prone: true },
  // 极端
  bent: { stamina: 0.6, space: 0.6, legs: 0.7, prone: false },
  deep: { stamina: 0.6, space: 0.5, legs: 0.6, prone: false }
};

const DEFAULT_NEED = { stamina: 0.5, space: 0.4, legs: 0.5, prone: false };

export function needOf(actId = '') {
  const a = String(actId || '').toLowerCase();
  if (ACT_NEEDS[a]) return ACT_NEEDS[a];
  if (/kiss|hug|touch|hand|hold/.test(a)) return ACT_NEEDS.kiss;
  if (/blow|mouth|oral|throat|suck/.test(a)) return ACT_NEEDS.mouth;
  if (/ride|cowgirl|up/.test(a)) return ACT_NEEDS.ride;
  if (/wall|stand|lift|carry/.test(a)) return ACT_NEEDS.wall;
  if (/back|doggy|behind/.test(a)) return ACT_NEEDS.back;
  if (/side|spoon/.test(a)) return ACT_NEEDS.side;
  return DEFAULT_NEED;
}

/**
 * 判一次：现在做这个动作行不行。
 * @param body  { fatigue, soreness, painLevel, cramp }
 * @param cycle { phase }
 * @param place { name, privacy }
 * @param outfit { cover } 0=几乎不挡 1=全挡
 */
export function feasibleOf(actId, { body = {}, cycle = {}, place = {}, outfit = {}, sessionMinutes = 0 } = {}) {
  const need = needOf(actId);
  const fatigue = clamp(Number(body.fatigue) || 0, 0, 1);
  const sore = clamp(Number(body.soreness) || 0, 0, 1);
  const pain = clamp(Number(body.painLevel) || 0, 0, 5);
  const privacy = Number.isFinite(Number(place.privacy)) ? Number(place.privacy) : 0.6;
  const cover = Number.isFinite(Number(outfit.cover)) ? Number(outfit.cover) : 0.5;
  const period = String(cycle.phase || '') === 'period';

  const reasons = [];
  let penalty = 0;

  // 体力
  if (need.stamina >= 0.6) {
    if (fatigue >= 0.75) { reasons.push('你已经没力气了'); penalty += 2; }
    else if (fatigue >= 0.5) { reasons.push('有点撑不住'); penalty += 1; }
    if (sessionMinutes >= 30) { reasons.push('这一场拖太久了'); penalty += 1; }
  }
  // 腿/跪/久站
  if (need.legs >= 0.6) {
    if (pain >= 3) { reasons.push('腿这会儿站不住'); penalty += 2; }
    if (sore >= 0.6) { reasons.push('腰腿是酸的'); penalty += 1; }
  }
  // 疼痛本身：3 级以上禁止"折腾型"
  if (pain >= 4 && need.stamina >= 0.4) { reasons.push('实在难受'); penalty += 3; }
  // 空间
  if (need.space >= 0.5 && privacy <= 0.35) { reasons.push('这地方施展不开'); penalty += 1; }
  // 经期
  if (period && need.stamina >= 0.5) { reasons.push('这几天不适合这么弄'); penalty += 1; }
  // 穿着
  if (cover >= 0.7 && need.stamina >= 0.4) { reasons.push('身上这身不方便'); penalty += 0.5; }

  const level = penalty >= 3 ? 'no' : penalty >= 1 ? 'strained' : 'ok';

  // 替代方案：同"轻一点"的
  const altPool = ['side', 'missionary', 'kiss', 'hand', 'touch', 'mouth'].filter((x) => x !== actId);
  const alternatives = level === 'ok' ? [] : altPool.slice(0, 3);

  return {
    ok: level !== 'no',
    level,
    penalty: Number(penalty.toFixed(1)),
    reasons: [...new Set(reasons)],
    alternatives,
    text: feasibleText(level, reasons, alternatives)
  };
}

function feasibleText(level, reasons, alternatives) {
  if (level === 'ok') return '';
  const why = reasons.length ? reasons.join('、') : '这会儿不太行';
  if (level === 'strained') {
    return '**【这个你有点勉强】**' + why + '。'
      + '**可以答应，但要改**：慢一点、只做一半、或者换个省力的方式（' + alternatives.slice(0, 2).join('、') + '）。'
      + '**说的时候不要报"勉强"，直接说"我可能撑不了太久"这种。**\n';
  }
  return '**【这个真不行】**' + why + '。'
    + '**直接说不**，或者说"现在不行"，然后自己给个替代（' + alternatives.slice(0, 2).join('、') + '）。'
    + '**不用道歉、不用解释一大段**——身体不行就是不行。\n';
}

/** 她提的动作 → 先过一遍这个，再决定要不要接 */
export function proposalText(verdict, actId = '') {
  if (!verdict || verdict.level === 'ok') return '';
  return '**【他/你要的这个动作·先看自己行不行】**（' + (actId || '这个动作') + '）\n' + verdict.text;
}
