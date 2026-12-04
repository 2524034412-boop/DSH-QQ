import assert from 'node:assert/strict';
import test from 'node:test';
import { guessEffectOf, applyWishTo, resolveWish, foodWishText, canAskToday } from '../src/qq-food-wish.js';

const now = 1_800_000_000_000;
const H = 3600_000;

test('食谱上没有的东西也能估效果', () => {
  const spicy = guessEffectOf('螺蛳粉');
  assert.ok(spicy.thirst > 0.1, '辣的应该更渴');
  assert.equal(spicy.mood, '开心');

  const sweet = guessEffectOf('蛋糕');
  assert.ok(sweet.tension < 0, '甜的应该松一点');
  assert.equal(sweet.mood, '开心');

  const coffee = guessEffectOf('冰美式');
  assert.ok(coffee.sleep < 0, '咖啡应该提神');

  const rice = guessEffectOf('饺子');
  assert.ok(rice.hunger >= 0.6, '主食应该更顶饿');

  const fruit = guessEffectOf('西瓜');
  assert.ok(fruit.thirst < 0, '水果应该更解渴');

  // 完全没见过的东西也给个默认效果，不能是 0
  assert.ok(guessEffectOf('分子料理').hunger > 0);
});

test('吃到之后身体数值真的变', () => {
  const before = { hunger: 0.9, thirst: 0.8, sleepiness: 0.5, tension: 0.4, fatigue: 0.6 };
  const after = applyWishTo(before, '麻辣香锅');
  assert.ok(after.hunger < before.hunger, '吃了应该没那么饿');
  assert.ok(after.thirst > before.thirst, '辣的应该更渴');
  assert.ok(after.fatigue <= before.fatigue);
});

test('他答应了 / 拒绝了 / 不理，都要认出来', () => {
  const items = [{ id: 'a', what: '螺蛳粉', at: now - H, status: 'asked' }];
  const g = resolveWish(items, { now, hisText: '好，我给你带' });
  assert.equal(g.changed.status, 'granted');

  const r = resolveWish(items, { now, hisText: '算了，下次吧' });
  assert.equal(r.changed.status, 'refused');

  const n = resolveWish([{ id: 'b', what: '奶茶', at: now - 7 * H, status: 'asked' }], { now, hisText: '' });
  assert.equal(n.items.at(-1).status, 'ignored', '提了 6 小时没人接就算没理');
});

test('提过 / 答应 / 被拒，三种提示词不一样', () => {
  const asked = foodWishText({ items: [{ what: '螺蛳粉', at: now - 2 * H, status: 'asked' }], now, hungry: 0.8 });
  assert.match(asked, /你提过想吃什么/);
  assert.match(asked, /别再提第二次/);
  assert.match(asked, /别闹/);

  const granted = foodWishText({ items: [{ what: '螺蛳粉', at: now - 3 * H, status: 'granted', resolvedAt: now - H }], now, hungry: 0.8 });
  assert.match(granted, /他说要给你带/);
  assert.match(granted, /别一直问/);

  const refused = foodWishText({ items: [{ what: '螺蛳粉', at: now - 3 * H, status: 'refused', resolvedAt: now - H }], now, hungry: 0.8 });
  assert.match(refused, /他说不方便/);
  assert.match(refused, /不用反复要/);
});

test('饿的时候可以提，不饿就不提；一天最多两次', () => {
  const say = foodWishText({ items: [], now, hungry: 0.6, canAsk: true });
  assert.match(say, /想吃就提一句/);
  assert.match(say, /单子上没有的也行/);
  assert.match(say, /别写得像点菜/);

  assert.equal(foodWishText({ items: [], now, hungry: 0.1, canAsk: true }), '');
  assert.equal(foodWishText({ items: [], now, hungry: 0.8, canAsk: false }), '');

  assert.equal(canAskToday([], { now, max: 2 }), true);
  assert.equal(canAskToday([{ at: now - H, status: 'granted' }, { at: now - 2 * H, status: 'asked' }], { now, max: 2 }), false);
});
