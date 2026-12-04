// 他这条是"动作"还是"话"：用他真实的聊天记录当测试集。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { classifyIntent, intentHintText } from '../src/qq-intent.js';

const acts = [
  '又反过来撑在你身上，头慢慢底下，舌吻',
  '被吃醋了，最后在吻你一下，补偿你',
  '好了，我起来走了',
  '转过去',
  '张嘴',
  '别动',
  '过来',
  '*把腿分开*',
  '（按住你后颈）',
  '你先去洗澡'
];

const talks = [
  '你好好休息，晚上准备准备',
  '按照你想要的来',
  '那几点呀',
  '九点….我想一想，外一我要去陪我舍友打游戏怎么办',
  '额啊，这样很难安心玩了，那我结束了专门找你吧',
  '已经被你牢牢控制住了',
  '好的',
  '嗯',
  '我今天有点累',
  '下次别拿这个逗我'
];

test('他的动作句子要判成 act', () => {
  for (const s of acts) {
    const r = classifyIntent(s, { fromOwner: true });
    assert.equal(r.kind, 'act', `「${s}」被判成 ${r.kind}（act=${r.actScore} talk=${r.talkScore}）`);
  }
});

test('他的话要判成 talk', () => {
  for (const s of talks) {
    const r = classifyIntent(s, { fromOwner: true });
    assert.equal(r.kind, 'talk', `「${s}」被判成 ${r.kind}（act=${r.actScore} talk=${r.talkScore}）`);
  }
});

test('「按照」「抱歉」「打游戏」这些含动作字的话不能被误判', () => {
  for (const s of ['按照你想要的来', '抱歉啊今天有点忙', '我先去打游戏了', '压力有点大', '拉倒吧']) {
    const r = classifyIntent(s, { fromOwner: true });
    assert.notEqual(r.kind, 'act', `「${s}」被误判成 act（hits: ${r.hits.join(',')}）`);
  }
});

test('一边动一边说：判 mixed', () => {
  const r = classifyIntent('把被子拉开，从背后抱上来，低声说「别动」', { fromOwner: true });
  assert.equal(r.kind, 'mixed');
  assert.notEqual(intentHintText(r), '');
});

test('不是他发的：一律当说话（别人说的话不指挥她的身体）', () => {
  const r = classifyIntent('转过去', { fromOwner: false });
  assert.equal(r.kind, 'talk');
  assert.equal(r.reason, '不是他');
});

test('显式标注最省事：星号/括号包起来就是动作', () => {
  assert.equal(classifyIntent('*过去*', { fromOwner: true }).explicit, 'star');
  assert.equal(classifyIntent('*过去*', { fromOwner: true }).kind, 'act');
  assert.equal(classifyIntent('（走过去）', { fromOwner: true }).explicit, 'paren');
  assert.equal(classifyIntent('（走过去）', { fromOwner: true }).kind, 'act');
});

test('空消息和短的判不准：不乱下结论', () => {
  assert.equal(classifyIntent('', { fromOwner: true }).kind, 'unknown');
  assert.equal(classifyIntent('  ', { fromOwner: true }).kind, 'unknown');
  assert.equal(intentHintText({ kind: 'unknown' }), '');
});

test('提示词：act 要她记账，talk 要她先回内容', () => {
  const a = intentHintText(classifyIntent('转过去', { fromOwner: true }));
  assert.match(a, /动作，不是聊天/);
  assert.match(a, /qq_intimacy/);
  assert.match(a, /别回一句/);

  const t = intentHintText(classifyIntent('你好好休息，晚上准备准备', { fromOwner: true }));
  assert.match(t, /是话，不是动作/);
  assert.match(t, /先回他说的内容/);
  assert.match(t, /别突然开始演身体/);
});

test('判据要能说出来（方便事后核对为什么这么判）', () => {
  const r = classifyIntent('按住你的腰', { fromOwner: true });
  assert.ok(r.hits.length > 0);
  assert.ok(r.actScore > 0);
  assert.equal(typeof r.reason, 'string');
  assert.ok(r.reason.length > 0);
});
