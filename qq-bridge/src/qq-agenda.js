// 她自己的一天：不是任务清单，是她自己排的、可以随手改的一天。
// 这一模块只产两样东西：
//   1) 今天"她原本打算"做什么（按时间带，随机但符合她的口味）
//   2) 此刻她"本来在做什么"——用来说"我在忙，等会儿"
// 她随时可以改主意、可以跳过、可以被自己打断；提示词里明写"改了也行"。
import fs from 'node:fs';
import { mulberry32, pickWeighted, seedOf } from './qq-chance.js';
import { priorDayWeight } from './qq-behavior-probability.js';

const pad2 = (n) => String(n).padStart(2, '0');
const dayKey = (now = Date.now()) => {
  const d = new Date(now);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
};

// 她会真的去做的事：日常、有点懒、有点小爱好，不是"高效的一天"
const POOL = [
  { at: 10, what: '赖床，被子裹着刷手机', tag: 'lazy' },
  { at: 11, what: '煮点东西吃，边吃边刷B站', tag: 'food' },
  { at: 12, what: '把昨天换下来的衣服洗了', tag: 'chore' },
  { at: 13, what: '看会儿书，看着看着走神', tag: 'read' },
  { at: 14, what: '睡午觉，睡得有点长', tag: 'nap' },
  { at: 15, what: '在群里跟人扯淡，插几句嘴', tag: 'group' },
  { at: 16, what: '把衣柜翻一遍，试试那几身', tag: 'cos' },
  { at: 17, what: '收拾屋子，收拾一半又坐下', tag: 'chore' },
  { at: 18, what: '做饭，做得比平时认真一点', tag: 'food' },
  { at: 19, what: '在阳台上站一会儿，看外面', tag: 'idle' },
  { at: 20, what: '写点东西（只给自己看的）', tag: 'journal' },
  { at: 21, what: '刷视频，刷到忘了时间', tag: 'video' },
  { at: 22, what: '听歌，躺着不动', tag: 'idle' },
  { at: 23, what: '等他的消息，一边等一边装作没等', tag: 'him' }
];

const pick = (pool, n, rng, previous, day) => {
  const prior = Array.isArray(previous?.items) ? previous.items : [];
  const continuity = priorDayWeight(previous?.day, day);
  const arr = pool.map(v => {
    const similar = prior.filter(it => it.tag === v.tag);
    // Completed routines recur; a repeat of the exact same plan gets a small discount.
    const preference = similar.some(it => it.done === true) ? 1 : 0;
    const repeat = similar.some(it => it.what === v.what) ? 0.5 : 0;
    return { v, w: 1 + continuity * (preference - repeat) };
  });
  const out = [];
  while (out.length < n && arr.length) {
    const choice = pickWeighted(arr, rng);
    out.push(choice);
    arr.splice(arr.findIndex(row => row.v === choice), 1);
  }
  return out.sort((a, b) => a.at - b.at);
};

/** 今天的一天：默认 5~7 件，落在她的作息上（她晚起、午觉、夜里精神） */
export function buildDayAgenda(now = Date.now(), { rng = mulberry32(seedOf('agenda', dayKey(now))), count = 0, previous = null } = {}) {
  const n = Number(count) > 0 ? Number(count) : 5 + Math.floor(rng() * 3);
  const items = pick(POOL, n, rng, previous, dayKey(now)).map((x) => ({ at: x.at, what: x.what, tag: x.tag, done: false }));
  return { day: dayKey(now), items, madeAt: now, changed: [] };
}

export function readAgenda(file) {
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    return raw && typeof raw === 'object' ? raw : {};
  } catch { return {}; }
}

export function writeAgenda(file, state) {
  try { fs.writeFileSync(file, JSON.stringify(state, null, 2), 'utf8'); } catch {}
  return state;
}

/** 取（或第一次生成）今天的安排 */
export function agendaFor(state, now = Date.now(), { rng } = {}) {
  const day = dayKey(now);
  const cur = state.shared;
  if (cur && cur.day === day && Array.isArray(cur.items) && cur.items.length) return cur;
  // 升级当天沿用最早生成的那份旧日程。
  const legacy = Object.values(state).filter(a => a?.day === day && Array.isArray(a.items) && a.items.length)
    .sort((a, b) => a.madeAt - b.madeAt)[0];
  const made = legacy || buildDayAgenda(now, { rng, previous: cur });
  state.shared = made;
  return made;
}

/** 此刻她"本来在做什么"：取当前小时之前最近的一项；凌晨则是"还没睡/刚睡下" */
export function agendaNow(agenda, now = Date.now()) {
  if (!agenda || !Array.isArray(agenda.items) || !agenda.items.length) return null;
  const h = new Date(now).getHours();
  if (h < 9) return null;
  let best = null;
  for (const it of agenda.items) if (it.at <= h) best = it;
  return best;
}

/** 进提示词：今天她自己排的 + 此刻本来在干嘛 + 可以不理他 */
export function agendaText(agenda, now = Date.now()) {
  if (!agenda || !Array.isArray(agenda.items) || !agenda.items.length) return '';
  const cur = agendaNow(agenda, now);
  const list = agenda.items.map((x) => `${x.at}:00 ${x.what}`).join('；');
  return `**【今天你自己的一天】**${list}。\n`
    + (cur ? `**【这个时段原本打算】**${cur.what}。\n` : '')
    + '实际做了什么，以已经记录的活动为准。这是你自己排的，不是你该完成的清单：**可以改、可以跳过、可以做到一半放下**，改了不用解释。\n'
    + '**被他叫住的时候，你可以先做完手上这件事**：回一句「等我一下」「我把这个弄完」，'
    + '或者干脆说「我在看视频，你说」——不用每次都立刻放下一切。'
    + '他要真有急事，你感觉得出来，那时候再停。\n'
    + '**也别每句都汇报你在干嘛**：他问再说，或者刚好接得上才说一句。\n';
}
