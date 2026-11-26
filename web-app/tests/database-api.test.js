import test from 'node:test';
import assert from 'node:assert/strict';
import { handleGameRequest } from '../src/server/gameApi.js';

const env = { SUPABASE_URL: 'https://project.supabase.co', SUPABASE_SECRET_KEY: 'server-secret-test-only' };
const playerId = '00000000-0000-4000-8000-000000000001';
const attemptId = '00000000-0000-4000-8000-000000000002';
const post = (body, extra = {}) => new Request('http://localhost:3000/api/game', {
  method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000', ...extra }, body: JSON.stringify(body),
});
const get = (query) => new Request('http://localhost:3000/api/game?' + query);

test('database routes are local and same-origin; secrets stay in the upstream apikey header', async () => {
  const calls = [];
  const fetcher = async (url, options) => {
    calls.push({ url, options }); return Response.json({ id: playerId, username: 'Ace', email: 'ace@gmail.com' });
  };
  const response = await handleGameRequest(post({ action: 'identify', username: ' Ace ', email: ' ACE@Gmail.com ' }), env, fetcher);
  assert.equal(response.status, 200);
  assert.deepEqual(JSON.parse(calls[0].options.body), { p_username: 'Ace', p_email: 'ace@gmail.com' });
  assert.equal(calls[0].options.headers.apikey, env.SUPABASE_SECRET_KEY);
  assert.equal(calls[0].options.headers.Authorization, undefined); // New secret keys are not JWTs.
  assert.ok(!(await response.text()).includes(env.SUPABASE_SECRET_KEY));
  for (const request of [
    new Request('https://public.example/api/game'),
    post({ action: 'identify' }, { Origin: 'https://other.example' }),
    post({ action: 'identify' }, { 'Sec-Fetch-Site': 'cross-site' }),
  ]) assert.equal((await handleGameRequest(request, env, fetcher)).status, 403);
  assert.equal(calls.length, 1);
});

test('attempt validation prevents invalid input and preserves stable IDs and exact timestamps for retries', async () => {
  const calls = [];
  const fetcher = async (url, options) => { calls.push(JSON.parse(options.body)); return Response.json({ id: attemptId }); };
  const body = { action: 'complete', id: attemptId, username: 'Ace', email: 'ace@gmail.com',
    score: 150, startedAt: '2026-11-12T02:00:00.000Z', endedAt: '2026-11-12T02:05:00.000Z' };
  for (let i = 0; i < 2; i++) assert.equal((await handleGameRequest(post(body), env, fetcher)).status, 200);
  assert.deepEqual(calls[0], calls[1]); assert.equal(calls[0].p_id, attemptId);
  for (const patch of [{ score: -1 }, { score: 1.2 }, { id: 'bad' }, { email: '' },
    { endedAt: 'bad' }, { endedAt: '2026-11-11T00:00:00Z' }]) {
    assert.equal((await handleGameRequest(post({ ...body, ...patch }), env, fetcher)).status, 400);
  }
  assert.equal(calls.length, 2);
});

test('composite RPC records work with object and single-row array responses', async () => {
  for (const payload of [{ id: playerId, username: 'Ace' }, [{ id: playerId, username: 'Ace' }]]) {
    const response = await handleGameRequest(post({ action: 'identify', username: 'Ace', email: 'ace@gmail.com' }),
      env, async () => Response.json(payload));
    assert.equal((await response.json()).player.id, playerId);
  }
});

test('public leaderboard excludes email at the query and response; operator view includes it', async () => {
  const queries = [];
  const fetcher = async (url) => {
    queries.push(new URL(url).searchParams.get('select'));
    return Response.json([{ id: attemptId, score: 150, ended_at: '2026-11-12T00:00:00Z', players: { username: 'Ace', email: 'ace@gmail.com' } }]);
  };
  const publicResult = await (await handleGameRequest(get('action=leaderboard'), env, fetcher)).json();
  assert.equal(publicResult.entries[0].email, undefined);
  assert.equal(queries[0].includes('email'), false);
  const contacts = await (await handleGameRequest(get('action=contacts'), env, fetcher)).json();
  assert.equal(contacts.entries[0].email, 'ace@gmail.com'); assert.equal(queries[1].includes('email'), true);
});

test('search parameters are literal RPC values and history uses deterministic pagination', async () => {
  const requests = [];
  const player = { id: playerId, username: 'Ace', email: 'ace@gmail.com' };
  const rows = Array.from({ length: 101 }, (_, index) => ({ id: attemptId, score: index, ended_at: '2026-11-12T00:00:00Z' }));
  const fetcher = async (url, options) => {
    requests.push({ url: new URL(url), options });
    return Response.json(String(url).includes('/rpc/') ? [player] : String(url).includes('/players?') ? [player] : rows);
  };
  const term = 'ace%,or(email.eq.hello)';
  const search = await (await handleGameRequest(get('action=search&q=' + encodeURIComponent(term)), env, fetcher)).json();
  assert.equal(search.players[0].id, playerId);
  assert.equal(JSON.parse(requests[0].options.body).p_query, term);
  const history = await (await handleGameRequest(get('action=history&id=' + playerId), env, fetcher)).json();
  assert.equal(history.attempts.length, 100);
  assert.equal(history.cursor.beforeId, attemptId);
  assert.equal(requests.at(-1).url.searchParams.get('order'), 'ended_at.desc,id.desc');
  await handleGameRequest(get('action=history&id=' + playerId + '&' + new URLSearchParams(history.cursor)), env, fetcher);
  assert.match(requests.at(-1).url.searchParams.get('or'), /id.lt./);
});

test('database setup and upstream failures are actionable and never echo credentials; clearing requires explicit confirmation', async () => {
  let calls = 0;
  const missing = async () => { calls++; return Response.json({ code: 'PGRST205', message: env.SUPABASE_SECRET_KEY }, { status: 404 }); };
  const result = await handleGameRequest(get('action=status'), env, missing);
  assert.equal(result.status, 503);
  const message = await result.text(); assert.match(message, /schema.sql/); assert.equal(message.includes(env.SUPABASE_SECRET_KEY), false);
  assert.equal((await handleGameRequest(post({ action: 'clear', confirm: 'no' }), env, missing)).status, 400);
  assert.equal(calls, 1);
  const clear = await handleGameRequest(post({ action: 'clear', confirm: 'CLEAR' }), env, async () => new Response(null, { status: 204 }));
  assert.equal(clear.status, 200);
});

test('Supabase safeupdate rejection identifies the clear-function migration without exposing upstream details', async () => {
  const result = await handleGameRequest(post({ action:'clear', confirm:'CLEAR' }), env,
    async () => Response.json({ code:'21000', message:'DELETE requires a WHERE clause', details:env.SUPABASE_SECRET_KEY }, { status:400 }));
  assert.equal(result.status,503);
  const body=await result.text();
  assert.match(body,/fix-clear-leaderboard\.sql/);
  assert.match(body,/No records were deleted/);
  assert.ok(!body.includes(env.SUPABASE_SECRET_KEY));
});
