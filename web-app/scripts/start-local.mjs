import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadLocalConfig, projectRoot } from './local-config.mjs';
import { leaderboardEmailConfig } from '../src/server/emailConfig.js';
const env = loadLocalConfig();
const children = [];
let stopping = false;
function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill('SIGTERM');
  process.exitCode = code;
}
function start(script, args = [], essential = true) {
  const child = spawn(process.execPath, [fileURLToPath(new URL(script, import.meta.url)), ...args], {
    cwd: projectRoot, stdio: 'inherit', env: process.env,
  });
  children.push(child);
  child.on('error', () => {
    console.error(essential ? 'Could not start the local game service.' : 'Could not start the email worker. The game remains available.');
    if (essential) stop(1);
  });
  child.on('exit', (code) => {
    if (stopping) return;
    if (essential) stop(code || 0);
    else console.error('The email worker stopped. The game remains available. Check the configuration, then run npm run email:worker in another terminal.');
  });
}
process.on('SIGINT', () => stop());
process.on('SIGTERM', () => stop());
if (leaderboardEmailConfig(env)) start('./email-worker.mjs', [], false);
else console.log('Leaderboard emails are disabled until the Gmail sender and public URL are configured in .dev.vars.');
start('../node_modules/vinext/dist/cli.js', ['dev', ...process.argv.slice(2)]);
