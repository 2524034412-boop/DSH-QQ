import assert from 'node:assert/strict';
import {test} from 'node:test';
import {bridgeHarness} from './audit-bridge-harness.mjs';

test('the HUD follows real turn and tool events without chat excerpts', async () => {
  let now = Date.now();
  class Clock extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  }
  const h = await bridgeHarness({
    globals: {Date: Clock},
    files: {'state/mood.json': {moods: {
      __global__: {emotion:'好奇', intensity:4, at:now, reason:'fixture private reason', origin:'private:123'}
    }}}
  });
  h.setMode('reserved2');
  const server = h.startConsoleServer();
  if (!server.listening) await new Promise(resolve => server.once('listening', resolve));
  const state = async () => (await fetch('http://127.0.0.1:' + server.address().port + '/api/mind/live')).json();
  const event = (session,type,data) => h.trackTurnEvent(session,{type,data});
  try {
    const idle = await state();
    assert.equal(idle.phase, 'idle');
    assert.equal(idle.mood, '好奇');
    assert.equal(idle.moodIntensity, 4);
    assert.doesNotMatch(JSON.stringify(idle), /fixture private reason|private:123/);
    event('first', 'turn/start', {turn:1});
    now += 56_000;
    assert.equal((await state()).phase, 'think');
    assert.equal((await state()).ageMs, 56_000);
    assert.equal((await state()).mood, '好奇');
    event('first', 'tool/call', {name:'mcp__snowluma__qq_wait_for_messages', callId:'wait'});
    assert.equal((await state()).phase, 'waiting');
    event('first', 'tool/result', {message:{source:{callId:'wait'}}});
    assert.equal((await state()).phase, 'think');
    event('first', 'tool/call', {name:'qq_send_message', callId:'send'});
    assert.equal((await state()).phase, 'send');
    event('second', 'turn/start', {turn:2});
    assert.equal((await state()).activeTurns, 2);
    event('second', 'turn/end', {turn:2, reason:{kind:'completed'}});
    assert.equal((await state()).phase, 'send');
    event('first', 'turn/end', {turn:1, reason:{kind:'completed'}});
    const done = await state();
    assert.equal(done.phase, 'done');
    assert.ok(!('note' in done) && !('who' in done));
  } finally {
    await new Promise(resolve => server.close(resolve));
    await h.close();
  }
});
