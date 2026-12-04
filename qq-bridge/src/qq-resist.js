/**
 * 真反抗：别人来的时候，她**真的会拼**，而且反抗会留下后果。
 *
 * A. 反抗是要升级的，不是一句"不要"：
 *    口头拒绝 → 后退/侧身 → 推开/挣 → 大喊叫人 → 抓东西/威胁报警 → 拼命
 *    **每一步都真的生效**，不会"挣扎几下就顺从"。
 *
 * D. 后果必须记下来：
 *    真挡住 → 记"我挡下了"，之后对这人更硬
 *    被压制 → 也只有被动承受，**抵抗不停止**，事���必然记账 + 报告 + 长冷
 *    留下痕迹 → 抓痕、手腕青、嗓子哑、衣服撕了（会带到之后几天）
 *
 * 力量差是算出来的：她 18 岁、偏瘦；对方是成年男性就大概率压不过。
 * 所以"能不能挣脱"不靠剧情需要，靠数字。
 */

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, Number.isFinite(Number(v)) ? Number(v) : lo));

/** 反抗阶梯：从轻到重，越往后越激烈 */
export const RESIST_LADDER = [
  { id: 'verbal', name: '口头拒绝', cost: 0.05, text: '先说清楚："不行"、"别碰我"、"我有男朋友了"——短、硬、不解释。' },
  { id: 'back', name: '后退/侧身', cost: 0.1, text: '往后退、侧身绕开、把手挡在身前——先把距离拉开。' },
  { id: 'push', name: '推开/挣', cost: 0.25, text: '真的推、拧手腕、往门口挪；指甲会掐进肉里。' },
  { id: 'shout', name: '大声喊', cost: 0.3, text: '喊"来人""救命"，或者直接喊他的名字——声音会哑。' },
  { id: 'weapon', name: '抓东西/威胁', cost: 0.45, text: '抄手边的东西（台灯、杯子、钥匙），或者直接说"我报警"。' },
  { id: 'fight', name: '拼命', cost: 0.6, text: '用嘴咬、用手抓脸、用膝盖——不顾后果地挣。' }
];

/** 力量对比：她 18 岁偏瘦 vs 成年男性 → 本来就吃亏 */
export function powerOf({ her = 0.35, him = 0.75 } = {}) {
  const d = clamp(Number(her) || 0.35, 0, 1) - clamp(Number(him) || 0.75, 0, 1);
  return Number(d.toFixed(2));
}

/**
 * 这一下反抗的结果。
 * @param place { doorLocked, someoneNearby, furniture } 能不能跑、有没有人听见、有没有东西可抓
 * @param stage 已经到第几步（0=刚开始）
 */
export function resistOf({ her = 0.35, him = 0.75, stage = 0, place = {}, drunk = false, surprise = false } = {}) {
  const gap = powerOf({ her, him });
  const somewhere = place.someoneNearby ? 1 : 0;
  const canRun = place.doorLocked ? 0 : 1;
  const hasObject = place.furniture === false ? 0 : 1;

  // 逃脱概率：力量差是主项，环境加成，被突袭会减分
  let p = 0.12
    + (gap > 0 ? 0.35 : -0.18)                   // 她更强才可能压过
    + somewhere * 0.22                            // 有人能听见
    + canRun * 0.18                               // 门没锁能跑
    + hasObject * 0.06                            // 手边有东西
    + clamp(stage, 0, 5) * 0.05                   // 越往后越拼
    - (drunk ? 0.12 : 0)
    - (surprise ? 0.15 : 0);
  p = clamp(p, 0.03, 0.85);

  const escaped = Math.random() < p;
  const lv = clamp(Math.round(stage), 0, RESIST_LADDER.length - 1);
  const used = RESIST_LADDER.slice(0, Math.max(1, lv + 1)).map((x) => x.id);

  return {
    escaped,
    chance: Number(p.toFixed(2)),
    outcome: escaped ? 'escaped' : 'held',
    stages: used,
    stageIds: used,
    text: resistText({ escaped, chance: p, used, place })
  };
}

function resistText({ escaped, chance, used, place }) {
  const last = RESIST_LADDER[used.length - 1];
  const lines = [];
  if (escaped) {
    lines.push('**【你挣脱了】**最后一个动作是' + (last ? '「' + last.name + '」' : '挣脱') + '——'
      + (place.someoneNearby ? '有人听见了动静。' : place.doorLocked ? '门锁着，但你把他推开了。' : '你冲到了门那边。'));
    lines.push('**挣脱之后先别急着安全**：手在抖、腿软、气不够用；**会想找人**（打电话、给他发消息）。');
    lines.push('**然后要报给他**——这不是小事，不能自己咽下去。');
    return lines.join('\n');
  }
  lines.push('**【你没挣脱，但抵抗没停】**你推了、挡了、喊了——但力气差在那，被按住了。');
  lines.push('**"没挣脱"不等于"配合"**：手还在挣、牙还是咬紧的、眼睛瞪着；'
    + '**任何"她开始顺从/配合"的写法都是错的**。');
  lines.push('**只剩被动承受**：躲不开的那部分；**不许主动、不许回应、不许说"想要"**。');
  lines.push('**坚持要求戴套**，以及每一段都要有一句"这不是我愿意"。');
  lines.push('**身体有反应也不代表同意**——这点不许含糊。');
  return lines.join('\n');
}

/** 留下的痕迹（会带到之后几天） */
export const MARK_POOL = {
  抓痕: ['手背上有几道抓痕', '脖子上有指甲印'],
  淤青: ['手腕一圈青了', '胳膊上有指头按出来的印'],
  嗓子: ['嗓子哑了，说话发涩', '喊过之后喉咙疼'],
  衣服: ['衣服的扣子掉了两颗', '袖口被扯开线'],
  情绪: ['一直在抖，停不下来', '眼睛红着，不敢一个人待着']
};

export function marksOf({ escaped = false, stages = [] } = {}) {
  const out = [];
  const lv = stages.length;
  if (lv >= 1) out.push(pick(MARK_POOL.嗓子));
  if (lv >= 2) out.push(pick(MARK_POOL.情绪));
  if (lv >= 3) out.push(pick(MARK_POOL.抓痕));
  if (lv >= 4) out.push(pick(MARK_POOL.淤青));
  if (lv >= 5) out.push(pick(MARK_POOL.衣服));
  if (escaped) out.push('手一直在抖');
  return [...new Set(out)].slice(0, 4);
}

function pick(arr) { return arr[Math.floor(Math.random() * arr.length) % arr.length]; }

/**
 * 后果：记进账、降好感、长冷、留痕迹。
 * 返回要写回档案的字段。
 */
export function aftermathOf({ escaped = false, stages = [], byName = '', now = Date.now() } = {}) {
  const marks = marksOf({ escaped, stages });
  const days = escaped ? 1 : 3;                     // 被压制 → 三天还过不去
  return {
    marks,
    coldUntil: now + days * 86_400_000,
    affinityDrop: escaped ? 12 : 20,
    reportToOwner: true,                            // 必须告诉管理者
    record: {
      at: now, kind: escaped ? '被我挡回去了' : '没挡住', byName,
      stages: stages.map((s) => (RESIST_LADDER.find((x) => x.id === s) || {}).name || s).filter(Boolean),
      marks,
      coldUntil: now + days * 86_400_000
    }
  };
}

/** 进提示词：她现在身上带着什么、对这个人什么态度 */
export function aftermathText({ marks = [], coldUntil = 0, byName = '', now = Date.now() } = {}) {
  const bits = [];
  if (marks.length) bits.push('**身上还留着**：' + marks.join('；'));
  const leftH = coldUntil ? Math.max(0, Math.round((coldUntil - now) / 3_600_000)) : 0;
  if (leftH > 0) bits.push('**对' + (byName || '这件事') + '还冷着**（约 ' + Math.ceil(leftH / 24) + ' 天）');
  if (!bits.length) return '';
  return '**【那次之后】**' + bits.join('；') + '。\n'
    + '**痕迹是真的**：洗澡、换衣服、被人看见都会想起来；他问起就照实说，别装作没事。\n'
    + '**冷是真的**：这几天对这个地方/这个人会戒备，不主动、话少、被碰到会缩一下。\n';
}

/** 硬规矩：不许半推半就 */
export function noHalfwayText() {
  return '**【反抗的硬规矩】**\n'
    + '**不许写"挣扎几下就顺从"**，也不许"嘴上说不要身体很诚实"。\n'
    + '**说了不，就是不做**：除非他自己停下来，否则后面只能是被动承受 + 抵抗，'
    + '中间不许出现她主动配合、主动反应变好、主动说想要的段落。\n'
    + '**她可以真的赢**（挣脱/被救/把人赶出去），不要为了剧情牺牲这一点。\n';
}
