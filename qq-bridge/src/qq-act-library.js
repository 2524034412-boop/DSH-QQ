/**
 * 动作库：她/他做过的动作会被记下来，反应好的会被起名字，进她自己的库。
 *
 * 为什么这么做：
 *   · 现在的动作是写死的清单（ALL_ACT_IDS），她"自己发明的"留不下来
 *   · 记下来之后，第二次遇到同一个动作，她会有"上次这样你受不了"的记忆
 *   · 反应特别好（或特别受不了）的，她会自己给它起个名字——名字是她起的，就活了
 *
 * 数据结构（state/act-library.json）：
 *   acts: [{ id, name, by, firstAt, lastAt, count, score, tags, notes[] }]
 *   pending: [{ id, text, by, at, reaction }]     —— 还没起名字的新动作
 */

import fs from 'node:fs';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, Number.isFinite(Number(v)) ? Number(v) : lo));
const round = (v, d = 2) => Number(Number(v).toFixed(d));

const empty = () => ({ updatedAt: 0, acts: [], pending: [] });

export function readActLibrary(file, fsMod = fs) {
  try {
    const j = JSON.parse(fsMod.readFileSync(file, 'utf8'));
    return {
      updatedAt: Number(j.updatedAt) || 0,
      acts: Array.isArray(j.acts) ? j.acts : [],
      pending: Array.isArray(j.pending) ? j.pending : []
    };
  } catch { return empty(); }
}

export function writeActLibrary(file, lib, fsMod = fs) {
  const out = { ...lib, updatedAt: Date.now() };
  try { fsMod.writeFileSync(file, JSON.stringify(out), 'utf8'); } catch {}
  return out;
}

/** 反应评分：0~1（0.5 = 一般，0.8+ = 很受用，0.2- = 不喜欢） */
export function scoreOf(reaction) {
  const r = String(reaction || '');
  if (!r) return 0.5;
  // 先判"真的不喜欢"（这是负向），再判"受不了/不行了"（那个是正向的过载）
  if (/不喜欢|不想要|难受|太重|太酸|好疼|别这样|讨厌/.test(r)) return 0.25;
  if (/一般|还行|没什么|无所谓/.test(r)) return 0.45;
  if (/喜欢|还要|再来|特别|想要/.test(r)) return 0.9;
  if (/受不了|不行了|不行|叫出来|腿软|抖|求|去了|瘫|撑不住|要坏/.test(r)) return 0.85;
  return 0.55;
}

/** 记一次动作（同一动作累加次数和平均分） */
export function recordAct(lib, { id = '', text = '', by = 'him', reaction = '', now = Date.now() } = {}) {
  const key = String(id || text || '').trim();
  if (!key) return lib;
  const s = scoreOf(reaction);
  const acts = [...(lib.acts || [])];
  const found = acts.find((a) => a.id === key);
  if (found) {
    const n = Number(found.count) || 1;
    found.count = n + 1;
    found.score = round((Number(found.score || 0.5) * n + s) / (n + 1), 2);
    found.lastAt = now;
    if (reaction) found.notes = [...(found.notes || []), String(reaction).slice(0, 40)].slice(-6);
  } else {
    acts.push({
      id: key, name: '', by: String(by), firstAt: now, lastAt: now,
      count: 1, score: round(s, 2),
      tags: [], notes: reaction ? [String(reaction).slice(0, 40)] : []
    });
  }
  return { ...lib, acts };
}

/** 起名字（她给起的）。返回新库 */
export function nameAct(lib, { id = '', name = '', now = Date.now() } = {}) {
  const key = String(id || '').trim();
  const nm = String(name || '').trim().slice(0, 12);
  if (!key || !nm) return lib;
  const acts = (lib.acts || []).map((a) => (a.id === key ? { ...a, name: nm, namedAt: now } : a));
  const pending = (lib.pending || []).filter((p) => p.id !== key);
  return { ...lib, acts, pending };
}

/** 还没起名字、但反应够好（值得起名）的动作 */
export function nameWorthy(lib, { minScore = 0.75 } = {}) {
  return (lib.acts || []).filter((a) => !a.name && Number(a.score) >= minScore);
}

/** 她记得的动作（进提示词用）：挑最近做的 + 反应最强的 */
export function memoryActs(lib, { limit = 6 } = {}) {
  const acts = [...(lib.acts || [])];
  const byRecent = [...acts].sort((a, b) => (b.lastAt || 0) - (a.lastAt || 0));
  const byStrong = [...acts].sort((a, b) => (b.score || 0) - (a.score || 0));
  const out = [];
  const seen = new Set();
  for (const a of [...byStrong.slice(0, 3), ...byRecent.slice(0, limit)]) {
    if (seen.has(a.id)) continue;
    seen.add(a.id);
    out.push(a);
    if (out.length >= limit) break;
  }
  return out;
}

/** 进提示词：她自己的动作库 */
export function actLibraryText(lib, { limit = 6 } = {}) {
  const mem = memoryActs(lib, { limit });
  if (!mem.length) return '';
  const lines = mem.map((a) => {
    const nm = a.name ? `「${a.name}」` : `（还没起名字：${a.id}）`;
    const feel = Number(a.score) >= 0.8 ? '你特别受不住' : Number(a.score) <= 0.35 ? '你不太喜欢' : '还行';
    const times = Number(a.count) > 1 ? `做过 ${a.count} 次` : '只做过一次';
    const who = a.by === 'her' ? '你想的' : a.by === 'him' ? '他来的' : '';
    return `${nm}——${who}${who ? '，' : ''}${times}，${feel}`;
  });
  const worthy = nameWorthy(lib);
  return '**【你记得的动作】**\n' + lines.join('\n') + '\n'
    + (worthy.length
      ? `**还有这些你还没起名字**：${worthy.map((a) => a.id).join('、')}——反应够大，可以自己给它起个名（说一句"这个就叫……"）。\n`
      : '')
    + '**没做过的动作反应更大**：第一次的时候你会更乱、更抓不住；做过两次以后就没那么冲了。\n'
    + '**别念清单**：这些是你心里的印象，不是表格。\n';
}

/** 面板用 */
export function actLibraryBrief(lib) {
  const acts = lib?.acts || [];
  const named = acts.filter((a) => a.name).length;
  return `${acts.length} 个动作（${named} 个有名字）`;
}
