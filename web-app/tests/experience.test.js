import test from 'node:test';
import assert from 'node:assert/strict';
import { DemoGame, STATUS, initialState, applyDeviceEvent } from '../src/systems/gameLogic.js';
import { HardwareInterface, parseSerialLine } from '../src/systems/hardwareInterface.js';
import { requireLightSeconds } from '../src/systems/lightSettings.js';
import { SessionRecorder, normalizeLeaderboard, publicLeaderboard, normalizeEmail } from '../src/systems/leaderboard.js';
import { createPinRecord, verifyPin } from '../src/systems/operatorAccess.js';
import { AudioManager } from '../src/systems/audioManager.js';

function fixture() {
  let now = 0;
  const game = new DemoGame({ now: () => now, random: () => 0, distractionRandom: () => 0, frenzyRandom: () => 0.99 });
  return { game, advance(ms) { now += ms; return game.tick(); },
    player() { for (let i = 0; i < 1000 && game.state.status !== STATUS.PLAYER; i++) { now += 50; game.tick(); } assert.equal(game.state.status, STATUS.PLAYER); } };
}

test('final review preserves wrong attempts and their expected positions alongside the correct pattern', () => {
  const f = fixture(); f.game.start(); f.player();
  for (const target of [2, 1, 3, 4]) { f.game.hit(target); f.advance(450); }
  assert.equal(f.game.state.status, STATUS.OVER);
  assert.deepEqual(f.game.state.review, { correct: [1, 1, 1], performed: [2, 1, 3, 4], positions: [0, 0, 1, 1] });
  f.game.reset(); assert.equal(f.game.state.review, undefined);
});

test('timeout review handles an unfinished sequence with no hits', () => {
  const f = fixture(); f.game.start(); f.player(); f.advance(30000);
  assert.equal(f.game.state.status, STATUS.OVER);
  assert.equal(f.game.state.review.correct.length, 3);
  assert.deepEqual(f.game.state.review.performed, []);
});

test('initial LED check and three success blinks preserve round time and score', () => {
  const f = fixture(); f.game.start(); assert.equal(f.game.state.ledTesting, true);
  f.advance(799); assert.equal(f.game.state.ledTesting, true);
  f.advance(1); assert.equal(f.game.state.ledTesting, false);
  assert.equal(f.game.state.time, 30); f.player();
  for (const target of f.game.sequence.slice(0, 4)) { f.game.hit(target); if (f.game.state.status === STATUS.HIT) f.advance(450); }
  assert.equal(f.game.state.status, STATUS.BREAK); assert.equal(f.game.state.allTargetsOn, true);
  f.advance(500); assert.equal(f.game.state.allTargetsOn, false); assert.equal(f.game.state.score, 30);
  f.advance(2500); assert.equal(f.game.state.breakPhase, 'countdown');
  f.advance(4000); assert.equal(f.game.state.status, STATUS.MEMORY); assert.equal(f.game.state.time, 30);
});

test('manual LED tests cannot start a game or create another leaderboard result', () => {
  const f = fixture(); const recorder = new SessionRecorder();
  recorder.observe({ ...initialState(), status: STATUS.PLAYER });
  const result = recorder.observe({ ...initialState(), status: STATUS.OVER, score: 20 });
  assert.equal(result.score, 20);
  f.game.state.status = STATUS.OVER; f.game.state.score = 20;
  assert.equal(recorder.observe(f.game.testLeds()), null);
  assert.equal(f.game.state.ledTesting, true); f.advance(800); assert.equal(f.game.state.ledTesting, false);
  assert.equal(recorder.observe(f.advance(400)), null); assert.equal(f.game.state.status, STATUS.OVER);
  assert.equal(f.game.state.score, 20);
  f.game.start(); assert.throws(() => f.game.testLeds(), /Finish or reset/);
});

test('light duration applies to every round and survives reset while decoy speed stays fixed', () => {
  const f = fixture(); f.game.setLightSeconds(1.25); f.game.start(); f.advance(3000);
  assert.equal(f.game.memoryPlayback.steadyMs, 1250);
  assert.throws(() => f.game.setLightSeconds(2), /Finish or reset/);
  f.player(); for (const target of f.game.sequence.slice(0, 4)) { f.game.hit(target); f.advance(450); }
  f.advance(7000); assert.equal(f.game.memoryPlayback.steadyMs, 1250);
  f.game.reset(); f.game.start(); f.advance(3000); assert.equal(f.game.memoryPlayback.steadyMs, 1250);
  for (const invalid of [0, 0.199, 5.001, NaN, '1', 0.12345]) assert.throws(() => requireLightSeconds(invalid));
});

test('new serial fields and bounded sequence reviews validate without modifying score locally', () => {
  const event = { type: 'sequence-review', correct: [1, 2, 3, 4], performed: [5, 1], positions: [0, 0] };
  assert.deepEqual(parseSerialLine(JSON.stringify(event)), event);
  const state = applyDeviceEvent(initialState(), event); assert.equal(state.score, 0);
  assert.deepEqual(state.review.performed, [5, 1]);
  for (const patch of [{ positions: [] }, { positions: [4, 0] }, { correct: [1, 2] }, { performed: Array(14).fill(1) }]) {
    assert.equal(parseSerialLine(JSON.stringify({ ...event, ...patch })), null);
  }
  const settings = { type: 'settings', roundSeconds: 30, lightSeconds: 0.65 };
  assert.deepEqual(parseSerialLine(JSON.stringify(settings)), settings);
  assert.equal(parseSerialLine(JSON.stringify({ ...settings, lightSeconds: 99 })), null);
  const testState = parseSerialLine(JSON.stringify({ ...initialState(), type: 'state', status: STATUS.TEST, ledTesting: true, lightSeconds: 2 }));
  assert.equal(testState.ledTesting, true); assert.equal(testState.lightSeconds, 2);
});

test('serial history retains full messages, bounds memory and can clear without changing game state', () => {
  const adapter = new HardwareInterface();
  for (let i = 0; i < 1005; i++) adapter.appendLog('RX', String(i) + 'x'.repeat(500));
  assert.equal(adapter.logs.length, 1000); assert.equal(adapter.logs[0].id, 6);
  assert.ok(adapter.logs.at(-1).text.length > 220);
  adapter.clearLogs(); assert.deepEqual(adapter.diagnostics.logs, []);
});

test('light settings wait for a matching board acknowledgement and log commands', async () => {
  globalThis.isSecureContext = true;
  let input; const writes = [];
  const port = { readable: new ReadableStream({ start(controller) { input = controller; } }),
    writable: new WritableStream({ write(bytes) { writes.push(new TextDecoder().decode(bytes)); } }), async open() {}, async close() {} };
  const adapter = new HardwareInterface();
  try {
    await adapter.connect({ requestPort: async () => port });
    const saved = adapter.setLightSeconds(1.25);
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(writes, ['SET_LIGHT_MS 1250\n']);
    input.enqueue(new TextEncoder().encode('{"type":"settings","roundSeconds":30,"lightSeconds":1.25}\n'));
    assert.equal(await saved, 1.25);
    await adapter.sendCommand('TEST_LEDS'); assert.equal(adapter.logs.at(-1).text, 'TEST_LEDS');
    await assert.rejects(adapter.sendCommand('SET_LIGHT_MS 6000'), /Unknown/);
  } finally { await adapter.disconnect(); }
});

test('contact email stays associated with its session and is removed from public projections', () => {
  const recorder = new SessionRecorder();
  recorder.observe({ ...initialState(), status: STATUS.COUNTDOWN }, { name: 'Winner', email: ' Winner@Gmail.com ' });
  const result = recorder.observe({ ...initialState(), status: STATUS.OVER, score: 50 }, { name: 'Other', email: 'other@example.com' });
  assert.equal(result.email, 'winner@gmail.com'); assert.equal(result.name, 'Winner');
  const rows = normalizeLeaderboard([result]); assert.equal(rows[0].email, 'winner@gmail.com');
  assert.equal(Object.hasOwn(publicLeaderboard(rows)[0], 'email'), false);
  assert.equal(normalizeEmail('bad'), '');
});

test('operator PIN records are salted hashes and wrong PINs do not unlock contacts', async () => {
  const record = await createPinRecord('543210');
  assert.equal(record.hash.length, 64); assert.equal(record.pin, undefined);
  assert.equal(await verifyPin('543210', record), true); assert.equal(await verifyPin('1234', record), false);
  assert.notEqual((await createPinRecord('543210')).hash, record.hash);
  await assert.rejects(createPinRecord('12'), /4 to 12/);
});

test('round completion uses a distinct four-note success sound', () => {
  const notes = [];
  const manager = new AudioManager({ files: {} });
  manager.unlocked = true;
  manager.context = { state: 'running', currentTime: 0, destination: {}, createOscillator() {
    return { frequency: { value: 0 }, connect(value) { return value; }, start() { notes.push(this.frequency.value); }, stop() {} };
  }, createGain() { return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} }; } };
  manager.play('roundComplete'); assert.deepEqual(notes, [523, 659, 784, 1047]);
});
