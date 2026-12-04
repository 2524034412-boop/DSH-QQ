// 意愿门禁：好感门槛 / 门关了没效 / 强行时的规矩
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { affinityGate, doorOf, setDoor, consentOf, consentLine, noteAssault, assaultAfterText, reportText } from '../src/qq-consent.js';

test('好感门槛：陌生人、眼熟、犹豫、愿意', () => {
  assert.equal(affinityGate(0.15).level, 'stranger');
  assert.equal(affinityGate(0.15).ok, false);
  assert.equal(affinityGate(0.35).level, 'wary');
  assert.equal(affinityGate(0.35).ok, false);
  assert.equal(affinityGate(0.6).level, 'hesitate');
  assert.equal(affinityGate(0.6).ok, true);
  assert.equal(affinityGate(0.85).level, 'willing');
  // 兼容 0-100
  assert.equal(affinityGate(85).level, 'willing');
});

test('门关了：好感再高也没用', () => {
  const g = affinityGate(0.95, { doorClosed: true });
  assert.equal(g.ok, false);
  assert.equal(g.level, 'closed');
  const c = consentOf({ affinity: 0.95, doorClosed: true });
  assert.equal(c.ok, false);
  assert.equal(c.ignoreTease, true, '门关之后撩拨一律无效');
  assert.equal(c.mustCondom, true);
});

test('门：按人存，开关能查', () => {
  const p = {};
  assert.equal(doorOf(p, '123').closed, false);
  setDoor(p, '123', { closed: true, why: '别让他再来了' });
  assert.equal(doorOf(p, '123').closed, true);
  assert.equal(doorOf(p, '123').why, '别让他再来了');
  assert.equal(doorOf(p, '999').closed, false, '别人不受影响');
  setDoor(p, '123', { closed: false });
  assert.equal(doorOf(p, '123').closed, false);
});

test('犹豫档：只放轻的，重的先推', () => {
  const c = consentOf({ affinity: 0.6 });
  assert.equal(c.mode, 'conditional');
  assert.ok(c.allowActs.includes('kiss'));
  assert.ok(!c.allowActs.includes('sex'));
  assert.equal(c.mustCondom, true);
});

test('门关着的那段：撩没用 + 只保留被动承受 + 坚持带套 + 身体反应不等于同意', () => {
  const t = consentLine({ affinity: 0.9, doorClosed: true, doorWhy: '他让人别再来了' });
  assert.match(t, /门是关着的/);
  assert.match(t, /不管说什么、怎么撩、给什么条件，都不作数/);
  assert.match(t, /只保留被动的承受/);
  assert.match(t, /坚持戴套/);
  assert.match(t, /不代表你同意/);
  assert.match(t, /告诉.*管理者/);
});

test('低好感那段：可以先抗拒、先要求戴套、想报就报', () => {
  const t = consentLine({ affinity: 0.3 });
  assert.match(t, /门没开/);
  assert.match(t, /先抗拒/);
  assert.match(t, /不戴就不做/);
  assert.match(t, /告诉管理者/);
});

test('强行之后：记一笔 + 好感下降 + 之后更冷', () => {
  const p = { affinity: 60 };
  const rec = noteAssault(p, { by: '555', byName: '某人', act: 'sex', condomKept: false });
  assert.ok(rec);
  assert.equal(p.assaults.length, 1);
  assert.ok(p.affinity < 60, `好感应该下降，现在 ${p.affinity}`);
  assert.ok(p.coldUntil > Date.now(), '之后应该有一段冷淡期');
  const after = assaultAfterText({ byName: '某人', condomKept: false });
  assert.match(after, /没有等你答应/);
  assert.match(after, /你要求过戴套，他没照做/);
  assert.match(after, /不代表你同意/);
  assert.match(after, /冷/);
});

test('报告给管理者的那句话', () => {
  const t = reportText({ byName: '某人', act: '硬来', room: '卧室', doorClosed: true });
  assert.match(t, /门已经关着/);
  assert.match(t, /还是硬来了/);
  assert.match(t, /我拦了，没拦住/);
});

test('正常好感：不给任何限制（不打扰正常相处）', () => {
  assert.equal(consentLine({ affinity: 0.9 }), '');
  const c = consentOf({ affinity: 0.9 });
  assert.equal(c.mode, 'open');
  assert.equal(c.mustCondom, false);
});
