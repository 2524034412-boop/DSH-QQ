// 别人给她排日程：她可以真改、改一半、嘴上答应不动、或者不听。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  detectSuggestion, hourForSchedule, rollAdopt, readAdopt, notePromise,
  pendingPromises, settleAtSlot, adoptOutcomeText, pendingPromisesText, adoptRuleText
} from '../src/qq-agenda-adopt.js';

const at = (h, m = 0) => new Date(2026, 11, 1, h, m, 0, 0).getTime();

test('建议检测：建议词 + 日程词 同时出现才算', () => {
  for (const s of ['你该早点睡了', '去把屋子收拾一下吧', '要不要一起看会儿书', '记得多喝水', '别熬夜了']) {
    assert.equal(detectSuggestion(s).is, true, `「${s}」应该是建议`);
  }
});

test('她自己说的、纯提问、普通聊天：都不算别人给她排日程', () => {
  for (const s of ['我该睡了', '你几点睡？', '今天吃了什么', '嗯', '好的']) {
    assert.equal(detectSuggestion(s).is, false, `「${s}」不该算建议`);
  }
});

test('猜钟点：睡 23、早饭 8、午饭 12、收拾 20', () => {
  assert.equal(hourForSchedule('你该早点睡'), 23);
  assert.equal(hourForSchedule('记得吃早饭'), 8);
  assert.equal(hourForSchedule('中午记得吃饭'), 12);
  assert.equal(hourForSchedule('去收拾一下屋子'), 20);
});

test('掷：四种结果都会出现，而且概率不等', () => {
  const n = 4000;
  const c = { adopt: 0, half: 0, stall: 0, refuse: 0 };
  for (let i = 0; i < n; i += 1) {
    const r = rollAdopt({ fromOwner: true, affinity: 0.6, tired: 0, rng: (i + 0.5) / n });
    c[r.outcome] += 1;
  }
  for (const k of Object.keys(c)) assert.ok(c[k] > 0, `${k} 一次都没出现`);
  assert.ok(c.adopt > c.stall, '正常情况下采纳应该多于敷衍');
});

test('累的时候敷衍率明显上去（这是"嘴上说好"的主要来源）', () => {
  const run = (tired) => {
    const n = 4000;
    let stall = 0;
    for (let i = 0; i < n; i += 1) {
      if (rollAdopt({ fromOwner: true, affinity: 0.6, tired, rng: (i + 0.5) / n }).outcome === 'stall') stall += 1;
    }
    return stall / n;
  };
  const fresh = run(0);
  const tired = run(0.9);
  assert.ok(tired > fresh + 0.15, `累的时候敷衍率应该明显更高（${fresh.toFixed(2)} → ${tired.toFixed(2)}）`);
});

test('别人说的：采纳率比主人低，拒绝率比主人高', () => {
  const stat = (fromOwner) => {
    const n = 3000;
    const c = { adopt: 0, refuse: 0 };
    for (let i = 0; i < n; i += 1) {
      const o = rollAdopt({ fromOwner, affinity: 0.5, tired: 0.1, rng: (i + 0.5) / n }).outcome;
      if (o === 'adopt') c.adopt += 1;
      if (o === 'refuse') c.refuse += 1;
    }
    return { adopt: c.adopt / n, refuse: c.refuse / n };
  };
  const mine = stat(true);
  const other = stat(false);
  assert.ok(mine.adopt > other.adopt, '他说的话分量更重');
  assert.ok(other.refuse > mine.refuse, '别人劝不动的时候更多');
});

test('撞上她今天最想干的：更容易"改成自己的版本"', () => {
  const stat = (interest) => {
    const n = 3000;
    let half = 0;
    for (let i = 0; i < n; i += 1) {
      if (rollAdopt({ fromOwner: true, affinity: 0.6, tired: 0.2, interest, rng: (i + 0.5) / n }).outcome === 'half') half += 1;
    }
    return half / n;
  };
  assert.ok(stat(true) > stat(false));
});

test('记账：应付过去的那条会一直"欠着"，到点算没做', () => {
  const st = { items: [] };
  const rec = notePromise(st, { now: at(21), what: '你该早点睡了', at: 23, outcome: 'stall' });
  assert.equal(rec.kept, null);
  assert.equal(pendingPromises(st, { now: at(21, 30) }).length, 1);
  const settled = settleAtSlot(st, at(23, 30));
  assert.equal(settled.length, 1);
  assert.equal(st.items[0].kept, false);
  assert.equal(pendingPromises(st, { now: at(23, 40) }).length, 0, '结算过的不再算欠着');
});

test('真采纳的没到点之前不算"没做"', () => {
  const st = { items: [] };
  notePromise(st, { now: at(9), what: '记得多喝水', at: 20, outcome: 'adopt' });
  assert.equal(settleAtSlot(st, at(15)).length, 0, '还没到点，不能判她没做');
  assert.equal(settleAtSlot(st, at(23, 30)).length, 1, '过了点三小时还没做才算');
});

test('敷衍那一段：要求她自己知道，而且别每次编同一套', () => {
  const rec = { by: 'owner', what: '你该早点睡了', outcome: 'stall', slot: 23 };
  const t = adoptOutcomeText(rec);
  assert.match(t, /嘴上答应了，其实没打算改/);
  assert.match(t, /日程里没有这一条/);
  assert.match(t, /你自己知道/);
  assert.match(t, /装傻/);
  assert.match(t, /承认/);
  assert.match(t, /别每次都编同一套/);
});

test('采纳那一段：要求她真去做，别到点装忘', () => {
  const t = adoptOutcomeText({ by: 'owner', what: '去收拾一下', outcome: 'adopt', slot: 20 });
  assert.match(t, /真写进日程/);
  assert.match(t, /别到了点装作忘了/);
});

test('还欠着的：只列敷衍过的，不列真正在做的', () => {
  const st = { items: [] };
  notePromise(st, { now: at(9), what: '去收拾一下', at: 20, outcome: 'adopt' });
  notePromise(st, { now: at(10), what: '你该早点睡了', at: 23, outcome: 'stall' });
  const t = pendingPromisesText(st, { now: at(11) });
  assert.match(t, /你该早点睡了/);
  assert.ok(!t.includes('去收拾一下'), '真打算做的不该出现在"答应过但没做"里');
  assert.match(t, /别装作完全没听过/);
});

test('规则段：写明她可以不听话，但答应过的自己心里要有数', () => {
  const t = adoptRuleText();
  assert.match(t, /你有权不听/);
  assert.match(t, /嘴上"好，知道了"然后不动/);
  assert.match(t, /敷衍不是失忆/);
  assert.match(t, /接得住自己那句话/);
});

test('文件读写：没有文件也不炸', () => {
  const st = readAdopt('D:/DSH/tmp/__nope_adopt.json');
  assert.deepEqual(st.items, []);
});
