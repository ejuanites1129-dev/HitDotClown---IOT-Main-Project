import test from 'node:test';
import assert from 'node:assert/strict';
import { mixkitEffectUrls } from '../scripts/mixkit-audio.mjs';

const modernCard = (title, id, extra = '') => `<article class="sound-card">
  <div data-preview="https://assets.mixkit.co/active_storage/sfx/${id}/${id}-preview.mp3">
    <source src="https://assets.mixkit.co/active_storage/sfx/${id}/${id}-preview.mp3">
  </div>
  <div><h2 class="title">${title}</h2><button>Download Free SFX</button>${extra}</div>
</article>`;

test('downloader associates numeric Mixkit assets with the selected title, including URLs before the heading', () => {
  const sounds = [
    ['Sport start bleeps', 1001], ['Arcade score interface', 1002],
    ['Clock countdown bleeps', 1003], ['Game show wrong answer buzz', 1004],
    ['Arcade retro game over', 1005],
  ];
  const html = '<html><body><main>' + sounds.map(([title, id]) => modernCard(title, id)).join('') + '</main></body></html>';
  for (const [title, id] of sounds) assert.deepEqual(mixkitEffectUrls(html, title), [
    `https://assets.mixkit.co/active_storage/sfx/${id}/${id}.wav`,
  ]);
});

test('downloader prefers an actual WAV download URL exposed by the selected card', () => {
  const url = 'https://assets.mixkit.co/active_storage/sfx/42/special-download.wav';
  const html = modernCard('Selected effect', 42, `<a href="${url}">Download</a>`);
  assert.deepEqual(mixkitEffectUrls(html, 'Selected effect'), [url]);
});

test('downloader keeps support for legacy slug URLs and escaped links', () => {
  const preview = 'https://assets.mixkit.co/sfx/preview/mixkit-sport-start-bleeps-123.mp3';
  const html = JSON.stringify({ preview }).replaceAll('/', '\\/');
  assert.deepEqual(mixkitEffectUrls(html, 'Sport start bleeps'), [
    'https://assets.mixkit.co/sfx/download/mixkit-sport-start-bleeps-123.wav',
    'https://assets.mixkit.co/sfx/preview/mixkit-sport-start-bleeps-123.wav',
  ]);
});

test('downloader does not substitute a neighboring or ambiguous sound when a selected card has no URL', () => {
  assert.deepEqual(mixkitEffectUrls(modernCard('Different effect', 1), 'Missing effect'), []);
  const html = '<main>' + modernCard('Other one', 1)
    + '<article><h2>Selected effect</h2></article>' + modernCard('Other two', 2) + '</main>';
  assert.deepEqual(mixkitEffectUrls(html, 'Selected effect'), []);
  assert.deepEqual(mixkitEffectUrls('<main><article><h2>Selected effect</h2></article>'
    + modernCard('Only neighbor', 3) + '</main>', 'Selected effect'), []);
});

test('downloader handles nested title markup, character references and script text', () => {
  const html = '<script>const example = "<div>";</script>'
    + modernCard('Clock <span>countdown</span> &#98;leeps', 99);
  assert.deepEqual(mixkitEffectUrls(html, 'Clock countdown bleeps'), [
    'https://assets.mixkit.co/active_storage/sfx/99/99.wav',
  ]);
});
