/**
 * 屋里的冷热：空调 / 暖气 / 地暖，以及它们**开得不对**的时候。
 *
 * 不写死剧本，只写阈值和她自己的决定：
 *   屋里太热（≥28℃）→ 会开空调（目标 26℃）
 *   屋里太冷（≤17℃）→ 会开暖气（目标 21℃），太冷再开地暖
 *   但**她也会开错**：空调设太低（把自己冻着）、暖气开太久（闷热）、风口对着吹
 *
 * 和性绑在一起：
 *   太热 → 出汗、黏、滑、想开空调/风扇；做完空调太冷 → 缩在一起取暖
 *   太冷 → 手脚凉、不想脱衣服、做完裹被子、脚贴着他
 *   空调风声/暖气嗡嗡 → 听不清说话（和注意力联动）
 */

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, Number.isFinite(Number(v)) ? Number(v) : lo));
const round = (v, d = 1) => Number(Number(v).toFixed(d));

export const CLIMATE_DEFAULTS = {
  acOnTempC: 28,      // 屋到多少度她会开空调
  acTargetC: 26,      // 正常设定
  acTooColdC: 23,     // 开太狠（她自己也觉得冷）
  heatOnTempC: 17,    // 屋到多少度她会开暖气
  heatTargetC: 21,
  heatTooWarmC: 24    // 开太久/太高
};

const empty = () => ({
  at: 0,
  ac: false, acTarget: 26,
  heat: false, heatTarget: 21,
  floorHeat: false,
  fan: false,
  wrongReason: '',     // 开错了的原因（给对话用）
  updatedAt: 0
});

export function readClimate(file, now = Date.now(), fsMod = null) {
  let raw = null;
  try {
    const rd = fsMod ? fsMod.readFileSync : null;
    if (rd) raw = JSON.parse(rd(file, 'utf8'));
  } catch { raw = null; }
  const b = empty();
  if (!raw || typeof raw !== 'object') return { ...b, at: now, updatedAt: now };
  return {
    at: Number(raw.at) || now,
    ac: raw.ac === true,
    acTarget: Number(raw.acTarget) || b.acTarget,
    heat: raw.heat === true,
    heatTarget: Number(raw.heatTarget) || b.heatTarget,
    floorHeat: raw.floorHeat === true,
    fan: raw.fan === true,
    wrongReason: String(raw.wrongReason || ''),
    updatedAt: Number(raw.updatedAt) || now
  };
}

export function writeClimate(fsMod, file, state) {
  try {
    const out = { ...state, updatedAt: Date.now() };
    if (fsMod && typeof fsMod.writeFileSync === 'function') fsMod.writeFileSync(file, JSON.stringify(out), 'utf8');
    return out;
  } catch { return state; }
}

/**
 * 她要不要动空调/暖气。返回新的 climate 状态（可能什么都没做）。
 * @param roomTempC 屋里实测（传感器）
 */
export function decideClimate(state, { roomTempC, humidity = null, now = Date.now(), d = CLIMATE_DEFAULTS, rng = Math.random } = {}) {
  const t = Number(roomTempC);
  const s = { ...state, at: now };
  if (!Number.isFinite(t)) return s;
  const r = () => (typeof rng === 'function' ? rng() : Math.random());

  // 太热：开空调（有很小概率开太狠）
  if (t >= d.acOnTempC && !s.ac) {
    s.ac = true;
    s.acTarget = r() < 0.18 ? d.acTooColdC : d.acTargetC;
    s.wrongReason = s.acTarget <= d.acTooColdC ? '一开始就开得太低' : '';
    s.fan = true;
  } else if (t <= d.acOnTempC - 3 && s.ac) {
    s.ac = false; s.fan = false; s.wrongReason = '';
  }

  // 太冷：开暖气，特别冷再开地暖
  if (t <= d.heatOnTempC && !s.heat) {
    s.heat = true;
    s.heatTarget = r() < 0.15 ? d.heatTooWarmC : d.heatTargetC;
    s.wrongReason = s.heatTarget >= d.heatTooWarmC ? '暖气开得有点过' : '';
    if (t <= 10) s.floorHeat = true;
  } else if (t >= d.heatOnTempC + 4 && s.heat) {
    s.heat = false; s.floorHeat = false; s.wrongReason = '';
  }

  // 长期开着会闷/干：暖气开久了湿度掉，空调开久了太干
  return s;
}

/** 这些设备把屋里变成什么样（体感用） */
export function effectiveRoom(state, roomTempC, humidity = null) {
  const t = Number(roomTempC);
  if (!Number.isFinite(t)) return { tempC: null, humidity: null, dry: false, noisy: false };
  let temp = t;
  let hum = Number.isFinite(Number(humidity)) ? Number(humidity) : null;
  if (state?.ac) {
    temp = Number(state.acTarget) || t;
    if (hum != null) hum = Math.max(25, hum - 12);      // 空调抽湿
  }
  if (state?.heat) {
    temp = Number(state.heatTarget) || t;
    if (hum != null) hum = Math.max(25, hum - 10);      // 暖气更干
    if (state.floorHeat) temp += 0.6;                   // 地暖脚底明显
  }
  if (state?.fan) { /* 风扇不降温，只是风 */ }
  return {
    tempC: round(temp, 1),
    humidity: hum == null ? null : round(hum, 0),
    dry: !!(hum != null && hum <= 35),
    noisy: !!(state?.ac || state?.fan),
    tooCold: !!(state?.ac && Number(state.acTarget) <= CLIMATE_DEFAULTS.acTooColdC),
    tooHot: !!(state?.heat && Number(state.heatTarget) >= CLIMATE_DEFAULTS.heatTooWarmC)
  };
}

/** 进提示词：屋里这会儿什么感觉 */
export function climateText(state, room, { season = '', asleep = false } = {}) {
  if (!state) return '';
  const bits = [];
  if (state.ac) bits.push('空调开着' + (state.acTarget ? '（设的 ' + state.acTarget + '℃）' : ''));
  if (state.fan) bits.push('还开了风扇');
  if (state.heat) bits.push('暖气开着' + (state.heatTarget ? '（' + state.heatTarget + '℃）' : ''));
  if (state.floorHeat) bits.push('地暖也开了');
  if (!bits.length) {
    // 没开设备：只在极端时说一句
    if (Number(room?.tempC) >= 30) return '**【屋里太热】**屋里闷得像蒸笼，你身上一直是汗，想开空调。\n';
    if (Number(room?.tempC) <= 14) return '**【屋里太冷】**屋里冷得坐不住，手脚是凉的，想开暖气。\n';
    return '';
  }
  let out = '**【屋里这会儿】**' + bits.join('，') + '。\n';
  if (room?.tooCold) out += '**空调开太低了**：你自己都觉得凉，坐着要披一件，脚也冷。\n';
  else if (room?.tooHot) out += '**暖气开得有点过**：屋里闷、脸发烫，想开窗透一口。\n';
  else if (state.ac) out += '屋里是凉的，但**风一直吹在皮肤上**，有点干。\n';
  else if (state.heat) out += '屋里是暖的，**空气干**，嘴唇和手背容易起皮。\n';
  if (room?.dry) out += '太干了：嗓子和鼻子都不舒服，想喝水。\n';
  if (room?.noisy && !asleep) out += '设备有点声音——**他说话你会听混**，可能要多问一句。\n';
  return out;
}

/**
 * 和设备有关的性反应（阈值驱动，不写台词）。
 * @param ctx.heat 这场是不是热（屋温或体感 ≥27）
 * @param ctx.cold ≤18
 */
export function climateSexText({ heat = false, cold = false, acOn = false, heatOn = false } = {}) {
  if (heat) {
    return '**【热得做不下来】**身上一直在出汗：皮肤是滑的、头发黏在脖子上、两个人贴着更热；'
      + '**可以有"先用风扇/开空调"这类动作**，也可以硬撑着做完然后一起摊着喘。\n';
  }
  if (cold) {
    return '**【冷得不想脱衣服】**手脚是凉的，脱一件就起一层鸡皮；'
      + '**会想先开暖气、或者裹着被子做**，脚会往他腿上贴取暖；做完会缩在他怀里取暖，不想动。\n';
  }
  if (acOn) {
    return '**【空调开着·凉】**风一直吹在皮肤上：**汗一干就凉，起鸡皮**；'
      + '做完会很冷，会想让他把温度调高一点、或者直接用被子裹起来。\n';
  }
  if (heatOn) {
    return '**【暖气开着·干暖】**屋里暖得有点闷：容易渴、脸发烫；'
      + '**做完嗓子干得厉害**，会想要喝水。\n';
  }
  return '';
}
