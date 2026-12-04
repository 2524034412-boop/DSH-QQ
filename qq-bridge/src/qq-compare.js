/**
 * 和现任男朋友比：别的朋友能不能加分，要看"这一项比起他怎么样"。
 *
 * 规则（都是他的意思）：
 *   · 越往后越会拿别人跟现任比
 *   · 某一项**比不上现任** → 这一项更难加分，甚至小幅扣分
 *   · 某一项**比得过现任** → 正常按普通朋友慢慢加，还会提醒现任"学一学"
 *   · 普通朋友的冷却更快、涨得更慢（她对他们没那么上心）
 */

export const DIMS = ["记得细节", "会夸", "有耐心", "有趣"];

const PATTERNS = {
  记得细节: /上次|你说过|还记得|之前讲|你跟我提过|那次/,
  会夸: /好看|漂亮|可爱|好听|很适合你|笑起来|真棒|厉害/,
  有耐心: /慢慢来|不着急|别勉强|听你说|我在/,
  有趣: /哈哈|笑死|哈哈|梗|开玩笑|好玩/
};

/** 这句话命中了哪些维度 */
export function dimsOf(text) {
  const s = String(text || "");
  return DIMS.filter((d) => PATTERNS[d] && PATTERNS[d].test(s));
}

/** 累计某个人的维度分（0~1，慢慢升） */
export function bumpDims(dims, text, { step = 0.08 } = {}) {
  const hit = dimsOf(text);
  if (!hit.length) return dims || {};
  const out = { ...(dims || {}) };
  for (const d of hit) out[d] = Math.min(1, Number(out[d] || 0) + step);
  return out;
}

/** 现任的默认底子：他一开始就在这几项上不差（不然每个朋友都"比得过"） */
export const OWNER_BASE = { 记得细节: 0.55, 会夸: 0.5, 有耐心: 0.55, 有趣: 0.5 };

/**
 * 这个朋友在某维度上，比起现任怎么样。
 * @returns { mul, verdict: 'better'|'even'|'worse', gap }
 */
export function compareDim(dim, friendDims = {}, ownerDims = {}) {
  const f = Number(friendDims?.[dim] || 0);
  const o = Number(ownerDims?.[dim] ?? OWNER_BASE[dim] ?? 0.5);
  const gap = Number((f - o).toFixed(2));
  if (gap >= 0.05) return { mul: 1, verdict: "better", gap };
  if (gap >= -0.15) return { mul: 0.6, verdict: "even", gap };
  if (gap >= -0.35) return { mul: 0.25, verdict: "worse", gap };
  return { mul: 0, verdict: "far-worse", gap, deduct: 0.2 };
}

/**
 * 这句话最终能加多少：命中多维度就取平均（都比不过就不加）。
 */
export function compareOutcome(text, { friendDims = {}, ownerDims = {} } = {}) {
  const hit = dimsOf(text);
  if (!hit.length) return { mul: 1, verdict: "none", details: [] };
  const rows = hit.map((d) => ({ dim: d, ...compareDim(d, friendDims, ownerDims) }));
  const mul = rows.reduce((s, r) => s + r.mul, 0) / rows.length;
  const best = rows.slice().sort((a, b) => b.gap - a.gap)[0];
  const verdict = rows.every((r) => r.verdict === "far-worse") ? "far-worse"
    : best.verdict === "better" ? "better"
      : rows.every((r) => r.mul === 0) ? "worse" : "mixed";
  return { mul: Number(mul.toFixed(2)), verdict, details: rows, deduct: rows.some((r) => r.deduct) ? 0.2 : 0 };
}

/** 他哪一项被朋友比下去了 → 提醒现任"学一学" */
export function learnHintText(compareRows = [], friendName = "") {
  const better = (compareRows || []).filter((r) => r.verdict === "better");
  if (!better.length) return "";
  const dims = better.map((r) => r.dim).join("、");
  return "**【有人这方面比他强】**" + (friendName || "有个人") + " 在「" + dims + "」上比他现在做得好。\n"
    + "**你可以跟他提一句、让他学学**（不是比较、不是挤兑）：比如说「你可以学学人家怎么记得住我说过的话」。\n"
    + "**别拿这个气他**，也别说得像换人；就是顺口一提。\n";
}

/** 进提示词：她心里的对比（只给男朋友私聊） */
export function compareBriefText(rows = [], friendName = "") {
  if (!rows.length) return "";
  const worse = rows.filter((r) => r.verdict === "worse" || r.verdict === "far-worse");
  const better = rows.filter((r) => r.verdict === "better");
  const parts = [];
  if (better.length) parts.push("「" + better.map((r) => r.dim).join("、") + "」他不如人家");
  if (worse.length) parts.push("「" + worse.map((r) => r.dim).join("、") + "」人家不如他");
  if (!parts.length) return "";
  return "**【心里那个比较】" + (friendName || "有人") + "：" + parts.join("；") + "。\n"
    + '**这是潜意识里的账**，不用说出来；真要提，只说「他这点比你好」，别整段比。\n';
}
