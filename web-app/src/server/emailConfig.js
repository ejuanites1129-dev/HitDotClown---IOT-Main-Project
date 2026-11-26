import { normalizeEmail } from '../systems/leaderboard.js';

export function leaderboardEmailConfig(env = {}) {
  const url = String(env.PUBLIC_LEADERBOARD_URL || '').trim();
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password
      || ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname)
      || parsed.hostname.endsWith('.test')) return null;
    const host = String(env.SMTP_HOST || 'smtp.gmail.com').trim().toLowerCase();
    const user = String(env.SMTP_USER || '').trim().toLowerCase();
    const pass = String(env.SMTP_PASS || '').replace(/\s/g, '');
    const port = Number(env.SMTP_PORT || 465);
    if (!normalizeEmail(user) || !pass || ![465, 587].includes(port)) return null;
    if (host === 'smtp.gmail.com' && pass.length !== 16) return null;
    return { url: parsed.href, host, user, pass, port, secure: port === 465,
      senderName: String(env.SMTP_FROM_NAME || 'Hit Dot Clown').slice(0, 80) };
  } catch { return null; }
}
