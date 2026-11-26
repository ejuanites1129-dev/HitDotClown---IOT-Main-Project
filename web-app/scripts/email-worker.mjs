import nodemailer from 'nodemailer';
import { pathToFileURL } from 'node:url';
import { loadLocalConfig } from './local-config.mjs';
import { leaderboardEmailConfig } from '../src/server/emailConfig.js';
import { createSupabaseStore } from '../src/server/gameApi.js';
import { normalizeEmail } from '../src/systems/leaderboard.js';

const escape = (value) => String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
export function smtpOptions(config) {
  return { host: config.host, port: config.port, secure: config.secure, requireTLS: !config.secure,
    auth: { user: config.user, pass: config.pass }, tls: { minVersion: 'TLSv1.2' },
    connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 20000,
    disableFileAccess: true, disableUrlAccess: true };
}
export function leaderboardMessage(job, config) {
  if (!normalizeEmail(job.email)) throw Object.assign(new Error('Invalid recipient'), { code: 'EENVELOPE' });
  const name = escape(job.username), url = escape(config.url);
  return {
    from: { name: config.senderName, address: config.user }, to: { address: job.email },
    subject: 'Your Hit Dot Clown leaderboard link',
    messageId: '<hitdotclown-' + job.id + '@' + config.user.split('@')[1] + '>',
    text: 'Hi ' + job.username + ',\n\nYour Hit Dot Clown game has started!\nFollow the public leaderboard: ' + config.url
      + '\n\nIt shows each player’s best score and the date played. Your result appears after your game finishes. Your email stays private.'
      + '\n\nYou received this because you entered this email when starting Hit Dot Clown.',
    html: '<!doctype html><html><body style="margin:0;background:#fff5e5;color:#3b251c;font-family:Arial,sans-serif">'
      + '<div style="max-width:560px;margin:32px auto;padding:32px;border:1px solid #d9bc8a;border-top:6px solid #9b2d24;background:#fffaf0">'
      + '<p style="color:#9b2d24;font-weight:bold;letter-spacing:2px">HIT DOT CLOWN</p><h1 style="font:30px Georgia,serif">Every hit counts.</h1>'
      + '<p>Hi ' + name + ', your game has started!</p><p>Follow the latest standings, see other players’ best scores, and check the date played. Your result appears after your game finishes.</p>'
      + '<p style="margin:30px 0"><a href="' + url + '" style="display:inline-block;background:#9b2d24;color:#fff6df;text-decoration:none;padding:14px 22px;border-radius:5px">View the leaderboard</a></p>'
      + '<p style="font-size:13px;color:#725b49">Your email stays private. You received this link because you entered this email when starting Hit Dot Clown.</p></div></body></html>',
  };
}
export function deliveryError(error) {
  if (error?.code === 'EAUTH') return 'SMTP authentication failed. Check the Gmail App Password.';
  if (['ECONNECTION','ETIMEDOUT','ESOCKET','EDNS'].includes(error?.code)) return 'SMTP connection failed. Check internet access and SMTP settings.';
  if (error?.code === 'EENVELOPE') return 'SMTP rejected the recipient address.';
  return 'SMTP delivery failed. Check the sender account and sending limits.';
}
export async function deliverBatch({ store, transport, config, log = () => {} }) {
  const jobs = await store('rpc/claim_hitdotclown_emails', { p_limit: 5 });
  for (const job of jobs) {
    let sent = false, error = null;
    try {
      const result = await transport.sendMail(leaderboardMessage(job, config));
      if (!Array.isArray(result.accepted) || result.accepted.length === 0) throw Object.assign(new Error('Recipient rejected'), { code: 'EENVELOPE' });
      sent = true;
    } catch (fault) { error = deliveryError(fault); }
    // If acknowledgement fails after SMTP acceptance, retain the lease. A later
    // retry uses the same Message-ID, but SMTP cannot promise exactly-once delivery.
    await store('rpc/finish_hitdotclown_email', { p_id: job.id, p_lease_token: job.lease_token, p_sent: sent, p_error: error });
    log(sent ? 'Leaderboard email accepted by Gmail. Job ' + job.id : error + ' Job ' + job.id);
  }
  return jobs.length;
}
async function main() {
  const env = loadLocalConfig(), config = leaderboardEmailConfig(env);
  if (!config) throw new Error('Email is not configured. Set PUBLIC_LEADERBOARD_URL, SMTP_USER and SMTP_PASS in .dev.vars.');
  const transport = nodemailer.createTransport(smtpOptions(config));
  if (process.argv.includes('--verify')) {
    await transport.verify();
    transport.close();
    console.log('SMTP connection and authentication verified. No email was sent.');
    return;
  }
  const store = createSupabaseStore(env);
  console.log('Leaderboard email worker started. Checking the private queue every 5 seconds.');
  let stopped = false;
  process.on('SIGINT', () => { stopped = true; });
  process.on('SIGTERM', () => { stopped = true; });
  while (!stopped) {
    try { await deliverBatch({ store, transport, config, log: console.log }); }
    catch (fault) { console.error(fault?.status ? fault.message : 'Email worker could not reach Supabase. It will retry.'); }
    if (!stopped) await new Promise((resolve) => setTimeout(resolve, 5000));
  }
  transport.close();
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => { console.error(error?.code ? deliveryError(error) : error.message); process.exitCode = 1; });
}
