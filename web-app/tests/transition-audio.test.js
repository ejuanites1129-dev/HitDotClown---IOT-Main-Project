import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { AudioManager } from '../src/systems/audioManager.js';
import { AUDIO_FILES } from '../src/systems/audioConfig.js';

function wavSeconds(bytes) {
  assert.equal(bytes.toString('ascii', 0, 4), 'RIFF');
  assert.equal(bytes.toString('ascii', 8, 12), 'WAVE');
  let bytesPerSecond, dataSize;
  for (let offset = 12; offset + 8 <= bytes.length;) {
    const name = bytes.toString('ascii', offset, offset + 4), size = bytes.readUInt32LE(offset + 4);
    if (name === 'fmt ') bytesPerSecond = bytes.readUInt32LE(offset + 16);
    if (name === 'data') dataSize = size;
    offset += 8 + size + size % 2;
  }
  return dataSize / bytesPerSecond;
}
test('shipped sounds have exact success/countdown lengths and an immediate single Pou response', async () => {
  for (const [file, seconds] of [['round-success.wav', 3], ['race-countdown.wav', 4], ['pou-nya.wav', .44]]) {
    const bytes = await readFile(new URL('../public/assets/audio/' + file, import.meta.url));
    assert.equal(wavSeconds(bytes), seconds);
  }
  const laugh = await readFile(new URL('../public/assets/audio/clown-laugh.wav', import.meta.url));
  assert.ok(wavSeconds(laugh) > 3 && wavSeconds(laugh) < 4);
  assert.equal(AUDIO_FILES.wrong, '/assets/audio/pou-nya.wav');
  assert.equal(AUDIO_FILES.gameover, AUDIO_FILES.timeout);
  assert.equal(AUDIO_FILES.gameover, '/assets/audio/clown-laugh.wav');
});
test('timed sounds seek on late connection and stop on their phase deadline', async () => {
  let created;
  const manager = new AudioManager({ files: { raceCountdown: 'race.wav' }, createAudio() {
    created = { currentTime: 0, paused: true, addEventListener() {}, play() { this.paused = false; return Promise.resolve(); }, pause() { this.paused = true; } };
    return created;
  } });
  manager.unlocked = true;
  manager.playTimed('raceCountdown', 50, 20);
  assert.equal(created.currentTime, .02); assert.equal(created.paused, false);
  await new Promise((resolve) => setTimeout(resolve, 45));
  assert.equal(created.paused, true); assert.equal(manager.effects.size, 0);
  manager.playTimed('raceCountdown', 50, 50);
  assert.equal(manager.effects.size, 0); // Do not replay a phase already over on reconnect.
});
test('reset or muting clears pending phase timers and sound instances', () => {
  const manager = new AudioManager({ files: { roundComplete: 'success.wav' }, createAudio() {
    return { addEventListener() {}, play: () => Promise.resolve(), pause() {}, currentTime: 0 };
  } });
  manager.unlocked = true; manager.playTimed('roundComplete', 3000);
  assert.equal(manager.effectTimers.size, 1); manager.stopEffects();
  assert.equal(manager.effectTimers.size, 0); assert.equal(manager.effects.size, 0);
  manager.playTimed('roundComplete', 3000); manager.setEnabled(false);
  assert.equal(manager.effectTimers.size, 0); assert.equal(manager.effects.size, 0);
});
