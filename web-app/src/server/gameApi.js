// Server routes only. This module is never imported by a client component.
import { normalizeEmail } from '../systems/leaderboard.js';
import { leaderboardEmailConfig } from './emailConfig.js';

export class ApiError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers });
const rpcRow = (value) => {
  const row = Array.isArray(value) ? value[0] : value;
  if (!row || typeof row.id !== 'string') throw new ApiError('The database returned an unexpected record. Check supabase/schema.sql.', 503);
  return row;
};
function playerInput(body) {
  const username = typeof body.username === 'string' ? body.username.trim() : '';
  const email = normalizeEmail(body.email);
  if (!username || username.length > 24 || !email) throw new ApiError('Enter a player name (1–24 characters) and a valid email address.');
  return { p_username: username, p_email: email };
}
function dateInput(value) {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) throw new ApiError('Invalid game timestamp.');
  return new Date(value).toISOString();
}
export function assertLocalRequest(request) {
  const url = new URL(request.url);
  if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) throw new ApiError('Player database routes are available on localhost only.', 403);
  const origin = request.headers.get('Origin');
  if (origin && origin !== url.origin || ['cross-site', 'same-site'].includes(request.headers.get('Sec-Fetch-Site'))) {
    throw new ApiError('Use the game on the same localhost address.', 403);
  }
}
export function createSupabaseStore(env = {}, fetcher = fetch) {
  const url = env.SUPABASE_URL || process.env.SUPABASE_URL;
  const secret = env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SECRET_KEY;
  if (!url || !secret) throw new ApiError('Supabase is not configured. Add .dev.vars and restart the local server.', 503);
  let base;
  try { base = new URL(url); } catch { throw new ApiError('Invalid server Supabase URL.', 503); }
  if (base.protocol !== 'https:' || !base.hostname.endsWith('.supabase.co')) throw new ApiError('Invalid server Supabase URL.', 503);
  return async (path, body) => {
    let response;
    try {
      response = await fetcher(new URL('/rest/v1/' + path, base), {
        method: body === undefined ? 'GET' : 'POST', cache: 'no-store',
        headers: { apikey: secret, 'Content-Type': 'application/json' },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(8000),
      });
    } catch { throw new ApiError('Supabase is unavailable. Completed games stay queued for retry.', 503); }
    if (!response.ok) {
      const fault = await response.json().catch(() => ({}));
      if (path === 'rpc/clear_hitdotclown_data' && fault.code === '21000'
        && /DELETE requires a WHERE clause/i.test(fault.message || '')) {
        throw new ApiError('Run supabase/fix-clear-leaderboard.sql in Supabase SQL Editor, then retry clearing. No records were deleted.', 503);
      }
      if (['PGRST205', 'PGRST202', '42P01', '42883'].includes(fault.code)) {
        if (/enqueue_hitdotclown_email|claim_hitdotclown_emails|finish_hitdotclown_email|leaderboard_email_jobs/.test(path)) {
          throw new ApiError('Run supabase/public-leaderboard-and-email.sql in Supabase SQL Editor, then retry.', 503);
        }
        throw new ApiError('Run supabase/schema.sql in the Supabase SQL Editor, then retry.', 503);
      }
      if ([401, 403].includes(response.status)) throw new ApiError('Supabase rejected the server credentials. Check SUPABASE_SECRET_KEY and restart.', 503);
      if (fault.code === '23505') throw new ApiError('This attempt ID already belongs to another game.', 409);
      throw new ApiError('The database request failed. Check the schema and retry; game data has not been discarded.', 503);
    }
    return response.status === 204 ? null : response.json();
  };
}
export async function handleGameRequest(request, env, fetcher = fetch) {
  try {
    assertLocalRequest(request);
    const url = new URL(request.url);
    const store = createSupabaseStore(env, fetcher);
    if (request.method === 'GET') {
      const action = url.searchParams.get('action') || 'status';
      if (action === 'status') {
        await store('players?select=id&limit=1');
        await store('game_attempts?select=id&limit=1');
        const mail = leaderboardEmailConfig(env);
        return json({ connected: true, emailEnabled: Boolean(mail), publicLeaderboardUrl: mail?.url || null });
      }
      if (action === 'leaderboard' || action === 'contacts') {
        const query = new URLSearchParams({ select: 'id,score,started_at,ended_at,players(username' + (action === 'contacts' ? ',email' : '') + ')',
          order: 'score.desc,ended_at.asc,id.asc', limit: '10' });
        const rows = await store('game_attempts?' + query);
        return json({ entries: rows.map((row) => ({ id: row.id, name: row.players.username,
          ...(action === 'contacts' ? { email: row.players.email } : {}),
          score: row.score, finishedAt: Date.parse(row.ended_at), mode: 'game' })) });
      }
      if (action === 'search') {
        const query = url.searchParams.get('q')?.trim() || '';
        const offset = Number(url.searchParams.get('offset') || 0);
        if (query.length < 1 || query.length > 254 || !Number.isSafeInteger(offset) || offset < 0) throw new ApiError('Enter a name or email to search.');
        const players = await store('rpc/search_hitdotclown_players', { p_query: query, p_offset: offset, p_limit: 51 });
        return json({ players: players.slice(0, 50), hasMore: players.length > 50 });
      }
      if (action === 'history') {
        const id = url.searchParams.get('id');
        if (!uuid.test(id || '')) throw new ApiError('Invalid player ID.');
        const [player] = await store('players?' + new URLSearchParams({ select: 'id,username,email,created_at', id: 'eq.' + id }));
        if (!player) throw new ApiError('Player was not found.', 404);
        const query = new URLSearchParams({ select: 'id,score,started_at,ended_at', player_id: 'eq.' + id,
          order: 'ended_at.desc,id.desc', limit: '101' });
        if (url.searchParams.has('before')) {
          const before = dateInput(url.searchParams.get('before'));
          const beforeId = url.searchParams.get('beforeId');
          if (!uuid.test(beforeId || '')) throw new ApiError('Invalid history cursor.');
          query.set('or', '(ended_at.lt.' + before + ',and(ended_at.eq.' + before + ',id.lt.' + beforeId + '))');
        }
        const rows = await store('game_attempts?' + query);
        const attempts = rows.slice(0, 100), last = attempts.at(-1);
        return json({ player, attempts, cursor: rows.length > 100 ? { before: last.ended_at, beforeId: last.id } : null });
      }
      throw new ApiError('Unknown database action.', 404);
    }
    if (request.method !== 'POST') throw new ApiError('Method not allowed.', 405);
    if (!request.headers.get('Content-Type')?.startsWith('application/json')) throw new ApiError('Send JSON data.', 415);
    const raw = await request.text();
    if (raw.length > 4096) throw new ApiError('Request is too large.', 413);
    let body;
    try { body = JSON.parse(raw); } catch { throw new ApiError('Invalid JSON data.'); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ApiError('Invalid request.');
    if (body.action === 'identify') return json({ player: rpcRow(await store('rpc/identify_hitdotclown_player', playerInput(body))) });
    if (body.action === 'invite') {
      const player = playerInput(body);
      if (!uuid.test(body.id || '')) throw new ApiError('Invalid game session.');
      const started = dateInput(body.startedAt);
      if (!leaderboardEmailConfig(env)) return json({ status: 'disabled' });
      const job = rpcRow(await store('rpc/enqueue_hitdotclown_email', { ...player, p_id: body.id, p_started_at: started }));
      return json({ status: job.status, queued: job.status !== 'sent' });
    }
    if (body.action === 'complete') {
      const player = playerInput(body);
      if (!uuid.test(body.id || '') || !Number.isSafeInteger(body.score) || body.score < 0) throw new ApiError('Invalid game attempt.');
      const started = dateInput(body.startedAt), ended = dateInput(body.endedAt);
      if (ended < started) throw new ApiError('Game end cannot be before its start.');
      const attempt = await store('rpc/record_hitdotclown_attempt', { ...player, p_id: body.id, p_score: body.score,
        p_started_at: started, p_ended_at: ended });
      return json({ attempt: rpcRow(attempt) });
    }
    if (body.action === 'clear' && body.confirm === 'CLEAR') {
      await store('rpc/clear_hitdotclown_data', {});
      return json({ cleared: true });
    }
    throw new ApiError('Unknown or unconfirmed database action.');
  } catch (error) {
    return json({ error: error instanceof ApiError ? error.message : 'The database request could not be completed.' }, error instanceof ApiError ? error.status : 500);
  }
}
