import test from 'node:test';
import assert from 'node:assert/strict';
import { SessionRecorder, addResult, normalizeLeaderboard } from '../src/systems/leaderboard.js';
import { STATUS, initialState } from '../src/systems/gameLogic.js';
import { AudioManager } from '../src/systems/audioManager.js';
import { AUDIO_VOLUME } from '../src/systems/audioConfig.js';

test('leaderboard saves final score once, rather than peak or repeated end events', () => {
  const sessions = new SessionRecorder();
  assert.equal(sessions.observe(initialState()), null);
  sessions.observe({ ...initialState(), status: STATUS.MEMORY }, { name: 'Martin', mode: 'esp32' });
  sessions.observe({ ...initialState(), status: STATUS.HIT, score: 40 });
  const result = sessions.observe({ ...initialState(), status: STATUS.OVER, score: 35 });
  assert.equal(result.score, 35);
  assert.equal(result.name, 'Martin');
  assert.equal(result.mode, 'game');
  assert.equal(sessions.observe({ ...initialState(), status: STATUS.OVER, score: 35 }), null);
});
test('reset/connection cancellation does not record a result; the next player has a new session', () => {
  const sessions = new SessionRecorder();
  sessions.observe({ ...initialState(), status: STATUS.PLAYER });
  sessions.cancel();
  assert.equal(sessions.observe({ ...initialState(), status: STATUS.OVER }), null);
  sessions.observe({ ...initialState(), status: STATUS.MEMORY }, { name: 'New player' });
  sessions.observe(initialState());
  assert.equal(sessions.observe({ ...initialState(), status: STATUS.VICTORY }), null);
  sessions.observe({ ...initialState(), status: STATUS.PLAYER }, { name: 'Winner' });
  assert.equal(sessions.observe({ ...initialState(), status: STATUS.VICTORY, score: 490 }).name, 'Winner');
});
test('rankings merge legacy game types into one top ten, preserving stable ties and valid records', () => {
  const entries = Array.from({ length: 30 }, (_, index) => ({
    id: String(index), name: 'Player ' + index, score: index,
    mode: index < 15 ? 'demo' : 'esp32', finishedAt: index,
  }));
  const results = normalizeLeaderboard([...entries, null, { id: 'invalid', score: -5 }]);
  assert.equal(results.length, 10);
  assert.ok(results.every((entry) => entry.mode === 'game'));
  assert.equal(results[0].score, 29);
  const tie = { id: 'new', name: 'Later', score: 29, mode: 'esp32', finishedAt: 100 };
  const ranking = addResult(results, tie);
  assert.equal(ranking[0].id, '29');
  assert.equal(ranking[1].id, 'new');
  assert.equal(addResult(ranking, tie).filter((entry) => entry.id === 'new').length, 1);
  const merged = normalizeLeaderboard([entries[0], entries[29]]);
  assert.equal(merged.length, 2);
  assert.deepEqual(merged.map((entry) => entry.mode), ['game', 'game']);
});
function audioFixture(files) {
  const created = [];
  const manager = new AudioManager({ files, createAudio(src) {
    const audio = { src, paused: true, currentTime: 0, loop: false, volume: 1, callbacks: {},
      addEventListener(name, callback) { this.callbacks[name] = callback; },
      async play() { this.paused = false; },
      pause() { this.paused = true; },
    };
    created.push(audio);
    return audio;
  } });
  return { manager, created };
}
test('empty audio slots require no files and retain procedural feedback', async () => {
  const { manager, created } = audioFixture({});
  const tones = [];
  manager.playTone = (name) => tones.push(name);
  manager.setPlaying(true);
  manager.play('hit');
  assert.deepEqual(tones, []);
  await manager.unlock();
  manager.play('hit'); manager.play('wrong'); manager.play('timeout');
  assert.deepEqual(tones, ['hit', 'wrong', 'timeout']);
  assert.equal(created.length, 0);
});
test('background music loops only in a game, supports mute/resume and resets on game end', async () => {
  const { manager, created } = audioFixture({ background: '/background.mp3' });
  await manager.unlock();
  assert.equal(created.length, 0);
  manager.setPlaying(true);
  const music = created[0];
  assert.equal(music.loop, true);
  assert.equal(music.volume, AUDIO_VOLUME.background);
  assert.equal(music.paused, false);
  manager.setEnabled(false);
  assert.equal(music.paused, true);
  manager.setEnabled(true);
  assert.equal(music.paused, false);
  music.currentTime = 12;
  manager.setPlaying(false);
  assert.equal(music.paused, true);
  assert.equal(music.currentTime, 0);
  assert.equal(created.length, 1);
});
test('custom effects use their slots and broken files fall back once', async () => {
  const { manager, created } = audioFixture({ hit: '/hit.mp3', timeout: '/timeout.mp3' });
  const tones = []; manager.playTone = (name) => tones.push(name);
  await manager.unlock();
  manager.play('hit');
  assert.equal(created[0].src, '/hit.mp3');
  created[0].callbacks.error();
  created[0].callbacks.error();
  assert.deepEqual(tones, ['hit']);
  manager.play('timeout');
  assert.equal(created[1].src, '/timeout.mp3');
  manager.stop();
  assert.equal(created[1].paused, true);
  created[1].callbacks.error();
  assert.deepEqual(tones, ['hit']); // Reset cancels stale async fallback sounds.
});
