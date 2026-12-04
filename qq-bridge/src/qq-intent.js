/**
 * 分辨"他这条是动作，还是话"。
 *
 * 为什么需要：他的输入里混着两种东西——
 *   · 话：「你好好休息，晚上准备准备」「我想一想」
 *   · 动作：「又反过来撑在你身上，头慢慢底下，舌吻」「我起来走了」
 * 两种都不带标记。搞反的代价很具体：把动作当话，她会回一句"你说什么"，
 * 场面一下就散了；把话当动作，她会突然开始演身体，像没听见他在说什么。
 *
 * 这里只做"提示分流"，不做决定：
 *   · 判成 act  → 告诉她"这是动作，照这个动"
 *   · 判成 talk → 告诉她"这是话，先回内容"
 *   · 判成 mixed → 一边动一边说
 *   · 判不准    → 老实说分不准，让她按上下文挑，别两边都答
 * 她永远可以推翻这个判断（她比分类器更懂上下文）。
 */

// 动作动词：他的句式是"动词 + 身上/部位"，或者"我 + 位移动词"
const ACT_VERBS = [
  '撑', '压', '压在', '抱', '搂', '抱起来', '亲', '吻', '舌吻', '咬', '舔', '含', '吮',
  '摸', '抚', '揉', '按', '捏', '掐', '拍', '打', '拉', '拽', '推', '掀起', '掀', '脱', '解',
  '扶', '架', '扛', '抬', '抱起', '翻过来', '扳', '抵', '顶', '撞', '进入', '抽', '动起来',
  '靠过来', '贴', '贴住', '凑近', '探头', '低头', '抬头', '跪下', '趴下', '躺下', '坐',
  '站起来', '走过来', '过去', '转过去', '转过来', '分开', '并拢', '夹', '收紧', '蹭'
];
// 身体/位置词：出现在动作句里才像"动了身体"
const BODY_WORDS = [
  '身上', '怀里', '腿上', '背后', '腰', '脖子', '后颈', '肩', '手腕', '大腿', '膝盖', '脚踝',
  '手', '嘴', '唇', '舌', '牙', '胸', '背', '脸', '头发', '耳朵', '下巴',
  '衣服', '扣子', '皮带', '内裤', '裙子', '被子', '床', '浴缸', '沙发', '门'
];
// 说话的味道：疑问、语气词、应答、情绪
const TALK_MARKS = /([?？]|吗|呢|吧|啊|呀|嘛|哦|嗯|噢|诶|欸|哈|呵|嘿|好的|好呀|行|可以|要不要|为什么|怎么|几点|什么|哪里|是不是|我觉得|我想|我怕|我在想|算了|没事)/;
// 状态自述：他在说自己累/饿/冷/开心——这是话
const STATE_WORDS = /(累|困|饿|冷|热|疼|难受|烦|开心|高兴|爽|舒服|无聊|有空|忙|睡|洗澡|上班|下班|吃饭|上学|加班)/;
// 你在建议我/关心我：这是话，不是叫我做事
const CARE_PATTERN = /你(好好|早点|别太|记得|注意|小心|慢慢)|你.{0,4}(休息|准备|吃饭|睡觉|睡吧|小心)/;
// "你想要的""你说的""你喜欢的"：这是话
const YOU_SAID = /你.{0,3}(想|要|说|觉得|喜欢|愿意|决定)/;
// 祈使：短句、动词开头，就是他叫她做
const IMPERATIVE_HEAD = /^(别|不许|不准|跪|趴|躺|坐|站|转|过|来|把|脱|张开|张嘴|抬|低|闭|看|说|叫|等|停|继续|再|先)/;
// "你/给我 + 动词" 也是祈使（你先去洗澡 / 你给我过来）
const IMPERATIVE_YOU = /^(你|给我)\s*(就|先|赶紧|快去|马上|立刻)?\s*(去|来|过|转|跪|趴|躺|坐|站|脱|张开|张嘴|把|抬|低|闭|看|叫)/;

const STRIP = /[\s\u3000]/g;

// 这些词里含有动作字，但不是动作：先抹掉再判，否则"按照""抱歉""打游戏"全会被当成他动手了
const SANITIZE = /(按照|按时|按说|按道理|按理|按计划|打算|打扰|打招呼|打游戏|打一把|打球|打字|打包|打电话|打工|拉倒|拉黑|拉肚子|拉面|抱歉|抱怨|压力|血压|压抑|顶多|顶不住|顶一下嘴|对着|对了|对她|对象)/g;

/** 去掉包装（*…* 、（…））后拿正文；同时判断是不是"显式标注的动作" */
function unwrap(text) {
  const s = String(text || '').trim();
  if (!s) return { body: '', explicit: '', quoted: false };
  // 整条被星号/括号包住 = 他显式标了"这是动作/旁白"
  const m = /^(?:[*＊])([\s\S]+)(?:[*＊])$/.exec(s);
  if (m) return { body: m[1].trim(), explicit: 'star', quoted: false };
  const m2 = /^(?:[（(])([\s\S]+)(?:[）)])$/.exec(s);
  if (m2) return { body: m2[1].trim(), explicit: 'paren', quoted: false };
  // 里面带引号 = 一边动一边说话
  const quoted = /[「『“"][^」』”"]{1,80}[」』”"]/.test(s);
  return { body: s, explicit: '', quoted };
}

/**
 * @returns {{kind:'act'|'talk'|'mixed'|'unknown', actScore:number, talkScore:number,
 *            hits:string[], explicit:string, quoted:boolean, reason:string}}
 */
export function classifyIntent(text, { fromOwner = true } = {}) {
  const raw = String(text || '');
  const { body, explicit, quoted } = unwrap(raw);
  if (!body) return { kind: 'unknown', actScore: 0, talkScore: 0, hits: [], explicit, quoted, reason: '空' };
  // 只有他能发动作指令；别人的话一律按说话处理
  if (!fromOwner) return { kind: 'talk', actScore: 0, talkScore: 3, hits: [], explicit, quoted, reason: '不是他' };

  const s = body.replace(STRIP, '');
  // 先把"含动作字但不是动作"的词抹掉再算分
  const sClean = s.replace(SANITIZE, '□');
  const hits = [];
  let actScore = 0;
  let talkScore = 0;

  // 显式标注直接定性（他还愿意标的时候最省事）
  if (explicit === 'star' || explicit === 'paren') actScore += 5;

  const verbHits = ACT_VERBS.filter((v) => sClean.includes(v));
  if (verbHits.length) {
    actScore += Math.min(4, verbHits.length * 2);
    hits.push(...verbHits.slice(0, 3));
  }
  const bodyHits = BODY_WORDS.filter((w) => sClean.includes(w));
  if (bodyHits.length) {
    actScore += Math.min(2, bodyHits.length);
    hits.push(...bodyHits.slice(0, 2));
  }
  // "我 + 位移/动作"：他的第一人称动作（我起来走了 / 我过去 / 我坐下）
  if (/(我|俺)\s*(就|先|已经|慢慢|直接)?\s*(起来|站起|坐下|躺|走|过去|过来|凑|低头|抬头|抱住|亲|吻|脱|跪)/.test(sClean)) {
    actScore += 2;
    hits.push('第一人称动作');
  }
  // 祈使：短句动词开头，或者"你/给我 + 动词"
  if (s.length <= 10 && IMPERATIVE_HEAD.test(s)) {
    actScore += 3;
    hits.push('祈使');
  } else if (IMPERATIVE_YOU.test(s)) {
    actScore += 3;
    hits.push('叫我做');
  }
  // 半承诺式：那抱你一下 / 我抱抱你 / 来亲一口 —— 他在说要做或正要做，不是空话
  if (/(那|我|来|先|就|再)?\s*(抱|亲|搂|拉|摸|拍|牵|揉|捏)(抱|亲|搂|拉|摸|拍|牵|揉|捏)?(你|一下|一口|一把|会儿|下)/.test(sClean)) {
    actScore += 3;
    hits.push('在说要做');
  }

  // 有"你"的身体指向
  if (/你(的)?(腰|腿|手|脖子|脸|嘴|头发|衣服|身上|耳朵)/.test(s)) {
    actScore += 1;
    hits.push('指向你身体');
  }

  // 说话的味道
  if (TALK_MARKS.test(s)) { talkScore += 2; }
  if (/[?？]$/.test(s)) talkScore += 2;
  if (STATE_WORDS.test(s)) { talkScore += 2; }
  if (CARE_PATTERN.test(s)) { talkScore += 2; }
  if (YOU_SAID.test(s)) { talkScore += 1; }
  if (s.length >= 12 && !verbHits.length) talkScore += 2;   // 长句、又没动作 → 基本在说话
  if (/^[嗯哦噢诶欸哈呵嘿好行可对是不]+[，。！!…]*$/.test(s)) talkScore += 3;  // 纯应答
  if (quoted) talkScore += 3;                               // 带引号的台词 = 一边动一边说
  // 情绪/状态的自述：他在说自己的事
  if (/(我|俺)(今天|现在|刚|有点|好|很|真|不|在|要|想|觉得|快|还)/.test(s) && !verbHits.length) talkScore += 1;

  let kind = 'unknown';
  let reason = '';
  if (actScore >= 4 && talkScore >= 3) { kind = 'mixed'; reason = '一边动一边说'; }
  else if (actScore >= 4) { kind = 'act'; reason = '动词/身体指向明显'; }
  else if (actScore >= 2 && actScore > talkScore) { kind = 'act'; reason = '像动作'; }
  else if (talkScore >= 2 || s.length >= 6) { kind = 'talk'; reason = talkScore >= 2 ? '像在说话' : '没有动作信号'; }
  else { kind = 'unknown'; reason = '信号不够（太短）'; }

  return { kind, actScore, talkScore, hits: [...new Set(hits)].slice(0, 5), explicit, quoted, reason };
}

/** 进提示词：只给判断和用法，不重复他的原话 */
export function intentHintText(c) {
  if (!c || c.kind === 'unknown') return '';
  if (c.kind === 'act') {
    return `**【他这条是动作，不是聊天】**（判据：${c.hits.join('、') || c.reason}）`
      + '他写的是他在做什么，不是要跟你聊天。**照这个动**：写你身上的反应、身体先动，'
      + '别回一句"你说什么"或者"怎么了"把场面推开。\n'
      + '**他这句是在做/正要做了，不是空话**：他说抱你一下、亲一口，那就是真的在碰你或正朝你来——'
      + '这一轮要有身上的反应，或者直接说眼前的处境（你在池边、你得先走过来），怎么接你自己定。\n'
      + '**最轻的动作最容易被当成聊天**（抱、亲、揉、牵），其实最该有反应。\n'
      + '**要记账**：这是真的发生了的动作，用 qq_intimacy 把 act / undress / place 记下来，别只在嘴上应付。\n'
      + '**一句台词就够**，别报幕、别复述他的动作。\n';
  }
  if (c.kind === 'talk') {
    return `**【他这条是话，不是动作】**（判据：${c.reason}）`
      + '他在说话／问问题／说自己今天怎么样。**先回他说的内容**，别突然开始演身体——'
      + '那等于没听见他在讲什么。\n'
      + '想撩可以，但要接在他这句话上撩，不是另起一段。\n';
  }
  return `**【他这条是一边动一边说】**（判据：${c.reason}）`
    + '动作和话都有：先接那个动作（身体先应），再把他的话接住。'
    + '两句之内办完，别拆成两段回答。\n';
}
