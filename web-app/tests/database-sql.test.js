import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';

test('the complete SQL runs on PostgreSQL: one email/player, five attempts, idempotent retries, constraints and private access', async () => {
  const db = new PGlite();
  try {
    await db.exec('create role anon; create role authenticated; create role service_role bypassrls;');
    const sql = await readFile(new URL('../supabase/schema.sql', import.meta.url), 'utf8');
    await db.exec(sql);
    await db.exec(sql); // Applying the setup twice must preserve existing schema/data.
    await db.exec('set role service_role');
    const identify = async (name, email) => (await db.query('select * from public.identify_hitdotclown_player($1,$2)', [name, email])).rows[0];
    const first = await identify('Ace', ' ACE@Gmail.com ');
    assert.equal(first.email, 'ace@gmail.com');
    assert.equal((await identify('Ace', 'ace@gmail.com')).id, first.id);
    const attempts = [];
    for (let i = 0; i < 5; i++) {
      const values = [randomUUID(), 'Ace', 'ace@gmail.com', 150 + i * 10,
        new Date(Date.UTC(2026, 10, 12, 2, i * 10)), new Date(Date.UTC(2026, 10, 12, 2, i * 10 + 5))];
      attempts.push(values);
      const write = () => db.query('select * from public.record_hitdotclown_attempt($1,$2,$3,$4,$5,$6)', values);
      const saved = (await write()).rows[0];
      assert.equal(saved.player_id, first.id);
      assert.equal((await write()).rows[0].id, saved.id);
    }
    assert.equal((await db.query('select count(*)::int as n from public.players')).rows[0].n, 1);
    assert.equal((await db.query('select count(*)::int as n from public.game_attempts')).rows[0].n, 5);
    const search = await db.query('select * from public.search_hitdotclown_players($1)', ['ACE@']);
    assert.equal(search.rows[0].id, first.id);
    assert.equal((await db.query('select * from public.search_hitdotclown_players($1)', ['%,or(email.eq.x)'])).rows.length, 0);
    const history = await db.query('select * from public.game_attempts where player_id=$1 order by ended_at desc, id desc', [first.id]);
    assert.equal(Number(history.rows[0].score), 190);
    await assert.rejects(db.query('select * from public.record_hitdotclown_attempt($1,$2,$3,$4,$5,$6)', [
      ...attempts[0].slice(0, 3), 999, ...attempts[0].slice(4),
    ]), /Attempt ID already belongs/);
    assert.equal((await db.query('select count(*)::int as n from public.game_attempts')).rows[0].n, 5);
    await assert.rejects(db.query('select * from public.record_hitdotclown_attempt($1,$2,$3,$4,$5,$6)',
      [randomUUID(), 'Bad', 'bad@example.com', -5, new Date(), new Date()]), /check constraint/);
    assert.equal((await db.query("select count(*)::int as n from public.players where email='bad@example.com'")).rows[0].n, 0);
    await db.exec('reset role; set role anon');
    await assert.rejects(db.query('select * from public.players'), /permission denied/);
    await assert.rejects(db.query('select * from public.game_attempts'), /permission denied/);
    await assert.rejects(db.query('select * from public.identify_hitdotclown_player($1,$2)', ['X', 'x@example.com']), /permission denied/);
    await assert.rejects(db.query('select public.clear_hitdotclown_data()'), /permission denied/);
    await db.exec('reset role; set role service_role');
    await db.query('select public.clear_hitdotclown_data()');
    assert.equal((await db.query('select count(*)::int as n from public.players')).rows[0].n, 0);
    assert.equal((await db.query('select count(*)::int as n from public.game_attempts')).rows[0].n, 0);
  } finally { await db.close(); }
});
