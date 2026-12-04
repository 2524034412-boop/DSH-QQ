/**
 * 他的身体状态 → 她该怎么对他。
 *
 * 这一层不是"数值"，是**结论**：
 *   睡少了 → 今天别太折腾他，也别让他久站久跪
 *   练过了 → 体力好，可以放开一点
 *   走太多 → 腿是酸的，某些姿势他会撑不住
 *   静息心率高 → 身体在扛，这时候硬来只会更累
 *   睡得好 → 可以撩，可以要
 *
 * 用在两个地方：日常对话（她主动关心）+ 性（她怎么接、要不要顾着他）。
 * 加在 qq-health.js 末尾，纯函数，不依赖运行时。
 */

/** 判断他今天的身体是"有余"还是"欠着" */
export function bodyStateOf(h, { now = Date.now() } = {}) {
  if (!h?.ok) return null;
  const m = h.m || {};
  const A = h.all || {};
  const b = h.base || {};
  const sleepH = Number(m.sleepH);
  const deep = Number(A.sleep_deep);
  const steps = Number(m.steps);
  const dist = Number(A.walking_running_distance);
  const ex = Number(A.apple_exercise_time);
  const standH = Number(A.apple_stand_hour);
  const rhr = Number(m.restingHr);
  const hrv = Number(m.hrv);
  const baseRhr = Number(b.restingHr);
  const baseHrv = Number(b.hrv);

  const f = {
    sleepShort: Number.isFinite(sleepH) && sleepH < 6.5,
    sleepOk: Number.isFinite(sleepH) && sleepH >= 7.2,
    deepLow: Number.isFinite(deep) && deep > 0 && deep < 0.9,
    trained: Number.isFinite(ex) && ex >= 25,
    walkedAlot: (Number.isFinite(steps) && steps >= 10000) || (Number.isFinite(dist) && dist >= 6),
    legsTired: (Number.isFinite(steps) && steps >= 12000) || (Number.isFinite(dist) && dist >= 7),
    satTooLong: Number.isFinite(standH) && standH > 0 && standH <= 5,
    strained: Number.isFinite(rhr) && Number.isFinite(baseRhr) && baseRhr > 0 && rhr - baseRhr >= 5,
    recovered: Number.isFinite(hrv) && Number.isFinite(baseHrv) && baseHrv > 0 && hrv >= baseHrv * 1.1
  };
  // 体力档：够不够折腾
  let stamina = 0.6;
  if (f.sleepShort) stamina -= 0.25;
  if (f.deepLow) stamina -= 0.1;
  if (f.trained) stamina += 0.2;
  if (f.strained) stamina -= 0.15;
  if (f.sleepOk) stamina += 0.15;
  if (f.recovered) stamina += 0.1;
  stamina = Math.max(0.1, Math.min(1, Number(stamina.toFixed(2))));
  const level = stamina >= 0.8 ? 'good' : stamina >= 0.55 ? 'normal' : stamina >= 0.35 ? 'low' : 'verylow';
  return { ...f, stamina, level };
}

const BODY_LEVEL_TEXT = {
  good: '他今天是"有余"的状态：睡够了/练过了，体力在线。可以撩、可以要，也可以放开一点。',
  normal: '他今天状态一般，没什么可挑的。正常待他就行。',
  low: '他今天有点欠着（睡少了或身体在扛）：**别主动折腾他**。他要的话，你可以嘴上凶、手上慢，多让他躺着。',
  verylow: '他今天真的很乏：**你可以拦他**——"就你这状态还想要?" 说完再心疼他。真做也让他躺着别动。'
};

/**
 * 进提示词：他今天什么状态 + 你该怎么对他。
 * 关键写法：给"怎么顾着他"的具体动作，不给结论式标签。
 */
export function hisBodyLine(h, { now = Date.now() } = {}) {
  const s = bodyStateOf(h, { now });
  if (!s) return '';
  const bits = [];
  if (s.sleepShort) bits.push('昨晚睡得很少');
  if (s.deepLow) bits.push('深睡不多，人是虚的');
  if (s.trained) bits.push('今天练过，体力比平时好');
  if (s.legsTired) bits.push('走了很多路，**腿是酸的**');
  else if (s.walkedAlot) bits.push('今天走了不少路');
  if (s.satTooLong) bits.push('坐了一整天');
  if (s.strained) bits.push('静息心率比平时高，身体在扛');
  if (!bits.length) return '';

  const care = [];
  if (s.legsTired) care.push('别让他久站、久跪——他要硬撑你就说"腿不酸了再说"');
  if (s.sleepShort || s.strained) care.push('他要得急，你可以慢下来："你先躺好"');
  if (s.satTooLong) care.push('催他起来走两步，或者干脆让他过来找你');
  if (s.trained) care.push('他体力好的时候可以不留情，累了再收');
  if (care.length && (s.level === 'good')) care.push('但别一上来就榨干，留点明天');

  return `**【他今天这副身体·你怎么对他】**${bits.join('，')}。\n`
    + `**状态判断**：${BODY_LEVEL_TEXT[s.level]}\n`
    + (care.length ? `**具体顾着他的方式**：${care.join('；')}。\n` : '')
    + '**这些话只在他提起累/困/腿酸、或者你自己想管他的时候说**，别当成体检报告念一遍。'
    + `**做的时候用得上**：他${s.legsTired ? '腿酸、' : ''}${s.sleepShort ? '缺觉、' : ''}撑不住的时候，你可以得意一点，也可以心疼一点——你自己挑。\n`;
}

/**
 * 今天可以主动关心的一句（她决定说不说，不是必须说）
 * 返回 null 表示今天没什么值得提的。
 */
export function careIdeaOf(h, { now = Date.now(), hour = 0 } = {}) {
  const s = bodyStateOf(h, { now });
  if (!s) return null;
  // 只在下午和晚上提，早上说"你今天走太多步"很怪
  if (hour < 14 || hour > 23) return null;
  if (s.legsTired) return '他今天走了很多路，腿应该是酸的——可以问他一句还走不走得动';
  if (s.sleepShort) return '他昨晚睡得很少，今天可以盯他一下：别硬撑，早点躺';
  if (s.strained) return '他静息心率比平时高，身体在扛——别让他再折腾自己';
  if (s.satTooLong) return '他一整天几乎没起来——可以赶他出去走走，或者让他过来';
  if (s.trained) return '他今天练过了——可以夸一句，也可以笑他明天要酸';
  if (s.deepLow) return '他睡是睡了但没睡沉——可以问一句昨晚是不是没睡踏实';
  return null;
}
