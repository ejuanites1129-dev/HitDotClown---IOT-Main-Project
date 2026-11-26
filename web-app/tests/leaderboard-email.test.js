import test from 'node:test';
import assert from 'node:assert/strict';
import nodemailer from 'nodemailer';
import { leaderboardEmailConfig } from '../src/server/emailConfig.js';
import { handleGameRequest } from '../src/server/gameApi.js';
import { deliverBatch, deliveryError, leaderboardMessage, smtpOptions } from '../scripts/email-worker.mjs';
import { GameHistoryClient, PENDING_ATTEMPTS_KEY, PENDING_INVITATIONS_KEY } from '../src/systems/gameHistoryClient.js';
import { normalizeEmail } from '../src/systems/leaderboard.js';
import { build } from '../../../../public-leaderboard/scripts/build.mjs';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const env = { SUPABASE_URL:'https://project.supabase.co', SUPABASE_SECRET_KEY:'server-only-test',
  PUBLIC_LEADERBOARD_URL:'https://hitdotclown.example.org/', SMTP_USER:'project@gmail.com', SMTP_PASS:'abcd efgh ijkl mnop' };
const id = '00000000-0000-4000-8000-000000000002';
const job = { id, username:'Ace <img src=x onerror=alert(1)>', email:'ace@example.org', lease_token:'lease', attempts:1 };
const post = body => new Request('http://localhost:3000/api/game', { method:'POST', headers:{'Content-Type':'application/json'},body:JSON.stringify(body) });
const start = { id, username:'Ace', email:'ace@example.org', startedAt:'2026-11-15T02:00:00.000Z' };
function memoryStorage() {
  const values = new Map();
  return { getItem:key=>values.get(key)||null,setItem:(key,value)=>values.set(key,value),removeItem:key=>values.delete(key) };
}

test('Gmail configuration requires the public HTTPS URL, one sender, App Password and TLS', () => {
  const config = leaderboardEmailConfig(env);
  assert.equal(config.pass,'abcdefghijklmnop'); assert.equal(config.port,465);
  assert.equal(smtpOptions(config).secure,true);
  assert.equal(smtpOptions({...config,port:587,secure:false}).requireTLS,true);
  for(const change of [{SMTP_PASS:''},{SMTP_PASS:'short'},{SMTP_PORT:'25'},
    {PUBLIC_LEADERBOARD_URL:'http://site.example.org'},{PUBLIC_LEADERBOARD_URL:'https://localhost/'},
    {PUBLIC_LEADERBOARD_URL:'https://user:pass@site.example.org'}, {SMTP_USER:'project@gmail.com,other'}]) {
    assert.equal(leaderboardEmailConfig({...env,...change}),null);
  }
  assert.equal(normalizeEmail(' Ace@Example.org '),'ace@example.org');
  for(const value of ['ace@example.org,person','Ace <ace@example.org>','a@example.org\r\nBcc:x@y.com'])assert.equal(normalizeEmail(value),'');
});

test('email is a private single-recipient link, escapes the username and has a stable Message-ID', async () => {
  const config=leaderboardEmailConfig(env), message=leaderboardMessage(job,config);
  assert.deepEqual(message.to,{address:job.email});
  assert.ok(message.html.includes('&lt;img')); assert.ok(!message.html.includes('<img'));
  assert.ok(message.html.includes('href="https://hitdotclown.example.org/"'));
  assert.ok(!message.html.includes(job.email)); assert.ok(!message.text.includes(job.email));
  assert.equal(message.messageId,leaderboardMessage(job,config).messageId);
  assert.equal(message.bcc,undefined); assert.equal(message.cc,undefined);
  assert.throws(()=>leaderboardMessage({...job,email:'ace@example.org,other'},config),/Invalid recipient/);
  // Stream transport builds the real MIME without opening a network connection.
  const result=await nodemailer.createTransport({streamTransport:true,buffer:true}).sendMail(message);
  assert.deepEqual(result.envelope.to,[job.email]);
  const mime=result.message.toString();
  assert.ok(!mime.includes(env.SMTP_PASS)); assert.ok(!mime.includes(env.SUPABASE_SECRET_KEY));
});

test('local invite validates data, queues one stable ID, and exposes no SMTP settings or private job fields', async () => {
  const calls=[];
  const fetcher=async(url,options)=>{
    calls.push({url:String(url),body:options.body&&JSON.parse(options.body)});
    return Response.json(String(url).includes('enqueue_')?{...job,status:'pending',player_id:'private-player'}:[]);
  };
  const status=await(await handleGameRequest(new Request('http://localhost:3000/api/game?action=status'),env,fetcher)).json();
  assert.deepEqual(status,{connected:true,emailEnabled:true,publicLeaderboardUrl:env.PUBLIC_LEADERBOARD_URL});
  const response=await handleGameRequest(post({action:'invite',...start}),env,fetcher);
  assert.deepEqual(await response.json(),{status:'pending',queued:true});
  assert.equal(calls.at(-1).body.p_id,id); assert.equal(calls.at(-1).body.p_started_at,start.startedAt);
  assert.equal((await handleGameRequest(post({action:'invite',...start,id:'bad'}),env,fetcher)).status,400);
  assert.equal((await handleGameRequest(post({action:'invite',...start,email:'a@example.org,other'}),env,fetcher)).status,400);
  const disabled=await handleGameRequest(post({action:'invite',...start}),{...env,SMTP_PASS:''},()=>{throw new Error('Must not queue');});
  assert.deepEqual(await disabled.json(),{status:'disabled'});
  const missing=await handleGameRequest(post({action:'invite',...start}),env,async()=>Response.json({code:'PGRST202'},{status:404}));
  assert.match((await missing.json()).error,/public-leaderboard-and-email.sql/);
  const publicRequest=await handleGameRequest(new Request('https://site.example.org/api/game'),env,fetcher);
  assert.equal(publicRequest.status,403);
});

test('worker acknowledges only after SMTP acceptance, sanitizes failures and never logs addresses', async () => {
  for(const accepted of [true,false]){
    const writes=[], logs=[];
    const store=async(name,values)=>{if(name.includes('claim_'))return [job];writes.push(values);return true;};
    const transport={sendMail:async()=>{if(!accepted)throw {code:'EAUTH',message:env.SMTP_PASS};return {accepted:[job.email]};}};
    assert.equal(await deliverBatch({store,transport,config:leaderboardEmailConfig(env),log:v=>logs.push(v)}),1);
    assert.equal(writes[0].p_sent,accepted); assert.equal(writes[0].p_lease_token,job.lease_token);
    assert.equal(JSON.stringify([writes,logs]).includes(env.SMTP_PASS),false);
    assert.equal(logs.join('').includes(job.email),false);
    if(!accepted)assert.match(writes[0].p_error,/App Password/);
  }
  assert.ok(!deliveryError({message:'secret'}).includes('secret'));
  await assert.rejects(deliverBatch({
    store:async(name)=>{if(name.includes('claim_'))return[job];throw new Error('Acknowledgement unavailable');},
    transport:{sendMail:async()=>({accepted:[job.email]})},config:leaderboardEmailConfig(env),
  }),/Acknowledgement unavailable/);
});

test('offline invitations survive reload, reuse the game ID and never block completed game saves', async () => {
  const storage=memoryStorage(), calls=[]; let online=false;
  const request=async(action,body)=>{
    if(action==='invite'){calls.push(body);if(!online)throw new Error('Offline');return{status:'pending'};}
    return {};
  };
  const first=new GameHistoryClient({storage,request});
  const session={...start,name:start.username};
  assert.equal(await first.invite(session),false);
  assert.equal(first.invitations.length,1);assert.ok(storage.getItem(PENDING_INVITATIONS_KEY));
  await first.enqueue({...session,score:150,endedAt:'2026-11-15T02:05:00Z'});
  assert.equal(first.queue.length,0);assert.equal(storage.getItem(PENDING_ATTEMPTS_KEY),null);
  const reloaded=new GameHistoryClient({storage,request});online=true;
  await Promise.all([reloaded.flushInvitations(),reloaded.flushInvitations()]);
  assert.deepEqual(calls[0],calls[1]);assert.equal(calls.length,2);
  assert.equal(storage.getItem(PENDING_INVITATIONS_KEY),null);
});

test('Vercel build copies only public files and refuses secret keys and unexpected output files', async () => {
  const output=await mkdtemp(path.join(tmpdir(),'hitdotclown-public-'));
  try{
    const publicEnv={PUBLIC_SUPABASE_URL:env.SUPABASE_URL,PUBLIC_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_test_only'};
    await build({...env,...publicEnv},output);
    assert.deepEqual((await readdir(output)).sort(),['app.js','config.js','favicon.svg','index.html','styles.css']);
    const files=await Promise.all((await readdir(output)).map(name=>readFile(path.join(output,name),'utf8')));
    for(const secret of [env.SUPABASE_SECRET_KEY,env.SMTP_PASS,env.SMTP_USER]) assert.equal(files.join('').includes(secret),false);
    await assert.rejects(build({...publicEnv,PUBLIC_SUPABASE_PUBLISHABLE_KEY:'sb_secret_never_here'},output),/Never use a secret/);
    await writeFile(path.join(output,'private.json'),'private');
    await assert.rejects(build(publicEnv,output),/Unexpected files/);
  }finally{await rm(output,{recursive:true,force:true});}
});
