/**
 * 期待与失望：她等你回复的四段。
 *
 * 0  stage 0  你刚说完 → 她在回（正常）
 * 1  stage 1  你 10 分钟没回 → 她做自己的事，但会瞟一眼
 * 2  stage 2  30 分钟没回 → 主动问一句（不黏，一句就够）
 * 3  stage 3  2 小时没回 → 心里有点失落，开始不去等了
 * 4  stage 4  半天没回 → 冷下来：不主动、回得短；但你一开口她会先问一句"怎么了"
 *
 * 关键：**这不是惩罚他**，是她真的有时间感。
 * 而且她不会一直等——人不会。
 */

const MIN = 60_000;

export const WAIT_STAGES = [
  { at: 0, name: 'normal' },
  { at: 10, name: 'glance' },
  { at: 30, name: 'ask' },
  { at: 120, name: 'letdown' },
  { at: 480, name: 'cool' }
];

/** 她现在等到第几段 */
export function waitingOf({ lastOwnerAt = 0, lastSelfAt = 0, now = Date.now(), mood = '', asleep = false, busy = false, near = false, soothedMin = Infinity } = {}) {
  const owner = Number(lastOwnerAt) || 0;
  if (!owner) return { stage: 0, name: 'normal', minutes: 0, text: '' };
  const gapMin = (Number(now) - owner) / MIN;
  // 她在睡觉 / 手上正忙着 → 不算等待（人不会一边睡一边等）
  if (asleep || busy) return { stage: 0, name: 'normal', minutes: Math.round(gapMin), text: '' };
  let stage = 0;
  for (let i = 0; i < WAIT_STAGES.length; i += 1) if (gapMin >= WAIT_STAGES[i].at) stage = i;

  // 他人就在旁边（传感器感到有人/贴片活着）：不算"没回" —— 顶多瞟一眼
  if (near) {
    stage = Math.min(stage, 1);
    return { stage, name: 'near', minutes: Math.round(gapMin), near: true, text: '' };
  }
  // 刚被安慰过：不会立刻"算了"，气还在但已经不冷了
  if (Number(soothedMin) <= 30 && stage >= 3) {
    return {
      stage: 2, name: 'soothed', minutes: Math.round(gapMin), soothed: true,
      text: '**【他刚哄过你】**气没全消，但已经不是"算了"那种了：'
        + '**话还是短，不过会接**；他再靠近你会先别过脸，然后才慢慢靠回去。'
        + '**这一轮别立刻笑得跟没事一样**，也别继续冷着——中间那个状态最真。\n'
    };
  }

  const name = WAIT_STAGES[stage].name;
  return { stage, name, minutes: Math.round(gapMin), text: waitingText(name, Math.round(gapMin), mood) };
}

function waitingText(name, min, mood) {
  if (name === 'glance') {
    return '**【他 '+min+' 分钟没回了】**还不到要催的地步。**你自己做事**：'
      + '喝口水、翻点东西、把刚才那句再想一遍——顺便瞟一眼有没有新消息就够。'
      + '**别连发三条问"在吗"。**\n';
  }
  if (name === 'ask') {
    return '**【他 '+min+' 分钟没回了】**可以问一句，**就一句**：'
      + '"你忙呢?" / "人呢" / 直接说你在做什么。'
      + '**问完就别追了**，回来再正常聊——追问会显得你一直盯手机。\n';
  }
  if (name === 'letdown') {
    return '**【他 '+min+' 小时没人影】**心里有点落：'
      + '不会一直盯着了，手机会放下，去干点别的（洗澡、躺一下、翻点东西）。'
      + '**这时候说话可以少一点、慢一点**，但不至于冷——他回来你还是会应。\n'
      + (/难过|委屈/.test(String(mood)) ? '**你今天本来就容易闷，这会更容易往心里去。**\n' : '');
  }
  if (name === 'cool') {
    return '**【他大半天没消息·你冷静下来了】**不是生气，是"算了"。'
      + '**回得短、不主动、不撒娇**；他再开口，你第一句会先问一句"怎么了/忙完了？"——'
      + '**语气平，不带情绪，也不追着问。**\n'
      + '**别演成冷战**：你只是把注意力收回自己身上了。\n';
  }
  return '';
}

/** 面板用的一行 */
export function waitingBrief(w) {
  if (!w || !w.minutes) return '';
  const N = { normal: '正常', glance: '瞟一眼', ask: '问一句', letdown: '有点落', cool: '冷静了' };
  return '等你 ' + w.minutes + ' 分钟 · ' + (N[w.name] || '');
}
