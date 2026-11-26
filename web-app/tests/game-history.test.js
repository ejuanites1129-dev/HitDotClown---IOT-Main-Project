import test from 'node:test';
import assert from 'node:assert/strict';
import { GameHistoryClient, PENDING_ATTEMPTS_KEY } from '../src/systems/gameHistoryClient.js';
import { SessionRecorder } from '../src/systems/leaderboard.js';
import { initialState, STATUS } from '../src/systems/gameLogic.js';

function storage() {
  const values = new Map();
  return { getItem: (key) => values.get(key) || null, setItem: (key, value) => values.set(key, value), removeItem: (key) => values.delete(key) };
}
test('one stable attempt starts at countdown, ends once and keeps original player and start time', () => {
  let now = Date.parse('2026-11-12T02:00:00Z'), ids = 0;
  const recorder = new SessionRecorder({ now: () => now, createId: () => 'attempt-' + ++ids });
  const state = initialState();
  assert.equal(recorder.observe({ ...state, status: STATUS.TEST }), null);
  recorder.observe({ ...state, status: STATUS.COUNTDOWN }, { name: 'Ace', email: 'ACE@GMAIL.COM' });
  now += 1000; recorder.observe({ ...state, status: STATUS.MEMORY }, { name: 'Other', email: 'other@example.com' });
  now += 60000;
  const result = recorder.observe({ ...state, status: STATUS.OVER, score: 150 });
  assert.equal(result.id, 'attempt-1'); assert.equal(result.name, 'Ace'); assert.equal(result.email, 'ace@gmail.com');
  assert.equal(result.startedAt, '2026-11-12T02:00:00.000Z'); assert.equal(result.endedAt, '2026-11-12T02:01:01.000Z');
  assert.equal(recorder.observe({ ...state, status: STATUS.OVER }), null);
  recorder.observe({ ...state, status: STATUS.COUNTDOWN }, { name: 'Ace', email: 'ace@gmail.com' });
  assert.equal(recorder.observe({ ...state, status: STATUS.OVER, score: 200 }).id, 'attempt-2');
});
test('failed saves survive reload and retry with identical IDs; simultaneous flushes do not double-submit', async () => {
  const saved = storage(), calls = [], states = [];
  let available = false;
  const request = async (action, body) => {
    if (action === 'complete') { calls.push(body); if (!available) throw new Error('Offline'); }
    return { attempt: { id: body?.id } };
  };
  const result = { id: 'stable-attempt', name: 'Ace', email: 'ace@gmail.com', score: 150,
    startedAt: '2026-11-12T02:00:00Z', endedAt: '2026-11-12T02:05:00Z' };
  const first = new GameHistoryClient({ storage: saved, request, onStatus: (status) => states.push(status) });
  assert.equal(await first.enqueue(result), false);
  assert.equal(first.queue.length, 1); assert.ok(saved.getItem(PENDING_ATTEMPTS_KEY));
  const reloaded = new GameHistoryClient({ storage: saved, request });
  available = true;
  await Promise.all([reloaded.flush(), reloaded.flush(), reloaded.flush()]);
  assert.equal(calls.length, 2); assert.deepEqual(calls[0], calls[1]);
  assert.equal(reloaded.queue.length, 0); assert.equal(saved.getItem(PENDING_ATTEMPTS_KEY), null);
  assert.equal(states.at(-1).state, 'offline');
});
test('separate attempts for the same email all remain in the queue and are saved independently', async () => {
  const saved = storage(), completed = [];
  let available = false;
  const client = new GameHistoryClient({ storage: saved, request: async (action, values) => {
    if (!available) throw new Error('Offline');
    completed.push(values.id); return {};
  } });
  for (let i = 1; i <= 5; i++) await client.enqueue({ id: String(i), name: 'Ace', email: 'ace@gmail.com', score: i * 10 });
  assert.equal(client.queue.length, 5);
  available = true; await client.flush(); assert.deepEqual(completed, ['1', '2', '3', '4', '5']);
  assert.equal(client.queue.length, 0);
});
test('cloud deletion failures preserve pending saves; confirmed deletion clears them', async () => {
  const saved = storage(); let clearWorks = false;
  const client = new GameHistoryClient({ storage: saved, request: async (action) => {
    if (action === 'clear' && clearWorks) return { cleared: true };
    throw new Error('Unavailable');
  } });
  await client.enqueue({ id: 'pending' });
  await assert.rejects(client.clear(), /Unavailable/); assert.equal(client.queue.length, 1);
  clearWorks = true; await client.clear();
  assert.equal(client.queue.length, 0); assert.equal(saved.getItem(PENDING_ATTEMPTS_KEY), null);
});
