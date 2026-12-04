/**
 * 四季与天气带来的"反应"——**不写死台词，只写阈值和倾向**。
 *
 * 做法：用真实数字推季节（不是查月份表），再用气候先验补足"这个城市这个时候该有的样子"。
 *   南京的月度均温/湿度只当一个**先验**，真正判断靠读到的实测值（17℃、82%、毛毛雨…）。
 *
 * 出来的东西是"感觉"和"想干什么"，不是"现在是夏天"这种播报。
 */

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, Number.isFinite(Number(v)) ? Number(v) : lo));
const round = (v, d = 1) => Number(Number(v).toFixed(d));

/** 南京的气候先验（只做参考，不作结论）：月均温 / 月均湿度 / 雨天概率 */
export const NJ_PRIOR = {
  1: { t: 3.4, h: 74, rain: 0.4 }, 2: { t: 5.6, h: 73, rain: 0.4 },
  3: { t: 10.3, h: 73, rain: 0.45 }, 4: { t: 16.2, h: 72, rain: 0.45 },
  5: { t: 21.7, h: 73, rain: 0.45 }, 6: { t: 25.4, h: 78, rain: 0.55 },
  7: { t: 28.9, h: 80, rain: 0.55 }, 8: { t: 28.2, h: 79, rain: 0.5 },
  9: { t: 23.9, h: 76, rain: 0.4 }, 10: { t: 18.4, h: 73, rain: 0.35 },
  11: { t: 11.9, h: 73, rain: 0.35 }, 12: { t: 5.6, h: 73, rain: 0.35 }
};

/**
 * 判断季节/时令：优先看实测温度，月份只做兜底。
 * 返回的是"体感季节"，不是日历季节——南京 5 月 15℃ 和 5 月 30℃ 不是一个季节。
 */
export function seasonOf({ month = 1, tempC = null, humidity = null, desc = '', feelsC = null } = {}) {
  const m = Math.max(1, Math.min(12, Number(month) || 1));
  const prior = NJ_PRIOR[m] || NJ_PRIOR[1];
  const t = Number.isFinite(Number(tempC)) ? Number(tempC) : prior.t;
  const h = Number.isFinite(Number(humidity)) ? Number(humidity) : prior.h;
  const rain = /雨/.test(String(desc));
  const snow = /雪/.test(String(desc));

  // ① 先按月份定"季"（人也是这么说话的：十月就是秋天）
  const family = (m >= 3 && m <= 5) ? 'spring'
    : (m >= 6 && m <= 8) ? 'summer'
      : (m >= 9 && m <= 11) ? 'autumn' : 'winter';

  // ② 再用实测温度细分（不是查表：同一个月 12℃ 和 32℃ 不是一个季节）
  let season;
  if (family === 'winter') {
    season = (snow || t <= 5) ? 'winter' : t >= 12 ? 'warm-winter' : 'late-winter';
  } else if (family === 'spring') {
    season = t <= 10 ? 'late-winter' : t >= 22 ? 'late-spring' : 'spring';
  } else if (family === 'summer') {
    season = t >= 32 ? 'heatwave' : t >= 27 ? 'summer' : 'early-summer';
  } else {
    season = t >= 22 ? 'autumn' : 'late-autumn';
  }

  // ③ 梅雨：6 月中到 7 月上旬，潮 + 雨
  const plum = (m === 6 && t >= 22) || (m === 7 && t < 30);
  const wet = plum && (h >= 78 || rain);

  const NAME = {
    'late-winter': '冬末', winter: '冬天', 'warm-winter': '暖冬',
    spring: '春天', 'late-spring': '暮春',
    'early-summer': '初夏', summer: '夏天', heatwave: '伏天',
    autumn: '秋天', 'late-autumn': '深秋'
  };
  const feels = Number.isFinite(Number(feelsC)) ? round(Number(feelsC)) : null;
  return { season, name: NAME[season] || '春天', tempC: round(t), feelsC: feels, humidity: round(h), rain, snow, plum, wet, month: m };
}

/** 季节 → 身体感受与行为倾向（阈值驱动，不是固定台词） */
export function seasonalFeel(info = {}) {
  const { season, tempC, humidity, rain, snow, wet } = info;
  const feel = [];
  const want = [];
  const avoid = [];

  if (wet) {
    feel.push('墙和地板都是潮的，被子摸着发凉', '衣服晾两天不干，屋里一股闷味');
    want.push('开窗透气（但外面也在下）', '想洗个热水澡');
    avoid.push('不想出门');
  } else if (rain) {
    feel.push('窗外雨声不大但一直没停', '窗户上有水汽');
    want.push('想窝在窗边');
  }

  if (season === 'warm-winter') {
    feel.push('冬天但不太冷，屋里比外面还凉');
    want.push('开窗换换气');
  } else if (season === 'winter' || season === 'late-winter') {
    feel.push('手脚是凉的，缩着才舒服', '屋里开暖气也还是凉');
    if (!want.length) want.push('钻进被窝', '喝热的');
    avoid.push('不想动，不想出门');
  } else if (season === 'spring') {
    feel.push('不冷不热，但风还有点凉');
    want.push('想开窗，把风放进来');
  } else if (season === 'late-spring' || season === 'early-summer') {
    feel.push('开始黏了，坐一会儿就冒汗');
    want.push('想吃凉的', '想泡在水里');
  } else if (season === 'summer' || season === 'heatwave') {
    feel.push(season === 'heatwave' ? '闷得像蒸笼，风扇吹的都是热风' : '热得没力气，一动就一身汗');
    want.push('泡水里不出来', '吃冰的', '只在晚上出门');
    avoid.push('白天不想动');
  } else if (season === 'autumn' || season === 'late-autumn') {
    feel.push('干，嘴唇和手背有点起皮');
    want.push('想出门走走', '想吃热乎的');
    if (season === 'late-autumn') feel.push('白天短了，五点多天就暗');
  }

  return { feel: [...new Set(feel)], want: [...new Set(want)], avoid: [...new Set(avoid)] };
}

/** 体感温度 → 一句人话（湿冷/闷热/干冷/凉爽） */
export function feelsWordOf({ feelsC = null, tempC = null, humidity = null } = {}) {
  const f = Number(feelsC);
  const t = Number(tempC);
  const h = Number(humidity);
  if (!Number.isFinite(f)) return '';
  if (f <= 3) return '冻得人缩起来';
  if (f <= 10) return Number.isFinite(h) && h >= 75 ? '湿冷，冷往骨头里钻' : '干冷，风刮脸';
  if (f <= 16) return Number.isFinite(h) && h >= 78 ? '湿凉，衣服贴着皮肤发冷' : '凉，得穿外套';
  if (f <= 22) return Number.isFinite(h) && h >= 80 ? '不冷，但潮得发闷' : '不冷不热，最舒服';
  if (f <= 27) return '有点热';
  if (f <= 32) return Number.isFinite(h) && h >= 75 ? '闷热，汗出不来' : '热';
  return '烫，动一下就一身汗';
}

/** 进提示词：一段"你现在这个季节/天气的感觉"，空的就不给 */
export function seasonalText(info, feel, { outdoors = false, place = '' } = {}) {
  const i = info || {};
  const f = feel || seasonalFeel(i);
  const bits = [];
  const feels = Number.isFinite(Number(i.feelsC)) ? Number(i.feelsC) : null;
  bits.push((outdoors ? '外面 ' : '') + i.tempC + '℃' + (feels != null && Math.abs(feels - Number(i.tempC)) >= 1 ? '、体感 ' + feels + '℃' : '')
    + (Number.isFinite(Number(i.humidity)) ? '、湿度 ' + i.humidity + '%' : ''));
  const ww = feelsWordOf({ feelsC: feels, tempC: i.tempC, humidity: i.humidity });
  let out = '**【这天气·你什么感觉】**' + i.name + '（' + bits.join('，') + '）'
    + (i.rain ? '，在下雨' : '') + (i.snow ? '，在下雪' : '')
    + (ww ? '；**体感是' + ww + '**' : '') + '。\n'
    + (outdoors
      ? '**你在' + (place || '室外') + '，这份空气是直接压在身上的**：' + (i.rain ? '雨落在皮肤上、衣服湿了；' : '') + '风、潮、冷热都是真的。\n'
      : '**你在屋里，这份天气只是窗外的**：' + (i.rain ? '隔着玻璃听得见雨声，身上没湿；' : '') + '体感以屋里的传感器为准。\n');
  // 在室外：把只在室内成立的说法去掉（窗户、屋里、被窝…），换成直接淋到的
  const INDOOR_ONLY = /窗户|窗外|窗边|开窗|屋里|被窝|晾|地板|墙|暖气/;
  const feelList = outdoors ? f.feel.filter((x) => !INDOOR_ONLY.test(x)) : f.feel.slice();
  if (outdoors) {
    if (i.rain) feelList.unshift('雨直接落在皮肤上，头发和衣服是湿的');
    if (Number.isFinite(Number(i.tempC)) && Number(i.tempC) <= 10) feelList.push('手冻得不灵活');
  }
  if (feelList.length) out += '**身上**：' + feelList.join('；') + '。\n';
  const wantList = outdoors ? f.want.filter((x) => !/窗|屋里|被窝/.test(x)) : f.want.slice();
  if (outdoors && !wantList.length) wantList.push(i.rain ? '想赶紧回去擦干' : '想在外面多待一会儿');
  if (wantList.length) out += '**想干什么**：' + wantList.join('、') + '。\n';
  if (f.avoid.length) out += '**不想干什么**：' + f.avoid.join('、') + '。\n';
  out += '**这些从天气里自己长出来的**：不用报季节名、不用说"因为是夏天"，直接就是你的感觉和想做的事；'
    + '聊到才提一句，别每句都带天气。\n';
  return out;
}

/** 外面下雨而他在外面 → 可以主动提一句（不是必须） */
export function rainNudgeOf({ rain = false, snow = false, heOutside = false, now = Date.now(), lastNudgeAt = 0 } = {}) {
  if (!rain && !snow) return null;
  if (!heOutside) return null;
  if (lastNudgeAt && now - lastNudgeAt < 3 * 3_600_000) return null;   // 3 小时最多一次
  return {
    at: now,
    text: '**【可以主动提一句】**外面在下' + (snow ? '雪' : '雨') + '，他人不在屋里——'
      + '可以问一句"你带伞了没""外面下了""到家说一声"。**一句就够，问完别追**；'
      + '他不接这件事就算了，别反复提醒。\n'
  };
}
