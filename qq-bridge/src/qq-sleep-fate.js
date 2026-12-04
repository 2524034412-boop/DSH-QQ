/**
 * 今晚她会怎么睡 —— 把「小概率事件」接到作息上。
 *
 * 为什么要这一层：原来每晚都是"困到 0.72 就睡 7.5 小时"，规整得像排班表。
 * 真人不是这样：多数日子正常，偶尔今天特别困早早就倒了，偶尔舍不得睡硬撑一会儿，
 * 偶尔躺下翻来覆去，偶尔半夜醒一次，偶尔天一亮就醒。
 *
 * 用活动日（北京时间中午换日）取种子 —— 同一天重算结果一致，能复现；
 * 换一天就是另外一套，不用落盘也不会天天一个样。
 */
import { seedOf, mulberry32, activityDayKey } from './qq-chance.js';

const KINDS = [
  // w = 权重（合计 100）
  { id: 'normal', w: 52, name: '正常', delayMin: 0, needAdjH: 0, wakeAdjMin: 0, fragment: false },
  { id: 'early', w: 11, name: '今天特别困，早早就倒了', delayMin: -45, needAdjH: -0.2, wakeAdjMin: -10, fragment: false },
  { id: 'late', w: 16, name: '还有点精神，舍不得睡', delayMin: 60, needAdjH: 0.25, wakeAdjMin: 25, fragment: false },
  { id: 'insomnia', w: 8, name: '躺下翻来覆去', delayMin: 40, needAdjH: -0.9, wakeAdjMin: 5, fragment: true },
  { id: 'midwake', w: 9, name: '半夜会醒一次', delayMin: 0, needAdjH: -0.4, wakeAdjMin: 0, fragment: true },
  { id: 'earlyrise', w: 4, name: '天一亮就醒', delayMin: 0, needAdjH: -1.3, wakeAdjMin: -30, fragment: false }
];

/**
 * @returns {{dayKey,id,name,delayMin,needAdjH,wakeAdjMin,jitterMin,fragmentAfterMin,note}}
 *   delayMin        今晚大概会拖多久才睡（正数 = 舍不得睡，负数 = 早困）
 *   needAdjH        今晚这一觉的额外加减（失眠就是睡不满）
 *   wakeAdjMin      起床再往前/往后挪一点
 *   fragmentAfterMin 睡下多久会醒一次（0 = 不醒）
 */
export function sleepFateOf({ now = Date.now(), debtH = 0 } = {}) {
  const dayKey = activityDayKey(now);
  const rng = mulberry32(seedOf('sleepfate', dayKey));
  const debt = Math.max(0, Math.min(12, Number(debtH) || 0));

  // 权重：欠觉越多越容易早困、也更不容易"舍不得睡"，但失眠的份额会稍微涨一点
  const weights = KINDS.map((k) => {
    let w = k.w;
    if (k.id === 'early') w *= 1 + debt * 0.12;
    if (k.id === 'late') w *= Math.max(0.25, 1 - debt * 0.1);
    if (k.id === 'insomnia') w *= 1 + debt * 0.04;
    return { k, w };
  });
  const total = weights.reduce((s, x) => s + x.w, 0);
  let r = rng() * total;
  let picked = weights[0].k;
  for (const x of weights) { r -= x.w; if (r <= 0) { picked = x.k; break; } }

  // 时间不要整点：±14 分钟的抖动 + 需要时长的 ±0.35h 抖动
  const jitterMin = Math.round(rng() * 28) - 14;
  const needJitterH = Number(((rng() * 0.7) - 0.35).toFixed(2));
  const fragmentAfterMin = picked.fragment ? Math.round(90 + rng() * 170) : 0;

  return {
    dayKey,
    id: picked.id,
    name: picked.name,
    delayMin: picked.delayMin + Math.round(jitterMin / 2),
    needAdjH: Number((picked.needAdjH + needJitterH).toFixed(2)),
    wakeAdjMin: picked.wakeAdjMin + jitterMin,
    jitterMin,
    fragmentAfterMin,
    note: picked.name
  };
}

/** 一段时间之后晚安日记式的说法（给提示词/日志用，别写得太准） */
export function sleepFateText(fate) {
  if (!fate) return '';
  if (fate.id === 'normal') return '今晚大概是正常的一觉。';
  if (fate.id === 'early') return '今天特别困，可能会比平时早就倒下。';
  if (fate.id === 'late') return '今天还有点精神，可能会比平时晚一点才睡。';
  if (fate.id === 'insomnia') return '躺下去可能不太容易睡着，会翻一会儿。';
  if (fate.id === 'midwake') return '半夜大概会醒一次，醒了还能接着睡。';
  if (fate.id === 'earlyrise') return '可能天一亮就醒，睡不满。';
  return '';
}
