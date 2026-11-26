import test from 'node:test';
import assert from 'node:assert/strict';
import { DemoGame, STATUS, initialState } from '../src/systems/gameLogic.js';
import { requireRoundSeconds } from '../src/systems/timerSettings.js';
import { HardwareInterface, parseSerialLine } from '../src/systems/hardwareInterface.js';

test('timer starts at the end of 3-2-1, counts the sequence, and does not restart afterward', () => {
  let now = 0;
  const game = new DemoGame({ roundSeconds: 60, now: () => now });
  assert.equal(game.start().status, STATUS.COUNTDOWN);
  assert.equal(game.state.countdown, 3);
  now = 999; assert.equal(game.tick().countdown, 3);
  now = 1000; assert.equal(game.tick().countdown, 2);
  now = 2000; assert.equal(game.tick().countdown, 1);
  assert.equal(game.state.time, 60);
  assert.equal(game.hit(1).score, 0);
  now = 3000; assert.equal(game.tick().status, STATUS.MEMORY);
  assert.ok(game.state.activeTarget >= 1 && game.state.activeTarget <= 5);
  assert.equal(game.state.time, 60);
  now = 4000;
  assert.equal(game.tick().time, 59);
  assert.equal(game.state.status, STATUS.MEMORY);
  for (let i = 0; i < 1000 && game.state.status === STATUS.MEMORY; i++) { now += 50; game.tick(); }
  assert.equal(game.state.status, STATUS.PLAYER);
  assert.ok(game.state.time < 60);
  now = 62000; assert.equal(game.tick().time, 1);
  now += 1000; assert.equal(game.tick().status, STATUS.OVER);
});
test('a late browser update counts elapsed round time and can expire during the preview', () => {
  let now = 0;
  const game = new DemoGame({ roundSeconds: 5, now: () => now });
  game.start();
  now = 4000;
  assert.equal(game.tick().time, 4);
  assert.equal(game.state.status, STATUS.MEMORY);
  now = 8000;
  assert.equal(game.tick().status, STATUS.OVER);
  assert.equal(game.state.time, 0);
  assert.equal(game.state.activeTarget, null);
});

test('timer changes validate boundaries, wait for a fresh game, and survive reset', () => {
  const game = new DemoGame();
  game.setRoundSeconds(5);
  assert.equal(game.state.time, 5);
  game.start();
  assert.throws(() => game.setRoundSeconds(60), /Finish or reset/);
  game.reset();
  assert.equal(game.state.roundSeconds, 5);
  assert.equal(game.state.countdown, 0);
  assert.equal(game.setRoundSeconds(300).time, 300);
  for (const bad of [0, 4, 301, 5.5, NaN, '60', null]) assert.throws(() => requireRoundSeconds(bad), RangeError);
});
test('serial protocol accepts custom timers and countdown states, rejecting invalid settings', () => {
  const event = { ...initialState(300), type: 'state', status: STATUS.COUNTDOWN, countdown: 3 };
  const parsed = parseSerialLine(JSON.stringify(event));
  assert.equal(parsed.time, 300);
  assert.equal(parsed.roundSeconds, 300);
  assert.equal(parsed.countdown, 3);
  assert.equal(parseSerialLine(JSON.stringify({ ...event, roundSeconds: 301 })), null);
  assert.equal(parseSerialLine(JSON.stringify({ ...event, countdown: 4 })), null);
  assert.deepEqual(parseSerialLine('{"type":"settings","roundSeconds":60}'), { type: 'settings', roundSeconds: 60 });
  assert.equal(parseSerialLine('{"type":"settings","roundSeconds":0}'), null);
  assert.equal(parseSerialLine('{"type":"hello","device":"HIT THE CLOWN","targets":5}').configurableTimer, false);
});
async function connectedAdapter() {
  globalThis.isSecureContext = true;
  let input;
  const writes = [];
  const port = {
    readable: new ReadableStream({ start(controller) { input = controller; } }),
    writable: new WritableStream({ write(bytes) { writes.push(new TextDecoder().decode(bytes)); } }),
    async open() {},
    async close() {},
  };
  const adapter = new HardwareInterface();
  await adapter.connect({ requestPort: async () => port });
  const emit = (event) => input.enqueue(new TextEncoder().encode(JSON.stringify(event) + '\n'));
  return { adapter, writes, emit };
}
test('hardware settings save waits for a matching acknowledgement', async () => {
  const { adapter, writes, emit } = await connectedAdapter();
  try {
    let confirmed = false;
    const operation = adapter.setRoundSeconds(60).then(() => { confirmed = true; });
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(writes, ['SET_TIME 60\n']);
    emit({ type: 'settings', roundSeconds: 30 });
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(confirmed, false);
    emit({ type: 'settings', roundSeconds: 60 });
    await operation;
    assert.equal(confirmed, true);
    assert.equal(adapter.settingsRequest, null);
    await assert.rejects(adapter.sendCommand('SET_TIME 301'), /Unknown command/);
  } finally { await adapter.dispose(); delete globalThis.isSecureContext; }
});
test('hardware rejects changing the timer during play and clears its pending request', async () => {
  const { adapter, emit } = await connectedAdapter();
  try {
    const operation = adapter.setRoundSeconds(60);
    const rejected = assert.rejects(operation, /Finish or reset/);
    emit({ type: 'error', message: 'Finish or reset the game before changing its timer.' });
    await rejected;
    assert.equal(adapter.settingsRequest, null);
  } finally { await adapter.dispose(); delete globalThis.isSecureContext; }
});
test('disconnecting fails a pending settings save instead of falsely reporting success', async () => {
  const { adapter } = await connectedAdapter();
  try {
    const rejected = assert.rejects(adapter.setRoundSeconds(60), /disconnected/);
    await adapter.disconnect();
    await rejected;
    assert.equal(adapter.settingsRequest, null);
  } finally { await adapter.dispose(); delete globalThis.isSecureContext; }
});
