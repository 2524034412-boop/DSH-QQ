/**
 * 她的伙食：按饭点挑、按当天想吃挑、也有挑不到的时候。
 *
 * 为什么要有：原来只有"随便吃了点"，不像人。现在有 22 样东西，
 * 每样带效果（饿/渴/困/情绪），还有"今天想吃什么"的随机偏好。
 */

import fs from 'node:fs';

export function readFoods(file) {
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    return { foods: Array.isArray(j.foods) ? j.foods : [], cravingTags: Array.isArray(j.cravingTags) ? j.cravingTags : [] };
  } catch { return { foods: [], cravingTags: [] }; }
}

/** 现在算哪个饭点 */
export function slotOf(hour) {
  const h = Number(hour) || 0;
  if (h >= 5 && h <= 9) return 'breakfast';
  if (h >= 10 && h <= 14) return 'lunch';
  if (h >= 17 && h <= 21) return 'dinner';
  if (h >= 22 || h <= 2) return 'latenight';
  return 'snack';
}

/** 今天想吃什么（一天一个，可能抽不到＝没特别想吃的） */
export function cravingOf({ dayKey = '', tags = [] } = {}) {
  const seed = String(dayKey || new Date().toDateString());
  let h = 2166136261;
  for (let i = 0; i < seed.length; i += 1) { h ^= seed.charCodeAt(i); h = Math.imul(h, 16777619); }
  const r = (h >>> 0) / 4294967296;
  if (r > 0.72) return '';                       // 28% 的日子没什么特别想吃的
  const idx = Math.floor((r / 0.72) * tags.length) % Math.max(1, tags.length);
  return tags[idx] || '';
}

/** 挑一顿：饭点匹配 → 想吃对得上优先；也可能"挑不到像样的" */
export function pickFoodOf(foods, { slot = 'snack', craving = '', hungry = 0.6, rng = Math.random } = {}) {
  const list = foods.filter((f) => {
    const slots = Array.isArray(f.slot) ? f.slot : [];
    return slots.includes(slot) || slots.includes('any') || (slot === 'snack' && slots.includes('snack'));
  });
  if (!list.length) return null;
  // 没胃口（饿得不厉害）→ 挑轻的
  let pool = list;
  if (hungry < 0.5) pool = list.filter((f) => Math.abs(Number(f.hunger) || 0) <= 0.4);
  if (!pool.length) pool = list;
  // 很想吃某样 → 名字/备注里带那个字的优先（不一定有）
  if (craving) {
    const want = pool.filter((f) => String(f.name + f.note).includes(craving) || String(f.mood) === craving);
    if (want.length && rng() < 0.75) return pickOne(want, rng);
  }
  // 30% 的日子挑不到合适的 → 就将就（翻冰箱/泡面）
  if (rng() < 0.3) {
    const plain = pool.filter((f) => /leftovers|instant-noodle|cookie|yogurt/.test(f.id));
    if (plain.length) return pickOne(plain, rng);
  }
  return pickOne(pool, rng);
}

function pickOne(arr, rng) {
  return arr[Math.floor(rng() * arr.length) % arr.length];
}

/** 吃完的变化：返回新的身体数值 */
export function applyFoodTo(v, food) {
  const out = { ...v };
  const add = (k, d) => { if (!d) return; out[k] = Math.max(0, Math.min(1, (Number(out[k]) || 0) + d)); };
  add('hunger', Number(food.hunger) || 0);
  add('thirst', Number(food.thirst) || 0);
  add('sleepiness', Number(food.sleep) || 0);
  add('tension', Number(food.tension) || 0);
  return out;
}

/** 进提示词：今天想吃什么 + 刚吃了什么（口径统一，别让她瞎编食物） */
export function foodPromptText({ craving = '', last = '', slot = 'snack' } = {}) {
  const lines = [];
  if (craving) lines.push('**【你今天特别想吃】**' + craving + '——不一定吃得到，但心里惦记着；别人提吃的会先想到这个。');
  else lines.push('**【今天没什么特别想吃的】**吃什么都能行，省事优先。');
  if (last) lines.push('**【刚吃的】**' + last + '。有人问就说这个，别自己换一样。');
  else if (slot === 'latenight') lines.push('**【现在这个点】**夜里了，饿了就是夜宵那种心情。');
  return lines.length ? lines.join('\n') + '\n' : '';
}
