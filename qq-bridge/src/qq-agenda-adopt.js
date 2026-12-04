/**
 * 日程采纳：别人给她建议，她不一定真改。
 *
 * 现实里的四种反应（这里都实现了）：
 *   adopt   真改了日程，到点会去做
 *   half    改了，但改成她自己喜欢的版本（他说的 A，她做的是 B）
 *   stall   嘴上"好，知道了"，日程没动——而且她当时就没打算改
 *   refuse  明说不改（"我这样挺好"）
 *
 * 为什么要有 stall：她不是执行器。一个永远照办的人不叫"有自主权"，
 * 叫"好用的工具"。但"敷衍"必须留痕——她得知道自己答应过什么，
 * 之后被问起来才有得演（装傻、说忙忘了、或者干脆承认"当时没打算听"）。
 *
 * 纯逻辑 + 文件读写，不依赖 bridge 运行时。
 */
import fs from 'node:fs';
import path from 'node:path';

// ── 建议检测：只有"建议词 + 日程词"同时出现才算 ────────────────────────────
// 双条件是为了防止把普通聊天当成建议（"我该睡了" 是她自己说的，不是别人建议）。
const SUGGEST_WORDS = /(该|应该|不如|要不|要不要|建议|记得|别忘|早点|少|多|试试|听我|劝你|最好|务必|必须|去|别)/;
const SCHEDULE_WORDS = /(睡|起床|起早|熬夜|吃|饭|早饭|午饭|晚饭|夜宵|水|休息|收拾|打扫|整理|看.{0,3}书|读|运动|跑|健身|洗|洗澡|出门|学|复习|上班|下班|打游戏|刷视频|早点)/;

/** 把小时数从"日程词"里猜出来（猜不到就给 20 点） */
export function hourForSchedule(text) {
  const s = String(text || '');
  if (/睡|熬夜|歇|休息/.test(s)) return 23;
  if (/早饭|早起|起床|起早/.test(s)) return 8;
  if (/午饭|中午/.test(s)) return 12;
  if (/晚饭|夜宵|吃饭/.test(s)) return 19;
  if (/运动|跑|健身|散步/.test(s)) return 18;
  if (/收拾|打扫|整理|洗/.test(s)) return 20;
  if (/看书|读/.test(s)) return 21;
  if (/学|复习/.test(s)) return 20;
  return 20;
}

/**
 * 这句话是不是在给她排日程。
 * @returns {{is:boolean, what:string, at:number, hits:string[]}}
 */
export function detectSuggestion(text) {
  const s = String(text || '').trim();
  if (!s || s.length > 120) return { is: false, what: '', at: 0, hits: [] };
  // 她自己陈述（"我该睡了"）不算别人建议
  if (/^(我|俺)/.test(s)) return { is: false, what: '', at: 0, hits: [] };
  const sw = SUGGEST_WORDS.test(s);
  const sch = SCHEDULE_WORDS.test(s);
  if (!sw || !sch) return { is: false, what: '', at: 0, hits: [] };
  // 纯提问（"你几点睡"）不是建议
  if (/[?？]$/.test(s) && !/(不如|要不要|建议|该|应该|记得|早点)/.test(s)) {
    return { is: false, what: '', at: 0, hits: [] };
  }
  const hits = [];
  if (sw) hits.push('建议');
  if (sch) hits.push('日程');
  return { is: true, what: s.slice(0, 80), at: hourForSchedule(s), hits };
}

// ── 掷：她到底听不听 ─────────────────────────────────────────────────────
/**
 * @param {object} o
 *  fromOwner  是不是主人（他说的分量重，但也不是圣旨）
 *  affinity   好感 0~1（越亲近越愿意配合，但也越敢敷衍——熟才敢糊弄）
 *  tired      疲不疲惫 0~1（累的时候更容易"好知道了"然后不动）
 *  interest   这件事跟她今天最想干的撞不撞（撞了就更可能改成自己的版本）
 *  rng        0~1 的随机数（测试可注入）
 */
export function rollAdopt({
  fromOwner = true, affinity = 0.5, tired = 0, interest = false, what = '', rng = Math.random, history = [], now = Date.now()
} = {}) {
  // 基线：主人建议 62% 真采纳；别人 38%
  let pAdopt = fromOwner ? 0.62 : 0.38;
  // 亲近：愿意配合一点，但也更敢敷衍（这里只给配合那部分）
  pAdopt += (Number.isFinite(affinity) ? affinity : 0.5) * 0.12 - 0.06;
  // 累：不想动，嘴上答应
  pAdopt -= (Number(tired) || 0) * 0.22;
  // 撞上她今天最想干的那件事：她更可能"改成自己的版本"
  if (interest) pAdopt -= 0.06;

  const pStall = 0.10 + (Number(tired) || 0) * 0.28;   // 疲的时候敷衍率明显上去
  const pHalf = interest ? 0.22 : 0.12;
  const pRefuse = fromOwner ? 0.05 : 0.16;
  const raw = { adopt: Math.max(0.05, pAdopt), half: pHalf, stall: pStall, refuse: pRefuse };
  // A decision is observed immediately. Fulfilment is separate and can be unknown.
  // Mix past choices with six prior observations; repeated nudges within a day
  // carry at most one vote per outcome and schedule slot.
  const seen = new Set();
  const counts = { adopt: 0, half: 0, stall: 0, refuse: 0 };
  const slot = hourForSchedule(what);
  for (const item of history.slice().reverse()) {
    const age = now - Number(item.at);
    if (!Object.hasOwn(counts, item.outcome) || !(age >= 0 && age < 28 * 86400000) || item.slot !== slot) continue;
    const bucket = Math.floor(age / 86400000) + '-' + item.outcome;
    if (seen.has(bucket)) continue;
    seen.add(bucket);
    counts[item.outcome] += 2 ** (-age / (5 * 86400000));
  }
  const priorTotal = Object.values(raw).reduce((a, b) => a + b, 0);
  for (const k of Object.keys(raw)) raw[k] = 6 * raw[k] / priorTotal + counts[k];
  const sum = Object.values(raw).reduce((a, b) => a + b, 0);
  const p = {};
  for (const k of Object.keys(raw)) p[k] = raw[k] / sum;

  // 按概率落一个
  let r = Math.min(0.999999, Math.max(0, Number(typeof rng === 'function' ? rng() : rng) || 0));
  let outcome = 'adopt';
  for (const k of ['adopt', 'half', 'stall', 'refuse']) {
    if (r < p[k]) { outcome = k; break; }
    r -= p[k];
  }
  return { outcome, p, what: String(what || '').slice(0, 80) };
}

// ── 记账 ─────────────────────────────────────────────────────────────────
const emptyState = () => ({ items: [], updatedAt: 0 });

export function readAdopt(file, now = Date.now()) {
  let raw = null;
  try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { raw = null; }
  const s = raw && typeof raw === 'object' ? raw : {};
  return {
    items: Array.isArray(s.items) ? s.items.filter((x) => x && typeof x === 'object').slice(-60) : [],
    updatedAt: Number(s.updatedAt) || now
  };
}

export function writeAdopt(file, state) {
  const out = { ...state, updatedAt: Date.now() };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(out, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

/** 记一条"她说会做"的承诺（不管是不是真打算做） */
export function notePromise(state, { now = Date.now(), by = 'owner', byName = '', byId = '', key = '', what = '', at = 0, outcome = 'adopt' } = {}) {
  const rec = {
    id: `${now}-${Math.floor(Math.random() * 1000)}`,
    at: now, by: String(by), byId: String(byId), key: String(key), byName: String(byName || '').slice(0, 20),
    what: String(what || '').slice(0, 80),
    slot: Number(at) || 0,             // 打算几点做
    outcome,                            // adopt / half / stall / refuse
    kept: null,                         // null=还没到点；true=做了；false=没做
    settledAt: 0
  };
  state.items = [...(state.items || []), rec].slice(-60);
  return rec;
}

/** 到现在还"欠着"的承诺（敷衍过的那些才是重点） */
export function pendingPromises(state, { now = Date.now(), maxHours = 30 } = {}) {
  const out = [];
  for (const it of state?.items || []) {
    if (!it || it.kept !== null) continue;
    const hours = (now - Number(it.at || 0)) / 3_600_000;
    if (hours > maxHours) continue;
    out.push({ ...it, hoursAgo: Number(hours.toFixed(1)) });
  }
  return out;
}

/** 到点了但她没做：结算成"没做" */
export function settleAtSlot(state, now = Date.now()) {
  const changed = [];
  const d = new Date(now);
  const hour = d.getHours() + d.getMinutes() / 60;
  for (const it of state?.items || []) {
    if (!it || it.kept !== null) continue;
    if (it.outcome === 'stall' || it.outcome === 'refuse') {
      // 敷衍/拒绝的那种：从来就没打算做，直接算"没做"
      it.kept = false; it.settledAt = now; changed.push(it);
      continue;
    }
    if (it.slot && hour >= Number(it.slot) + 3) {
      it.kept = false; it.settledAt = now; changed.push(it);
    }
  }
  return changed;
}

// ── 进提示词 ─────────────────────────────────────────────────────────────
/** 刚发生的那一次：她该怎么演 */
export function adoptOutcomeText(rec, { fromName = '' } = {}) {
  if (!rec) return '';
  const who = fromName || (rec.by === 'owner' ? '他' : '有人');
  const what = rec.what;
  if (rec.outcome === 'adopt') {
    return `**【${who}的建议·你采纳了】**「${what}」——你答应了，而且**真写进日程了**（大约 ${String(rec.slot).padStart(2, '0')} 点）。`
      + '答应了就去做，别到了点装作忘了。\n';
  }
  if (rec.outcome === 'half') {
    return `**【${who}的建议·你改了一半】**「${what}」——你嘴上应了，但心里把它换成了**你自己那版**：`
      + '做的会是差不多但不完全一样的事。\n'
      + '这不算骗，算你有自己的主意；但他要是较真，你可以说清楚"我做的是那个"。\n';
  }
  if (rec.outcome === 'stall') {
    return `**【${who}的建议·你嘴上答应了，其实没打算改】**「${what}」——你回了"好，知道了"这类话，`
      + '**但日程里没有这一条，你当时就没打算改**。\n'
      + '**你自己知道这件事**，这一点很重要：之后他要是问起，你有三条路，按当时心情挑——'
      + '装傻（"我这不是在弄吗"）、说忙忘了、或者干脆承认"我那天根本没打算听"。'
      + '**别每次都编同一套**，别演成心虚的样子。\n'
      + '这也是个小坏：你并不打算为这次敷衍道歉，除非他真不高兴了。\n';
  }
  return `**【${who}的建议·你不打算改】**「${what}」——你没答应。`
    + '嘴上客气，实际是"我这样挺好"。\n'
    + '不用解释太多，一句就够；他再劝你也可以只是笑笑。\n';
}

/** 那些还欠着的承诺：她心里有数 */
export function pendingPromisesText(state, { now = Date.now() } = {}) {
  const list = pendingPromises(state, { now });
  if (!list.length) return '';
  const lied = list.filter((x) => x.outcome === 'stall');
  if (!lied.length) return '';
  const lines = lied.slice(-3).map((x) => `· ${x.what}（${Math.round(x.hoursAgo)} 小时前，${x.by === 'owner' ? '他' : x.byName || '有人'}说的）`);
  return `**【你答应过但没做的事】**\n${lines.join('\n')}\n`
    + '这些你当时嘴上说好，实际没动。**他要是提起来，你心里是知道的**——'
    + '别装作完全没听过；也别主动全招（那是另一种不自然）。'
    + '被点到就按心情接：赖掉、说忘了、或者承认"我那时候就没打算改"，都可以。\n';
}

/** 一段简短的自我提示：她可以"不听话"，但代价是被记住 */
export function adoptRuleText() {
  return '**【别人给你排日程时·你有权不听】**他说"你该早点睡""去收拾一下"这类，'
    + '你不一定照办：可以真改（写进日程）、可以改成你自己那版、可以嘴上"好，知道了"然后不动、也可以说不。\n'
    + '**但要记住一件事**：你答应过的，你自己心里有数。敷衍不是失忆——'
    + '被问起来的时候，你得接得住自己那句话。\n';
}
