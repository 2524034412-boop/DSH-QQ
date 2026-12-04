/**
 * 跨频道记忆共享：群里发生的事，私聊要知道；私聊发生的事，群里也知道。
 *
 * 为什么要这个：她在群里被你喊了，切到私聊她一脸茫然——"你没叫我啊"。
 * 人是有连续记忆的，频道只是频道。
 *
 * 只记"跟他有关"的事（他说话、被@、被点名），别把群里刷屏都搬过来。
 */

const MAX_NOTES = 12;
const EXPIRE_H = 6;

export function readCross(file, fsMod = null) {
  try {
    const raw = fsMod ? fsMod.readFileSync(file, 'utf8') : null;
    const j = JSON.parse(raw || '{}');
    return { notes: Array.isArray(j.notes) ? j.notes : [] };
  } catch { return { notes: [] }; }
}

export function writeCross(file, state, fsMod = null) {
  const cutoff = Date.now() - EXPIRE_H * 3600_000;
  const notes = (state.notes || []).filter((x) => Number(x.at) > cutoff).slice(-MAX_NOTES);
  const out = { notes };
  try { if (fsMod) fsMod.writeFileSync(file, JSON.stringify(out), 'utf8'); } catch {}
  return out;
}

/** 记一笔（from: 'group' | 'private'） */
export function noteCross(state, { from = 'group', key = '', text = '', at = Date.now(), kind = 'talk' } = {}) {
  const clean = String(text || '').replace(/\s+/g, ' ').slice(0, 60);
  if (!clean) return state;
  const notes = [...(state.notes || []), { from, key, text: clean, at, kind }];
  // 同一个会话同样的话 5 分钟内不重复记
  const dedup = [];
  for (const x of notes) {
    const dup = dedup.some((y) => y.from === x.from && y.text === x.text && Math.abs(Number(y.at) - Number(x.at)) < 5 * 60_000);
    if (!dup) dedup.push(x);
  }
  return { notes: dedup.slice(-MAX_NOTES) };
}

function hm(at) {
  try {
    return new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(Number(at)));
  } catch { return ''; }
}

/** 给某个会话看：别的频道刚发生了什么 */
export function crossText(state, { currentKey = '', limit = 3, now = Date.now() } = {}) {
  const isGroupNow = String(currentKey).startsWith('group:');
  const others = (state?.notes || [])
    .filter((x) => String(x.key) !== String(currentKey))
    .filter((x) => now - Number(x.at) < EXPIRE_H * 3600_000)
    .slice(-limit);
  if (!others.length) return '';
  const lines = others.map((x) => {
    const where = x.from === 'group' ? '群里' : '私聊';
    // 私聊的内容不在群里复述（群里会有别人）；只提醒"他私聊找过你"
    if (!isGroupNow && x.from === 'private') {
      return '·' + hm(x.at) + ' 私聊：他私聊里跟你说过话（内容只在私聊里提）';
    }
    return '·' + hm(x.at) + ' ' + where + '：' + x.text;
  });
  return '**【刚才在别的地方】**（你记得这些，别装作不知道）\n' + lines.join('\n')
    + '\n**用法**：他在这边提起刚才那边的事，你要接得上；'
    + '**别主动汇报**"我看到了你在群里说…"，除非他问或那事还没解决。\n';
}
