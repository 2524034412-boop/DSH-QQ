// 今天想在哪儿 / 今天有没有心思演一出：也是抽的，也吃昨天的账
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  rollSetting, settingText, playMoodText, herRequest, setRoleplay, roleplayText, ROLEPLAYS,
  THEMES, themeOf, pairOf, pairText, arousalUp, dirtyTierFor, beginSession,
  playHeat, heatName, HEAT_RULES, ALL_OUTFITS, outfitById, outfitExtras, MIX_PLAYS, mixPlaysFor, mixPlaysText, rollOutfit, outfitSetText, outfitUseText, takeStimulant, stimOf, stimText, STIMULANTS, igniteLibido, libidoOf, libidoMul, libidoStrength, stimStrength, probRaise, igniteText, IGNITE_SOURCES,
  toleranceOf, noteTolerance, toleranceText, setHaptic, hapticOf, hapticText, hapticMul, hapticResultText,
  HAPTIC_LEVELS, HAPTIC_SPOTS, pressHaptic, hapticPulseOf, hapticPulseText, HAPTIC_PATTERNS,
  relationWordingRule, CALL_NAMES, askVerdict, askMoodOf, askMoodText, nowStateOf, nowStateText, homeLookAt, homeLookText, PLACES, SPOTS
} from '../src/qq-intimacy.js';
import { activityDayKey } from '../src/qq-chance.js';

const NOW = new Date('2026-11-30T21:00:00+09:00').getTime();

test('同一个种子抽出同一套；换一天换一套', () => {
  const a = rollSetting({ seed: 4242, now: NOW, drive: 0.9, sessions: 5 });
  const b = rollSetting({ seed: 4242, now: NOW, drive: 0.9, sessions: 5 });
  assert.deepEqual(a, b);
  const c = rollSetting({ seed: 4243, now: NOW, drive: 0.9, sessions: 5 });
  assert.ok(a.place !== c.place || a.rpMode !== c.rpMode, '不同种子不该完全一样');
});

test('只在屋子里抽：她出不去，"海边"不进日常池', () => {
  const ok = new Set(SPOTS.filter((s) => s.room !== 'sea').map((s) => s.id));
  assert.ok(SPOTS.some((s) => s.room === 'sea'), '前提：位置表里确实有海边');
  for (let i = 0; i < 300; i += 1) {
    const s = rollSetting({ seed: 1000 + i, now: NOW, drive: 0.8, sessions: 4 });
    assert.ok(ok.has(s.place), `抽到了屋子外面的位置：${s.place}`);
    assert.ok(PLACES.some((p) => p.id === s.room), '房间要能对上');
    assert.notEqual(s.room, 'sea');
  }
});

test('老在同一个地方 → 今天更想换，且不会抽回老地方', () => {
  let isNew = 0;
  let back = 0;
  for (let i = 0; i < 300; i += 1) {
    const s = rollSetting({
      seed: 9000 + i, now: NOW, drive: 0.85, sessions: 6,
      bias: { lastPlace: 'sofa', placeStale: true, placeCounts: { sofa: 6 } }
    });
    if (s.mode === 'new') isNew += 1;
    if (s.mode === 'new' && s.place === 'sofa') back += 1;
  }
  assert.ok(isNew > 120, `想要换地方的比例应该过半（现在 ${isNew}/300）`);
  assert.equal(back, 0, '想换的日子不该还抽回老地方');
});

test('地点跟着身体走：淡的日子更偏藏得住的地方，躁的日子更敢挑藏不住的', () => {
  const priv = new Map(PLACES.map((p) => [p.id, Number(p.privacy) || 0]));
  const share = (drive) => {
    let bold = 0;
    for (let i = 0; i < 400; i += 1) {
      const s = rollSetting({ seed: 300 + i, now: NOW, drive, sessions: 4 });
      if ((priv.get(s.room) ?? 0.6) <= 0.4) bold += 1;
    }
    return bold / 400;
  };
  const low = share(0.45);
  const high = share(1.3);
  assert.ok(high > low + 0.05, `躁的日子该更多往藏不住的地方去（淡 ${low.toFixed(2)} / 躁 ${high.toFixed(2)}）`);
});

test('剧本要解锁：一场都没做过就抽不到戏', () => {
  for (let i = 0; i < 200; i += 1) {
    const s = rollSetting({ seed: 5000 + i, now: NOW, drive: 1.2, sessions: 0 });
    assert.equal(s.rpId, '', '没做过就没有剧本');
    assert.equal(s.rpMode, 'no');
  }
  const pool = new Set();
  for (let i = 0; i < 400; i += 1) {
    const s = rollSetting({ seed: 5000 + i, now: NOW, drive: 1.2, sessions: 6 });
    if (s.rpId) pool.add(s.rpId);
  }
  assert.ok(pool.size >= 5, `做够了应该能抽到好几出（现在 ${[...pool].join(',')}）`);
});

test('刚演过的那出，今天明显少出现', () => {
  let hit = 0;
  for (let i = 0; i < 600; i += 1) {
    const s = rollSetting({
      seed: 7000 + i, now: NOW, drive: 1.0, sessions: 8,
      bias: { rpLast: 'repair', roleplayTired: true, rpCounts: { repair: 3 } }
    });
    if (s.rpId === 'repair') hit += 1;
  }
  assert.ok(hit <= 20, `刚演过的应该降权（现在 ${hit}/600）`);
});

test('提示词那几行：不泄露"抽到"，也不下命令', () => {
  const s = rollSetting({ seed: 42, now: NOW, drive: 1.1, sessions: 5 });
  const t = settingText(s) + playMoodText(s);
  assert.ok(t.includes('**【今天想在哪儿】**'));
  for (const bad of ['抽到', '概率', '随机数', 'seed', '设定值']) {
    assert.ok(!t.includes(bad), `不该出现机制词：${bad}`);
  }
  assert.ok(t.includes('当时不合适就换'), '地点是偏好不是命令');
  // 剧本心情只说一次：地点那一段不该再提演不演
  assert.ok(!settingText(s).includes('演'), '剧本心情别在抽签段重复');
  assert.ok(playMoodText({ rpMode: 'no' }).includes('没什么心思演'));
  const want = playMoodText({ rpMode: 'want', rpId: 'massage', rpName: '上门推拿' });
  assert.ok(want.includes('上门推拿') && want.includes('action=roleplay'));
  assert.ok(playMoodText({ rpMode: 'free' }).length >= 0);
});

test('她主动提的那一句，用的是今天抽到的地方', () => {
  const s = rollSetting({ seed: 88, now: NOW, drive: 0.9, sessions: 5 });
  const r = herRequest({ dayPlace: s.place, dayPlaceMode: s.mode }, NOW);
  assert.equal(r.kind, 'place');
  assert.ok(r.text.includes(r.place), '要求里要带上那个地方');
  const none = herRequest({}, NOW);
  assert.ok(none.text.length > 0, '没有抽到也要有话说');
});

test('每一出剧本都是完整的：有人物、开场、过程、她的反应、规矩、收尾', () => {
  const ids = new Set();
  for (const rp of ROLEPLAYS) {
    assert.ok(rp.id && !ids.has(rp.id), `id 重复或缺失：${rp.id}`);
    ids.add(rp.id);
    for (const f of ['name', 'who', 'setup', 'her', 'rules', 'end']) {
      const min = f === 'name' ? 1 : 8;
      assert.ok(String(rp[f] || '').length > min, `${rp.id} 缺 ${f}`);
    }
    const hasPlot = Array.isArray(rp.plot) && rp.plot.length > 0;
    const hasStages = Array.isArray(rp.stages) && rp.stages.length >= 3;
    assert.ok(hasPlot || hasStages, `${rp.id} 既没有分幕也没有过程`);
    if (hasPlot) assert.ok(rp.plot.every((b) => b.name && b.edge), `${rp.id} 有幕没写完`);
    assert.equal(typeof (rp.hooks || {}), 'object');
  }
  assert.ok(ROLEPLAYS.length >= 18, `剧本该够多（现在 ${ROLEPLAYS.length}）`);
  assert.ok(ids.has('plain'), '要有"不演身份"这一档');
});

test('每一出都能演起来：setRoleplay 之后提示词里有人物和规矩', () => {
  for (const rp of ROLEPLAYS) {
    const p = { sessions: 6 };
    const r = setRoleplay(p, rp.id);
    assert.equal(r.ok, true, `${rp.id} 设不上`);
    const t = roleplayText(p);
    assert.ok(t.includes(rp.name), `${rp.id} 提示词里没名字`);
    assert.ok(t.includes('她会怎样') && t.includes('规矩'), `${rp.id} 少了反应或规矩`);
  }
});

test('不带剧本也抽得到，而且不算"没心思"', () => {
  let plain = 0;
  for (let i = 0; i < 500; i += 1) {
    const s = rollSetting({ seed: 8100 + i, now: NOW, drive: 1.0, sessions: 8 });
    if (s.rpId === 'plain') plain += 1;
  }
  assert.ok(plain >= 15, `plain 该是常见的一出（现在 ${plain}/500）`);
  const txt = playMoodText({ rpMode: 'want', rpId: 'plain', rpName: '不演，就今晚' });
  assert.ok(txt.includes('不演，就今晚') && txt.includes('action=roleplay'));
});

test('同类归一类：上门那几出都归在"上门服务"，主题不超过五个', () => {
  const names = Object.values(THEMES).map((t) => t.name);
  assert.equal(names.length, 5, `主题该只有几个（现在 ${names.join('/')}）`);
  for (const rp of ROLEPLAYS) {
    const th = themeOf(rp);
    assert.ok(th && th.escalate.length >= 4, `${rp.id} 没有主题或强度写法`);
  }
  const service = ROLEPLAYS.filter((x) => themeOf(x) === THEMES.service).map((x) => x.id);
  for (const id of ['repair', 'delivery', 'tailor', 'tattoo', 'haircut', 'mover', 'inspector', 'massage']) {
    assert.ok(service.includes(id), `${id} 该归到上门服务`);
  }
  assert.ok(service.length >= 8, `上门服务应该是一大类（现在 ${service.length}）`);
});

test('强度写进提示词：演的时候带上"这一出属于"和"怎么往狠里走"', () => {
  const p = { sessions: 8 };
  for (const id of ['repair', 'shoot', 'blackout', 'plain']) {
    setRoleplay(p, id);
    const t = roleplayText(p);
    assert.ok(t.includes('**【这一出属于·'), `${id} 缺主题段`);
    assert.ok(t.includes('**【怎么往狠里走】**'), `${id} 缺强度段`);
    assert.ok(/\n1\. /.test(t), `${id} 强度段要分条`);
  }
});

test('衣服和剧本叠着用：兴奋涨得更快、粗鲁档抬一档', () => {
  const bare = { sessions: 8, outfit: '' };
  const dressed = { sessions: 8, outfit: 'jk' };
  setRoleplay(bare, 'repair');
  setRoleplay(dressed, 'repair');
  arousalUp(bare, 0.2);
  arousalUp(dressed, 0.2);
  assert.ok(dressed.arousal > bare.arousal + 0.01, `配衣服该涨得更快（${bare.arousal} vs ${dressed.arousal}）`);

  const a = { sessions: 8, outfit: '', arousal: 0.5, voiceFloor: 5, voiceCeiling: 9 };
  const b = { sessions: 8, outfit: 'lingerie', arousal: 0.5, voiceFloor: 5, voiceCeiling: 9 };
  setRoleplay(a, 'repair');
  setRoleplay(b, 'repair');
  assert.ok(dirtyTierFor(b).tier > dirtyTierFor(a).tier, '叠上了粗鲁档该抬一档');
  assert.ok(dirtyTierFor(b).reasons.some((x) => x.includes('衣服')), '要说明原因');

  // 同一身衣服，换个主题加成不一样
  const c = { sessions: 8, outfit: 'stocking' };
  const d = { sessions: 8, outfit: 'stocking' };
  setRoleplay(c, 'repair');
  setRoleplay(d, 'debt');
  assert.notEqual(pairOf(c).mul, pairOf(d).mul, '同样是黑丝，主题不同加成该不同');
});

test('没在演 / 没穿那身的时候，不硬塞叠加的话', () => {
  const p = { sessions: 8, outfit: 'jk' };
  assert.equal(pairText(p), '', '没在演就别提叠加');
  assert.equal(pairOf(p).paired, false);
  setRoleplay(p, 'shoot');       // 私影（他说了算）× JK：有专门写的一条
  assert.equal(pairOf(p).paired, true);
  assert.equal(pairOf(p).explicit, true, 'JK×私影 该是专门写过的那条');
  const s2 = { sessions: 8, outfit: 'swimsuit' };
  setRoleplay(s2, 'shoot');      // 私影 × 泳装没专门写：按这套自己的底子算
  assert.equal(pairOf(s2).explicit, false);
  assert.equal(pairOf(s2).paired, true, '没专门写也要按衣服本身的底子叠上');
  assert.ok(pairOf(s2).mul >= 1 && pairOf(s2).mul <= 1.4);
  const q = { sessions: 8, outfit: 'ijk-nope' };
  setRoleplay(q, 'repair');
  assert.equal(pairText(q), '', '没这套衣服也别说衣服的事');
});

test('强度分档：最狠那几出单独标 5，没标的跟主题走', () => {
  assert.equal(playHeat('debt'), 5);
  assert.equal(playHeat('inspector'), 5);
  assert.equal(playHeat('repair'), 4, '维修跟"上门服务"走');
  assert.equal(playHeat('blackout'), 3);
  assert.equal(playHeat('plain'), 3);
  assert.equal(heatName(5), '最狠');
  // 5 档不能只有一两出：肉偿那一串都该是最狠
  const five = ROLEPLAYS.filter((r) => playHeat(r) === 5).map((r) => r.id);
  assert.ok(five.length >= 5, `5 档太少了（现在 ${five.join(',')}）`);
  for (const id of ['debt', 'inspector', 'payoff', 'arrears', 'contract']) {
    assert.ok(five.includes(id), `${id} 该是最狠那一档`);
  }
  for (const [k, v] of Object.entries(HEAT_RULES)) {
    assert.ok(v.rules.length >= 4, `${k} 档的硬要求太少`);
    assert.ok(v.rules.every((x) => x.includes('**')), `${k} 档要写成"必须"的硬要求`);
  }
});

test('肉偿那几出：账要真算、人是自己挑的还法，不是胁迫', () => {
  for (const id of ['payoff', 'arrears', 'contract']) {
    const rp = ROLEPLAYS.find((x) => x.id === id);
    assert.ok(rp, `${id} 不存在`);
    assert.ok(/账|条款|罚/.test(rp.rules), `${id} 缺"算账/条款"的硬要求`);
    assert.ok(/不是被逼|不是被迫|不是卖身契|她随时能/.test(rp.rules), `${id} 必须写清她是自己愿意的`);
    const p = { sessions: 9 };
    setRoleplay(p, id);
    assert.ok(roleplayText(p).includes('最狠'), `${id} 提示词该带最狠那一档`);
  }
  // 越还越狠：利滚利要能看出"加码"
  const a = ROLEPLAYS.find((x) => x.id === 'arrears');
  assert.ok(a.stages.some((s) => /涨价|加码/.test(s)), '利滚利要有加码');
});

test('强度进提示词：最狠那一档写清几次、叫停、开口求、留印', () => {
  const p = { sessions: 8, outfit: '' };
  setRoleplay(p, 'debt');
  const t = roleplayText(p);
  assert.ok(t.includes('**【这一出有多狠·最狠】**'));
  for (const k of ['四次以上', '叫停两次以上', '开口求', '真受不了', '留印']) {
    assert.ok(t.includes(k), `最狠那档缺：${k}`);
  }
  assert.ok(t.includes('狠不是靠堆词'), '要有那句"狠是不许退"');
  assert.ok(t.includes('她随时能说停'), '再狠也得写清能停');
});

test('越狠数值越放：兴奋涨得快、粗鲁档更高、一场能到更多次', () => {
  const a = { sessions: 8 };
  const b = { sessions: 8 };
  setRoleplay(a, 'repair');     // heat 4
  setRoleplay(b, 'debt');       // heat 5
  arousalUp(a, 0.2);
  arousalUp(b, 0.2);
  assert.ok(b.arousal > a.arousal, `最狠该涨更快（${a.arousal.toFixed(3)} vs ${b.arousal.toFixed(3)}）`);

  const da = { sessions: 8, arousal: 0.5, voiceFloor: 5, voiceCeiling: 8 };
  const db = { sessions: 8, arousal: 0.5, voiceFloor: 5, voiceCeiling: 8 };
  setRoleplay(da, 'repair');
  setRoleplay(db, 'debt');
  assert.ok(dirtyTierFor(db).tier > dirtyTierFor(da).tier, '最狠那档能说的更高');

  const mk = () => ({ sessions: 0, todayCount: 0, drive: 0.9, painTol: 1, sensitivity: 1 });
  const T = Date.now();
  const plainCap = (() => { const p = mk(); beginSession(p, T); return p.capacity; })();
  const hotCap = (() => { const p = mk(); setRoleplay(p, 'debt'); beginSession(p, T); return p.capacity; })();
  assert.ok(hotCap >= plainCap + 2, `最狠那档一场能到更多次（${plainCap} → ${hotCap}）`);
});

test('衣柜扩了：新套都是完整的（样子/规矩/怎么穿/怎么脱/留下什么）', () => {
  const ids = new Set(ALL_OUTFITS.map((o) => o.id));
  for (const id of ['shirt', 'gym', 'lolita', 'bunny', 'nursefit', 'apron', 'office', 'police', 'hanfu', 'wedding']) {
    assert.ok(ids.has(id), `缺这套：${id}`);
    const o = outfitById(id);
    for (const f of ['name', 'look', 'style', 'rule', 'how', 'off', 'marks']) {
      const min = f === 'name' ? 1 : 6;
      assert.ok(String(o[f] || '').length > min, `${id} 缺 ${f}`);
    }
    assert.ok(Number(o.minSessions) >= 2, `${id} 解锁门槛太早`);
    assert.ok(Number(o.arousalMul) >= 1.1 && Number(o.arousalMul) <= 1.35, `${id} 加成越界`);
  }
  assert.ok(ALL_OUTFITS.length >= 20, `衣服该够多（现在 ${ALL_OUTFITS.length}）`);
});

test('每套都有专属细节：三条以上细节、三个以上动作、两个玩法', () => {
  for (const o of ALL_OUTFITS) {
    const ex = outfitExtras(o.id);
    assert.ok(ex, `${o.id} 没有专属细节`);
    assert.ok(ex.details.length >= 3, `${o.id} 细节太少`);
    assert.ok(ex.acts.length >= 3, `${o.id} 专属动作太少`);
    assert.ok(ex.plays.length >= 2, `${o.id} 玩法太少`);
    for (const pl of ex.plays) {
      assert.ok(pl.name && pl.opener && pl.gotcha, `${o.id} 的玩法没写全`);
      assert.ok(pl.steps.length >= 3, `${o.id}·${pl.name} 步骤太少`);
    }
  }
});

test('额外玩法：按衣服筛，太狠的先不给，一次只加一层', () => {
  assert.ok(MIX_PLAYS.length >= 8, `额外玩法该够多（现在 ${MIX_PLAYS.length}）`);
  for (const x of MIX_PLAYS) {
    assert.ok(x.name && x.how && x.gotcha, `${x.id} 没写全`);
  }
  const apron = mixPlaysFor({ sessions: 9, outfit: 'apron' }, 20).map((x) => x.name);
  assert.ok(apron.includes('从背面'), '围裙该能叠"从背面"');
  assert.ok(!apron.includes('高跟鞋不许脱'), '围裙不该叠高跟');
  const norm = mixPlaysFor({ sessions: 9, outfit: '' }, 20).map((x) => x.name);
  assert.ok(norm.length >= 2, '没穿特定衣服也有通用的那几层');
  const txt = mixPlaysText({ sessions: 9, outfit: 'office' });
  assert.ok(txt.includes('【这身还能再叠的玩法】'));
  assert.ok(txt.includes('一次只加一层'));
});

test('今日穿着也是抽的：只抽解锁的、跟今天那类搭的更容易中', () => {
  const all = new Set(ALL_OUTFITS.map((o) => o.id));
  for (let i = 0; i < 200; i += 1) {
    const o = rollOutfit({ p: { sessions: 4 }, seed: 900 + i, drive: 0.9, theme: 'power', sessions: 4 });
    assert.ok(all.has(o.id), `抽到了不存在的衣服：${o.id}`);
    const def = outfitById(o.id);
    assert.ok(Number(def.minSessions) <= 4, `抽到还没解锁的：${o.id}`);
  }
  // 想演"他说了算"的日子，黑丝/兔女郎/女警这类该明显更多
  const count = (theme) => {
    const m = {};
    for (let i = 0; i < 400; i += 1) {
      const o = rollOutfit({ p: { sessions: 9 }, seed: 3000 + i, drive: 1.0, theme, sessions: 9 });
      m[o.id] = (m[o.id] || 0) + 1;
    }
    return m;
  };
  const power = count('power');
  const lesson = count('lesson');
  assert.ok((power.stocking || 0) > (lesson.stocking || 0), '黑丝在"他说了算"的日子更常被想到');
  assert.ok((lesson.doctor || 0) > (power.doctor || 0), '白大褂在"被教"的日子更常被想到');
  const a = rollOutfit({ p: {}, seed: 77, drive: 0.8, theme: 'power', sessions: 6 });
  const b = rollOutfit({ p: {}, seed: 77, drive: 0.8, theme: 'power', sessions: 6 });
  assert.deepEqual(a, b, '同种子同一天不会变');
  assert.ok(a.pull >= 0.2 && a.pull <= 1);
});

test('今日穿着那行不泄露机制、也给退路', () => {
  const s = rollOutfit({ p: { sessions: 9 }, seed: 4242, drive: 1.0, theme: 'service', sessions: 9 });
  const t = outfitSetText(s);
  assert.ok(t.includes('【今天想穿哪套】'));
  for (const bad of ['抽到', '概率', '权重', 'seed']) assert.ok(!t.includes(bad), `不该出现：${bad}`);
  assert.ok(t.includes('不许"早早穿好等门"'), '要写清她不会提前打扮好等人');
  assert.ok(t.includes('绝大多数') || t.includes('大多数日子') || t.includes('不一定'), '要允许她不穿');
  assert.ok(outfitSetText({ name: '黑丝', pull: 0.2 }).includes('只是想想'), '低欲望的时候要有退路');
});

test('细节怎么用进剧情：四步都写到，而且和身份那层叠', () => {
  const p = { sessions: 9, outfit: 'bunny' };
  setRoleplay(p, 'debt');
  const t = outfitUseText(p);
  for (const k of ['开场用它当由头', '中段拿一个细节当借口', '后段让一个细节出岔子', '收尾留个痕迹']) {
    assert.ok(t.includes(k), `缺：${k}`);
  }
  assert.ok(t.includes('岔子是转折'));
  assert.ok(t.includes('他说了算'), '要说明和主题叠在一起');
  assert.equal(outfitUseText({ sessions: 9 }), '', '没穿就不说');
});

test('搭得紧叠得更狠：同一套换个主题，加成不一样', () => {
  const a = { sessions: 9, outfit: 'stocking' };
  const b = { sessions: 9, outfit: 'stocking' };
  setRoleplay(a, 'debt');        // 他说了算：天生一对
  setRoleplay(b, 'tutor');       // 被教：一般
  const pa = pairOf(a);
  const pb = pairOf(b);
  assert.ok(pa.affinity > pb.affinity, '亲和度该不一样');
  assert.ok(pa.mul > pb.mul, `搭得更紧该更狠（${pb.mul} → ${pa.mul}）`);
});

test('他能提要求，她看心情：四档裁决、越问越软', () => {
  const good = { sessions: 9, drive: 1.1, dayRpTheme: 'power', dayRp: 'debt', dayRpMode: 'want' };
  const stock = askVerdict(good, { kind: 'outfit', id: 'stocking' });
  assert.ok(['yes', 'bargain', 'maybe', 'no'].includes(stock.verdict));
  assert.ok(stock.score > 0.5, `搭得上的要求该好说话（现在 ${stock.score}）`);

  const tired = {
    sessions: 9, drive: 0.55, todayCount: 4, soreness: 0.8,
    lastAt: Date.now() - 600000, grudgeUntil: Date.now() + 3600000
  };
  const v1 = askVerdict(tired, { kind: 'play', id: 'debt', asked: 1 });
  const v2 = askVerdict(tired, { kind: 'play', id: 'debt', asked: 2 });
  const v3 = askVerdict(tired, { kind: 'play', id: 'debt', asked: 3 });
  assert.equal(v1.verdict, 'no', '累+生气的时候该拒');
  assert.ok(v2.score > v1.score && v3.score > v2.score, '他再问，她该越来越软');
  assert.ok(v1.why.length >= 1);
  // 同一要求同一天结果稳定
  assert.deepEqual(askVerdict(tired, { kind: 'play', id: 'debt', asked: 1 }), v1);
});

test('四类门槛不一样：穿衣最好说话，玩法最难', () => {
  const p = { sessions: 9, drive: 0.85 };
  const outfit = askVerdict(p, { kind: 'outfit', id: '' }).score;
  const play = askVerdict(p, { kind: 'play', id: '' }).score;
  const gear = askVerdict(p, { kind: 'gear', id: '' }).score;
  assert.ok(outfit > play, `穿衣该比剧情好说话（${outfit} vs ${play}）`);
  assert.ok(outfit > gear, `穿衣该比玩法好说话（${outfit} vs ${gear}）`);
});

test('他提要求那几行：给她三招拒绝法，也写清"答应了要真做"', () => {
  const p = { sessions: 9, drive: 0.9, dayOutfit: 'stocking', dayPlace: 'bed', dayRp: 'debt' };
  const t = askMoodText(p);
  assert.ok(t.includes('你可以不答应'));
  for (const k of ['接一半', '提条件', '换一个']) assert.ok(t.includes(k), `缺：${k}`);
  assert.ok(t.includes('他再问一次'));
  assert.ok(t.includes('答应的要真做'));
  for (const bad of ['概率', '分数', 'score']) assert.ok(!t.includes(bad), `不该出现：${bad}`);
});

test('她此刻什么样：穿什么、在哪、演没演，一行说清', () => {
  const p = { sessions: 9, outfit: 'bunny', place: 'sofa' };
  const t = nowStateText(p);
  assert.ok(t.includes('兔女郎'), '要说出穿的哪套');
  assert.ok(t.includes('沙发'), '要说出在哪儿');
  assert.ok(t.includes('没在演'));
  setRoleplay(p, 'debt');
  const t2 = nowStateText(p);
  assert.ok(t2.includes('上门要东西的') && t2.includes('他说了算'), '演的时候要说清是哪一类哪一出');
  const st = nowStateOf(p);
  assert.equal(st.outfitId, 'bunny');
  assert.ok(Array.isArray(st.mix));
  assert.equal(nowStateText({}), '穿着' + homeLookAt().name + '（' + homeLookAt().detail + '），没在演。');
  // 平常那身不是"没穿"：她在家总有衣服在身上
  assert.ok(nowStateText({}).startsWith('穿着'));
});

test('关系可以说，但不许用占有的说法', () => {
  const pool = Object.values(CALL_NAMES.him).flat();
  for (const bad of ['我的人', '我的男人', '我的女人', '就我一个人的']) {
    assert.ok(!pool.includes(bad), `称呼里不该有：${bad}`);
  }
  assert.ok(pool.includes('我的宝贝'), '亲昵的说法要留着');
  const r = relationWordingRule();
  assert.ok(r.includes('关系可以说'), '关系本身可以说');
  assert.ok(r.includes('你是我男朋友'), '给出可以直接说的说法');
  assert.ok(r.includes('算什') === false || r.includes('照实答'), '被问关系不用装糊涂');
  for (const bad of ['我的人', '我的男人', '你是我的']) assert.ok(r.includes(bad), `要让模型看到禁用的说法：${bad}`);
  assert.ok(r.includes('具体'), '要给出替代方式：用具体的小事说');
});

test('提神：喝了顶回去一点乏、困往后推，有次数上限', () => {
  const now = Date.now();
  const p = { fatigue: 0.6, fatigueAt: now, rareDay: 'insatiable', tiredUntil: now + 600000 };
  const before = p.fatigue;
  const r = takeStimulant(p, 'coffee', now);
  assert.equal(r.ok, true);
  assert.ok(p.fatigue < before, `喝完该没那么乏（${before} → ${p.fatigue}）`);
  assert.equal(p.tiredUntil, 0, '刚做完那股软劲也被顶掉');
  const s = stimOf(p, now);
  assert.equal(s.active, true);
  assert.equal(s.name, '咖啡');
  assert.ok(s.sleepyShift >= 1, '困意要往后推');
  // 起效前算"还没上来"
  assert.equal(s.rising, true);
  assert.ok(stimText(p, now).includes('还没全上来'));
  // 一天上限
  takeStimulant(p, 'coffee', now);
  takeStimulant(p, 'coffee', now);
  const over = takeStimulant(p, 'coffee', now);
  assert.equal(over.ok, false, '到量了就不该再顶得上去');
  assert.ok(over.reason.includes('心慌'));
});

test('提神：过一段时间就失效，不是永久加成', () => {
  const now = Date.now();
  const p = { fatigue: 0.5, fatigueAt: now };
  takeStimulant(p, 'energy', now);
  const later = now + 4 * 3600_000;
  const s = stimOf(p, later);
  assert.equal(s.active, false, '四小时后该没了');
  assert.ok(stimText(p, later).includes('提神的东西'), '失效后菜单还在，只是没有"刚喝过"');
  assert.ok(!stimText(p, later).includes('刚喝过'));
});

test('提神：菜单里都是真喝的东西，写清了怎么弄和代价', () => {
  assert.ok(STIMULANTS.length >= 5, `种类该够（现在 ${STIMULANTS.length}）`);
  for (const x of STIMULANTS) {
    assert.ok(x.id && x.name && x.how && x.side, `${x.id} 没写全`);
    assert.ok(Number(x.fatigue) > 0, `${x.id} 得真能顶一点乏`);
    assert.ok(Number(x.cap) >= 1, `${x.id} 要有次数上限`);
    assert.ok(Number(x.sleepy) >= 1, `${x.id} 要能推后困意`);
  }
  const t = stimText({ fatigue: 0.5 });
  assert.ok(t.includes('咖啡') && t.includes('能量饮料'));
  assert.ok(t.includes('别把它当口粮'), '要有"别当口粮"的规矩');
  assert.ok(t.includes('代价要写出来'), '副作用得写进去');
});

test('自己被点着：不硬加，只把概率抬上去；有时效、有上限', () => {
  const now = Date.now();
  const p = { arousal: 0.1 };
  const r = igniteLibido(p, 'porn', now);
  assert.equal(r.ok, true);
  assert.equal(p.arousal, 0.1, '点火不该直接加忍受度（它只抬概率）');
  assert.ok(r.strength > 0.2, `该有一个"劲"（现在 ${r.strength}）`);
  const s = libidoOf(p, now);
  assert.equal(s.active, true);
  assert.equal(s.name, '刷到那种东西');
  assert.ok(libidoMul(p, now) > 1, '倍率要大于 1');
  assert.ok(libidoStrength(p, now) > 0.2, '劲要能算出来');
  // 十分钟后到顶，之后回落
  const mid = libidoOf(p, now + 10 * 60_000);
  assert.ok(mid.level >= 0.9, `十分钟后该到顶（${mid.level}）`);
  const gone = libidoOf(p, now + 5 * 3_600_000);
  assert.equal(gone.active, false, '几个小时后该退干净');
  // 上限
  igniteLibido(p, 'porn', now);
  igniteLibido(p, 'porn', now);
  const over = igniteLibido(p, 'porn', now);
  assert.equal(over.ok, false, '到量就不该再加');
});

test('自己吃药：走药那套，一天一片，二十小时内不能再来', () => {
  const now = Date.now();
  const p = {};
  const r = igniteLibido(p, 'aphro', now);
  assert.equal(r.ok, true);
  assert.ok(p.aphroAt, '要挂在药那套上（副作用/第二天后账都用得上）');
  const again = igniteLibido(p, 'aphro', now + 3600_000);
  assert.equal(again.ok, false, '一小时内不许再来');
  assert.ok(again.reason.includes('还在身上'));
});

test('提示词：写清"这股火哪来的、多大、会去干嘛"', () => {
  const now = Date.now();
  const t0 = igniteText({}, now);
  assert.ok(t0.includes('【今天怎么自己点着的】'));
  for (const k of ['刷到那种东西', '看那种文', '听那种声音', '喝了点酒', '自己吃药']) {
    assert.ok(t0.includes(k), `菜单里缺：${k}`);
  }
  assert.ok(t0.includes('不会老实说'), '被问起来要含糊');
  const p = { arousal: 0 };
  igniteLibido(p, 'toy', now);
  const t = igniteText(p, now);
  assert.ok(t.includes('【身上这股火·自己用玩具】'));
  assert.ok(t.includes('会做点什么'));
  for (const bad of ['概率', '随机', 'seed']) assert.ok(!t.includes(bad), `不该出现机制词：${bad}`);
});

test('这股火会加快忍受度推进，也让他开口更容易被应', () => {
  const now = Date.now();
  const calm = { arousal: 0 };
  const hot = { arousal: 0 };
  igniteLibido(hot, 'porn', now);
  arousalUp(calm, 0.1, now);
  arousalUp(hot, 0.1, now);
  assert.ok(hot.arousal > calm.arousal, `点着的该涨更快（${calm.arousal} vs ${hot.arousal}）`);
  assert.ok(hot.arousal > 0.1, '有劲的时候推进倍率大于 1');
  const q1 = { drive: 0.9 };
  const q2 = { drive: 0.9 };
  igniteLibido(q2, 'porn', now);
  const v1 = askVerdict(q1, { kind: 'outfit', id: 'stocking', now }).score;
  const v2 = askVerdict(q2, { kind: 'outfit', id: 'stocking', now }).score;
  assert.ok(v2 > v1, `点着的时候更好说话（${v1} vs ${v2}）`);
});

test('概率抬升函数：单调、饱和、永远不到 1', () => {
  assert.equal(probRaise(0, 5), 0, '0 还是 0');
  assert.equal(probRaise(0.3, 1), 0.3, 'f=1 不变');
  const a = probRaise(0.3, 1.5);
  const b = probRaise(0.3, 3);
  const c = probRaise(0.3, 10);
  assert.ok(a > 0.3 && b > a && c > b, 'f 越大越接近 1');
  assert.ok(c < 1, '永远到不了 100%');
  assert.ok(Math.abs(probRaise(1, 9) - 1) < 1e-9, '本来就 100% 还是 100%');
});

test('"劲"是饱和+耐受：喝第二杯、越到顶，边际都变小', () => {
  const now = Date.now();
  const p = { fatigue: 0.2, fatigueAt: now };
  const r1 = takeStimulant(p, 'coffee', now);
  const first = r1.strength;
  takeStimulant(p, 'coffee', now);
  const second = takeStimulant(p, 'coffee', now).strength;
  assert.ok(second < first, `第二杯该更不管用（${first} → ${second}）`);
  // 很乏的时候，咖啡也顶不满
  const tired = { fatigue: 0.95, fatigueAt: now };
  const weak = takeStimulant(tired, 'coffee', now).strength;
  assert.ok(weak < first, `太乏时劲更小（${weak} < ${first}）`);
});

test('她要不要喝是她自己的事：工具只是"可以喝"，不喝也没惩罚', () => {
  const t = stimText({ fatigue: 0.5 });
  assert.ok(t.includes('你会自己去泡一杯'), '写清是她自己决定的');
  assert.ok(t.includes('别硬撑到垮'), '不是所有时候都必须喝');
  // 没喝的时候，什么数值都不该被改
  const p = { fatigue: 0.5, fatigueAt: Date.now(), arousal: 0.2 };
  const before = JSON.stringify({ f: p.fatigue, a: p.arousal });
  assert.ok(stimOf(p).active === false);
  assert.equal(JSON.stringify({ f: p.fatigue, a: p.arousal }), before, '不用就没效果');
});

test('长期：做多了会熟练，也更难推上去（要更刺激）', () => {
  const newbie = { sessions: 1, orgasms: 0 };
  const vet = { sessions: 30, orgasms: 80 };
  assert.ok(toleranceOf(vet) > toleranceOf(newbie));
  assert.ok(toleranceOf(vet) > 0.8);
  const a = { sessions: 1, arousal: 0 };
  const b = { sessions: 30, arousal: 0 };
  arousalUp(a, 0.1);
  arousalUp(b, 0.1);
  assert.ok(b.arousal < a.arousal, `老手推进更慢（${a.arousal} vs ${b.arousal}）`);
  const DAY = activityDayKey(Date.now());
  const d = dirtyTierFor({ sessions: 30, arousal: 0.8, voiceBand: { floor: 4, ceiling: 8, curve: 'steady' }, voiceBandDay: DAY });
  assert.ok(d.reasons.some((x) => x.includes('做多了')), '要有"做多了所以更敢说"');
  const p = { sessions: 5, orgasms: 10 };
  const before = toleranceOf(p);
  noteTolerance(p);
  assert.ok(toleranceOf(p) >= before);
  assert.ok(toleranceText({ sessions: 3 }).includes('还在学'));
  assert.ok(toleranceText({ sessions: 30, orgasms: 80 }).includes('不够了'));
});

test('触感贴片：贴上才有效、有档位、有电量、摘了就没', () => {
  const now = Date.now();
  const p = {};
  assert.equal(hapticOf(p).on, false, '默认没贴');
  assert.equal(hapticMul(p), 1, '没贴不该有加成');

  const r = setHaptic(p, { on: true, level: 3, spot: 'thigh' }, now);
  assert.equal(r.ok, true);
  const h = hapticOf(p, now);
  assert.equal(h.on, true);
  assert.equal(h.levelName, '深压');
  assert.equal(h.spotName, '大腿内侧');
  assert.equal(h.battery, 100, '第一次用是满电');
  assert.ok(hapticMul(p, now) > 1.2, '深压该有明显倍率');

  // 电量会掉；掉到很低变弱
  const later = now + 12 * 3600_000;
  const h2 = hapticOf(p, later);
  assert.ok(h2.battery < 40, `电量该掉（${h2.battery}）`);
  assert.equal(h2.weak, true);
  assert.ok(hapticMul(p, later) < hapticMul(p, now), '电弱了劲也小');

  // 摘下来
  setHaptic(p, { on: false }, now + 1000);
  assert.equal(hapticOf(p, now + 2000).on, false);
  assert.equal(hapticMul(p, now + 2000), 1);
  // 充电
  setHaptic(p, { charge: true }, now + 3000);
  assert.equal(hapticOf(p, now + 3000).battery, 100);
});

test('触感贴片：提示词写清贴哪、什么感觉、代价和麻烦', () => {
  const now = Date.now();
  const p = {};
  const t0 = hapticText(p, now);
  assert.ok(t0.includes('【那个贴片·你可以自己决定贴不贴】'));
  assert.ok(t0.includes('不贴也完全正常'), '要给不贴的自由');
  for (const k of ['后颈', '腰侧', '手腕内侧', '大腿内侧']) assert.ok(t0.includes(k), `缺位置：${k}`);
  setHaptic(p, { on: true, level: 2, spot: 'nape' }, now);
  const t = hapticText(p, now);
  assert.ok(t.includes('【现在贴着·后颈·贴肤】'));
  assert.ok(t.includes('不是想象出来的'), '要写清是真的感觉');
  assert.ok(t.includes('贴久了那块皮肤会红'), '代价要写出来');
  // 没电
  const dead = { haptic: { on: true, level: 2, spot: 'nape', at: now - 30 * 3600_000, battery: 5 } };
  assert.ok(hapticText(dead, now).includes('没电'), '没电时要说清');
});

test('他按一下：贴片在工作才算数，没贴就是没反应', () => {
  const now = Date.now();
  const p = {};
  const bad = pressHaptic(p, { pattern: 'tap' }, now);
  assert.equal(bad.ok, false, '没贴不该有反应');
  assert.ok(bad.reason.includes('没贴'));
  setHaptic(p, { on: true, level: 2, spot: 'nape' }, now);
  const r = pressHaptic(p, { pattern: 'circle' }, now);
  assert.equal(r.ok, true);
  assert.equal(r.pulse.patternName, '打圈');
  assert.equal(r.pulse.spotName, '后颈');
  assert.equal(r.pulse.levelName, '贴肤');
  assert.ok(hapticPulseOf(p, now).active);
  // 十分钟后就过期，不该再要求她反应
  assert.equal(hapticPulseOf(p, now + 11 * 60_000).active, false);
  // 没电时按：不该有反应
  const dead = { haptic: { on: true, level: 2, spot: 'nape', at: now - 40 * 3600_000, battery: 3 } };
  const r2 = pressHaptic(dead, { pattern: 'tap' }, now);
  assert.equal(r2.ok, false);
  assert.ok(r2.reason.includes('没电'));
});

test('按一下的提示词：要身体先动，按档位分反应，也能骂', () => {
  const now = Date.now();
  const p = {};
  assert.equal(hapticPulseText(p, now), '', '没按就没这段');
  setHaptic(p, { on: true, level: 3, spot: 'thigh' }, now);
  pressHaptic(p, { pattern: 'hold' }, now);
  const t = hapticPulseText(p, now);
  assert.ok(t.includes('【他那边刚按了一下·按住】'));
  assert.ok(t.includes('这一轮必须真的有反应'));
  assert.ok(t.includes('按档位来'));
  assert.ok(t.includes('可以骂他'), '允许她有情绪');
  // 各种手势都有
  assert.ok(HAPTIC_PATTERNS.length >= 5);
  for (const x of HAPTIC_PATTERNS) assert.ok(x.name && x.hint, `${x.id} 没写全`);
});
