import test from 'node:test';
import assert from 'node:assert/strict';
import { DemoGame, STATUS, applyDeviceEvent, initialState, generateSequence } from '../src/systems/gameLogic.js';
import { HardwareInterface, SerialLineDecoder, parseSerialLine } from '../src/systems/hardwareInterface.js';

function fixture() {
  let now = 0;
  const game = new DemoGame({ random: () => 0, frenzyRandom: () => 0.99, now: () => now });
  return { game, advance(ms) { now += ms; return game.tick(); },
    remainingMs() { return game.deadline - now; },
    playerTurn() {
      for (let i = 0; i < 1000 && [STATUS.COUNTDOWN, STATUS.BREAK, STATUS.MEMORY].includes(game.state.status); i++) {
        now += 50; game.tick();
      }
      assert.equal(game.state.status, STATUS.PLAYER);
    } };
}
test('demo counts sequence time and rejects hits until the preview ends', () => {
  const f = fixture();
  f.game.start();
  assert.equal(f.game.hit(1).score, 0);
  f.advance(3000);
  assert.equal(f.game.state.activeTarget, 1);
  assert.equal(f.advance(650).activeTarget, null);
  f.playerTurn();
  assert.equal(f.game.state.time, 28); // Three genuine steady steps.
  assert.equal(f.advance(1000).time, 27);
});
test('wrong hits clamp score at zero, consume lives, and retain the expected step', () => {
  const f = fixture(); f.game.start(); f.playerTurn();
  for (let i = 0; i < 3; i++) {
    f.game.hit(2);
    assert.equal(f.game.state.score, 0);
    assert.equal(f.game.state.playerPosition, 0);
    assert.equal(f.game.state.lives, 2 - i);
    f.advance(450);
  }
  assert.equal(f.game.state.status, STATUS.OVER);
});
test('correct hits cannot be repeated during feedback and each round gets a new timer', () => {
  const f = fixture(); f.game.start(); f.playerTurn(); f.advance(10000);
  for (let i = 0; i < 3; i++) {
    f.game.hit(1); f.game.hit(1);
    assert.equal(f.game.state.score, (i + 1) * 10);
    f.advance(450);
  }
  assert.equal(f.game.state.status, STATUS.BREAK);
  f.advance(7000);
  assert.equal(f.game.state.level, 2);
  assert.equal(f.game.state.levelCycle, 1);
  assert.equal(f.game.state.sequenceLength, 4);
  f.playerTurn();
  assert.equal(f.game.state.time, 27);
});
test('timer expires during feedback and late hits cannot add points', () => {
  const f = fixture(); f.game.start(); f.playerTurn(); f.advance(f.remainingMs() - 200);
  f.game.hit(1); f.advance(200);
  assert.equal(f.game.state.status, STATUS.OVER);
  assert.equal(f.game.hit(1).score, 10);
  assert.equal(f.game.state.time, 0);
});
test('a completed round draws a fresh pattern and validates hits against that new pattern', () => {
  let draws = 0;
  let now = 0;
  const game = new DemoGame({ random: () => draws++ < 3 ? 0 : 0.8, frenzyRandom: () => 0.99, now: () => now });
  const playerTurn = () => {
    for (let i = 0; i < 1000 && [STATUS.COUNTDOWN, STATUS.BREAK, STATUS.MEMORY].includes(game.state.status); i++) {
      now += 50; game.tick();
    }
    assert.equal(game.state.status, STATUS.PLAYER);
  };
  game.start(); playerTurn();
  assert.deepEqual(game.sequence, [1, 1, 1]);
  for (let i = 0; i < 3; i++) { game.hit(1); now += 450; game.tick(); }
  assert.equal(game.state.status, STATUS.BREAK);
  now += 7000; game.tick();
  assert.equal(game.state.level, 2);
  assert.equal(game.state.sequenceLength, 4);
  assert.equal(game.state.score, 30);
  assert.deepEqual(game.sequence, [5, 5, 5, 5]);
  playerTurn();
  game.hit(1);
  assert.equal(game.state.status, STATUS.WRONG);
  assert.equal(game.state.lives, 2);
  assert.equal(game.state.playerPosition, 0);
  now += 450; game.tick();
  game.hit(5);
  assert.equal(game.state.status, STATUS.HIT);
  assert.equal(game.state.playerPosition, 1);
});

test('a coincidental random match cannot repeat the previous sequence prefix', () => {
  const sequence = generateSequence(() => 0, [1, 1, 1, 1], 4);
  assert.notDeepEqual(sequence.slice(0, 4), [1, 1, 1, 1]);
  assert.equal(sequence.length, 4);
  assert.ok(sequence.every((target) => target >= 1 && target <= 5));
});

test('completing six cycles continues to Level 7 and reset restores the first cycle', () => {
  const f = fixture(); f.game.start();
  for (let cycle = 1; cycle <= 6; cycle++) {
    f.playerTurn();
    for (const target of f.game.sequence) { f.game.hit(target); f.advance(450); }
  }
  f.advance(7000);
  assert.equal(f.game.state.status, STATUS.MEMORY);
  assert.equal(f.game.state.level, 7);
  assert.equal(f.game.state.sequenceLength, 9);
  assert.equal(f.game.state.score, 330);
  f.game.reset();
  assert.deepEqual(f.advance(60000), initialState());
});
const stateEvent = { type: 'state', ...initialState() };
delete stateEvent.activeTarget;
delete stateEvent.feedbackTarget;
delete stateEvent.correct;
test('serial parser accepts controller messages and rejects malformed/unbounded input', () => {
  assert.deepEqual(parseSerialLine(JSON.stringify(stateEvent)), stateEvent);
  for (const line of ['booting...', 'null', '[]', '{"type":"sensor-hit","target":6}',
    JSON.stringify({ ...stateEvent, time: -1 }), JSON.stringify({ ...stateEvent, lives: 9 }),
    JSON.stringify({ ...stateEvent, playerPosition: 5 })]) assert.equal(parseSerialLine(line), null);
  assert.deepEqual(parseSerialLine('{"type":"score","value":10}'), { type: 'score', score: 10 });
  assert.equal(parseSerialLine('{"type":"piezo-debug","values":[1,2,3,4,5]}'), null);
});
test('decoder handles fragmented lines, CRLF, noise, oversized lines and subsequent recovery', () => {
  const events = [];
  const decoder = new SerialLineDecoder((event) => events.push(event));
  const encoder = new TextEncoder();
  decoder.push(encoder.encode('ESP32 boot\r\n{"type":"target-'));
  decoder.push(encoder.encode('active","target":2,"active":true}\r\n'));
  decoder.push(encoder.encode('x'.repeat(9000) + '\n{"type":"victory"}\n'));
  assert.deepEqual(events, [{ type: 'target-active', target: 2, active: true }, { type: 'victory' }]);
});
test('device events never locally score a sensor hit, and target-off clears only its own light', () => {
  let state = { ...initialState(), activeTarget: 2 };
  state = applyDeviceEvent(state, { type: 'target-active', target: 1, active: false });
  assert.equal(state.activeTarget, 2);
  state = applyDeviceEvent(state, { type: 'sensor-hit', target: 2, correct: true });
  assert.equal(state.score, 0);
  state = applyDeviceEvent(state, { ...stateEvent, status: STATUS.HIT, score: 10, playerPosition: 1 });
  assert.equal(state.score, 10);
  assert.equal(state.feedbackTarget, 2);
  state = applyDeviceEvent(state, { ...stateEvent, status: STATUS.PLAYER, score: 10 });
  assert.equal(state.feedbackTarget, null);
});
function fakePort() {
  let input;
  const writes = [];
  const port = {
    readable: new ReadableStream({ start(controller) { input = controller; } }),
    writable: new WritableStream({ write(bytes) { writes.push(new TextDecoder().decode(bytes)); } }),
    async open(options) { assert.equal(options.baudRate, 115200); this.opened = true; },
    async close() {
      assert.equal(this.readable.locked, false);
      assert.equal(this.writable.locked, false);
      this.closed = true;
    },
  };
  return { port, input, writes };
}
test('USB adapter reads device state, serializes commands and releases locks on disconnect', async () => {
  globalThis.isSecureContext = true;
  const f = fakePort(); const events = []; const connections = [];
  const adapter = new HardwareInterface({ onEvent: (event) => events.push(event), onConnection: (value) => connections.push(value) });
  try {
    await adapter.connect({ requestPort: async () => f.port });
    f.input.enqueue(new TextEncoder().encode(JSON.stringify(stateEvent) + '\n'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    await Promise.all([adapter.sendCommand('START'), adapter.sendCommand('RESET')]);
    assert.deepEqual(f.writes, ['START\n', 'RESET\n']);
    assert.deepEqual(events, [stateEvent]);
    await assert.rejects(adapter.sendCommand('BOGUS'), /Unknown command/);
    await adapter.disconnect();
    assert.equal(f.port.closed, true);
    assert.deepEqual(connections, [true, false]);
    await assert.rejects(adapter.sendCommand('START'), /Connect an ESP32/);
  } finally { await adapter.dispose(); delete globalThis.isSecureContext; }
});
test('unplug/read errors close the transport and notify the dashboard', async () => {
  globalThis.isSecureContext = true;
  const f = fakePort(); const errors = []; const connections = [];
  const adapter = new HardwareInterface({ onError: (value) => errors.push(value), onConnection: (value) => connections.push(value) });
  try {
    await adapter.connect({ requestPort: async () => f.port });
    f.input.error(new Error('USB removed'));
    await adapter.readTask;
    assert.equal(adapter.port, null);
    assert.equal(f.port.closed, true);
    assert.match(errors[0], /USB removed/);
    assert.deepEqual(connections, [true, false]);
  } finally { await adapter.dispose(); delete globalThis.isSecureContext; }
});
test('unsupported browser and cancelled chooser do not claim a connection', async () => {
  const adapter = new HardwareInterface();
  await assert.rejects(adapter.connect(null), /Chrome or Edge/);
  globalThis.isSecureContext = true;
  try {
    await assert.rejects(adapter.connect({ requestPort: async () => { throw new Error('Cancelled'); } }), /Cancelled/);
    assert.equal(adapter.port, null);
    assert.equal(adapter.connecting, false);
  } finally { await adapter.dispose(); delete globalThis.isSecureContext; }
});
