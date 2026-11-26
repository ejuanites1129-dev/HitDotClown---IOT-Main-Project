import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';

test('clear-function repair preserves existing data, stays private and clears dependent records atomically', async () => {
  const db=new PGlite();
  try{
    await db.exec('create role anon; create role authenticated; create role service_role bypassrls; grant usage on schema public to service_role;');
    await db.exec(await readFile(new URL('../supabase/schema.sql',import.meta.url),'utf8'));
    await db.exec(await readFile(new URL('../supabase/public-leaderboard-and-email.sql',import.meta.url),'utf8'));
    const attemptId=randomUUID(), start='2026-11-16T01:00:00Z', end='2026-11-16T01:05:00Z';
    await db.query('select public.record_hitdotclown_attempt($1,$2,$3,$4,$5,$6)',[attemptId,'Repair QA','repair@example.org',150,start,end]);
    await db.query('select public.enqueue_hitdotclown_email($1,$2,$3,$4)',[attemptId,'Repair QA','repair@example.org',start]);
    const counts=async()=>{
      const {rows:[row]}=await db.query('select (select count(*)::int from public.players) as players, (select count(*)::int from public.game_attempts) as attempts, (select count(*)::int from public.leaderboard_email_jobs) as jobs');
      return row;
    };
    // Start from the originally installed function to exercise an actual upgrade.
    await db.exec("create or replace function public.clear_hitdotclown_data() returns void language plpgsql security invoker set search_path='' as $$ begin delete from public.game_attempts; delete from public.players; end; $$;");
    const repair=await readFile(new URL('../supabase/fix-clear-leaderboard.sql',import.meta.url),'utf8');
    await db.exec(repair);await db.exec(repair);
    assert.deepEqual(await counts(),{players:1,attempts:1,jobs:1});
    for(const role of ['anon','authenticated']){
      await db.exec('set role '+role);
      await assert.rejects(db.query('select public.clear_hitdotclown_data()'),/permission denied/);
      await db.exec('reset role');
    }
    // Prove a failure on the second table also restores the first table's rows.
    await db.exec("create function public.reject_test_delete() returns trigger language plpgsql as $$ begin raise exception 'Deliberate clear rejection'; end; $$; create trigger reject_test_delete before delete on public.players for each statement execute function public.reject_test_delete();");
    await db.exec('set role service_role');
    await assert.rejects(db.query('select public.clear_hitdotclown_data()'),/Deliberate clear rejection/);
    assert.deepEqual(await counts(),{players:1,attempts:1,jobs:1});
    await db.exec('reset role; drop trigger reject_test_delete on public.players; drop function public.reject_test_delete(); set role service_role;');
    await db.query('select public.clear_hitdotclown_data()');
    assert.deepEqual(await counts(),{players:0,attempts:0,jobs:0});
    assert.deepEqual((await db.query('select * from public.hitdotclown_public_leaderboard()')).rows,[]);
  }finally{await db.close();}
});
