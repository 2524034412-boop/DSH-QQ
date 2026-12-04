/**
 * 学真人怎么打字。
 *
 * 她说话"不像人"的一个大头是**节奏和标点**：句子太长、每句都收尾工整、
 * 不连发、不用表情包。这些不用讲道理，直接从真人聊天记录里量出来最准。
 *
 * 这里只学**形状**：句长分布、会不会连发、标点习惯、表情包频率、开头和收尾的样子。
 * **不学内容**：不搬他的口头禅、不冒充他说话、不复述他的句子。
 */

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, Number.isFinite(Number(v)) ? Number(v) : lo));

const EMOJI_RE = /\[\S{1,8}\]|[\u{1F300}-\u{1FAFF}]|[\u{2600}-\u{27BF}]/u;
const STOP_WORDS = new Set(['好的', '然后', '就是', '这个', '那个', '什么', '可以', '不是', '哈哈', '没有',
  '我们', '你们', '他们', '现在', '时候', '因为', '所以', '如果', '但是', '知道', '觉得', '真的']);
const HAS_TEXT_RE = /[\u4e00-\u9fa5A-Za-z0-9]/;
// 附件/@/链接是元数据不是话：`[图片]`、`[表情277]`、`@小鲸鱼`、`http…`
const NOISE_RE = /\[[^\]]{1,12}\]|@\S{1,20}|https?:\/\/\S+/g;
const MEDIA_ONLY_RE = /^(\s*(\[[^\]]{1,12}\]|@\S{1,20}|https?:\/\/\S+)\s*)+$/;
const PUNCT_END_RE = /[。！？!?…~～]$/;

function cleanLine(s) {
  return String(s || '').replace(NOISE_RE, ' ').replace(/\s+/g, ' ').trim();
}

/** 把一段聊天记录量成一份"打字形状" */
export function learnStyle(rows, { minLines = 20, burstGapMs = 90_000 } = {}) {
  const list = (Array.isArray(rows) ? rows : [])
    .filter((r) => r && typeof r.x === 'string' && r.x.trim())
    .map((r) => ({ t: Number(r.t) || 0, x: String(r.x).trim() }))
    .sort((a, b) => a.t - b.t);
  const n = list.length;
  if (n < minLines) return { ok: false, lines: n, need: minLines };

  const lens = [];
  let short = 0; let mid = 0; let long = 0;
  let qOnly = 0; let exclaim = 0; let emoji = 0; let punctEnd = 0; let none = 0;
  let mediaOnly = 0;
  const openers = new Map();
  const enders = new Map();
  const words = new Map();
  const REPLACE = /[\s，。！？、…~～,.!?()（）【】\[\]"'“”‘’]+/;

  for (const r of list) {
    const raw = r.x;
    if (MEDIA_ONLY_RE.test(raw)) { mediaOnly += 1; emoji += 1; continue; }   // 只发了个图/表情：不算一句话
    const s = cleanLine(raw);
    if (!s) { mediaOnly += 1; continue; }
    const len = [...s].length;
    lens.push(len);
    if (len <= 6) short += 1;
    else if (len <= 15) mid += 1;
    else long += 1;
    if (/^[?？]+$/.test(s)) qOnly += 1;
    if (/[!！]/.test(s)) exclaim += 1;
    if (EMOJI_RE.test(raw)) emoji += 1;
    if (PUNCT_END_RE.test(s)) punctEnd += 1;
    if (/^(嗯|哦|啊|行|好|对|是|可以|OK|ok)$/.test(s)) none += 1;

    const head = [...s].slice(0, 2).join('');
    if (head.length >= 2) openers.set(head, (openers.get(head) || 0) + 1);
    const tail = [...s].slice(-2).join('');
    if (tail.length >= 2) enders.set(tail, (enders.get(tail) || 0) + 1);

    for (const w of s.split(REPLACE)) {
      const t = w.trim();
      if (t.length < 2 || t.length > 6) continue;
      if (!HAS_TEXT_RE.test(t)) continue;          // 纯表情/符号不算"说法"
      if (STOP_WORDS.has(t)) continue;
      words.set(t, (words.get(t) || 0) + 1);
    }
  }

  // 连发：同一个人的两条消息之间不到 90 秒，就算"一口气发了几条"
  let bursts = 0;
  for (let i = 1; i < n; i += 1) {
    const gap = list[i].t - list[i - 1].t;
    if (gap > 0 && gap <= burstGapMs) bursts += 1;
  }

  const spoken = Math.max(1, lens.length);          // 真的说了话的条数（只发图/表情的不算）
  const avg = lens.reduce((a, b) => a + b, 0) / spoken;
  const top = (m, k = 6) => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, k)
    .filter(([, c]) => c >= Math.max(2, spoken * 0.02)).map(([w]) => w);

  return {
    ok: true,
    lines: n,
    spoken,
    mediaOnly,
    avgLen: Number(avg.toFixed(1)),
    shortPct: Math.round((short / spoken) * 100),
    midPct: Math.round((mid / spoken) * 100),
    longPct: Math.round((long / spoken) * 100),
    qOnlyPct: Math.round((qOnly / spoken) * 100),
    emojiPct: Math.round((emoji / n) * 100),
    punctEndPct: Math.round((punctEnd / spoken) * 100),
    tinyPct: Math.round((none / spoken) * 100),
    burstPct: Math.round((bursts / Math.max(1, n - 1)) * 100),
    openers: top(openers, 4),
    enders: top(enders, 4),
    words: top(words, 8),
    samples: list.filter((r) => !MEDIA_ONLY_RE.test(r.x))
      .map((r) => cleanLine(r.x))
      .filter((s) => s && [...s].length <= 14).slice(-6)
  };
}

/** 变成一段提示词（只描述形状，不给台词） */
export function styleBriefText(name, p, { maxChars = 420 } = {}) {
  if (!p || p.ok !== true) return '';
  const nm = String(name || '他').slice(0, 12);
  // 先说人话（这些才是她该学的），再把能记住的细节跟上
  const habits = [];
  if (p.avgLen <= 6) habits.push('一句就是一口气，很短');
  else if (p.avgLen <= 12) habits.push('一句十来个字，不长');
  else habits.push('说的话稍微长一点，但也不成段');
  if (p.burstPct >= 70) habits.push('**想到什么就补一条**，几乎不写成一整段');
  else if (p.burstPct >= 40) habits.push('常连着发两三条');
  if (p.punctEndPct <= 15) habits.push('**几乎不写句号**');
  if (p.qOnlyPct >= 5) habits.push('会用单个「？」回人');
  if (p.emojiPct >= 20) habits.push('爱丢表情包/表情符号');
  else if (p.emojiPct >= 5) habits.push('偶尔配一个表情');

  const openers = (p.openers || []).filter((w) => HAS_TEXT_RE.test(w)).slice(0, 2);
  const enders = (p.enders || []).filter((w) => HAS_TEXT_RE.test(w)).slice(0, 2);
  const words = (p.words || []).filter((w) => !openers.includes(w) && !enders.includes(w)).slice(0, 5);

  let out = '**【学他怎么打字】' + nm + '**：' + habits.join('；') + '。';
  if (openers.length) out += ' 他常这么开头：「' + openers.join('」「') + '」；';
  if (enders.length) out += ' 常这么收：「' + enders.join('」「') + '」；';
  if (words.length) out += ' 常挂在嘴边：' + words.join('、') + '。';
  out += '\n**学的是形状，不是内容**：照着这个节奏和长短说话，别搬他的话、别冒充他、别把他的句子复述一遍。\n';
  if (out.length <= maxChars) return out;
  const cut = '**【学他怎么打字】' + nm + '**：' + habits.slice(0, 4).join('；') + '。\n'
    + '**学的是形状，不是内容**：照着这个节奏说话，别搬他的话、别冒充他。\n';
  return cut;
}

/** 两个人一起：合成一段 */
export function learnStyleText({ owner = null, ownerName = '他', friend = null, friendName = '' } = {}) {
  const a = styleBriefText(ownerName, owner);
  const b = friend && friend.ok ? styleBriefText(friendName || '那个群友', friend) : '';
  if (!a && !b) return '';
  return '**【这两个人打字的样子（学形状）】**\n' + a + (b ? b : '');
}
