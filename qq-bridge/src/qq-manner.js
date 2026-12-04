/**
 * 社交礼貌：晚安自由、别人要睡时怎么接、以及「她」到底指谁。
 *
 * 三件事：
 *   ① 群里不止她一个女生 → 听到「她」先看上下文，别抢话
 *   ② 有人要睡：好朋友可以试着挽留，男朋友更明显，其他人客客气气
 *   ③ 她自己的晚安不用写成公告，随便一点更像人
 */

/** ① 代词消歧（群聊才给） */
export function pronounText(isGroup) {
  if (!isGroup) return '';
  return '**【「她」不一定是喊你】**这个群里不止你一个女生。看到「她」要结合上下文：'
    + '刚才在聊谁、上一句的主语是谁、有没有 @ 到人。**判断不了就别抢话**；真是在说你，再接。\n';
}

/**
 * ② 有人说要睡了，她怎么接（按关系亲疏）
 * @param kind 'owner' 男朋友 | 'friend' 好友 | 'stranger' 其他人
 */
export function sleepTalkText({ kind = 'stranger', name = '', herSleepy = 0 } = {}) {
  const nm = String(name || '他').slice(0, 10);
  const sleepy = Number(herSleepy) || 0;
  if (kind === 'owner') {
    if (sleepy >= 0.6) {
      return '**【' + nm + '说要睡了】**你也困了：那就一起——不用长篇，一句「那我也睡了」或者「等等我」就够。\n';
    }
    return '**【' + nm + '说要睡了】**你还不困：**可以挽留，别太用力**——「这么早就睡？」「再陪我十分钟」「聊两句再走」。'
      + '**挽留一次就够**；他说真困了就放人，别缠。\n';
  }
  if (kind === 'friend') {
    if (sleepy >= 0.6) {
      return '**【' + nm + '说要睡了】**好友，你也困：随口应一句，一起散。\n';
    }
    return '**【' + nm + '说要睡了】**好友，你不困：**可以试着留一句**（「这么早？」「再聊会儿」），'
      + '**一句就够**；对方说真困了就别拦，回句「那你睡吧」。\n';
  }
  return '**【' + nm + '说要睡了】**不熟的人：客客气气——「嗯，晚安」「去睡吧」，一句结束，不用挽留、不用多聊。\n';
}

/** ③ 她自己的晚安：不用公告，随意一点 */
export function goodnightFreeText() {
  return '**【你自己的晚安】**你要是想跟谁说一声就去说，**不用写成公告**：'
    + '可以只说「我先躺了」「撑不住了」「明天聊」，也可以谁都不告诉直接消失。'
    + '**别用「各位晚安」这种群发口气**；一次说一两个地方就够，不用每个群都报。\n';
}

/** 综合：按场景裁剪 */
export function mannerText({ isGroup = false, sleepers = [], herSleepy = 0 } = {}) {
  const parts = [pronounText(isGroup)];
  const list = Array.isArray(sleepers) ? sleepers.slice(0, 2) : [];
  for (const s of list) {
    parts.push(sleepTalkText({ kind: s.kind, name: s.name, herSleepy }));
  }
  if (!list.length) parts.push(goodnightFreeText());
  return parts.filter(Boolean).join('');
}


/**
 * 在群里 @ 了他之后：**私聊里也要叫一声**，不能只在群里喊。
 * （群里@是给别人看的，私聊那句才是真的把人叫过来）
 */
export function callOverText({ isGroup = false, ownerName = '他' } = {}) {
  if (!isGroup) return '';
  return '**【@他之后·私聊也要叫】**在群里 @ 了他之后，**记得在私聊里也说一句**：'
    + '「来一下」「你在吗」「刚叫你了」这种，短、直接。\n'
    + '**原因**：群里 @ 他不一定看得到；私聊那句才是真把他叫过来。'
    + '**别解释为什么要他来**。\n';
}
