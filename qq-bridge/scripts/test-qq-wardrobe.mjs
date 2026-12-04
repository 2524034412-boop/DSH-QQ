import assert from 'node:assert/strict';
import test from 'node:test';
import { visibleOutfits, wardrobeText, dailyOutfitOf, outfitForScene, outfitsOfScene } from '../src/qq-wardrobe.js';

const W = {
  scenes: [{ id: 'free', name: '临时来一出' }],
  outfits: [
    { id: 'hoodie', name: '大号卫衣', kind: 'casual', scenes: ['free'], cover: '全挡', vibe: '家' },
    { id: 'her-wedding', name: '白婚纱', kind: 'costume', scenes: ['free'], cover: '白', vibe: '婚礼', hidden: true }
  ]
};

test('还没给她的惊喜：她看不到、也不会自己穿', () => {
  assert.equal(visibleOutfits(W).length, 1);
  assert.ok(!visibleOutfits(W).some((o) => o.id === 'her-wedding'));

  const list = wardrobeText(W, { current: '', scene: 'free' });
  assert.match(list, /大号卫衣/);
  assert.doesNotMatch(list, /白婚纱/, '衣柜清单里不能出现惊喜');
  assert.doesNotMatch(list, /her-wedding/);

  // 一整天怎么抽都抽不到它
  const all = new Set();
  for (let d = 0; d < 400; d += 1) {
    const o = dailyOutfitOf(W, { dayKey: '2026-12-' + String(d % 28 + 1).padStart(2, '0') + '#' + d, need: (d % 10) / 10 });
    if (o) all.add(o.id);
  }
  assert.ok(all.has('hoodie'));
  assert.ok(!all.has('her-wedding'), '不能自己穿上惊喜');

  // 剧情适配也不该把它排进去
  assert.ok(!outfitForScene(W, 'free').some((o) => o.id === 'her-wedding'));
  assert.ok(!outfitsOfScene(W, 'free').some((o) => o.id === 'her-wedding'));
});

test('放出来之后：她看得见，也能抽到', () => {
  const shown = { ...W, outfits: W.outfits.map((o) => (o.id === 'her-wedding' ? { ...o, hidden: false } : o)) };
  assert.equal(visibleOutfits(shown).length, 2);
  assert.match(wardrobeText(shown, { scene: 'free' }), /白婚纱/);
});

test('换衣服那句话里，用词规矩不能丢', async () => {
  const { dailyOutfitText } = await import('../src/qq-wardrobe.js');
  const text = dailyOutfitText({ id: 'x', name: '白婚纱', kind: 'costume', vibe: '他把头纱撩起来' });
  assert.match(text, /这说明你今天想要/);
  assert.match(text, /用词/, '以前这一行因为 return 后面多了个 + 号被丢掉了');
  assert.match(text, /去不去/);
});
