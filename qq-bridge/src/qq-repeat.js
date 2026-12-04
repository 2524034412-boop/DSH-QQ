/**
 * 复读 / 跟风。
 *
 * QQ 群里一个很典型的活人行为：一个人发了一句，第二个人原样再发一遍，
 * 后面就会有人跟着刷同一句。她可以是那个"跟着刷的人"，也可以完全不参与。
 *
 * 三个前提（缺一个都不跟）：
 *   ① 她在线：醒着，而且是这个会话里正在发生的事（不是几小时前的老消息）；
 *   ② 有接应：复读就在最近几条里，她正看着这局；
 *   ③ 她不讨厌：内容不能是骂人/推广/低俗，人也不能太生——跟不熟的人起哄很怪。
 *
 * 这里只做"该不该跟"的判断和给她的提示；发不发还是她自己决定。
 */

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, Number.isFinite(Number(v)) ? Number(v) : lo));

/** 归一化：去掉附件标记、@、链接、标点空白，只留"那句话本身" */
export function normalizeRepeatText(s) {
  return String(s ?? '')
    .replace(/\[[^\]]{1,12}\]/g, '')
    .replace(/@\S{1,20}/g, '')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[\s，。！？、…~～,.!?“”"'’‘（）()【】\-]/g, '')
    .trim();
}

/**
 * 用来比对的键。纯标点的复读（「？」「？？」「……」）归一化之后会变成空串，
 * 但这恰恰是群里最常见的一种复读——所以归一化空了就退回"去掉空白后的原文"。
 */
function repeatKey(v) {
  const raw = String(v ?? '').trim();
  if (!raw) return '';
  if (/^(\[[^\]]{1,12}\])+$/.test(raw)) return '';        // 只发了个图/表情，不算复读
  const n = normalizeRepeatText(raw);
  return n || raw.replace(/\s+/g, '').slice(0, 40);
}

/** 内容不合适就不跟（她自己也会不喜欢这些） */
const BLOCKED = [
  { re: /(操你|日你|死妈|nmsl|傻逼|sb|贱人|滚出)/i, why: '骂人' },
  { re: /(政治|三退|法轮|建党|颠覆)/, why: '敏感' },
  { re: /(http|www\.)|(\d{11})|加微信|扫码|转账|二维码|返利|代刷/, why: '推广或隐私' },
  { re: /(约炮|裸照|色图|黄图|开房)/, why: '低俗' }
];

/**
 * 最近几条里有没有"两个人发了同一句"
 * @returns {{hit:boolean, text?, norm?, count?, speakers?, at?}}
 */
export function detectRepeat(messages, { now = Date.now(), windowMs = 5 * 60e3, maxLook = 6 } = {}) {
  const rows = (Array.isArray(messages) ? messages : [])
    .filter((m) => m && m.isSelf !== true)
    .slice(-Math.max(2, maxLook));
  for (let i = rows.length - 1; i >= 1; i -= 1) {
    const a = rows[i - 1];
    const b = rows[i];
    const ta = a.plain ?? a.text ?? '';
    const tb = b.plain ?? b.text ?? '';
    const na = repeatKey(ta);
    const nb = repeatKey(tb);
    if (!na || na.length < 1 || na !== nb) continue;
    if (String(a.userId ?? '') === String(b.userId ?? '')) continue;      // 同一个人发两遍不算
    const at = Number(b.time ?? b.at ?? 0) || 0;
    if (at && now - at > windowMs) continue;                             // 老消息不算"正在发生"
    let count = 2;
    for (let j = i - 2; j >= 0; j -= 1) {
      if (repeatKey(rows[j].plain ?? rows[j].text ?? '') !== na) break;
      count += 1;
    }
    return {
      hit: true,
      text: String(tb).slice(0, 60),
      norm: na,
      count,
      speakers: [a.sender, b.sender].filter(Boolean).map((x) => String(x).slice(0, 10)),
      at
    };
  }
  return { hit: false };
}

/**
 * 她要跟吗？
 * @returns {{join:boolean, prob:number, why:string}}
 */
export function repeatJoinOf({ tier = null, text = '', mood = '', fatigue = 0, todayCount = 0, maxPerDay = 2, rng = Math.random } = {}) {
  const blocked = BLOCKED.find((b) => b.re.test(String(text || '')));
  if (blocked) return { join: false, prob: 0, why: '这句她不喜欢（' + blocked.why + '）' };
  const t = tier || {};
  const snap = Number(t.snap) || 0;
  if (snap < 0.2) return { join: false, prob: 0, why: '这里的人还不够熟，她不会起哄' };
  if (todayCount >= maxPerDay) return { join: false, prob: 0, why: '今天已经跟过 ' + todayCount + ' 次了' };
  let p = 0.22 + snap * 0.45;
  if (/开心|得意|好奇/.test(String(mood || ''))) p += 0.12;
  if (/难过|委屈|生气|疲惫/.test(String(mood || ''))) p -= 0.16;
  if (Number(fatigue) > 0.7) p -= 0.1;
  p = clamp(p, 0, 0.85);
  const r = Number(rng());
  return { join: r < p, prob: Number(p.toFixed(2)), why: r < p ? '这局她能跟' : '这次不想跟' };
}

/** 进提示词：只给事实和她自己的判断，不替她决定 */
export function repeatPromptText({ repeat, decision, alreadyRepeated = false } = {}) {
  if (!repeat || repeat.hit !== true) return '';
  const who = (repeat.speakers || []).slice(0, 2).join('和') || '群里那两个人';
  const head = '**【群里在复读】**' + who + '刚发了同一句：「' + repeat.text + '」'
    + (repeat.count > 2 ? '（已经 ' + repeat.count + ' 条了）' : '') + '。\n';
  if (alreadyRepeated) return head + '**这句你已经跟过了**，别再复读第二遍。\n';
  if (!decision || decision.join !== true) {
    return head + '**这次别跟**（' + (decision?.why || '没什么意思') + '）。'
      + '要说话就说别的，不想说就别说——起哄是可有可无的。\n';
  }
  return head + '**这局你可以跟一句**：想跟就直接把**那一句原样**发出去，别加「我也来」「+1」这种解释，别配解说。\n'
    + '**也可以不跟**：不想凑就不凑，不跟也不会显得冷。跟了别连着发两遍。\n';
}
