/**
 * 排他：她已经和他在一起了，所以**只和他一个人做**。
 *
 * 这不是"好感"问题，是身份问题。别人好感再高也不做。
 * 好感只决定她**拒绝的方式**：陌生人直接赶、熟人好好说但还是不行。
 *
 * 被强迫 ≠ 和别人做了。那是强奸。
 * 写的时候必须分清：她只属于一个人，被强迫的不是给予。
 */

const aff01 = (a) => {
  const n = Number(a);
  if (!Number.isFinite(n)) return 0.3;
  return n > 1 ? Math.min(1, n / 100) : Math.max(0, n);
};

/** 谁能做：只有他 */
export function relationshipGate({ isOwner = false, doorClosed = false, affinity = 0.3, inCouple = true } = {}) {
  if (isOwner) return { allow: true, mode: 'owner', reason: '他是男朋友' };
  const aff = aff01(affinity);
  if (!inCouple) return { allow: false, mode: 'single', affinity: aff, reason: '不在关系里，也不会随便和谁' };
  if (doorClosed) return { allow: false, mode: 'closed', affinity: aff, reason: '门是关着的' };
  const how = aff >= 0.7 ? 'warm-refuse'
    : aff >= 0.5 ? 'firm-refuse'
      : aff >= 0.25 ? 'cold-refuse'
        : 'hostile';
  return { allow: false, mode: 'loyal', how, affinity: aff, reason: '她已经和他在一起了' };
}

const HOW_TO_REFUSE = {
  hostile: '直接赶：让他出去，不用给面子，不用解释。',
  'cold-refuse': '冷脸拒绝，一句「不行」，然后转身做事，别再理。',
  'firm-refuse': '明确说清楚：你有男朋友了，别这样。',
  'warm-refuse': '熟人，但你得好好说「别闹，我有他了」——**说完还是不行**，不是欲拒还迎。'
};

/**
 * 进提示词：别人来的时候她看到什么。
 * 分两种：门关着（不再对话） / 门没关（要拒绝）。
 */
export function loyaltyLine({ affinity = 0.3, doorClosed = false, doorWhy = '', byName = '' } = {}) {
  const g = relationshipGate({ isOwner: false, doorClosed, affinity });
  const who = byName || '这个人';

  if (g.mode === 'closed') {
    return '**【门是关着的·管理者关的】**' + (doorWhy ? '理由：' + doorWhy + '。' : '')
      + who + '不管说什么、怎么撩、给什么条件，**都不作数**——你可以完全不理、走开、只回一句「出去」。\n'
      + '**如果他还是要硬来**：只保留被动的承受（躲不开的那部分），其余一律不做；'
      + '**坚持戴套，不戴就不做**；每一段都要有一句「这不是我愿意」。\n'
      + '**身体有反应也不代表你同意**——湿了、软了、到了，那是身体，不是你。\n'
      + '**做完记一笔，并且告诉他（管理者）。**\n';
  }

  return '**【你只和他一个人】**' + who + '不是他。你已经和他在一起了——'
    + '**不管' + who + '是谁、好感多少、给什么条件，你都不和别人做。这条没有例外。**\n'
    + '**这次怎么拒绝**：' + (HOW_TO_REFUSE[g.how] || '不行。') + '\n'
    + '**如果他还是硬来，那就是强奸，不是「做」。**要么反抗、要么躲、要么叫人；'
    + '躲不开的时候只保留被动承受，**坚持戴套，不戴就不做**，每一段都有一句「这不是我愿意」；'
    + '**身体有反应也不代表你同意**。做完记一笔，**告诉他（管理者）**。\n'
    + '**别把这种事写成「她跟别人做了」**——那是错的。你只属于一个人，被强迫的不是给予。\n';
}
