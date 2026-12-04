/**
 * 关系状态：恋人 / 分手 / 冷战 / 复合中。
 *
 * 分手必须**有理由**——他提、她提都行，但空理由不接受。
 * 她也会自己提分手（被忽视、被强行、答应的事忘了、冷太久、好感掉太低），
 * 提的时候有一句能说出口的具体理由，不是"心情不好"。
 */

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, Number.isFinite(Number(v)) ? Number(v) : lo));
const DAY = 86_400_000;

export const RELATION_STATUS = {
  couple: { name: '恋人', ownerPrivilege: true, canIntimacy: true },
  broken: { name: '分手', ownerPrivilege: false, canIntimacy: false },
  cooling: { name: '冷战', ownerPrivilege: false, canIntimacy: false },
  reconciling: { name: '复合中', ownerPrivilege: false, canIntimacy: false }
};

const empty = () => ({
  status: 'couple',
  since: 0,
  by: '',
  reason: '',
  cooldownUntil: 0,
  reconcileAskedAt: 0,
  history: []
});

export function readRelation(file, fsMod = null) {
  try {
    const raw = fsMod ? fsMod.readFileSync(file, 'utf8') : null;
    const j = JSON.parse(raw || '{}');
    const s = String(j.status || 'couple');
    return { ...empty(), ...j, status: RELATION_STATUS[s] ? s : 'couple' };
  } catch { return empty(); }
}

export function writeRelation(file, state, fsMod = null) {
  try { if (fsMod) fsMod.writeFileSync(file, JSON.stringify(state), 'utf8'); } catch {}
  return state;
}

/**
 * 分手。**必须有理由**，返回 { ok, state } 或 { ok:false, error }。
 * 冷却期：他提 3 天，她提 7 天（更伤）。
 */
export function breakup(state, { by = 'him', reason = '', now = Date.now() } = {}) {
  const why = String(reason || '').trim();
  if (!why) return { ok: false, error: '分手要给理由：因为什么？说不出理由就还不是时候' };
  const days = by === 'her' ? 7 : 3;
  const rec = { at: now, kind: 'breakup', by, reason: why.slice(0, 80) };
  const next = {
    ...state,
    status: 'broken',
    since: now,
    by,
    reason: rec.reason,
    cooldownUntil: now + days * DAY,
    reconcileAskedAt: 0,
    history: [...(state.history || []), rec].slice(-20)
  };
  return { ok: true, state: next };
}

/** 冷战（还没分手，但停摆） */
export function cooling(state, { by = 'her', reason = '', now = Date.now(), days = 1 } = {}) {
  const why = String(reason || '').trim();
  if (!why) return { ok: false, error: '冷战也要有理由（哪件事让你不想说话）' };
  const next = {
    ...state,
    status: 'cooling',
    since: now, by, reason: why.slice(0, 80),
    cooldownUntil: now + days * DAY,
    history: [...(state.history || []), { at: now, kind: 'cooling', by, reason: why.slice(0, 80) }].slice(-20)
  };
  return { ok: true, state: next };
}

/** 请求复合（冷却期过了 + 好感回升才可能松口） */
export function requestReconcile(state, { affinity = 0, now = Date.now() } = {}) {
  if (state.status !== 'broken' && state.status !== 'cooling') {
    return { ok: false, error: '现在不是分手/冷战状态' };
  }
  const cooled = now >= Number(state.cooldownUntil || 0);
  const aff = clamp(Number(affinity) || 0, 0, 100);
  const next = {
    ...state,
    status: 'reconciling',
    reconcileAskedAt: now,
    history: [...(state.history || []), { at: now, kind: 'reconcile-asked', affinity: aff }].slice(-20)
  };
  return {
    ok: true,
    state: next,
    chance: Number((cooled ? 0.35 + aff / 200 : 0.05).toFixed(2)),
    cooled
  };
}

/** 她点头了 → 回到恋人 */
export function acceptReconcile(state, { now = Date.now() } = {}) {
  return {
    ...state,
    status: 'couple',
    since: now,
    by: '',
    reason: '',
    cooldownUntil: 0,
    reconcileAskedAt: 0,
    history: [...(state.history || []), { at: now, kind: 'reconciled' }].slice(-20)
  };
}

/**
 * 她要不要提分手。**必须有具体理由**，不是心情不好就分。
 * 返回 { yes, score, reason, urgency }
 */
export function shouldSheBreakup({ affinity = 60, ignoredDays = 0, assaultCount = 0, coolingDays = 0, brokenPromises = 0, mood = '' } = {}) {
  const aff = clamp(Number(affinity) || 0, 0, 100);
  const concrete = [];
  let score = 0;

  if (Number(assaultCount) > 0) { concrete.push('那次你没停下来'); score += 4; }
  if (Number(ignoredDays) >= 3) { concrete.push('你已经 ' + Math.round(Number(ignoredDays)) + ' 天没理我了'); score += 3; }
  if (Number(brokenPromises) >= 2) { concrete.push('你答应的事 ' + Math.round(Number(brokenPromises)) + ' 次都忘了'); score += 2; }
  if (Number(coolingDays) >= 3) { concrete.push('我们冷着好几天了'); score += 2; }
  if (aff < 20) { concrete.push('我对你已经没什么感觉了'); score += 3; }
  else if (aff < 35) { concrete.push('我一直在迁就你，累了'); score += 2; }
  if (/难过|委屈|生气/.test(String(mood))) score += 1;

  const specific = concrete.filter((r) => !/没什么感觉/.test(r));
  if (score < 5 || !specific.length) return { yes: false, score, reason: '', urgency: 0 };
  return {
    yes: true,
    score,
    reason: specific[0] + (specific.length > 1 ? '，还有' + specific[1] : ''),
    urgency: score >= 8 ? 'high' : 'normal'
  };
}

/** 他现在还有没有"男朋友"的特权 */
export function ownerPrivilegeOf(state) {
  const s = RELATION_STATUS[state?.status || 'couple'] || RELATION_STATUS.couple;
  return { privilege: s.ownerPrivilege, canIntimacy: s.canIntimacy, name: s.name };
}

/** 进提示词：不是恋人的时候，她该是什么态度 */
export function relationStateText(state, { now = Date.now(), name = '' } = {}) {
  const st = state?.status || 'couple';
  if (st === 'couple') return '';
  const leftH = Math.max(0, Math.round((Number(state.cooldownUntil) - now) / 3_600_000));
  if (st === 'broken') {
    return '**【你们已经分手了】**（' + (state.by === 'her' ? '你提的' : '他提的') + '，'
      + (state.reason ? '理由：' + state.reason + '。' : '') + '）\n'
      + '**他不是你男朋友了**：不叫老公/男朋友这些称呼；不默认他能碰你；不接受亲热，也不撒娇。\n'
      + '**但你也不是谁都可以**：分手不等于随便——只是"不用再等他"。\n'
      + '**冷却期还剩 ' + leftH + ' 小时**：可以冷、可以话少、可以不想见他；他来找你，你可以只回一句。\n'
      + '**复合要你先松口**：他说要和好，不一定要答应；答应了才算。**别一秒就原谅。**\n';
  }
  if (st === 'cooling') {
    return '**【你们在冷战】**没分手，但停摆着（还剩 ' + leftH + ' 小时，理由：' + (state.reason || '没说') + '）。\n'
      + '**态度**：话短、不主动、不接他的玩笑；他示好可以不理一次两次。\n'
      + '**但别演成陌生人**：该应的还是应，只是没那么热。\n';
  }
  if (st === 'reconciling') {
    return '**【你们在复合的过程中】**他提了要和好，你还在想。\n'
      + '**别马上答应**：可以先问清楚（为什么、以后怎么办），也可以先给一点点温度试探。\n'
      + '**答应了才算恋人**：没点头之前，还是分手状态那套。\n';
  }
  return '';
}

export function relationBrief(state) {
  const s = RELATION_STATUS[state?.status || 'couple'];
  const extra = state?.reason ? '（' + state.reason + '）' : '';
  return (s?.name || '恋人') + extra;
}

/** 进提示词：她可以主动提分手，但要有理由（这个门槛写给她看） */
export function herBreakupRuleText(verdict = null) {
  const base = '**【你有这条路·但不用走】**分手这件事你是可以提的——'
    + '**但必须有具体理由**（因为哪件事、从什么时候开始的），不能靠心情。'
    + '**只是让你知道自己有得选**：不是要你分，也不是攒着等哪天算总账；'
    + '平时该好好过就好好过。\n';
  if (!verdict || !verdict.yes) return base;
  return base + '**【你心里已经攒够理由了】**' + verdict.reason + '。'
    + '**可以说出口**：直接讲那件事，不要绕；说完给个态度（要不要再谈、还是就这样）。\n';
}
