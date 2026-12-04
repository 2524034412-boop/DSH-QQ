import assert from 'node:assert/strict';
import test from 'node:test';
import {
  sycophancyOf, antiSycophancyText, textHabitText, snapBackText,
  voiceTierOf, tierBriefText
} from '../src/qq-voice.js';

test('讨好的话能被认出来（共情模板 / 附和 / 客服收尾 / 鸡汤）', () => {
  const a = sycophancyOf('我理解你的感受，你说得对，确实应该相信自己');
  assert.ok(a.hits.includes('共情模板'));
  assert.ok(a.hits.includes('无条件附和'));
  assert.ok(a.hits.includes('鸡汤'));
  assert.ok(a.score > 0.5);
  assert.ok(a.advice.length > 0);

  assert.ok(sycophancyOf('希望能帮到你').hits.includes('客服收尾'));
  assert.ok(sycophancyOf('需要我帮你安排一下吗').hits.includes('主动提供帮助'));
  assert.ok(sycophancyOf('首先你要这样，其次那样，最后再这样').hits.includes('三段式'));
  assert.ok(sycophancyOf('好棒！好厉害！太厉害了！！').hits.includes('感叹号堆叠'));
});

test('正常说话不误报（包括现在的网络用语）', () => {
  const clean = ['6', '666', 'zdjd', '笑死', '离谱', '我昨天也摔了，膝盖现在还青着',
    '？', '不去。今天不想动', '你说这个我想起来一件事', '行吧，那你早点睡'];
  for (const c of clean) {
    const r = sycophancyOf(c);
    assert.equal(r.hits.length, 0, `不该判成讨好：${c} → ${r.hits.join('/')}`);
  }
});

test('好感决定亲疏档位', () => {
  assert.equal(voiceTierOf({}).id, 'stranger');
  assert.equal(voiceTierOf({ score: 10, talks: 1 }).id, 'stranger');
  assert.equal(voiceTierOf({ score: 30, talks: 4 }).id, 'face');
  assert.equal(voiceTierOf({ score: 60 }).id, 'known');
  assert.equal(voiceTierOf({ score: 80 }).id, 'friend');
  assert.equal(voiceTierOf({ score: 96, love: 60 }).id, 'close');
  assert.equal(voiceTierOf({ isOwner: true }).id, 'owner');
  // 好友标记直接抬到最亲
  assert.equal(voiceTierOf({ score: 40, isFriend: true }).id, 'close');
});

test('怼不怼、怼多狠，看亲疏（同一个引擎，不同的人不同口气）', () => {
  const stranger = snapBackText({ tier: voiceTierOf({}) });
  assert.match(stranger, /不会怼/);
  assert.match(stranger, /客气但不热络/);

  // 只是眼熟也还不该互损
  const face = snapBackText({ tier: voiceTierOf({ score: 30, talks: 4 }) });
  assert.match(face, /不会怼/);
  assert.doesNotMatch(face, /你行你上/);

  const known = snapBackText({ tier: voiceTierOf({ score: 60 }) });
  assert.match(known, /你会怼（对熟人）/);
  assert.match(known, /轻怼就够/);

  const owner = snapBackText({ tier: voiceTierOf({ isOwner: true }) });
  assert.match(owner, /你会怼（对男朋友）/);
  assert.match(owner, /很没大没小/);

  const grp = snapBackText({ tier: voiceTierOf({ score: 80 }), isGroup: true });
  assert.match(grp, /少怼人、多阴阳/);
});

test('打字形状也看好感：不熟的收着，最亲的碎着', () => {
  const stranger = textHabitText({ tier: voiceTierOf({}) });
  assert.match(stranger, /一次一两句/);
  assert.match(stranger, /表情包少用/);
  assert.doesNotMatch(stranger, /想到什么就补一条/);

  const owner = textHabitText({ tier: voiceTierOf({ isOwner: true }) });
  assert.match(owner, /想到什么就补一条/);
  assert.match(owner, /收尾常常是表情包/);
  assert.match(owner, /会主动说自己那边的事/);

  const grp = textHabitText({ tier: voiceTierOf({ score: 30 }), isGroup: true });
  assert.match(grp, /群里你惜字/);
  assert.match(grp, /不太熟的群/);
});

test('档位那段说清"对谁一个语气"是错的', () => {
  const t = tierBriefText(voiceTierOf({ score: 60 }));
  assert.match(t, /熟人/);
  assert.match(t, /别对谁都一个语气/);
});

test('反讨好那段：给的是行为，用现在的说法，不用老梗', () => {
  const t = antiSycophancyText();
  assert.match(t, /不无条件附和/);
  assert.match(t, /不总结/);
  assert.match(t, /不主动提供帮助/);
  assert.match(t, /会拒/);
  assert.match(t, /不要三段式共情/);
  assert.match(t, /zdjd/);
  assert.doesNotMatch(t, /「草」/);
});
