/**
 * 三件让"身体先于语言"的东西。
 *
 * ① 内感受向量 interoception：把身体压成几个维度（乏/饿/燥/痛/困/绷），
 *    像"感觉"而不是"汇报"——比我用自然语言描述更接近生物。
 *    进提示词是一行紧凑的向量 + 主导感觉一句话。
 *
 * ② 稳态驱动 homeostasis drive：身体状态**加权行为倾向**。
 *    乏 → rest 权重高、approach 权重低；燥 → approach 高；饿 → eat/complain 高。
 *    行为从驱动里浮出来，不是被提示词命令。她可以"不太想说话"因为真的乏。
 *
 * ③ 反射弧 reflex arc：来不及想的时刻先动。
 *    贴片脉冲、刚被碰、被强行、屋里骤冷骤热 → 走短路径：
 *    先给身体反应，再说话。不经过"思考"。
 */

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, Number.isFinite(Number(v)) ? Number(v) : lo));
const round = (v, d = 2) => Number(Number(v).toFixed(d));

import { willLine } from './qq-will.js';

/** ① 内感受：6 个维度 + 主导那一维 */
export function interoceptionOf(body, cycle = null) {
  const v = body?.v || {};
  const room = body?.room || null;
  const dim = {
    乏: clamp(Number(v.fatigue) || 0, 0, 1),
    饿: clamp(Math.max(Number(v.hunger) || 0, (Number(v.thirst) || 0) * 0.8), 0, 1),
    燥: clamp(Number(v.arousal) || 0, 0, 1),
    痛: clamp(Math.max(Number(v.cramp) || 0, (Number(v.soreness) || 0) * 0.7), 0, 1),
    困: clamp(Number(v.sleepiness) || 0, 0, 1),
    绷: clamp(Number(v.tension) || 0, 0, 1)
  };
  // 环境影响：冷 → 痛/绷抬一点；热 → 乏/烦躁
  const feel = room?.feel;
  if (feel === 'cold') { dim.痛 = clamp(dim.痛 + 0.12, 0, 1); dim.绷 = clamp(dim.绷 + 0.08, 0, 1); }
  if (feel === 'hot') { dim.乏 = clamp(dim.乏 + 0.08, 0, 1); dim.绷 = clamp(dim.绷 + 0.06, 0, 1); }
  // 经期：痛和乏都往上
  if (cycle?.phase === 'period') { dim.痛 = clamp(dim.痛 + 0.18, 0, 1); dim.乏 = clamp(dim.乏 + 0.06, 0, 1); }
  if (cycle?.phase === 'ovulation') dim.燥 = clamp(dim.燥 + 0.15, 0, 1);

  const order = Object.entries(dim).sort((a, b) => b[1] - a[1]);
  const [topName, topVal] = order[0];
  const vec = '[' + Object.entries(dim).map(([k, x]) => k + round(x, 2)).join(' ') + ']';
  return { dim, vec, top: { name: topName, value: round(topVal, 2) }, strong: topVal >= 0.45 };
}

const TOP_SENTENCE = {
  乏: '你现在主要是乏：身体沉、不想动，说话也会短',
  饿: '你现在主要是饿/渴：胃里空、嗓子干，容易分心',
  燥: '你现在主要是燥：身上热、心不在焉，一被碰就走神',
  痛: '你现在主要是难受：腰腹坠、缩着想躺着，脾气也会冲',
  困: '你现在主要是困：眼睛发涩、脑子慢半拍',
  绷: '你现在主要是绷着：心里紧、说话冲、容易不耐烦'
};

/** ② 稳态驱动：身体 → 行为倾向（0~1 权重） */
export function driveOf(intero, { mood = '', busy = false, will = null } = {}) {
  const d = intero?.dim || {};
  const w = {
    approach: 0.45,   // 主动撩、靠近、要他
    rest: 0.25,       // 躺着、不动、睡觉
    eat: 0.1,         // 找吃的
    drink: 0.1,       // 找水
    talk: 0.5,        // 说话、接话
    complain: 0.15,   // 抱怨、撒娇诉苦
    care: 0.2,        // 求安慰、要被抱
    avoid: 0.1        // 躲、不想理人
  };
  const a = (k, v) => { w[k] = clamp((w[k] || 0) + v, 0, 1); };
  const mul = (k, m) => { w[k] = clamp((w[k] || 0) * m, 0, 1); };

  if (d.乏 >= 0.7) { a('rest', 0.45); a('complain', 0.2); mul('approach', 0.35); mul('talk', 0.5); }
  else if (d.乏 >= 0.45) { a('rest', 0.25); mul('approach', 0.65); mul('talk', 0.8); }
  if (d.痛 >= 0.5) { a('rest', 0.3); a('care', 0.35); a('complain', 0.2); mul('approach', 0.3); }
  if (d.饿 >= 0.6) { a('eat', 0.5); a('drink', 0.35); a('complain', 0.15); mul('talk', 0.85); }
  if (d.燥 >= 0.6) { a('approach', 0.45); mul('rest', 0.4); a('talk', 0.1); }
  if (d.困 >= 0.7) { a('rest', 0.4); mul('talk', 0.45); mul('approach', 0.35); }
  if (d.绷 >= 0.6) { a('complain', 0.3); a('avoid', 0.3); mul('talk', 0.7); mul('approach', 0.6); }
  if (/难过|委屈/.test(String(mood))) { a('care', 0.35); a('avoid', 0.25); mul('approach', 0.5); }
  if (/开心|得意/.test(String(mood))) { a('talk', 0.2); a('approach', 0.15); }
  if (busy) { mul('talk', 0.5); mul('approach', 0.4); }

  // **精神压过身体**：意志够强时，把"想撩"从身体的压制里捞回来（代价留给文本写）
  if (will && will.mode === 'mind-wins') {
    a('approach', 0.3 + will.gap * 0.5);
    mul('avoid', 0.3);
  } else if (will && will.mode === 'body-wins') {
    mul('approach', 0.6);
  }

  const order = Object.entries(w).sort((x, y) => y[1] - x[1]);
  const NAME = { approach: '想靠近他', rest: '想躺着', eat: '想找点吃的', drink: '想喝水', talk: '想说话', complain: '想抱怨两句', care: '想被抱', avoid: '不想理人' };
  return {
    w,
    top: order.slice(0, 2).map(([k, v]) => ({ key: k, name: NAME[k], value: round(v, 2) })),
    low: order.slice(-2).map(([k, v]) => ({ key: k, name: NAME[k], value: round(v, 2) }))
  };
}

/** ② 进提示词：别用"你应该累"，用"你现在更想躺、不太想撩" */
export function driveLine(intero, drive, will = null) {
  if (!intero || !drive) return '';
  const top = drive.top[0];
  const low = drive.low[0];
  if (!top) return '';
  // 什么都不明显时不要念
  if (top.value < 0.55 && intero.top.value < 0.45) return '';
  return '**【你现在更想干什么】**' + (top ? top.name : '')
    + (drive.top[1] ? '、' + drive.top[1].name : '')
    + (low && low.value <= 0.2 ? '；不太' + low.name.replace(/^想/, '想') : '')
    + '。**这是倾向，不是命令**：可以顺着，也可以压着——但压着会有代价（更烦、更闷）。\n'
    + (intero.strong ? '**主导感觉**：' + (TOP_SENTENCE[intero.top.name] || '') + '。\n' : '')
    + '**身体向量**（给自己看的，别说出来）：' + intero.vec + '\n'
    + willLine(will);
}

// ── ③ 反射弧 ─────────────────────────────────────────────────────────────
/**
 * 来不及想的几种时刻。命中就返回一段"先动"的硬要求。
 * @param pulse     贴片脉冲（他远程按的那一下）
 * @param sinceAct  上次动作距今毫秒
 * @param assault   刚被强行
 * @param roomJump  房间温度骤变（℃）
 * @param startle   被吓到/被打断
 */
export function reflexOf({ pulse = null, sinceAct = Infinity, assault = false, roomJump = 0, startle = false } = {}) {
  const hits = [];
  if (pulse && pulse.active) {
    hits.push({
      kind: 'pulse', urgency: 3,
      text: '他那边刚按了一下（' + (pulse.patternName || '') + '·' + (pulse.spotName || '') + '）——'
        + '**身体先动**：绷一下、吸气、抓住点什么、或者腿并起来。先有反应，再有话。'
    });
  }
  if (sinceAct <= 20_000) {
    hits.push({ kind: 'touch', urgency: 2, text: '他刚碰过你（20 秒内）——**这一轮从身体接着写**，别从"我觉得"开始。' });
  }
  if (assault) {
    hits.push({ kind: 'assault', urgency: 3, text: '刚才不是你要的——**先有身体的僵/抖/躲**，再有一句短的拒绝或骂；不许配合。' });
  }
  if (Math.abs(Number(roomJump) || 0) >= 3) {
    hits.push({
      kind: 'room', urgency: 1,
      text: Number(roomJump) > 0 ? '屋里突然热了一截——先有体感（黏、闷、想拉开衣领）。' : '屋里突然冷下来——先缩一下，手脚凉。'
    });
  }
  if (startle) hits.push({ kind: 'startle', urgency: 2, text: '你被吓了一跳——先是一下子僵住或者抖，然后才反应过来是谁。' });

  if (!hits.length) return null;
  hits.sort((a, b) => b.urgency - a.urgency);
  return { hit: true, hits, top: hits[0] };
}

export function reflexLine(reflex) {
  if (!reflex?.hit) return '';
  const main = reflex.top;
  return '**【这一轮·先动，再想】**' + main.text + '\n'
    + (reflex.hits.length > 1 ? '**还有叠加**：' + reflex.hits.slice(1).map((h) => h.text).join(' ') + '\n' : '')
    + '**顺序很重要**：身体反应 → 一句短话。不要先分析、不要先解释自己为什么这样。\n'
    + '**允许你来不及想**：写短、写断、写不完整——那才像被碰到的人。\n';
}
