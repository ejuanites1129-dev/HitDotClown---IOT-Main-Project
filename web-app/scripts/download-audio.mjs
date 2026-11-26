import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { mixkitEffectUrls } from './mixkit-audio.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const destination = resolve(root, 'public/assets/audio');
const manifest = JSON.parse(await readFile(new URL('./audio-manifest.json', import.meta.url), 'utf8'));
const all = [...manifest.music, ...manifest.effects, ...(manifest.localEffects || [])];
const checkOnly = process.argv.includes('--check');
const headers = { 'User-Agent': 'Mozilla/5.0 (compatible; CarnivalProjectAudioSetup/1.0)' };
const cache = new Map();
async function fetchBytes(url) {
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error('HTTP ' + response.status + ' from ' + new URL(url).hostname);
  const data = Buffer.from(await response.arrayBuffer());
  if (data.length > 20 * 1024 * 1024) throw new Error('Unexpectedly large download.');
  return data;
}
function fetchText(url) {
  if (!cache.has(url)) cache.set(url, fetchBytes(url).then((bytes) => bytes.toString('utf8')));
  return cache.get(url);
}
function validAudio(bytes, file) {
  if (file.endsWith('.wav')) return bytes.length > 44 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WAVE';
  return bytes.length > 128 && (bytes.toString('ascii', 0, 3) === 'ID3' || bytes[0] === 255 && (bytes[1] & 224) === 224);
}
function collectTracks(value, records = []) {
  if (!value || typeof value !== 'object') return records;
  if (typeof value.title === 'string' && typeof value.filename === 'string') records.push(value);
  else for (const child of Object.values(value)) collectTracks(child, records);
  return records;
}
async function musicUrl(item) {
  // Publisher documents this catalog and filename directory on /agent-section/.
  const catalog = collectTracks(JSON.parse(await fetchText('https://incompetech.com/music/royalty-free/pieces.json')));
  const track = catalog.find((entry) => entry.isrc === item.isrc)
    || catalog.find((entry) => entry.title.toLowerCase() === item.title.toLowerCase());
  if (!track) throw new Error('Track not found in the official catalog: ' + item.title);
  let filename = track.filename.split('/').at(-1);
  if (!filename.toLowerCase().endsWith('.mp3')) filename += '.mp3';
  return 'https://incompetech.com/music/royalty-free/mp3-royaltyfree/' + encodeURIComponent(filename);
}
async function effectUrl(item) {
  const candidates = mixkitEffectUrls(await fetchText(item.page), item.title);
  if (candidates.length) return candidates;
  throw new Error('No official audio URL found for "' + item.title + '". Download it from ' + item.page + ' and save it as ' + item.file);
}
await mkdir(destination, { recursive: true });
let failed = 0;
const installed = [];
for (const item of all) {
  const path = resolve(destination, item.file);
  try {
    const existing = await readFile(path).catch(() => null);
    let bytes = existing;
    let url = null;
    if (!bytes || !validAudio(bytes, item.file)) {
      if (item.prepared) throw new Error('Prepared effect missing. Restore the shipped file or rebuild it with scripts/prepare-transition-audio.py.');
      if (checkOnly) throw new Error('missing or invalid audio file');
      console.log('Downloading ' + item.title + '...');
      const urls = manifest.music.includes(item) ? [await musicUrl(item)] : await effectUrl(item);
      let lastError;
      bytes = null;
      for (const candidate of urls) {
        try {
          const downloaded = await fetchBytes(candidate);
          if (!validAudio(downloaded, item.file)) throw new Error('Download did not contain valid audio; existing files were kept.');
          bytes = downloaded;
          url = candidate;
          break;
        } catch (error) { lastError = error; }
      }
      if (!bytes) throw lastError;
      await writeFile(path + '.partial', bytes);
      await rename(path + '.partial', path);
    }
    installed.push({ file: item.file, title: item.title, page: item.page, url, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
    console.log('OK  ' + item.file + ' (' + bytes.length + ' bytes)');
  } catch (error) {
    failed++;
    console.error('MISSING  ' + item.file + ': ' + (error.cause?.code || error.message));
  }
}
if (!checkOnly) {
  await writeFile(resolve(destination, 'download-status.json'), JSON.stringify({ checkedAt: new Date().toISOString(), installed, missing: all.filter((item) => !installed.some((entry) => entry.file === item.file)).map((item) => item.file) }, null, 2) + '\n');
}
console.log(installed.length + '/' + all.length + ' audio files ready.');
if (failed) {
  console.error(checkOnly
    ? 'Run npm.cmd run audio:download to install the missing files.'
    : 'Some downloads failed; see the errors above. Rerun npm.cmd run audio:download after resolving them. Existing valid files are kept.');
  process.exitCode = 1;
}
