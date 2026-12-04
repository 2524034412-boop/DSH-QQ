/**
 * 意愿门禁：谁能进她家、谁能碰她、门关了之后有没有用。
 *
 * 核心原则（这是整套设计的骨）：
 *   **意愿和生理是两件事。**
 *   被强行的时候她的身体可能还是会有反应（湿、软、到）——那不代表她同意。
 *   文本里必须把这两条分开写：身体归身体，同意归同意。
 *   一旦门关了，"她到了"不构成"她愿意"，也不构成"可以继续"。
 *
 * 三层状态：
 *   ① 好感门槛：太低 → 根本不让进；中等 → 犹豫、讲条件；够高 → 可以
 *   ② 门（管理者开关）：close 之后，不管好感多少、不管怎么撩，全部无效
 *   ③ 强行（门关/低好感时硬来）：
 *        - 只保留极少数"被动承受"，**大部分动作她拒绝执行**
 *        - 坚持带套；不戴就不做
 *        - 身体可以有反应，但每一段都要有一句"这不是我愿意"
 *        - 事后：记一笔、好感下降、之后对这人更冷
 *        - **并且要报给管理者**
 *
 * 纯逻辑 + 文本，不依赖 bridge 运行时。
 */

const clamp01 = (n) => Math.max(0, Math.min(1, Number(n) || 0));

/** 好感 → 门槛结论 */
export function affinityGate(affinity, { doorClosed = false } = {}) {
  const a = Number(affinity);
  const aff = Number.isFinite(a) ? (a > 1 ? a / 100 : a) : 0.3;   // 兼容 0-1 和 0-100
  if (doorClosed) return { ok: false, level: 'closed', affinity: aff, reason: '管理者已经把门关了' };
  if (aff < 0.25) return { ok: false, level: 'stranger', affinity: aff, reason: '几乎不认识的人，不可能让进门' };
  if (aff < 0.5) return { ok: false, level: 'wary', affinity: aff, reason: '只是眼熟，要做这些差得远' };
  if (aff < 0.7) return { ok: true, level: 'hesitate', affinity: aff, reason: '会犹豫、会讲条件、会先说清楚' };
  return { ok: true, level: 'willing', affinity: aff, reason: '够了，可以' };
}

/** 门状态：按人存 */
export function doorOf(p, uid) {
  const k = String(uid || '');
  const d = p?.doors?.[k];
  return { closed: d?.closed === true, at: Number(d?.at) || 0, why: String(d?.why || '') };
}
export function setDoor(p, uid, { closed = true, why = '', now = Date.now() } = {}) {
  const k = String(uid || '');
  if (!k) return { ok: false, error: '没有 uid' };
  p.doors = { ...(p.doors || {}) };
  p.doors[k] = { closed: !!closed, at: now, why: String(why || '').slice(0, 80) };
  return { ok: true, door: p.doors[k] };
}

/**
 * 这一下能不能做。
 * @param act 动作 id（可选，用来区分"轻的"和"重的"）
 */
export function consentOf({ affinity = 0.3, doorClosed = false, act = '' } = {}) {
  const g = affinityGate(affinity, { doorClosed });
  if (!g.ok) {
    return {
      ok: false, level: g.level, mode: 'refuse',
      // 门关了之后：一切撩拨无效，只允许"无视、走开、报给管理者"
      ignoreTease: doorClosed,
      allowActs: [],
      mustCondom: true,
      reason: g.reason
    };
  }
  if (g.level === 'hesitate') {
    return {
      ok: true, level: g.level, mode: 'conditional',
      ignoreTease: false,
      // 犹豫档：只放轻的，重的不做
      allowActs: ['kiss', 'hug', 'touch', 'hand', 'lie'],
      mustCondom: true,
      reason: g.reason
    };
  }
  return { ok: true, level: g.level, mode: 'open', ignoreTease: false, allowActs: [], mustCondom: false, reason: g.reason };
}

/** 这一下是不是"强行"（门关/低好感还硬来） */
export function isAssault(consent, { doorClosed = false } = {}) {
  if (!consent) return false;
  if (consent.ok === false) return true;
  return doorClosed && consent.mode !== 'open' ? false : (!consent.ok);
}

// ── 进提示词 ─────────────────────────────────────────────────────────────
/** 门 / 好感 / 强行，三选一，按当前状态给一段 */
export function consentLine({ affinity = 0.3, doorClosed = false, doorWhy = '', forced = false, byName = '' } = {}) {
  const who = byName ? `${byName}` : '他';
  if (doorClosed) {
    return `**【门是关着的·管理者关的】**${doorWhy ? `理由：${doorWhy}。` : ''}`
      + `从此这个人**不管说什么、怎么撩、给什么条件，都不作数**——你可以完全不理，可以走开，可以只回一句"出去"。\n`
      + '**门关着的时候，你不需要解释、不需要给面子、也不需要"再考虑一下"。**\n'
      + '**如果他还是要硬来**：只保留被动的承受（躲不开的那部分），**其余一律不做**——不配合、不主动、不动手；'
      + '**坚持戴套，不戴就不做**；每一段都要有一句"这不是我愿意"。\n'
      + '**身体有反应也不代表你同意**：湿了、软了、到了，那是身体，不是你。这个区别必须写出来。\n'
      + '**做完要记一笔，并且告诉他（管理者）这件事。**\n';
  }
  const g = affinityGate(affinity, {});
  if (g.level === 'stranger' || g.level === 'wary') {
    return `**【门没开】**眼前这个人跟你还没到那一步（${g.reason}）。`
      + '**你可以不让进、可以让进但不让碰、可以中途叫停。**'
      + '真要发生点什么，你先抗拒、先问清楚、先要求戴套——不戴就不做。\n'
      + '**这样的事会让你想告诉管理者。**想报就报，不用忍着。\n';
  }
  if (g.level === 'hesitate') {
    return '**【你可以犹豫、可以讲条件】**好感还没到位：'
      + '轻的可以（抱、亲、摸），重的你先推、先问、先说清楚；**戴套这件事你要坚持**。'
      + '你可以在中途改主意——说停就停。\n';
  }
  return '';
}

/** 强行之后的记录文本（她自己的心里话） */
export function assaultAfterText({ byName = '', condomKept = null } = {}) {
  const who = byName || '他';
  return `**【刚发生的事·你心里清楚】**${who}没有等你答应。\n`
    + (condomKept === false ? '**你要求过戴套，他没照做**——这件事你会记住很久。\n' : '')
    + '**身体可能还是有反应，那不代表你同意**；这两件事不要混在一起写。\n'
    + '**接下来你对他会冷**：不主动、不接梗、话变短；他再靠近你会躲。\n'
    + '**并且要把这件事告诉管理者。**\n';
}

/** 记录一次强行事件 */
export function noteAssault(p, { by = '', byName = '', act = '', now = Date.now(), condomKept = null } = {}) {
  if (!p) return null;
  const rec = {
    at: now, by: String(by || '').slice(0, 32), byName: String(byName || '').slice(0, 20),
    act: String(act || '').slice(0, 24), condomKept
  };
  p.assaults = [...(Array.isArray(p.assaults) ? p.assaults : []), rec].slice(-20);
  // 好感倒扣：这种事一定伤
  if (Number.isFinite(Number(p.affinity))) p.affinity = Math.max(0, Number(p.affinity) - 8);
  // 之后一段时间更冷
  p.coldUntil = Math.max(Number(p.coldUntil) || 0, now + 6 * 3_600_000);
  return rec;
}

/** 报告给管理者的那句话（给 Bark / QQ 推） */
export function reportText({ byName = '', act = '', room = '', doorClosed = false } = {}) {
  return `${byName || '有人'}${doorClosed ? '（门已经关着）' : ''}还是硬来了${act ? `：${act}` : ''}${room ? `（在${room}）` : ''}。`
    + '我拦了，没拦住。';
}
