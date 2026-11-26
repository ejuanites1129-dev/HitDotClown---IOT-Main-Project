import test from 'node:test';
import assert from 'node:assert/strict';
import { DemoGame, STATUS, initialState } from '../src/systems/gameLogic.js';
import { progressionForCycle } from '../src/systems/progression.js';
import { parseSerialLine } from '../src/systems/hardwareInterface.js';

test('every cycle adds a step beyond ten and retains lives; distractions start on cycle five only', () => {
  let now = 0, expectedScore = 0;
  const game = new DemoGame({ now: () => now, random: () => 0, distractionRandom: () => 0,
    frenzyRandom: () => .99, roundSeconds: 300 });
  const tick = (ms) => { now += ms; return game.tick(); };
  game.start(); tick(3000);
  for (let cycle = 1; cycle <= 20; cycle++) {
    assert.equal(game.state.cycle, cycle);
    assert.equal(game.state.level, cycle);
    assert.equal(game.state.levelCycle, 1);
    assert.equal(game.state.sequenceLength, cycle + 2);
    assert.equal(game.sequence.length, game.state.sequenceLength);
    const preview = [];
    while (game.state.status === STATUS.MEMORY) {
      if (game.state.activeTarget !== null) preview.push(game.state.activeTarget);
      now = game.memoryPlayback.nextAt; game.tick();
    }
    assert.deepEqual(preview, game.sequence);
    assert.equal(game.state.status, STATUS.PLAYER);
    tick(2600);
    assert.equal(game.state.hardMode, cycle >= 5);
    assert.equal(game.flicker.enabled, cycle >= 5);
    assert.equal(game.state.activeTarget, cycle >= 5 ? 1 : null);
    if (cycle === 1) {
      game.hit(5); tick(450); // Losing a life does not reset progression or restore it next cycle.
      assert.equal(game.state.lives, 2);
      tick(2600); assert.equal(game.state.activeTarget, null);
    }
    assert.equal(game.state.lives, 2);
    for (const target of game.sequence) {
      game.hit(target); expectedScore += 10;
      if (game.state.status === STATUS.HIT) tick(450);
    }
    assert.equal(game.state.score, expectedScore);
    assert.equal(game.state.status, STATUS.BREAK);
    tick(7000);
    assert.equal(game.state.status, STATUS.MEMORY);
    assert.equal(game.flicker.enabled, false);
  }
  assert.equal(game.state.level, 21);
  assert.equal(game.state.sequenceLength, 23);
  assert.equal(game.state.status, STATUS.MEMORY);
});

test('large levels, long reviews and new progression fields survive the serial protocol', () => {
  const progress = progressionForCycle(1001);
  assert.deepEqual(progress, { cycle: 1001, level: 1001, levelCycle: 1, sequenceLength: 1003, hardMode: true });
  const state = { ...initialState(), ...progress, type: 'state', status: STATUS.PLAYER, score: 2000000 };
  const parsed = parseSerialLine(JSON.stringify(state));
  for (const [key, value] of Object.entries(progress)) assert.equal(parsed[key], value);
  for (const patch of [{ levelCycle: 2 }, { hardMode: false }, { sequenceLength: 10 }, { cycle: -1 }]) {
    assert.equal(parseSerialLine(JSON.stringify({ ...state, ...patch })), null);
  }
  const review = { type: 'sequence-review', correct: Array(503).fill(1), performed: Array(502).fill(1),
    positions: Array.from({ length: 502 }, (_, index) => index) };
  assert.deepEqual(parseSerialLine(JSON.stringify(review)), review);
  assert.equal(parseSerialLine(JSON.stringify({ ...review, positions: Array(502).fill(503) })), null);
  for (const invalid of [0, -1, NaN, 1.5, '5']) assert.throws(() => progressionForCycle(invalid));
});

test('serial telemetry from older two-cycle firmware stays readable before uploading the new controller', () => {
  const legacy = { ...initialState(), ...progressionForCycle(6, 2), type: 'state', status: STATUS.PLAYER };
  const parsed = parseSerialLine(JSON.stringify(legacy));
  assert.equal(parsed.level, 3); assert.equal(parsed.sequenceLength, 5); assert.equal(parsed.levelCycle, 2);
  assert.equal(parseSerialLine(JSON.stringify({ ...legacy, sequenceLength: 8 })), null);
});
