export const PENDING_ATTEMPTS_KEY = 'hit-dot-clown-pending-attempts-v1';
export const PENDING_INVITATIONS_KEY = 'hit-dot-clown-pending-invitations-v1';
export async function gameRequest(action, values = {}, { method = 'GET', fetcher = fetch } = {}) {
  const url = '/api/game?' + new URLSearchParams({ action, ...(method === 'GET' ? values : {}) });
  const response = await fetcher(url, { method, cache: 'no-store', signal: AbortSignal.timeout(10000),
    ...(method === 'POST' ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, ...values }) } : {}) });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || 'Database request failed. Please retry.');
  return body;
}

// Completed attempts are persisted before upload. Every retry uses the same
// UUID and timestamps; the database transaction prevents duplicate attempts.
export class GameHistoryClient {
  constructor({ storage = globalThis.localStorage, request = gameRequest, onStatus = () => {}, onSaved = async () => {}, onInvitationStatus = () => {} } = {}) {
    this.storage = storage; this.request = request; this.onStatus = onStatus; this.onSaved = onSaved;
    this.queue = []; this.inflight = null;
    this.invitations = []; this.invitationInflight = null; this.onInvitationStatus = onInvitationStatus;
    this.status = { state: 'connecting', pending: 0, message: 'Connecting to Supabase…' };
    try { this.queue = this.readQueue(); }
    catch { this.report('error', 'Could not read pending game saves from this browser.'); }
    try {
      const saved = JSON.parse(this.storage?.getItem(PENDING_INVITATIONS_KEY) || '[]');
      if (Array.isArray(saved)) this.invitations = saved;
    } catch { /* Existing game-score saves remain independent. */ }
  }
  readQueue() {
    const value = JSON.parse(this.storage?.getItem(PENDING_ATTEMPTS_KEY) || '[]');
    if (!Array.isArray(value)) throw new Error('Invalid pending game data.');
    return value;
  }
  report(state, message) {
    this.status = { state, message, pending: this.queue.length };
    this.onStatus({ ...this.status });
  }
  persist() {
    try {
      if (this.queue.length) this.storage?.setItem(PENDING_ATTEMPTS_KEY, JSON.stringify(this.queue));
      else this.storage?.removeItem(PENDING_ATTEMPTS_KEY);
      return true;
    } catch { return false; }
  }
  async identify(username, email) {
    try {
      const { player } = await this.request('identify', { username, email }, { method: 'POST' });
      this.report('connected', 'Supabase connected.');
      return player;
    } catch (error) {
      this.report('offline', error.message + ' You can play; completed games will be queued.');
      return null;
    }
  }
  async check() {
    try {
      const config = await this.request('status');
      this.onInvitationStatus({ state: config.emailEnabled ? 'ready' : 'disabled', enabled: config.emailEnabled === true });
      this.report('connected', 'Supabase connected.'); return true;
    }
    catch (error) { this.report('offline', error.message); return false; }
  }
  enqueue(result) {
    try {
      const saved = this.readQueue();
      this.queue = [...new Map([...saved, ...this.queue, result].map((entry) => [entry.id, entry])).values()];
    } catch { this.queue = [...this.queue.filter((entry) => entry.id !== result.id), result]; }
    const durable = this.persist();
    this.report('saving', durable ? 'Saving completed game…' : 'Browser storage is unavailable. Keep this page open until the game saves.');
    return this.flush();
  }
  flush() {
    if (this.inflight) return this.inflight;
    this.inflight = this.drain().finally(() => { this.inflight = null; });
    return this.inflight;
  }
  async drain() {
    while (this.queue.length) {
      const entry = this.queue[0];
      try {
        await this.request('complete', { id: entry.id, username: entry.name, email: entry.email, score: entry.score,
          startedAt: entry.startedAt, endedAt: entry.endedAt }, { method: 'POST' });
        let stored = [];
        try { stored = this.readQueue(); } catch { /* Preserve in-memory games. */ }
        this.queue = [...new Map([...stored, ...this.queue].filter((item) => item.id !== entry.id).map((item) => [item.id, item])).values()];
        this.persist();
      } catch (error) {
        this.report('offline', error.message + ' Completed games remain queued.'); return false;
      }
    }
    this.report('connected', 'All completed games saved to Supabase.');
    await this.onSaved();
    return true;
  }
  leaderboard(contacts = false) { return this.request(contacts ? 'contacts' : 'leaderboard'); }
  search(q, offset = 0) { return this.request('search', { q, offset: String(offset) }); }
  history(id, cursor = null) { return this.request('history', { id, ...cursor }); }
  persistInvitations() {
    try {
      if (this.invitations.length) this.storage?.setItem(PENDING_INVITATIONS_KEY, JSON.stringify(this.invitations));
      else this.storage?.removeItem(PENDING_INVITATIONS_KEY);
    } catch { /* Delivery can still proceed while the page stays open. */ }
  }
  invite(session) {
    const entry = { id: session.id, name: session.name, email: session.email, startedAt: session.startedAt };
    this.invitations = [...this.invitations.filter((item) => item.id !== entry.id), entry];
    this.persistInvitations();
    return this.flushInvitations();
  }
  flushInvitations() {
    if (this.invitationInflight) return this.invitationInflight;
    this.invitationInflight = this.drainInvitations().finally(() => { this.invitationInflight = null; });
    return this.invitationInflight;
  }
  async drainInvitations() {
    while (this.invitations.length) {
      const entry = this.invitations[0];
      try {
        const result = await this.request('invite', { id: entry.id, username: entry.name, email: entry.email,
          startedAt: entry.startedAt }, { method: 'POST' });
        this.invitations = this.invitations.filter((item) => item.id !== entry.id);
        this.persistInvitations();
        this.onInvitationStatus({ state: result.status, enabled: result.status !== 'disabled',
          message: result.status === 'disabled' ? '' : result.status === 'sent' ? 'Your leaderboard email has been sent.' : 'Your leaderboard link is queued for email.' });
      } catch {
        this.onInvitationStatus({ state: 'pending', enabled: true, message: 'Your leaderboard email request is waiting for a connection.' });
        return false;
      }
    }
    return true;
  }
  async clear() {
    await this.inflight;
    await this.invitationInflight;
    await this.request('clear', { confirm: 'CLEAR' }, { method: 'POST' });
    this.queue = []; this.invitations = []; this.persist(); this.persistInvitations();
    this.report('connected', 'Leaderboard, players and game history cleared.');
  }
}
