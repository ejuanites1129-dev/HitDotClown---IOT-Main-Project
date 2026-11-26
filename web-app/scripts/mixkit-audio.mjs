// Match the selected card by its title before reading its audio URLs. Current
// Mixkit CDN paths use numeric IDs, so the title is not present in the filename.
function textContent(value) {
  return value.replace(/<[^>]*>/g, ' ').replace(/&#(?:x([0-9a-f]+)|(\d+));/gi,
    (_, hex, decimal) => String.fromCodePoint(parseInt(hex || decimal, hex ? 16 : 10)))
    .replace(/&amp;/g, '&').replace(/&(?:nbsp|quot|apos);/g, ' ')
    .replace(/\s+/g, ' ').trim().toLowerCase();
}

function urlsIn(html) {
  return [...new Set([...html.matchAll(/https:\/\/assets\.mixkit\.co\/(?:active_storage\/sfx|sfx\/(?:preview|download))\/[^\s"'<>\\]+\.(?:wav|mp3)(?:\?[^\s"'<>\\]*)?/gi)]
    .map((match) => match[0]))];
}

function identity(url) {
  const path = new URL(url).pathname;
  return path.match(/\/active_storage\/sfx\/(\d+)\//)?.[1]
    || path.match(/-(\d+)\.(?:wav|mp3)$/i)?.[1]
    || path;
}

function wavUrls(urls) {
  const exact = urls.filter((url) => new URL(url).pathname.endsWith('.wav'));
  if (exact.length) return exact;
  return [...new Set(urls.flatMap((url) => {
    const parsed = new URL(url);
    const id = parsed.pathname.match(/\/active_storage\/sfx\/(\d+)\//)?.[1];
    if (id) return ['https://assets.mixkit.co/active_storage/sfx/' + id + '/' + id + '.wav'];
    const filename = parsed.pathname.split('/').at(-1).replace(/\.mp3$/i, '.wav');
    return ['https://assets.mixkit.co/sfx/download/' + filename,
      'https://assets.mixkit.co/sfx/preview/' + filename];
  }))];
}

export function mixkitEffectUrls(pageHtml, title) {
  const html = pageHtml.replaceAll('\\/', '/').replaceAll('&amp;', '&');
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const legacy = urlsIn(html).filter((url) => new URL(url).pathname.split('/').at(-1).startsWith('mixkit-' + slug + '-'));
  if (legacy.length) return wavUrls(legacy);

  const heading = [...html.matchAll(/<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]\s*>/gi)]
    .find((match) => textContent(match[1]) === textContent(title));
  if (!heading) return [];

  // Locate the smallest enclosing element containing the title and one sound.
  // This works with nested card/player layouts and URLs before the heading.
  const stack = [];
  const containers = [];
  const voidTags = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
  const markup = html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,
    (match) => ' '.repeat(match.length));
  for (const tag of markup.matchAll(/<(\/?)([a-z][\w:-]*)\b[^>]*>/gi)) {
    const name = tag[2].toLowerCase();
    if (!tag[1]) {
      if (!voidTags.has(name) && !/\/\s*>$/.test(tag[0])) stack.push({ name, start: tag.index });
      continue;
    }
    const index = stack.findLastIndex((entry) => entry.name === name);
    if (index < 0) continue;
    const [opening] = stack.splice(index);
    const end = tag.index + tag[0].length;
    if (opening.start <= heading.index && end >= heading.index + heading[0].length) {
      containers.push({ start: opening.start, end });
    }
  }
  containers.sort((a, b) => (a.end - a.start) - (b.end - b.start));
  for (const { start, end } of containers) {
    const card = html.slice(start, end);
    // Do not widen into a whole category with a missing selected preview:
    // a neighboring card might be the only one with an exposed audio URL.
    if ([...card.matchAll(/<h[1-6]\b[^>]*>/gi)].length !== 1) continue;
    const urls = urlsIn(card);
    if (urls.length && new Set(urls.map(identity)).size === 1) return wavUrls(urls);
  }
  return [];
}
