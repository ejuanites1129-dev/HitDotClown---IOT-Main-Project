import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';

test('public leaderboard exposes one best result per player; email jobs are private, idempotent and leased', async () => {
  const db = new PGlite();
  try {
    await db.exec('create role anon; create role authenticated; create role service_role bypassrls;');
    await db.exec(await readFile(new URL('../supabase/schema.sql', import.meta.url), 'utf8'));
    const migration = await readFile(new URL('../supabase/public-leaderboard-and-email.sql', import.meta.url),'utf8');
    await db.exec(migration);
    await db.exec('set role service_role');
    const write = async (name,email,score,minute) => {
      const end=new Date(Date.UTC(2026,10,15,1,minute));
      return db.query('select * from public.record_hitdotclown_attempt($1,$2,$3,$4,$5,$6)',
        [randomUUID(),name,email,score,new Date(+end-60000),end]);
    };
    await write('Ace','ace@example.com',100,5);
    await write('Ace','ace@example.com',150,10);
    await write('Ace','ace@example.com',150,15);
    await write('Bea','bea@example.com',150,20);
    await write('C_%','c@example.com',50,25);
    await db.exec('reset role');
    await db.exec(migration); // Rerunning must preserve the five completed games.
    await db.exec('set role anon');
    const board=(await db.query('select * from public.hitdotclown_public_leaderboard()')).rows;
    assert.equal(board.length,3); assert.deepEqual(board.map(row=>row.username),['Ace','Bea','C_%']);
    assert.equal(Number(board[0].score),150); assert.equal(Number(board[0].total_players),3);
    assert.equal(new Date(board[0].played_at).getUTCMinutes(),10);
    assert.deepEqual(Object.keys(board[0]).sort(),['played_at','rank','score','total_players','username']);
    const bea=(await db.query('select * from public.hitdotclown_public_leaderboard($1,$2,$3)',[20,0,'BEA'])).rows;
    assert.equal(bea.length,1); assert.equal(Number(bea[0].rank),2);
    assert.equal((await db.query('select * from public.hitdotclown_public_leaderboard(20,0,$1)',['_%'])).rows[0].username,'C_%');
    for(const table of ['players','game_attempts','leaderboard_email_jobs'])await assert.rejects(db.query('select * from public.'+table),/permission denied/);
    await assert.rejects(db.query('select * from public.claim_hitdotclown_emails()'),/permission denied/);
    await db.exec('reset role; set role service_role');
    assert.equal((await db.query('select count(*)::int as n from public.leaderboard_email_jobs')).rows[0].n,0);
    const id=randomUUID(), started=new Date('2026-11-15T02:00:00Z');
    const invite=()=>db.query('select * from public.enqueue_hitdotclown_email($1,$2,$3,$4)',[id,'Ace','ACE@example.com',started]);
    await invite(); await invite();
    assert.equal((await db.query('select count(*)::int as n from public.leaderboard_email_jobs')).rows[0].n,1);
    const [job]=(await db.query('select * from public.claim_hitdotclown_emails()')).rows;
    assert.equal(job.email,'ace@example.com'); assert.equal(job.attempts,1);
    assert.equal((await db.query('select * from public.claim_hitdotclown_emails()')).rows.length,0);
    const finish=async(token,sent,error=null)=>(await db.query('select public.finish_hitdotclown_email($1,$2,$3,$4) as ok',[id,token,sent,error])).rows[0].ok;
    assert.equal(await finish(randomUUID(),true),false);
    assert.equal(await finish(job.lease_token,false,'Temporary SMTP error'),true);
    assert.equal((await db.query('select * from public.claim_hitdotclown_emails()')).rows.length,0);
    await db.query("update public.leaderboard_email_jobs set next_attempt_at=now()-interval '1 minute' where id=$1",[id]);
    const [retry]=(await db.query('select * from public.claim_hitdotclown_emails()')).rows;
    assert.equal(retry.attempts,2);
    await db.query("update public.leaderboard_email_jobs set lease_until=now()-interval '1 minute' where id=$1",[id]);
    const [reclaimed]=(await db.query('select * from public.claim_hitdotclown_emails()')).rows;
    assert.equal(reclaimed.attempts,3);
    assert.equal(await finish(retry.lease_token,true),false);
    assert.equal(await finish(reclaimed.lease_token,true),true);
    assert.equal((await db.query('select * from public.claim_hitdotclown_emails()')).rows.length,0);
    await db.query('select public.clear_hitdotclown_data()');
    assert.equal((await db.query('select count(*)::int as n from public.leaderboard_email_jobs')).rows[0].n,0);
  } finally { await db.close(); }
});
