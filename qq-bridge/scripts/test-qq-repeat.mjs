import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeRepeatText, detectRepeat, repeatJoinOf, repeatPromptText } from '../src/qq-repeat.js';
import { voiceTierOf } from '../src/qq-voice.js';

const now = 1_800_000_000_000;
const m = (uid, plain, agoSec = 10, isSelf = false) => ({ userId: uid, sender: 'U' + uid, plain, isSelf, time: now - agoSec * 1000 });

test('归一化：去掉附件/@/链接/标点，只留那句话', () => {
  assert.equal(normalizeRepeatText('[图片] 在吗？'), '在吗');
  assert.equal(normalizeRepeatText('@小鲸鱼 你吃饭了吗'), '你吃饭了吗');
  assert.equal(normalizeRepeatText('6'), '6');
  assert.equal(normalizeRepeatText('开心吗  ~  '), '开心吗');
});

test('两个人发了同一句才算复读（同一个人刷两遍不算）', () => {
  const hit = detectRepeat([m('1', '？？'), m('2', '？？')], { now });
  assert.equal(hit.hit, true);
  assert.equal(hit.text, '？？');
  assert.equal(hit.count, 2);

  const same = detectRepeat([m('1', '6'), m('1', '6')], { now });
  assert.equal(same.hit, false);

  const diff = detectRepeat([m('1', '6'), m('2', '牛的')], { now });
  assert.equal(diff.hit, false);
});

test('三连、四连能数出来', () => {
  const r = detectRepeat([m('1', '笑死'), m('2', '笑死'), m('3', '笑死', 5)], { now });
  assert.equal(r.hit, true);
  assert.equal(r.count, 3);
});

test('老消息不算"正在发生"，她自己发的不算', () => {
  const old = detectRepeat([m('1', '6', 600), m('2', '6', 590)], { now });
  assert.equal(old.hit, false);
  const self = detectRepeat([m('1', '6'), m('9', '6', 5, true)], { now });
  assert.equal(self.hit, false, '她自己发的不能算别人的复读');
});

test('跟不跟：内容不合适/人太生/今天跟够了，都不跟', () => {
  const friend = voiceTierOf({ score: 60 });

  const bad = repeatJoinOf({ tier: friend, text: '操你妈', rng: () => 0 });
  assert.equal(bad.join, false);
  assert.match(bad.why, /不喜欢/);

  const ad = repeatJoinOf({ tier: friend, text: '加微信 13800000000', rng: () => 0 });
  assert.equal(ad.join, false);

  const stranger = repeatJoinOf({ tier: voiceTierOf({}), text: '6', rng: () => 0 });
  assert.equal(stranger.join, false);
  assert.match(stranger.why, /不够熟/);

  const capped = repeatJoinOf({ tier: friend, text: '6', todayCount: 2, maxPerDay: 2, rng: () => 0 });
  assert.equal(capped.join, false);
  assert.match(capped.why, /今天已经跟过/);
});

test('熟人才跟，心情好更跟，累/不高兴就不跟', () => {
  const known = voiceTierOf({ score: 60 });
  const owner = voiceTierOf({ isOwner: true });

  const happy = repeatJoinOf({ tier: owner, text: '6', mood: '开心', rng: () => 0 });
  assert.equal(happy.join, true);

  const sad = repeatJoinOf({ tier: known, text: '6', mood: '难过', rng: () => 0.99 });
  assert.equal(sad.join, false);

  const tired = repeatJoinOf({ tier: owner, text: '6', fatigue: 0.95, rng: () => 0.99 });
  assert.equal(tired.join, false);
});

test('提示词：能跟就教她原样发，不跟就说清为什么', () => {
  const rep = { hit: true, text: '6', norm: '6', count: 2, speakers: ['A', 'B'] };
  const yes = repeatPromptText({ repeat: rep, decision: { join: true, why: '这局她能跟' } });
  assert.match(yes, /群里在复读/);
  assert.match(yes, /原样/);
  assert.match(yes, /也可以不跟/);

  const no = repeatPromptText({ repeat: rep, decision: { join: false, why: '这里的人还不够熟，她不会起哄' } });
  assert.match(no, /这次别跟/);
  assert.match(no, /可有可无/);

  const done = repeatPromptText({ repeat: rep, decision: { join: true }, alreadyRepeated: true });
  assert.match(done, /你已经跟过了/);
});
