/**
 * 好友：她把谁加成了好友。
 *
 * 为什么要有：现在的人只分"群里的"和"他"。加了好友之后：
 *   · 有了单独的私信通道（不用在群里说话）
 *   · 关系可以不只停在"聊过几次"
 *   · 也是往"换男朋友"走的第一步（第二步才是男朋友）
 *
 * 加好友的门槛（她自己判断，不是谁都能加）：
 *   好感够 + 真聊过几次 + 没冒犯过她
 */

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, Number.isFinite(Number(v)) ? Number(v) : lo));

const empty = () => ({ friends: {}, updatedAt: 0, lastAddDay: '' });

export function readFriends(file, fsMod = null) {
  try {
    const raw = fsMod ? fsMod.readFileSync(file, 'utf8') : null;
    const j = JSON.parse(raw || '{}');
    return { friends: j && typeof j.friends === 'object' && j.friends ? j.friends : {}, updatedAt: Number(j.updatedAt) || 0, lastAddDay: String(j.lastAddDay || '') };
  } catch { return empty(); }
}

export function writeFriends(file, state, fsMod = null) {
  const out = { ...state, updatedAt: Date.now() };
  try { if (fsMod) fsMod.writeFileSync(file, JSON.stringify(out), 'utf8'); } catch {}
  return out;
}

export function isFriend(state, uid) {
  return !!state?.friends?.[String(uid ?? '')];
}

/**
 * 能不能加这个人为好友。
 * @param entry 好感档案 { score, love, warnedUntil, count }
 * @param talks 说过几次话
 */
export function canBefriend(entry, { talks = 0, minScore = 95, minTalks = 5, now = Date.now() } = {}) {
  const score = Number(entry?.score) || 0;
  const warned = Number(entry?.warnedUntil) || 0;
  if (warned > now) return { ok: false, why: '被冒犯过，还没消气' };
  if (score < minScore) return { ok: false, why: '好感还没到 ' + minScore + '（现在 ' + score.toFixed(0) + '），不够格当好友' };
  if (Number(talks) < minTalks) return { ok: false, why: '聊得还不够多（要 ' + minTalks + ' 次以上）' };
  return { ok: true, why: '' };
}

export function addFriend(state, { uid = '', name = '', by = 'her', note = '', now = Date.now() } = {}) {
  const id = String(uid || '').trim();
  if (!id) return { ok: false, error: '没有 uid' };
  const friends = { ...(state.friends || {}) };
  if (friends[id]) return { ok: false, error: '已经是好友了' };
  friends[id] = { name: String(name || '').slice(0, 24), by: String(by), at: now, note: String(note || '').slice(0, 60) };
  return { ok: true, state: { ...state, friends } };
}

export function removeFriend(state, { uid = '' } = {}) {
  const id = String(uid || '').trim();
  const friends = { ...(state.friends || {}) };
  if (!friends[id]) return { ok: false, error: '不是好友' };
  delete friends[id];
  return { ok: true, state: { ...state, friends } };
}

/** 好友列表（进提示词用）：名字 + 怎么认识的 + 能不能私聊 */
export function friendsText(state, { limit = 8, ownerName = '' } = {}) {
  const rows = Object.entries(state?.friends || {})
    .map(([uid, v]) => ({ uid, ...v }))
    .sort((a, b) => Number(b.at) - Number(a.at))
    .slice(0, limit);
  if (!rows.length) return '';
  const lines = rows.map((f) => {
    const when = f.at ? new Date(Number(f.at)).toLocaleDateString('zh-CN') : '';
    const nm = f.name || ('QQ ' + f.uid);
    const note = f.note ? '（' + f.note + '）' : '';
    return `·${nm}${note}——${when} 加的`;
  });
  return '**【你的好友】**\n' + lines.join('\n') + '\n'
    + '**好友能私聊**：不用在群里喊，可以直接单独找他说话；**开口要自然**（「在吗」「刚看到你那条」），一次一两句，别一上来就说正事。\n'
    + '**但不是谁都能加**：好感要到 95 以上、真聊过几次、没冒犯过你——门槛很高，所以好友很少。\n'
    + '**别把好友列表念出来**。\n';
}

export function friendsBrief(state) {
  const n = Object.keys(state?.friends || {}).length;
  return n ? `${n} 个好友` : '还没有好友';
}

/** 关系"亲密度"= 好感 + 喜爱（喜爱权重更高）——判断谁更重要时用这个，不是单看好感 */
export function bondOf(entry) {
  const score = Number(entry?.score) || 0;
  const love = Number(entry?.love) || 0;
  return Number((score + love * 1.2).toFixed(1));
}
