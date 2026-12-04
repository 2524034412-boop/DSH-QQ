// 睡觉潜水模式的端到端回归：睡着时群友说话不唤醒、只记录；主人叫醒后，
// 醒来那一次的 prompt 必须带上「你睡着的时候」的记录。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { bridgeHarness } from './audit-bridge-harness.mjs';

const OWNER = 123;
const FRIEND = 456;
const sleepFile = (h) => path.join(h.temp, 'state', 'sleep.json');
const readSleepFile = (h) => JSON.parse(fs.readFileSync(sleepFile(h), 'utf8'));
const tick = (ms = 50) => new Promise((resolve) => setTimeout(resolve, ms));

const msg = (userId, text, messageId) => ({
  self_id: 999,
  user_id: userId,
  message_id: messageId,
  message: [{ type: 'text', data: { text } }],
  raw_message: text,
  sender: { nickname: userId === OWNER ? '主人' : '测试群友', card: userId === OWNER ? '主人' : '测试群友' }
});

async function waitPrompts(h, count, tries = 120) {
  for (let i = 0; i < tries && h.calls.prompts.length < count; i += 1) await tick(25);
  return h.calls.prompts.length;
}

const promptText = (p) => (Array.isArray(p?.content)
  ? p.content.map((c) => String(c?.text ?? '')).join('\n')
  : String(p?.text ?? ''));

test('睡着时群友的消息只记录不唤醒；主人一说话就叫醒，并带上睡眠记录', async () => {
  const h = await bridgeHarness({ config: { ownerQQ: OWNER, socialV2: { wake: { batchWindowMs: 50 } } } });
  try {
    h.setMode('reserved2');

    // 先让这个会话完成一次 bootstrap，后面才谈得上「睡觉」
    await h.handleIncoming('group', '456', msg(FRIEND, '大家好', 4242), h.cfg);
    assert.equal(await waitPrompts(h, 1) >= 1, true, '第一条消息应当触发一次唤醒');
    h.releaseBusy('group:456');

    // 让她睡（主人让她睡，不受意愿门槛限制）
    h.enterSleepV2({ minutes: 60, by: 'owner', reason: '测试' });
    assert.equal(h.sleepStateV2().sleeping, true);

    // 群友说话：不唤醒，只进记录
    const before = h.calls.prompts.length;
    await h.handleIncoming('group', '456', msg(FRIEND, '她睡了吗', 4243), h.cfg);
    await h.handleIncoming('group', '456', msg(FRIEND, '怎么一点动静都没有', 4244), h.cfg);
    await tick(400);
    assert.equal(h.calls.prompts.length, before, '睡着时群友的消息不得唤醒她');

    const sleepingState = readSleepFile(h);
    assert.equal(sleepingState.log.length, 2, '两条消息都要落到记录里');
    assert.ok(sleepingState.log[0].text.includes('她睡了吗'));
    assert.ok(sleepingState.log[0].label.includes('群'), '记录里要带上是哪个群');

    // 主人说话：叫醒，并且这一次的 prompt 必须带睡眠记录

    h.releaseBusy('group:456');
    await h.handleIncoming('group', '456', msg(OWNER, '起来了', 4245), h.cfg);
    assert.equal(await waitPrompts(h, before + 1) >= before + 1, true, '主人说话必须叫醒她');
    const awake = promptText(h.calls.prompts.at(-1));
    assert.ok(awake.includes('你睡着的时候'), '醒来那次要告诉她「你睡着的时候」发生了什么');
    assert.ok(awake.includes('她睡了吗'), '记录里要带上具体说了什么');
    assert.ok(awake.includes('怎么一点动静都没有'));

    const afterWake = readSleepFile(h);
    assert.equal(afterWake.sleeping, false, '主人一说话就算醒了');
    assert.equal(afterWake.reportPending, false, '记录只给一次，不能每次都重复塞进 prompt');
    assert.ok(afterWake.naps.length >= 1, '要留一次睡眠记录（睡多久、几条）');

    // 再进来一条群友消息，恢复正常唤醒逻辑（不再被睡意挡住）
    const after = h.calls.prompts.length;
    await h.handleIncoming('group', '456', msg(FRIEND, '在吗在吗', 4246), h.cfg);
    await tick(400);
    assert.ok(h.calls.prompts.length >= after, '醒着时不该再拦消息');
  } finally { await h.close(); }
});

test('睡着时她自己的主动机会、追问、概率唤醒都被挡掉', async () => {
  const h = await bridgeHarness({ config: { ownerQQ: OWNER, socialV2: { wake: { maxWakePerHour: 40, batchWindowMs: 10 } } } });
  try {
    h.setMode('reserved2');
    await h.handleIncoming('group', '456', msg(FRIEND, '在吗', 5001), h.cfg);
    await waitPrompts(h, 1);
    h.enterSleepV2({ minutes: 60, by: 'her' });

    const before = h.calls.prompts.length;
    for (const reason of ['proactive', 'followUp:x', 'probability']) {
      await h.sendWakePromptV2('group:456', reason);
    }
    await tick(300);
    assert.equal(h.calls.prompts.length, before, '睡着时这些唤醒源都不许叫醒她');
  } finally { await h.close(); }
});

test('睡够了（到点）自己醒，醒来那条记录留到下一次唤醒', async () => {
  const h = await bridgeHarness({ config: { ownerQQ: OWNER, socialV2: { wake: { batchWindowMs: 50 } } } });
  try {
    h.setMode('reserved2');
    await h.handleIncoming('group', '456', msg(FRIEND, '在吗', 6001), h.cfg);
    await waitPrompts(h, 1);

    h.enterSleepV2({ minutes: 1, by: 'her' });
    await h.handleIncoming('group', '456', msg(FRIEND, '晚安', 6002), h.cfg);
    await tick(200);

    // 把 until 拨到过去，模拟「睡够了」
    const file = sleepFile(h);
    const s = JSON.parse(fs.readFileSync(file, 'utf8'));
    s.until = Date.now() - 1000;
    fs.writeFileSync(file, JSON.stringify(s, null, 2));

    const woke = h.refreshSleepV2();
    assert.equal(woke.sleeping, false, '到点就该算醒');
    assert.equal(woke.reportPending, true, '记录要留着，等下一次唤醒给她');

    // 让她醒着时「任何消息都醒」，这样这条断言只测睡觉开关、不测触发条件
    const st = h.getSocialV2State('group:456');
    st.wakeConfig.mode = 'active';
    st.wakeConfig.triggers.anyMessage = true;

    const before = h.calls.prompts.length;
    h.releaseBusy('group:456');
    await h.handleIncoming('group', '456', msg(FRIEND, '有人吗', 6003), h.cfg);
    assert.equal(await waitPrompts(h, before + 1) >= before + 1, true, '醒来后群友说话能叫醒她');
    const text = promptText(h.calls.prompts.at(-1));
    assert.ok(text.includes('你睡着的时候'), '醒来后的第一次唤醒要带睡眠记录');
    assert.ok(text.includes('晚安'));
  } finally { await h.close(); }
});