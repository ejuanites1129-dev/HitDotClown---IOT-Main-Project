import test from 'node:test';
import assert from 'node:assert/strict';
import { DemoGame, STATUS, shouldTriggerFrenzy } from '../src/systems/gameLogic.js';
import { SessionRecorder, isPlaying } from '../src/systems/leaderboard.js';
import { parseSerialLine } from '../src/systems/hardwareInterface.js';
import { FrenzyFlicker, FRENZY_FLASH_MS } from '../src/systems/targetingEffects.js';

function fixture(chance = 0) {
  let now = 0;
  let checks = 0;
  const game = new DemoGame({ random: () => 0, frenzyRandom: () => { checks++; return chance; }, now: () => now });
  return {
    game,
    checks: () => checks,
    advance(ms) { now += ms; return game.tick(); },
    playerTurn() {
      for (let i = 0; i < 1000 && [STATUS.COUNTDOWN, STATUS.BREAK, STATUS.MEMORY].includes(game.state.status); i++) { now += 50; game.tick(); }
      assert.equal(game.state.status, STATUS.PLAYER);
    },
    completeRound() {
      this.playerTurn();
      const targets = game.sequence.slice(0, game.state.sequenceLength);
      for (const target of targets) { game.hit(target); if (game.state.status === STATUS.HIT) { now += 450; game.tick(); } }
      if (game.state.status === STATUS.BREAK) this.advance(chance < .2 ? 3000 : 7000);
    },
  };
}
test('frenzy uses an independent 20 percent chance rather than every fifth completion', () => {
  assert.equal(shouldTriggerFrenzy(() => 0), true);
  assert.equal(shouldTriggerFrenzy(() => 0.199999), true);
  assert.equal(shouldTriggerFrenzy(() => 0.2), false);
  assert.equal(shouldTriggerFrenzy(() => 0.999), false);
  const results = [0.8, 0.1, 0.9, 0.15, 0.8].map((draw) => shouldTriggerFrenzy(() => draw));
  assert.deepEqual(results, [false, true, false, true, false]);
});
test('completing a sequence can enter a ten-second frenzy with all targets eligible', () => {
  const f = fixture(); f.game.start(); f.completeRound();
  assert.equal(f.game.state.status, STATUS.FRENZY);
  assert.equal(f.game.state.time, 10);
  assert.equal(f.game.state.score, 30);
  assert.equal(f.game.state.level, 1);
  assert.equal(f.checks(), 1);
  const lives = f.game.state.lives;
  for (const target of [5, 2, 4, 1, 3]) {
    f.game.hit(target);
    f.game.hit(target); // A vibrating piezo cannot produce a second immediate hit.
    f.advance(180);
  }
  assert.equal(f.game.state.score, 80);
  assert.equal(f.game.state.frenzyHits, 5);
  assert.equal(f.game.state.lives, lives);
  assert.equal(f.checks(), 1);
  assert.equal(f.game.state.status, STATUS.FRENZY);
});
test('frenzy expires after exactly ten seconds and resumes with one more sequence step', () => {
  const f = fixture(); f.game.start(); f.completeRound();
  const previous = f.game.sequence.slice(0, 4);
  f.game.hit(5);
  f.advance(9999);
  assert.equal(f.game.state.status, STATUS.FRENZY);
  assert.equal(f.game.state.time, 1);
  f.advance(1);
  assert.equal(f.game.state.status, STATUS.BREAK);
  assert.equal(f.game.state.breakPhase, 'countdown');
  f.advance(4000);
  assert.equal(f.game.state.status, STATUS.MEMORY);
  assert.equal(f.game.state.time, 30);
  assert.equal(f.game.state.level, 2);
  assert.equal(f.game.state.levelCycle, 1);
  assert.equal(f.game.state.sequenceLength, 4);
  assert.equal(f.game.state.score, 40);
  assert.notDeepEqual(f.game.sequence.slice(0, 4), previous);
  assert.equal(f.game.hit(3).score, 40); // No bonus hit can slip through at expiry.
});
test('a failed chance proceeds to the next sequence after the break and wrong hits never roll for frenzy', () => {
  const f = fixture(0.8); f.game.start(); f.playerTurn();
  f.game.hit(2); f.advance(450);
  assert.equal(f.checks(), 0);
  f.completeRound();
  assert.equal(f.game.state.status, STATUS.MEMORY);
  assert.equal(f.game.state.level, 2);
  assert.equal(f.checks(), 1);
});
test('reset cancels frenzy, restores the configured round timer and clears bonus hits', () => {
  const f = fixture(); f.game.setRoundSeconds(60); f.game.start(); f.completeRound();
  f.game.hit(5);
  f.game.reset();
  f.advance(10000);
  assert.equal(f.game.state.status, STATUS.READY);
  assert.equal(f.game.state.time, 60);
  assert.equal(f.game.state.score, 0);
  assert.equal(f.game.state.frenzyHits, 0);
});
test('frenzy never ends an ongoing game or creates a premature leaderboard result at the old final level', () => {
  const f = fixture(); const recorder = new SessionRecorder();
  f.game.start();
  recorder.observe(f.game.snapshot(), { name: 'Bonus player', mode: 'demo' });
  for (let cycle = 1; cycle <= 16; cycle++) {
    f.completeRound();
    assert.equal(f.game.state.status, STATUS.FRENZY);
    assert.equal(isPlaying(f.game.state.status), true);
    assert.equal(recorder.observe(f.game.snapshot()), null);
    f.game.hit(5);
    f.advance(10000);
    f.advance(4000);
  }
  assert.equal(f.game.state.status, STATUS.MEMORY);
  assert.equal(f.game.state.level, 17);
  assert.equal(f.game.state.sequenceLength, 19);
  assert.equal(f.game.state.score, 1840);
  assert.equal(recorder.observe(f.game.snapshot()), null);
  f.advance(300000);
  assert.equal(f.game.state.status, STATUS.OVER);
  const result = recorder.observe(f.game.snapshot());
  assert.equal(result.score, 1840);
  assert.equal(result.name, 'Bonus player');
  assert.equal(recorder.observe(f.game.snapshot()), null);
});
test('firmware frenzy states are accepted and malformed bonus counts are rejected', () => {
  const event = { type: 'state', status: 'FRENZY', score: 30, time: 10, roundSeconds: 30,
    countdown: 0, level: 1, lives: 3, sequenceLength: 3, playerPosition: 3, frenzyHits: 0 };
  assert.deepEqual(parseSerialLine(JSON.stringify(event)), event);
  assert.equal(parseSerialLine(JSON.stringify({ ...event, frenzyHits: -1 })), null);
});

test('frenzy lights visibly alternate every 150ms and hits still count during the dark interval', () => {
  const f = fixture(); f.game.start(); f.completeRound();
  assert.equal(f.game.state.time, 10); assert.equal(f.game.state.allTargetsOn, true);
  assert.equal(f.advance(149).allTargetsOn, true);
  assert.equal(f.advance(1).allTargetsOn, false);
  const lives = f.game.state.lives;
  f.game.hit(5); assert.equal(f.game.state.score, 40);
  assert.equal(f.game.state.allTargetsOn, false); assert.equal(f.game.state.lives, lives);
  assert.equal(f.advance(150).allTargetsOn, true);
  for (let i = 0; i < 12; i++) {
    const previous = f.game.state.allTargetsOn;
    assert.equal(f.advance(149).allTargetsOn, previous);
    assert.equal(f.advance(1).allTargetsOn, !previous);
  }
  assert.equal(f.game.state.score, 40);
  f.game.reset(); f.advance(30000);
  assert.equal(f.game.state.status, STATUS.READY); assert.equal(f.game.frenzyFlicker.enabled, false);
});

test('late frenzy light updates preserve separate ON/OFF intervals and cancellation stops future flashes', () => {
  const lights = new FrenzyFlicker();
  lights.begin(0); assert.equal(FRENZY_FLASH_MS, 150);
  assert.equal(lights.advance(1000), true); assert.equal(lights.on, false);
  assert.equal(lights.advance(1000), false); assert.equal(lights.nextAt, 1150);
  assert.equal(lights.advance(1149), false); assert.equal(lights.advance(1150), true);
  assert.equal(lights.on, true);
  lights.cancel(); assert.equal(lights.on, false); assert.equal(lights.advance(100000), false);
});
