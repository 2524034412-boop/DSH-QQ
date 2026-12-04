/**
 * 精神意志 vs 物理身体。
 *
 * 人不是被身体决定的：累了还能硬撑、难受着也想要、困到眼睛发涩还能再聊一小时。
 * 所以**精神权重高于身体**（0.62 : 0.38）——身体负责"代价"，不负责"否决"。
 *
 * 三种结果：
 *   mind-wins  精神压过身体 → 想就要，但身体跟不上（会喘、会抖、撑不久）
 *   balanced   两边差不多   → 想要但会讲条件（慢一点、别太久）
 *   body-wins  身体确实压过精神 → 真的不想（这时才是拒绝）
 *
 * 数据来源是**概率抽出来的那套**：day-roll 的性致底子、insatiable、
 * 兴趣排行、心情、今天已经做过多少、长期的忍受度。
 */

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, Number.isFinite(Number(v)) ? Number(v) : lo));
const round = (v, d = 2) => Number(Number(v).toFixed(d));

export function willOf({
  drive = 0.8, rare = '', tolerance = 0, interestTop = '',
  sleepiness = 0.35, mood = '', sessionsToday = 0
} = {}, intero = null) {
  const d = intero?.dim || {};

  // 精神侧
  let mind = clamp(Number(drive) || 0.8, 0, 1.6) * 0.55;
  if (String(rare) === 'insatiable') mind += 0.45;
  if (String(interestTop) === 'sex') mind += 0.12;
  if (/开心|得意|好奇/.test(String(mood))) mind += 0.08;
  if (/难过|委屈/.test(String(mood))) mind -= 0.10;
  mind += clamp(Number(tolerance) || 0, 0, 1) * 0.10;
  mind += clamp((Number(sessionsToday) || 0) / 6, 0, 1) * 0.08;
  mind -= clamp(Number(sleepiness) || 0, 0, 1) * 0.22;
  mind = clamp(mind, 0, 1);

  // 身体侧（乏、痛、困是阻力；燥反过来抵消）
  let body = clamp((Number(d.乏) || 0) * 0.55 + (Number(d.痛) || 0) * 0.35 + (Number(d.困) || 0) * 0.25, 0, 1);
  body = clamp(body - (Number(d.燥) || 0) * 0.3, 0, 1);

  const will = round(clamp(mind * 0.62 + (1 - body) * 0.38, 0, 1), 2);
  const gap = round(mind - body, 2);
  const mode = gap >= 0.22 ? 'mind-wins' : gap <= -0.25 ? 'body-wins' : 'balanced';
  return { mind: round(mind, 2), body: round(body, 2), will, gap, mode };
}

export function willLine(w) {
  if (!w) return '';
  // 身体本来就没事，就别写"硬撑"那套
  if (w.mode === 'mind-wins' && w.body < 0.3) return '';
  if (w.mode === 'mind-wins') {
    return '**【精神压着身体·你就是要】**你现在身体是乏的、可能还难受，**但你就是想要**——'
      + '这种时候不管身体说什么，你还是会过去、会把他拉住。\n'
      + '**但代价要写出来**：撑不久、会喘、手会抖、到一半要停下来缓。'
      + '可以说「我可能撑不了太久」，也可以嘴硬说「没事」然后自己先软下去。\n'
      + '**别写成「我状态很好」**——是硬撑，不是满血。\n';
  }
  if (w.mode === 'body-wins') {
    return '**【身体压过精神·今天真的不行】**不是心情问题，是身体真的跟不上：'
      + '想要也做不了，或者做到一半撑不住。**可以说「今天不行」，不用觉得抱歉。**\n';
  }
  if (w.mode === 'balanced') {
    return '**【想要，但有代价】**你会答应，不过会讲条件：慢一点、别太久、让他多担一点。\n';
  }
  return '';
}
