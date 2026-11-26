import test from 'node:test';
import assert from 'node:assert/strict';
import { HardwareInterface, SerialLineDecoder, parseSerialLine, getPulseRates, SENSOR_ARM_MESSAGES } from '../src/systems/hardwareInterface.js';
import { applyDeviceEvent, initialState, STATUS } from '../src/systems/gameLogic.js';

const sensorStatus = {
  type: 'sensor-status', mode: 'digital-pulse', pins: [16, 17, 18, 19, 21],
  levels: [0, 0, 0, 0, 0], pulses: [3, 0, 0, 0, 0], armed: false, capturing: false,
  start: { pin: 13, level: 1 }, reset: { pin: 12, level: 1 },
};

test('firmware arming reasons and device clock are preserved without changing game state', () => {
  for (const armState of Object.keys(SENSOR_ARM_MESSAGES)) {
    const event = { ...sensorStatus, uptimeMs: 4294967295, armState };
    assert.deepEqual(parseSerialLine(JSON.stringify(event)), event);
    assert.deepEqual(applyDeviceEvent(initialState(), event), initialState());
  }
  for (const patch of [{ uptimeMs: -1 }, { uptimeMs: 4294967296 }, { uptimeMs: 1.5 },
    { armState: 'toString' }, { armState: 'unknown' }, { armState: null }, { armState: { toString: null } }]) {
    assert.equal(parseSerialLine(JSON.stringify({ ...sensorStatus, ...patch })), null);
  }
});

test('pulse rates use the device clock and distinguish ongoing activity from cumulative counts', () => {
  const previous = { ...sensorStatus, uptimeMs: 1000, pulses: [100, 200, 300, 400, 500] };
  const current = { ...sensorStatus, uptimeMs: 1500, pulses: [105, 200, 300, 401, 500] };
  assert.deepEqual(getPulseRates(previous, current), [10, 0, 0, 2, 0]);
  assert.deepEqual(getPulseRates(current, { ...current, uptimeMs: 2000 }), [0, 0, 0, 0, 0]);
  assert.equal(getPulseRates(null, current), null);
  assert.equal(getPulseRates(sensorStatus, current), null); // Old firmware.
  assert.equal(getPulseRates(current, current), null); // Duplicate PING/sample.
  assert.equal(getPulseRates(current, { ...current, uptimeMs: 12000 }), null);
  assert.equal(getPulseRates(current, { ...current, uptimeMs: 10 }), null); // Reboot.
  assert.equal(getPulseRates(current, { ...current, uptimeMs: 2000, pulses: [0, 0, 0, 0, 0] }), null);
  assert.equal(getPulseRates(previous, { ...current, pins: [17, 16, 18, 19, 21] }), null);
});

test('pulse and millis counter rollover do not produce a false large pulse rate', () => {
  const previous = { ...sensorStatus, uptimeMs: 0xffffff00, pulses: [0xfffffffe, 0, 0, 0, 0] };
  const current = { ...sensorStatus, uptimeMs: 244, pulses: [3, 0, 0, 0, 0] };
  assert.deepEqual(getPulseRates(previous, current), [10, 0, 0, 0, 0]);
});

test('live sensor readings preserve pins, edge counts, arming and both button levels', () => {
  assert.deepEqual(parseSerialLine(JSON.stringify(sensorStatus)), sensorStatus);
  const pressed = { ...sensorStatus, armed: true, capturing: true, start: { pin: 13, level: 0 }, pulses: [4294967295, 1, 2, 3, 4] };
  assert.deepEqual(parseSerialLine(JSON.stringify(pressed)), pressed);
  const game = initialState();
  assert.deepEqual(applyDeviceEvent(game, sensorStatus), game);
});

test('malformed sensor telemetry is rejected without hiding later valid game messages', () => {
  const invalid = [
    { mode: 'analog' }, { pins: [16, 17, 18, 19] }, { pins: [16, 16, 18, 19, 21] },
    { levels: [0, 0, 2, 0, 0] }, { levels: [false, 0, 0, 0, 0] },
    { pulses: [-1, 0, 0, 0, 0] }, { pulses: [4294967296, 0, 0, 0, 0] },
    { pulses: [1.5, 0, 0, 0, 0] }, { armed: 1 }, { capturing: null },
    { start: { pin: 13, level: 2 } }, { reset: { pin: 40, level: 0 } }, { reset: null },
  ];
  const events = [];
  const decoder = new SerialLineDecoder((event) => events.push(event));
  decoder.push(new TextEncoder().encode(invalid.map((patch) => JSON.stringify({ ...sensorStatus, ...patch })).join('\n')
    + '\n{"type":"score","score":10}\n'));
  assert.deepEqual(events, [{ type: 'score', score: 10 }]);
});

test('hello reports digital pulse mode while old firmware and unknown modes stay compatible', () => {
  const hello = { type: 'hello', device: 'HIT THE CLOWN', version: '1.7.0', targets: 5, configurableTimer: true };
  assert.equal(parseSerialLine(JSON.stringify({ ...hello, sensorMode: 'digital-pulse' })).sensorMode, 'digital-pulse');
  assert.equal(parseSerialLine(JSON.stringify({ ...hello, sensorMode: 'analog' })).sensorMode, 'analog');
  assert.equal(parseSerialLine(JSON.stringify(hello)).sensorMode, undefined);
  assert.equal(parseSerialLine(JSON.stringify({ ...hello, sensorMode: 'invalid' })).sensorMode, undefined);
});

test('decoder reports unrecognized board output instead of silently hiding it', () => {
  const received = [];
  const events = [];
  const decoder = new SerialLineDecoder((event) => events.push(event), (line, event) => received.push({ line, recognized: event !== null }));
  decoder.push(new TextEncoder().encode('Motion detected\r\n{"type":"score","score":10}\n'));
  assert.deepEqual(received, [
    { line: 'Motion detected', recognized: false },
    { line: '{"type":"score","score":10}', recognized: true },
  ]);
  assert.deepEqual(events, [{ type: 'score', score: 10 }]);
});

test('USB diagnostics distinguish raw data from compatible firmware state updates', async () => {
  globalThis.isSecureContext = true;
  let input;
  const snapshots = [];
  const events = [];
  const port = {
    readable: new ReadableStream({ start(controller) { input = controller; } }),
    writable: new WritableStream(),
    async open() {},
    async close() {},
  };
  let game = initialState();
  const adapter = new HardwareInterface({ onDiagnostics: (info) => snapshots.push(info), onEvent: (event) => {
    events.push(event);
    game = applyDeviceEvent(game, event);
  } });
  try {
    await adapter.connect({ requestPort: async () => port });
    assert.equal(snapshots.at(-1).bytesReceived, 0);
    input.enqueue(new TextEncoder().encode('Motion detected\n'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.ok(snapshots.at(-1).bytesReceived > 0);
    assert.equal(snapshots.at(-1).stateMessages, 0);
    assert.equal(snapshots.at(-1).lastLine, 'Motion detected');
    const raw = [
      '{"type":"hello","device":"HIT THE CLOWN","version":"1.7.2","targets":5,"configurableTimer":true,"sensorMode":"digital-pulse"}',
      '{"type":"state","status":"READY","score":0,"time":30,"roundSeconds":30,"countdown":0,"level":1,"lives":3,"sequenceLength":4,"playerPosition":0}',
      JSON.stringify(sensorStatus),
    ].join('\r\n') + '\r\n';
    input.enqueue(new TextEncoder().encode(raw));
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(snapshots.at(-1).firmware, '1.7.2');
    assert.equal(snapshots.at(-1).sensorMode, 'digital-pulse');
    assert.equal(snapshots.at(-1).stateMessages, 1);
    assert.equal(snapshots.at(-1).linesReceived, 4);
    assert.equal(events.at(-1).type, 'sensor-status');
    assert.deepEqual(snapshots.at(-1).sensorStatus, sensorStatus);
    assert.match(snapshots.at(-1).lastGameLine, /"status":"READY"/);
    assert.equal(game.status, STATUS.READY);
    assert.equal(game.score, 0);
    assert.equal(snapshots.at(-1).hitMessages, 0);
    input.enqueue(new TextEncoder().encode(JSON.stringify({ ...sensorStatus, uptimeMs: 1000, armState: 'inactive' }) + '\n'
      + JSON.stringify({ ...sensorStatus, uptimeMs: 1500, armState: 'settling', pulses: [8, 0, 0, 0, 0] }) + '\n'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(snapshots.at(-1).pulseRates, [10, 0, 0, 0, 0]);
    assert.equal(snapshots.at(-1).sensorStatus.armState, 'settling');
    assert.equal(snapshots.at(-1).hitMessages, 0);
    const hit = [
      '{"type":"sensor-hit","target":1,"value":1,"correct":true}',
      '{"type":"score","score":10,"change":10}',
      '{"type":"state","status":"HIT!","score":10,"time":25,"roundSeconds":30,"countdown":0,"level":1,"lives":3,"sequenceLength":4,"playerPosition":1}',
    ].join('\n') + '\n';
    input.enqueue(new TextEncoder().encode(hit));
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(snapshots.at(-1).stateMessages, 2);
    assert.equal(snapshots.at(-1).hitMessages, 1);
    assert.equal(game.status, STATUS.HIT);
    assert.equal(game.score, 10);
    assert.equal(game.playerPosition, 1);
    assert.match(snapshots.at(-1).lastLine, /"status":"HIT!"/);
  } finally { await adapter.dispose(); delete globalThis.isSecureContext; }
});
