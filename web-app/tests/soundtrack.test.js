import test from 'node:test';
import assert from 'node:assert/strict';
import { SoundtrackManager } from '../src/systems/soundtrackManager.js';
import { AUDIO_VOLUME } from '../src/systems/audioConfig.js';
function fixture(files = { idle: '/idle.mp3', background: '/play.mp3', frenzyMusic: '/frenzy.mp3', warning: '/warning.wav' }) {
  const created = [];
  const manager = new SoundtrackManager({ files, createAudio(src) {
    const audio = { src, paused: true, currentTime: 0, loop: false, volume: 1, plays: 0, callbacks: {},
      addEventListener(name, callback) { this.callbacks[name] = callback; },
      async play() { this.plays++; this.paused = false; },
      pause() { this.paused = true; },
    };
    created.push(audio);
    return audio;
  } });
  return { manager, created, find: (src) => created.find((audio) => audio.src === src) };
}
test('music waits for a gesture, switches between idle/play/frenzy, and resumes gameplay afterward', async () => {
  const f = fixture();
  try {
    f.manager.setScene('idle');
    assert.equal(f.created.length, 0);
    await f.manager.unlock();
    const idle = f.find('/idle.mp3');
    assert.equal(idle.paused, false);
    assert.equal(idle.loop, true);
    idle.currentTime = 8;
    f.manager.setScene('countdown');
    assert.equal(idle.paused, false);
    assert.equal(idle.currentTime, 8);
    f.manager.setScene('gameplay');
    const play = f.find('/play.mp3');
    play.currentTime = 12;
    f.manager.setScene('frenzy');
    assert.equal(play.paused, true);
    assert.equal(play.currentTime, 12);
    assert.equal(f.find('/frenzy.mp3').paused, false);
    f.manager.setScene('gameplay');
    assert.equal(play.paused, false);
    assert.equal(play.currentTime, 12);
    assert.equal(f.find('/frenzy.mp3').paused, true);
    f.manager.setScene('idle');
    assert.equal(play.paused, true);
    assert.equal(play.currentTime, 0);
    assert.equal(idle.paused, false);
  } finally { f.manager.stop(); }
});
test('last-ten-seconds warning loops once per active window and stops at zero', async () => {
  const f = fixture();
  try {
    await f.manager.unlock();
    f.manager.setScene('gameplay');
    f.manager.updateWarning(11, true);
    assert.equal(f.find('/warning.wav'), undefined);
    f.manager.updateWarning(10, true);
    const warning = f.find('/warning.wav');
    assert.equal(warning.loop, true);
    assert.equal(warning.paused, false);
    assert.ok(f.find('/play.mp3').volume < AUDIO_VOLUME.background);
    f.manager.updateWarning(9, true);
    assert.equal(warning.plays, 1);
    f.manager.updateWarning(0, true);
    assert.equal(warning.paused, true);
    assert.equal(warning.currentTime, 0);
    assert.equal(f.find('/play.mp3').volume, AUDIO_VOLUME.background);
  } finally { f.manager.stop(); }
});
test('warning is suppressed for the ten-second frenzy and start countdown', async () => {
  const f = fixture();
  try {
    await f.manager.unlock();
    f.manager.setScene('gameplay'); f.manager.updateWarning(5, true);
    const warning = f.find('/warning.wav');
    f.manager.setScene('frenzy'); f.manager.updateWarning(10, false);
    assert.equal(warning.paused, true);
    assert.equal(f.manager.warningWanted, false);
    f.manager.setScene('countdown'); f.manager.updateWarning(3, false);
    assert.equal(warning.paused, true);
  } finally { f.manager.stop(); }
});
test('mute and stop pause all music and warning audio without changing game state', async () => {
  const f = fixture();
  try {
    await f.manager.unlock();
    f.manager.setScene('gameplay'); f.manager.updateWarning(8, true);
    f.manager.setEnabled(false);
    assert.equal(f.find('/play.mp3').paused, true);
    assert.equal(f.find('/warning.wav').paused, true);
    f.manager.setEnabled(true);
    assert.equal(f.find('/play.mp3').paused, false);
    assert.equal(f.find('/warning.wav').paused, false);
    f.manager.stop();
    assert.ok(f.created.every((audio) => audio.paused));
    assert.equal(f.manager.warningInterval, null);
    assert.equal(f.manager.scene, 'silent');
  } finally { f.manager.stop(); }
});
test('missing warning files use cancellable placeholder beeps', async () => {
  const f = fixture({});
  const tones = [];
  f.manager.playTone = (name) => tones.push(name);
  try {
    await f.manager.unlock();
    f.manager.setScene('gameplay'); f.manager.updateWarning(10, true);
    assert.deepEqual(tones, ['warning']);
    assert.notEqual(f.manager.warningInterval, null);
    f.manager.updateWarning(0, false);
    assert.equal(f.manager.warningInterval, null);
  } finally { f.manager.stop(); }
});

test('changing scenes while play is pending does not permanently disable the old music track', async () => {
  const f = fixture();
  f.manager.prepareMusic();
  const idle = f.find('/idle.mp3');
  let rejectFirst;
  idle.play = function () {
    this.plays++; this.paused = false;
    return this.plays === 1 ? new Promise((_, reject) => { rejectFirst = reject; }) : Promise.resolve();
  };
  try {
    f.manager.setScene('idle');
    await f.manager.unlock();
    f.manager.setScene('gameplay');
    rejectFirst(new DOMException('Playback interrupted by pause', 'AbortError'));
    await new Promise(setImmediate);
    f.manager.setScene('idle');
    await new Promise(setImmediate);
    assert.equal(idle.plays, 2);
    assert.equal(idle.paused, false);
    assert.equal(f.manager.status.state, 'playing');
  } finally { f.manager.stop(); }
});

test('an autoplay block remains retryable on the next gesture instead of marking music broken', async () => {
  const f = fixture();
  f.manager.prepareMusic();
  const idle = f.find('/idle.mp3');
  idle.play = function () {
    this.plays++;
    if (this.plays === 1) return Promise.reject(new DOMException('Gesture required', 'NotAllowedError'));
    this.paused = false;
    return Promise.resolve();
  };
  try {
    f.manager.setScene('idle');
    await f.manager.unlock();
    await new Promise(setImmediate);
    assert.equal(f.manager.status.state, 'blocked');
    await f.manager.unlock();
    await new Promise(setImmediate);
    assert.equal(f.manager.status.state, 'playing');
    assert.equal(idle.plays, 2);
  } finally { f.manager.stop(); }
});

test('music starts inside the gesture before waiting for AudioContext resume', async () => {
  const f = fixture();
  const previous = globalThis.AudioContext;
  let resume;
  globalThis.AudioContext = class {
    state = 'suspended';
    resume() { return new Promise((resolve) => { resume = resolve; }); }
  };
  try {
    f.manager.setScene('idle');
    const unlocking = f.manager.unlock();
    assert.equal(f.find('/idle.mp3').plays, 1);
    resume();
    await unlocking;
    assert.equal(f.manager.status.state, 'playing');
  } finally {
    f.manager.stop();
    if (previous === undefined) delete globalThis.AudioContext;
    else globalThis.AudioContext = previous;
  }
});
