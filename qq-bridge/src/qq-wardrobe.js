/**
 * 衣柜：衣服 ↔ 剧情 的搭配。
 *
 * 她要能"查看所有衣服和剧情"——所以这里给的是**清单**（衣服名 + 适合哪出戏 + 能挡多少），
 * 不是台词。她自己挑，或者他点一套。
 */

import fs from 'node:fs';
import path from 'node:path';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, Number.isFinite(Number(v)) ? Number(v) : lo));

/** 她看得见、穿得上的那些。`hidden: true` = 还没给她的惊喜（他自己准备好放进去的）。 */
export function visibleOutfits(wardrobe) {
  return (Array.isArray(wardrobe?.outfits) ? wardrobe.outfits : []).filter((o) => o && o.hidden !== true);
}

export function readWardrobe(file) {
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    return {
      outfits: Array.isArray(j.outfits) ? j.outfits : [],
      scenes: Array.isArray(j.scenes) ? j.scenes : []
    };
  } catch { return { outfits: [], scenes: [] }; }
}

/** 这套衣服配哪几出戏 */
export function outfitForScene(wardrobe, sceneId) {
  const id = String(sceneId || '');
  if (!id) return [];
  return visibleOutfits(wardrobe).filter((o) => Array.isArray(o.scenes) && o.scenes.includes(id));
}

/** 这出戏配哪几套 */
export function outfitsOfScene(wardrobe, sceneId) {
  const list = outfitForScene(wardrobe, sceneId);
  const all = visibleOutfits(wardrobe);
  return list.length ? list : all.filter((o) => !o.scenes || !o.scenes.length);
}

/**
 * 进提示词：衣柜清单。
 * @param current 现在穿着哪套
 * @param scene   现在这出戏（有就标出"这几套最适合"）
 */
export function wardrobeText(wardrobe, { current = '', scene = '', limit = 20 } = {}) {
  const outfits = visibleOutfits(wardrobe).slice(0, limit);
  if (!outfits.length) return '';
  const scenes = wardrobe?.scenes || [];
  const sceneName = scenes.find((s) => s.id === scene)?.name || '';
  const fits = new Set(outfitForScene(wardrobe, scene).map((o) => o.id));

  const lines = outfits.map((o) => {
    const mark = fits.has(o.id) ? '★' : ' ';
    const now = current && o.id === current ? '【现在穿着】' : '';
    const sc = Array.isArray(o.scenes) && o.scenes.length
      ? '配：' + o.scenes.map((s) => scenes.find((x) => x.id === s)?.name || s).join('、')
      : '万能（跟别的叠）+';
    return `${mark}${o.id}｜${o.name}${now}——${sc}｜${o.cover || ''}｜${o.vibe || ''}`;
  });

  return '**【衣柜·你能自己挑】**\n' + lines.join('\n') + '\n'
    + (sceneName ? `**这出戏（${sceneName}）最搭的标了 ★**——他要是没指定，你可以自己挑一套换上，说一句「等我换一下」。\n` : '')
    + '**怎么用**：想看就说"我翻一下衣柜"；要用哪套就说"我换上X"（用 id 或名字都行）；'
    + '也可以反过来问他"你想我穿哪套"。**别把整张表念出来**，挑一套说就够。\n';
}

/** 她换了衣服的一句话（不是播报） */
export function changeLineOf(outfit) {
  if (!outfit) return '';
  const vibe = String(outfit.vibe || '');
  return `**【你换上了 ${outfit.name}】**${vibe ? vibe + '。' : ''}换的时候会有点动静（拉链、布料、腰带），`
    + '**不用报名字**，说一句"好了"或者"你转过来"就够。\n';
}


/**
 * 每天自己穿什么。**不用一直穿同一件**：
 *   · 便衣（casual）概率最高：日常就该是普通衣服
 *   · 情趣（sexy）小概率：穿上了 = 她今天想要
 *   · 角色扮演（costume）更小概率：要么在玩剧情，要么也是在勾人
 *
 * 用 activityDayKey 做种子：同一天内不会换（她不会一天脱八套）。
 */
// 基础权重：她本来就喜欢角色扮演，所以 costume 不该最低
const DAILY_WEIGHT = { casual: 0.60, sexy: 0.15, costume: 0.25 };

/**
 * 今天有多想（0~1）。会直接改穿衣概率：
 *   昨天没做 / 好久没做 / 上次她没到 → 今天主动换情趣或剧情
 * @param need 由外部算好（见 bridge 里的 herWantedLevel）
 */
export function outfitsWeightsOf(need = 0) {
  const n2 = clamp01(need);
  // 越想要，便衣越少；情趣和剧情一起涨（剧情涨得更多，因为她偏爱）
  const lift = n2 * 0.55;
  let casual = DAILY_WEIGHT.casual - lift;
  let sexy = DAILY_WEIGHT.sexy + lift * 0.42;
  let costume = DAILY_WEIGHT.costume + lift * 0.58;
  casual = Math.max(0.12, casual);
  const sum = casual + sexy + costume;
  return { casual: casual / sum, sexy: sexy / sum, costume: costume / sum };
}

const clamp01 = (v) => Math.max(0, Math.min(1, Number.isFinite(Number(v)) ? Number(v) : 0));

export function dailyOutfitOf(wardrobe, { dayKey = '', need = 0 } = {}) {
  const list = visibleOutfits(wardrobe);
  if (!list.length) return null;
  const pools = { casual: [], sexy: [], costume: [] };
  for (const o of list) {
    const k = o.kind === 'sexy' ? 'sexy' : o.kind === 'costume' ? 'costume' : 'casual';
    pools[k].push(o);
  }
  const w = outfitsWeightsOf(need);
  const seed = String(dayKey || new Date().toDateString());
  const hash = (s) => {
    let h = 2166136261;
    for (let i = 0; i < s.length; i += 1) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return (h >>> 0) / 4294967296;
  };
  const r1 = hash(seed + '|kind');
  let kind = 'casual';
  let acc = 0;
  for (const k of ['casual', 'sexy', 'costume']) {
    acc += w[k];
    if (r1 <= acc) { kind = k; break; }
  }
  const pool = pools[kind].length ? pools[kind] : list;
  const r2 = hash(seed + '|pick');
  const pick = pool[Math.floor(r2 * pool.length) % pool.length];
  return { ...pick, kind, wantsIt: kind !== 'casual', weights: w, need: clamp01(need) };
}

/** 她换上这件之后，怎么表现（穿非便衣 = 想要） */
export function dailyOutfitText(outfit, { isOwnerKey = false } = {}) {
  if (!outfit) return '';
  const kind = outfit.kind || 'casual';
  const head = '**【你身上这件】**' + outfit.name + (outfit.where ? '（' + outfit.where + '）' : '')
    + (outfit.extra ? '：' + outfit.extra : '') + '\n';
  if (kind === 'casual') {
    return head + '**今天穿的是便衣**：就是平常那套，别特意提、别解释。'
      + '**穿着它的时候不会主动勾人**——除非他先动手。\n';
  }
  const what = kind === 'sexy' ? '情趣' : '角色扮演';
  return head + '**今天穿的**不是便衣（' + what + '）——**这说明你今天想要**。\n'
    + '**你会表现出想被注意**：故意在他面前晃、找话跟他说、说话带点黏。\n'
    + '**他要是在群里**：你会想把他叫到私聊——可以 @ 他说「私聊里跟你说个事」「找你有事」这类，**不直说想要**。\n'
    + '**别自己点破**：你不会说"我穿成这样是因为想要"，让他自己看出来。\n'
    + '**用词**：别说「想要」「情趣」「剧情」「那个」这些词——你们之间就说「**去**」（去不去／我先去一下／等下要不要去）。\n';
}
