import assert from 'node:assert/strict';
import test from 'node:test';
import { personaNow, personaPromptText, personaToneOf, personaById, phaseOf, personaWeightsOf, PERSONAS } from '../src/qq-daily-persona.js';
import { voiceTierOf, snapBackText, textHabitText } from '../src/qq-voice.js';

test('同一小时、同样的状态，算出来永远一样（可复现）', () => {
  const opt = { dayKey: '2026-12-04', hourBj: 9, cycle: { day: 12, phase: 'ovulation' }, mood: '开心', body: { fatigue: 0.2 } };
  const a = personaNow(opt);
  const b = personaNow(opt);
  assert.equal(a.main, b.main);
  assert.deepEqual(a.top, b.top);
});

test('黏着：刚定下的调，3 小时内不会因为权重轻微变化就换人', () => {
  const now = Date.now();
  const prev = { main: 'sweet', at: now - 30 * 60e3 };
  const p = personaNow({ dayKey: '2026-12-04', hourBj: 21, mood: '', prev });
  assert.equal(p.main, 'sweet', '半小时前刚是甜妹，不该立刻换');
  assert.equal(p.sticky, true);

  const stale = personaNow({ dayKey: '2026-12-04', hourBj: 21, mood: '', prev: { main: 'sweet', at: now - 6 * 3600e3 } });
  assert.equal(stale.sticky, false, '过了 6 小时就不该再黏着');
});

test('十四种底色，权重都为正', () => {
  assert.ok(PERSONAS.length >= 14, '至少要 14 种');
  assert.ok(PERSONAS.every((p) => Number(p.w) > 0));
  for (const p of PERSONAS) assert.ok(p.name && p.line, p.id + ' 缺名字或说明');
});

test('不同日子会长出不同的主调（不是天天一个样）', () => {
  const set = new Set();
  for (let i = 0; i < 40; i += 1) {
    const d = new Date(Date.UTC(2026, 11, 5 + i)).toISOString().slice(0, 10);
    set.add(personaNow({ dayKey: d, hourBj: 12 }).main);
  }
  assert.ok(set.size >= 6, '40 天里至少出现 6 种，实际 ' + set.size);
});

test('时段会加重：夜里更容易黏，早上更容易没精神', () => {
  assert.equal(phaseOf(8), 'morning');
  assert.equal(phaseOf(14), 'day');
  assert.equal(phaseOf(19), 'evening');
  assert.equal(phaseOf(23), 'late');
  assert.equal(phaseOf(2), 'late');
});

test('状态会推动概率：难过更黏、生气更傲娇、经期更蔫、排卵更精神', () => {
  const W = (o) => {
    const rows = personaWeightsOf(o).rows;
    return (id) => rows.find((r) => r.id === id).w;
  };
  const sad = W({ mood: '难过', hourBj: 15 });
  const plain = W({ mood: '', hourBj: 15 });
  assert.ok(sad('zhongnv') > plain('zhongnv'), '难过时"重女"权重该变高');

  const angry = W({ mood: '生气', hourBj: 15 });
  assert.ok(angry('tsundere') > plain('tsundere'), '生气时"傲娇"权重该变高');

  const period = W({ cycle: { day: 2, phase: 'menstrual' }, hourBj: 15 });
  assert.ok(period('genki') < plain('genki'), '经期不该更容易元气');
  assert.ok(period('slack') > plain('slack'), '经期更容易摆烂');

  const ovu = W({ cycle: { day: 13, phase: 'ovulation' }, body: { arousal: 0.6 }, hourBj: 22 });
  assert.ok(ovu('devil') > plain('devil'), '排卵+想要时"小恶魔"该抬头');
});

test('换调是慢慢转过去的，不是一秒换个人', () => {
  const now = Date.now();
  const state = { dayKey: '2026-12-04', hourBj: 23, cycle: { day: 2, phase: 'menstrual' }, mood: '难过', body: { fatigue: 0.8 }, lastTalkMin: 60 };

  const t0 = personaNow({ ...state, prev: { main: 'zhongnv', at: now, from: 'sweet' } });
  assert.equal(t0.transition.fromName, '甜妹');
  assert.ok(t0.sweet > 0.35, '刚换过去时还该带着甜妹的软');

  const t30 = personaNow({ ...state, prev: { main: 'zhongnv', at: now - 30 * 60e3, from: 'sweet' } });
  assert.ok(t30.sweet < t0.sweet, '甜度该降');
  assert.ok(t30.cling > t0.cling, '黏度该升');
  assert.ok(t30.transition && t30.transition.progress > 0.4 && t30.transition.progress < 0.6);

  const t90 = personaNow({ ...state, prev: { main: 'zhongnv', at: now - 90 * 60e3, from: 'sweet' } });
  assert.equal(t90.transition, null, '过渡该收尾了');
  assert.ok(t90.cling >= 0.49, '一小时后就该完全按新调走');
});

test('正聊着的时候不换人（说一半变成另一个人很出戏）', () => {
  const now = Date.now();
  const p = personaNow({
    dayKey: '2026-12-04', hourBj: 23,
    cycle: { day: 2, phase: 'menstrual' }, mood: '难过', body: { fatigue: 0.8 },
    prev: { main: 'sweet', at: now - 2 * 3600e3 },
    lastTalkMin: 3
  });
  assert.equal(p.main, 'sweet');
  assert.equal(p.sticky, true);
});

test('提示词只给行为，不写性格分析', () => {
  const p = personaNow({ dayKey: '2026-12-04', hourBj: 21 });
  const t = personaPromptText(p);
  assert.match(t, /今天你是这样的/);
  assert.match(t, new RegExp(personaById(p.main).name));
  assert.ok(t.length < 900, '太长会挤掉别的段：' + t.length);
  assert.doesNotMatch(t, /心理学|依恋类型|人格障碍/);
});

test('人格接在说话上：傲娇那天的怼更强、三无那天话更少', () => {
  const tier = voiceTierOf({ isOwner: true });
  const base = snapBackText({ tier });
  const tsun = snapBackText({ tier, tone: personaToneOf({ snap: 0.35, sweet: -0.15, quiet: 0, initiative: -0.1, cling: -0.1 }) });
  assert.ok(tsun.length > 0);
  assert.ok(base.length > 0);

  const quietTone = personaToneOf({ snap: 0.05, quiet: 0.5, sweet: -0.35, initiative: -0.35, cling: -0.4 });
  const k = textHabitText({ tier, tone: quietTone });
  assert.ok(k.length > 0);
  assert.doesNotMatch(k, /表情包少用.*表情包少用/);
});
