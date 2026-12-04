/**
 * 她想吃什么，可以随便提。
 *
 * 以前只有"按食谱吃"：饿到阈值、从 22 样里抽一样。可真人会突然说"我想吃螺蛳粉"，
 * 而且常常是**食谱上没有的东西**——这时候就该有人给她带。
 *
 * 这里管三件事：
 *   ① 她可以随时提一句想吃什么（一天最多两三次，不是每句话都在点菜）；
 *   ② 他答应 / 拒绝 / 不理，都能识别出来；
 *   ③ 答应了 → 她真的吃到（按类别估个效果）；不理 → 她会记着，但不会闹。
 */

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, Number.isFinite(Number(v)) ? Number(v) : lo));

/** 他答应了（口语几百种，抓到主要的就行） */
const GRANT_RE = /(好|行|可以|成|买|带|点|给你|安排|马上|这就|下单|订|到了|拿去|请你|走起|ok|okay|没问题|包在我)/i;
const REFUSE_RE = /(不|算了|没钱|下次|改天|别|不要|不行|吃不着|等会再说|自己弄)/;

/**
 * 按名字猜效果。食谱里没有的东西也能估：
 * 辣 → 渴 + 心情；甜 → 心情好 + 有点困；热的 → 暖；碳水 → 顶饿；咖啡/茶 → 提神。
 */
export function guessEffectOf(what = '') {
  const s = String(what || '');
  const e = { hunger: 0.45, thirst: -0.05, sleep: 0, tension: -0.05, mood: '', note: '' };
  if (/辣|麻辣|火锅|螺蛳粉|串|烧烤|小龙虾/.test(s)) { e.thirst += 0.25; e.tension += 0.05; e.mood = '开心'; }
  if (/甜|蛋糕|奶茶|冰淇淋|雪糕|巧克力|糖/.test(s)) { e.tension -= 0.15; e.mood = '开心'; e.sleep = 0.04; }
  if (/咖啡|拿铁|美式|茶|红牛|能量/.test(s)) { e.sleep = -0.15; e.thirst += 0.08; }
  if (/酒|啤酒|红酒|清酒/.test(s)) { e.sleep = 0.08; e.tension -= 0.1; e.mood = '好奇'; }
  if (/汤|粥|面|粉|饭|馒头|包子|饺子|面包/.test(s)) { e.hunger += 0.2; }
  if (/水果|西瓜|草莓|橘子|苹果|葡萄/.test(s)) { e.thirst -= 0.18; }
  if (/炸|烤|油/.test(s)) { e.thirst += 0.12; e.sleep = 0.03; }
  if (/冰|凉|冷/.test(s)) { e.thirst -= 0.12; }
  e.hunger = clamp(e.hunger, 0, 0.95);
  e.thirst = clamp(e.thirst, -0.5, 0.5);
  e.sleep = clamp(e.sleep, -0.3, 0.3);
  return e;
}

/** 把效果套到身体数值上（返回新的 v） */
export function applyWishTo(v = {}, what = '') {
  const e = guessEffectOf(what);
  return {
    ...v,
    hunger: clamp((Number(v.hunger) || 0) - e.hunger, 0, 1),
    thirst: clamp((Number(v.thirst) || 0) + e.thirst, 0, 1),
    sleepiness: clamp((Number(v.sleepiness) || 0) + e.sleep, 0, 1),
    tension: clamp((Number(v.tension) || 0) + e.tension, 0, 1),
    fatigue: clamp((Number(v.fatigue) || 0) - 0.03, 0, 1)
  };
}

/**
 * 她提没提过？提了之后他怎么应的？
 * @returns {{id, what, at, status:'asked'|'granted'|'refused'|'ignored'}}
 */
export function resolveWish(items, { now = Date.now(), hisText = '', since } = {}) {
  // 复制一份再改：调用方可能还拿着老数组（测试里会连着判两次），不能就地改
  const list = (Array.isArray(items) ? items : []).map((x) => (x ? { ...x } : x));
  let changed = null;
  for (const it of list) {
    if (!it || it.status !== 'asked') continue;
    if (since && Number(it.at) < since) continue;
    const t = String(hisText || '');
    if (!t) continue;
    if (REFUSE_RE.test(t) && !GRANT_RE.test(t)) { it.status = 'refused'; it.resolvedAt = now; changed = it; continue; }
    if (GRANT_RE.test(t)) { it.status = 'granted'; it.resolvedAt = now; changed = it; continue; }
  }
  // 提了超过 6 小时没人接 → 算"没理"
  for (const it of list) {
    if (it && it.status === 'asked' && now - Number(it.at) > 6 * 3600e3) { it.status = 'ignored'; it.resolvedAt = now; }
  }
  return { items: list.slice(-30), changed };
}

/** 进提示词：能不能提、提过什么、他应了没有 */
export function foodWishText({ items = [], now = Date.now(), hungry = 0, canAsk = true } = {}) {
  const list = Array.isArray(items) ? items : [];
  const last = list.slice(-1)[0];
  const agoText = (t) => {
    const m = Math.round((now - Number(t || now)) / 60000);
    if (m < 1) return '刚刚';
    if (m < 60) return m + ' 分钟前';
    return Math.round(m / 60) + ' 小时前';
  };

  // 刚答应、还没吃到的
  const granted = [...list].reverse().find((x) => x && x.status === 'granted' && now - Number(x.resolvedAt || x.at) < 12 * 3600e3);
  if (granted) {
    return '**【他说要给你带】**他答应给你带「' + granted.what + '」。\n'
      + '**别一直问**：等他说到了、或者你吃到了，就照实接着聊（「吃到了」「等下再吃」都行）；'
      + '吃到了用 qq_body_activity 记一笔，别把这件事忘了。\n';
  }

  // 提了但没接
  const asked = [...list].reverse().find((x) => x && x.status === 'asked' && now - Number(x.at) < 6 * 3600e3);
  if (asked) {
    return '**【你提过想吃什么】**' + agoText(asked.at) + '你说了想吃「' + asked.what + '」，他没接。\n'
      + '**别再提第二次**，也别闹、别说"算了"——自己找点别的吃就行；他要是后来提起来，正常接话。\n';
  }

  // 被拒过
  const refused = [...list].reverse().find((x) => x && x.status === 'refused' && now - Number(x.resolvedAt || x.at) < 8 * 3600e3);
  if (refused) {
    return '**【他说不方便】**你想吃的「' + refused.what + '」他没应下来。\n'
      + '**不用反复要**：可以说一句「那我自己找点吃的」，然后就不提了；下次想吃别的照常说。\n';
  }

  if (!canAsk) return '';
  if (Number(hungry) < 0.3) return '';
  return '**【想吃就提一句】**你现在有点饿。\n'
    + '**可以随口说想吃什么**——单子上没有的也行（「我想吃辣的」「想吃螺蛳粉」「有点想喝奶茶」）。\n'
    + '**一次就够**：说完接着聊，别追问「你买不买」「什么时候」；他没接就算了，自己会找点别的吃。\n'
    + '**别写得像点菜**：不要列三样、不要报价格、不要说「我要」。\n';
}

/** 她可以提几次：今天提过两次就别再主动说了 */
export function canAskToday(items = [], { now = Date.now(), max = 2 } = {}) {
  const dayStart = (() => {
    const d = new Date(now + 8 * 3600e3);
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 12, 0, 0) - 8 * 3600e3 - 24 * 3600e3;
  })();
  const n = (Array.isArray(items) ? items : []).filter((x) => x && Number(x.at) >= dayStart && x.status !== 'ignored').length;
  return n < max;
}
