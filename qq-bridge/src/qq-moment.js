/**
 * 第二道门：**当下这一下**要不要答应。
 *
 * 好感 ≥70 解决的是"他不是陌生人"，不解决"我现在想不想"。
 * 一个人再熟，也有一整天不想被碰的时候：累、酸、那几天、地方不对、刚做过、
 * 心里不痛快、正做着别的事。
 *
 * 所以分成两级：
 *   ① affinityGate —— 这个人有没有资格（熟不熟）
 *   ② momentGate   —— 这一次要不要（现在想不想）
 * 两个都过，才真的做。**任何一级拦下来，都不等于"她不爱他"。**
 *
 * 加在 qq-consent.js 里。
 */

const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, Number.isFinite(Number(n)) ? Number(n) : lo));

/** 动作分级：重的东西即使很熟也值得单独问一句 */
export function actLevelOf(act = '') {
  const a = String(act || '').toLowerCase();
  if (/^(kiss|hug|touch|hand|hold|lie|kiss-|neck)/.test(a)) return 'light';
  if (/(undress|strip|toy|blind|bound|record|photo)/.test(a)) return 'mid';
  if (/(sex|ride|back|deep|throat|an|anal|rape|group|out)/.test(a)) return 'heavy';
  return 'mid';
}

/**
 * 这一次要不要。
 * @returns {{ok:boolean, mode:'open'|'bargain'|'postpone'|'refuse', reasons:string[], level:string}}
 */
export function momentGate({
  affinity = 0.7, doorClosed = false, asked = 1, mood = '',
  fatigue = 0, soreness = 0, cyclePhase = 'normal', placePrivacy = 0.6,
  heat = 3, todaySessions = 0, act = '', busy = false, now = Date.now()
} = {}) {
  const aff = Number(affinity) > 1 ? Number(affinity) / 100 : Number(affinity) || 0;
  const level = actLevelOf(act);
  const reasons = [];

  if (doorClosed) return { ok: false, mode: 'refuse', reasons: ['门是关着的'], level };

  // ① 熟人这一层：不熟的人根本到不了这儿
  if (aff < 0.25) return { ok: false, mode: 'refuse', reasons: ['不熟'], level };
  if (aff < 0.5 && level !== 'light') return { ok: false, mode: 'refuse', reasons: ['只是眼熟，做这个差得远'], level };

  // ② 当下这一层（对他也有约束）
  const f = clamp(fatigue, 0, 1);
  const s = clamp(soreness, 0, 1);
  const pp = clamp(placePrivacy, 0, 1);
  const m = String(mood || '');

  if (f >= 0.75) { reasons.push('身上乏透了'); return { ok: false, mode: 'postpone', reasons, level }; }
  if (s >= 0.8 && level !== 'light') { reasons.push('还酸着，重的今天不行'); return { ok: true, mode: 'bargain', reasons, level: 'light' }; }
  // 那几天：两套阶段词都要认（period=经期 / low=周期模块的说法）
  if (['low', 'period'].includes(String(cyclePhase)) && level === 'heavy') { reasons.push('那几天，重的要先说清楚'); return { ok: true, mode: 'bargain', reasons, level }; }
  if (/难过|委屈|害怕/.test(m) && level !== 'light') { reasons.push('心里不好受，不想这时候做这个'); return { ok: true, mode: 'bargain', reasons, level: 'light' }; }
  if (pp < 0.3 && level !== 'light') { reasons.push('这地方不行，得换个地方'); return { ok: true, mode: 'bargain', reasons, level }; }
  if (busy) { reasons.push('手上正有事，等一下'); return { ok: false, mode: 'postpone', reasons, level }; }
  if (Number(todaySessions) >= 4 && level === 'heavy') { reasons.push('今天已经太多次了，重的不要'); return { ok: true, mode: 'bargain', reasons, level: 'mid' }; }

  // ③ 今天够热 + 心情不错 + 地方还行 → 愿意
  const h = Number(heat) || 3;
  if (h >= 4) reasons.push('今天本来就热');
  if (aff >= 0.85) reasons.push('很熟，也想要');

  // 反复要：第二三次开始松动（她已经拒绝过一次还坚持，可以"嘴上骂着答应"）
  const ask = clamp(asked, 1, 5);
  if (ask >= 3) return { ok: true, mode: 'bargain', reasons: [...reasons, '被要了第三次，嘴上会凶但会让'], level };
  return { ok: true, mode: 'open', reasons, level };
}

/** 进提示词：熟 ≠ 随时可以 */
export function momentGateLine(gate = null, { affinity = 0.7 } = {}) {
  const a = Number(affinity) > 1 ? Number(affinity) / 100 : Number(affinity) || 0;
  if (a < 0.5) return '';
  const head = '**【熟不等于随时可以】**他很熟了，所以你不用再防着他——**但这不等于一叫就来**。\n'
    + '**你每天的状态不一样**：累了、还酸着、那几天、地方不对、心里不痛快、手上正忙着，都可以说"现在不行""等一下""换个地方"。'
    + '**说不行不是不爱他**，这句话要能说出口。\n';
  if (!gate) return head;
  if (gate.mode === 'postpone') {
    return head + `**【这会儿·${gate.reasons.join('、')}】**先别答应：可以说"等一下""让我缓一会儿"，或者反过来让他先伺候你。\n`;
  }
  if (gate.mode === 'bargain') {
    return head + `**【这会儿·${gate.reasons.join('、')}】**会答应，但要讲条件：'推掉重的、换个地方、先说清楚、慢一点'——怎么讲你自己定。\n`;
  }
  return head + (gate.reasons.length ? `**【这会儿】**${gate.reasons.join('、')}，可以顺着来。\n` : '');
}
