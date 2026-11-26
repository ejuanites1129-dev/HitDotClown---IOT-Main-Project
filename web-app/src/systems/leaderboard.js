import { STATUS } from './gameLogic.js';

export const LEADERBOARD_KEY = 'hit-the-clown-leaderboard-v1';
export const isPlaying = (status) => [STATUS.COUNTDOWN, STATUS.MEMORY, STATUS.PLAYER, STATUS.HIT, STATUS.WRONG, STATUS.BREAK, STATUS.FRENZY].includes(status);
export const isFinished = (status) => [STATUS.OVER, STATUS.VICTORY].includes(status);
export const normalizeEmail = (value) => typeof value === 'string' && /^[^\s@<>,;:"()[\]\\]+@[^\s@<>,;:"()[\]\\]+\.[^\s@<>,;:"()[\]\\]+$/.test(value.trim())
  && value.trim().length <= 254 ? value.trim().toLowerCase() : '';
export const publicLeaderboard = (entries) => entries.map(({ id, name, score, finishedAt, mode }) => ({ id, name, score, finishedAt, mode }));
export function normalizeLeaderboard(value) {
  if (!Array.isArray(value)) return [];
  return value.filter((entry) => entry && typeof entry.id === 'string' &&
    typeof entry.name === 'string' && Number.isInteger(entry.score) && entry.score >= 0 &&
    Number.isFinite(entry.finishedAt))
    .map(({ id, name, score, finishedAt, email }) => ({ id, name: name.slice(0, 24), score, finishedAt, mode: 'game',
      ...(normalizeEmail(email) ? { email: normalizeEmail(email) } : {}) }))
    .sort((a, b) => b.score - a.score || a.finishedAt - b.finishedAt)
    .slice(0, 10);
}
export function addResult(entries, result) {
  return normalizeLeaderboard([...entries.filter((entry) => entry.id !== result.id), result]);
}
// Record once at the final score, even when firmware sends state + game-over.
export class SessionRecorder {
  constructor({ now = Date.now, createId = () => globalThis.crypto.randomUUID() } = {}) {
    this.session = null; this.now = now; this.createId = createId;
  }
  cancel() { this.session = null; }
  observe(state, { name = '', email = '' } = {}) {
    if (state.status === STATUS.READY) this.cancel();
    if (isPlaying(state.status) && !this.session) {
      this.session = { id: this.createId(), startedAt: new Date(this.now()).toISOString(),
        name: name.trim().slice(0, 24) || 'Player', mode: 'game',
        ...(normalizeEmail(email) ? { email: normalizeEmail(email) } : {}) };
    }
    if (!isFinished(state.status) || !this.session) return null;
    const session = this.session;
    this.cancel();
    const finishedAt = Math.max(this.now(), Date.parse(session.startedAt));
    return { ...session, score: state.score, finishedAt, endedAt: new Date(finishedAt).toISOString() };
  }
}
