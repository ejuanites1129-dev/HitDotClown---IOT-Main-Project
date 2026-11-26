// USB Web Serial adapter for the integrated ESP32 newline-delimited JSON protocol.
import { MAX_ROUND_SECONDS, requireRoundSeconds, validRoundSeconds } from './timerSettings.js';
import { requireLightSeconds, validLightSeconds } from './lightSettings.js';
import { progressionForCycle } from './progression.js';
const statuses = new Set(['READY', 'COUNTDOWN', 'MEMORY PHASE', 'PLAYER TURN', 'HIT!', 'WRONG TARGET', 'ROUND BREAK', 'FRENZY', 'GAME OVER', 'VICTORY']);
export const SENSOR_ARM_MESSAGES = {
  inactive: 'Hits are disabled in this game phase.',
  'waiting-low': 'Waiting for every input to return LOW.',
  settling: 'Waiting for 20 ms of LOW inputs without new pulses.',
  cooldown: 'Waiting for the 180 ms interval between hits.',
  armed: 'Ready to capture the next hit.',
  'hit-pending': 'A captured hit is waiting to be processed.',
};
const integer = (value, min, max = Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(value) && value >= min && value <= max;
statuses.add('LED TEST');
export function getPulseRates(previous, current) {
  if (!previous || !current || !integer(previous.uptimeMs, 0, 4294967295)
    || !integer(current.uptimeMs, 0, 4294967295)
    || previous.pins.some((pin, i) => pin !== current.pins[i])) return null;
  const elapsed = (current.uptimeMs - previous.uptimeMs) >>> 0;
  // Ignore duplicate samples, long gaps and device restarts. Permit counters
  // rolling over near UINT32_MAX, including the approximately 49-day clock wrap.
  if (elapsed === 0 || elapsed > 10000 || current.pulses.some((count, i) =>
    count < previous.pulses[i] && previous.pulses[i] < 0xffff0000)) return null;
  return current.pulses.map((count, i) => Math.round(((count - previous.pulses[i]) >>> 0) * 1000 / elapsed));
}
export function parseSerialLine(line) {
  let event;
  try { event = JSON.parse(line); } catch { return null; }
  if (!event || typeof event !== 'object' || Array.isArray(event)) return null;
  if (event.type === 'hello') {
    return event.device === 'HIT THE CLOWN' && event.targets === 5
      ? { type: 'hello', device: event.device, version: String(event.version || ''), configurableTimer: event.configurableTimer === true,
        ...(event.configurableLight === true ? { configurableLight: true } : {}),
        ...(['analog', 'digital-pulse'].includes(event.sensorMode) ? { sensorMode: event.sensorMode } : {}) } : null;
  }
  if (event.type === 'state') {
    if (!statuses.has(event.status) || !integer(event.score, 0) ||
        !integer(event.time, 0, MAX_ROUND_SECONDS) || !integer(event.level, 1) ||
        !integer(event.lives, 0, 3) || !integer(event.sequenceLength, 3) ||
        !integer(event.playerPosition, 0, event.sequenceLength) ||
        event.roundSeconds !== undefined && !validRoundSeconds(event.roundSeconds) ||
        event.countdown !== undefined && !integer(event.countdown, 0, event.status === 'ROUND BREAK' ? 7 : 3) ||
        event.frenzyHits !== undefined && !integer(event.frenzyHits, 0, 100000)) return null;
    if (event.lightSeconds !== undefined && !validLightSeconds(event.lightSeconds)
      || event.ledTesting !== undefined && typeof event.ledTesting !== 'boolean') return null;
    if (event.breakPhase !== undefined && !['', 'success', 'countdown'].includes(event.breakPhase)
      || event.phaseMs !== undefined && !integer(event.phaseMs, 0, 4000)
      || event.allTargetsOn !== undefined && typeof event.allTargetsOn !== 'boolean') return null;
    let progress;
    if (event.cycle !== undefined) {
      if (!integer(event.cycle, 1)) return null;
      // Keep older two-cycle controllers readable while the new firmware is
      // being uploaded. The device remains authoritative for its actual level.
      progress = [progressionForCycle(event.cycle), progressionForCycle(event.cycle, 2)].find((expected) =>
        event.level === expected.level && event.sequenceLength === expected.sequenceLength
        && (event.levelCycle === undefined || event.levelCycle === expected.levelCycle)
        && (event.hardMode === undefined || event.hardMode === expected.hardMode));
      if (!progress) return null;
    } else if (event.levelCycle !== undefined || event.hardMode !== undefined) return null;
    return { type: 'state', status: event.status, score: event.score, time: event.time,
      level: event.level, lives: event.lives, sequenceLength: event.sequenceLength,
      playerPosition: event.playerPosition,
      ...progress,
      ...(event.roundSeconds !== undefined ? { roundSeconds: event.roundSeconds } : {}),
      ...(event.countdown !== undefined ? { countdown: event.countdown } : {}),
      ...(event.frenzyHits !== undefined ? { frenzyHits: event.frenzyHits } : {}),
      ...(event.lightSeconds !== undefined ? { lightSeconds: event.lightSeconds } : {}),
      ...(event.ledTesting !== undefined ? { ledTesting: event.ledTesting } : {}),
      ...(event.breakPhase !== undefined ? { breakPhase: event.breakPhase } : {}),
      ...(event.phaseMs !== undefined ? { phaseMs: event.phaseMs } : {}),
      ...(event.allTargetsOn !== undefined ? { allTargetsOn: event.allTargetsOn } : {}) };
  }
  if (event.type === 'sensor-status') {
    const five = (values, min, max) => Array.isArray(values) && values.length === 5 && values.every((value) => integer(value, min, max));
    const button = (value) => value && typeof value === 'object' && !Array.isArray(value)
      && integer(value.pin, 0, 39) && integer(value.level, 0, 1);
    if (event.mode !== 'digital-pulse' || !five(event.pins, 0, 39) || new Set(event.pins).size !== 5
      || !five(event.levels, 0, 1) || !five(event.pulses, 0, 4294967295)
      || typeof event.armed !== 'boolean' || typeof event.capturing !== 'boolean'
      || event.uptimeMs !== undefined && !integer(event.uptimeMs, 0, 4294967295)
      || event.armState !== undefined && (typeof event.armState !== 'string' || !Object.hasOwn(SENSOR_ARM_MESSAGES, event.armState))
      || !button(event.start) || !button(event.reset)) return null;
    return { type: 'sensor-status', mode: event.mode, pins: [...event.pins], levels: [...event.levels],
      pulses: [...event.pulses], armed: event.armed, capturing: event.capturing,
      ...(event.uptimeMs !== undefined ? { uptimeMs: event.uptimeMs } : {}),
      ...(event.armState !== undefined ? { armState: event.armState } : {}),
      start: { pin: event.start.pin, level: event.start.level }, reset: { pin: event.reset.pin, level: event.reset.level } };
  }
  if (event.type === 'sequence-review') {
    const targets = (values, min, max) => Array.isArray(values) && values.length >= min && values.length <= max
      && values.every((value) => integer(value, 1, 5));
    if (!targets(event.correct, 3, Number.MAX_SAFE_INTEGER) || !targets(event.performed, 0, event.correct.length + 3)
      || !Array.isArray(event.positions) || event.positions.length !== event.performed.length
      || !event.positions.every((value) => integer(value, 0, event.correct.length - 1))) return null;
    return { type: 'sequence-review', correct: [...event.correct], performed: [...event.performed], positions: [...event.positions] };
  }
  if (event.type === 'settings' && validRoundSeconds(event.roundSeconds)
    && (event.lightSeconds === undefined || validLightSeconds(event.lightSeconds))) {
    return { type: 'settings', roundSeconds: event.roundSeconds,
      ...(event.lightSeconds !== undefined ? { lightSeconds: event.lightSeconds } : {}) };
  }
  if (event.type === 'error' && typeof event.message === 'string') {
    return { type: 'error', message: event.message.slice(0, 200) };
  }
  if (event.type === 'target-active' && integer(event.target, 1, 5) &&
      (event.active === undefined || typeof event.active === 'boolean')) {
    return { type: event.type, target: event.target, active: event.active !== false };
  }
  if (event.type === 'sensor-hit' && integer(event.target, 1, 5) &&
      (event.correct === undefined || typeof event.correct === 'boolean')) {
    return { type: event.type, target: event.target, correct: event.correct };
  }
  if (event.type === 'score' && integer(event.score ?? event.value, 0)) {
    return { type: 'score', score: event.score ?? event.value };
  }
  if (['game-start', 'game-over', 'victory'].includes(event.type)) return { type: event.type };
  return null; // Ignore calibration/debug output, boot messages and unknown events.
}
export class SerialLineDecoder {
  constructor(onEvent, onLine = () => {}) {
    this.onEvent = onEvent;
    this.onLine = onLine;
    this.decoder = new TextDecoder();
    this.buffer = '';
    this.dropping = false;
  }
  push(bytes) {
    for (const char of this.decoder.decode(bytes, { stream: true })) {
      if (char === '\n') {
        if (!this.dropping) {
          const line = this.buffer.trim();
          const event = parseSerialLine(line);
          this.onLine(line, event);
          if (event) this.onEvent(event);
        }
        this.buffer = '';
        this.dropping = false;
      } else if (!this.dropping) {
        this.buffer += char;
        if (this.buffer.length > 8192) { this.buffer = ''; this.dropping = true; }
      }
    }
  }
}
export class HardwareInterface {
  constructor({ onEvent = () => {}, onConnection = () => {}, onError = () => {}, onDiagnostics = () => {} } = {}) {
    this.onEvent = onEvent;
    this.onConnection = onConnection;
    this.onError = onError;
    this.onDiagnostics = onDiagnostics;
    this.diagnostics = { bytesReceived: 0, linesReceived: 0, stateMessages: 0, hitMessages: 0, lastLine: '', firmware: '' };
    this.port = null;
    this.reader = null;
    this.readTask = null;
    this.writes = Promise.resolve();
    this.stopping = false;
    this.connecting = false;
    this.disposed = false;
    this.logs = [];
    this.logId = 0;
  }
  appendLog(direction, text) {
    this.logs.push({ id: ++this.logId, direction, text: text.slice(0, 8192), time: new Date().toISOString() });
    if (this.logs.length > 1000) this.logs.splice(0, this.logs.length - 1000);
    this.diagnostics.logs = [...this.logs];
  }
  clearLogs() { this.logs = []; this.diagnostics.logs = []; this.onDiagnostics({ ...this.diagnostics }); }
  async connect(serial = globalThis.navigator?.serial) {
    if (this.port || this.connecting) throw new Error('A connection is already active.');
    if (!serial || !globalThis.isSecureContext) {
      throw new Error('Use Chrome or Edge at localhost or HTTPS for USB Serial.');
    }
    this.connecting = true;
    let port;
    try {
      port = await serial.requestPort();
      if (this.disposed) return;
      await port.open({ baudRate: 115200 });
      this.port = port;
      if (this.disposed) { await port.close(); this.port = null; return; }
      this.stopping = false;
      this.writes = Promise.resolve();
      this.diagnostics = { bytesReceived: 0, linesReceived: 0, stateMessages: 0, hitMessages: 0, lastLine: '', firmware: '' };
      this.onDiagnostics({ ...this.diagnostics });
      this.onConnection(true);
      this.readTask = this.readLoop(port);
      // A brief delay allows boards that reset when opened to finish booting.
      this.pingTimer = setTimeout(() => {
        const probe = () => this.sendCommand('PING').catch((error) => this.onError(error.message));
        void probe();
        let retries = 0;
        this.pingRetryTimer = setInterval(() => {
          if (this.diagnostics.stateMessages > 0 || retries++ >= 2) clearInterval(this.pingRetryTimer);
          else void probe();
        }, 2000);
      }, 1800);
    } catch (error) {
      if (this.port === port) await this.disconnect();
      throw error;
    } finally { this.connecting = false; }
  }
  async readLoop(port) {
    const lines = new SerialLineDecoder((event) => {
      if (event.type === 'settings' && this.settingsRequest && event[this.settingsRequest.key] === this.settingsRequest.seconds) {
        this.settingsRequest.resolve(event[this.settingsRequest.key]);
      } else if (event.type === 'error') {
        this.settingsRequest?.reject(new Error(event.message));
        this.onError(event.message);
      }
      this.onEvent(event);
    }, (line, event) => {
      this.diagnostics.linesReceived++;
      this.appendLog('RX', line);
      this.diagnostics.lastLine = line.slice(0, 220);
      if (event?.type === 'hello') {
        this.diagnostics.firmware = event.version;
        if (event.sensorMode) this.diagnostics.sensorMode = event.sensorMode;
        else delete this.diagnostics.sensorMode;
      }
      if (event?.type === 'state') this.diagnostics.stateMessages++;
      if (event?.type === 'sensor-hit') this.diagnostics.hitMessages++;
      if (event?.type === 'sensor-status') {
        this.diagnostics.pulseRates = getPulseRates(this.diagnostics.sensorStatus, event);
        this.diagnostics.sensorStatus = event;
      }
      if (event && ['state', 'sensor-hit', 'score', 'game-start', 'game-over', 'victory', 'error'].includes(event.type)) {
        this.diagnostics.lastGameLine = line.slice(0, 220);
      }
    });
    try {
      while (port.readable && !this.stopping) {
        this.reader = port.readable.getReader();
        try {
          while (!this.stopping) {
            const { value, done } = await this.reader.read();
            if (done) { this.stopping = true; break; }
            if (value) {
              this.diagnostics.bytesReceived += value.byteLength;
              lines.push(value);
              this.onDiagnostics({ ...this.diagnostics });
            }
          }
        } finally { this.reader.releaseLock(); this.reader = null; }
      }
    } catch (error) {
      if (!this.stopping) this.onError('Serial connection lost: ' + error.message);
    } finally {
      if (!this.stopping || this.port === port && !this.closing) await this.finishClose(port);
    }
  }
  sendCommand(command) {
    const timerMatch = /^SET_TIME ([0-9]+)$/.exec(command);
    const lightMatch = /^SET_LIGHT_MS ([0-9]+)$/.exec(command);
    if (!['START', 'RESET', 'PING', 'TEST_LEDS'].includes(command) && !(timerMatch && validRoundSeconds(Number(timerMatch[1])))
      && !(lightMatch && validLightSeconds(Number(lightMatch[1]) / 1000))) {
      return Promise.reject(new Error('Unknown command.'));
    }
    const port = this.port;
    if (!port || this.stopping) return Promise.reject(new Error('Connect an ESP32 first.'));
    const operation = this.writes.then(async () => {
      if (this.port !== port || this.stopping || !port.writable) throw new Error('ESP32 disconnected.');
      const writer = port.writable.getWriter();
      try { await writer.write(new TextEncoder().encode(command + '\n')); }
      finally { writer.releaseLock(); }
      this.appendLog('TX', command);
      this.onDiagnostics({ ...this.diagnostics });
    });
    this.writes = operation.catch(() => {});
    return operation;
  }
  setRoundSeconds(seconds) {
    requireRoundSeconds(seconds);
    return this.requestSetting('roundSeconds', seconds, 'SET_TIME ' + seconds);
  }
  setLightSeconds(seconds) {
    requireLightSeconds(seconds);
    return this.requestSetting('lightSeconds', seconds, 'SET_LIGHT_MS ' + Math.round(seconds * 1000));
  }
  requestSetting(key, seconds, command) {
    if (this.settingsRequest) return Promise.reject(new Error('A timer update is already pending.'));
    return new Promise((resolve, reject) => {
      const finish = (callback, value) => {
        clearTimeout(this.settingsRequest?.timeout);
        this.settingsRequest = null;
        callback(value);
      };
      this.settingsRequest = {
        key,
        seconds,
        resolve: (value) => finish(resolve, value),
        reject: (error) => finish(reject, error),
        timeout: setTimeout(() => {
          this.settingsRequest?.reject(new Error('No timer confirmation. Upload the updated integrated ESP32 sketch, then reconnect.'));
        }, 5000),
      };
      const request = this.settingsRequest;
      this.sendCommand(command).catch((error) => {
        if (this.settingsRequest === request) request.reject(error);
      });
    });
  }
  async finishClose(port) {
    this.settingsRequest?.reject(new Error('ESP32 disconnected before the timer was confirmed.'));
    clearTimeout(this.pingTimer);
    clearInterval(this.pingRetryTimer);
    this.stopping = true;
    await this.writes;
    try { await port.close(); }
    catch (error) { if (!this.disposed) this.onError('Could not close serial port: ' + error.message); }
    finally {
      if (this.port === port) { this.port = null; this.onConnection(false); }
    }
  }
  async disconnect() {
    if (this.closing) return this.closing;
    this.closing = (async () => {
      clearTimeout(this.pingTimer);
      clearInterval(this.pingRetryTimer);
      this.stopping = true;
      const port = this.port;
      if (!port) return;
      await this.reader?.cancel().catch(() => {});
      await this.readTask;
      if (this.port === port) await this.finishClose(port);
    })();
    try { await this.closing; } finally { this.closing = null; }
  }
  dispose() { this.disposed = true; return this.disconnect(); }
}
