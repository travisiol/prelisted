// Who sees the logbook live.
// Holders of the token (at least HOLDER_MIN whole tokens of PRELISTED_TOKEN on Robinhood Chain) see every signal at once;
// everyone else sees it 10 minutes later. Until PRELISTED_TOKEN is set (the token is not launched), nobody is live.
// Sign-in = one free signature (no transaction). Sessions are HMAC-signed cookies: no database of users.
import crypto from 'node:crypto';
import { balanceOf, tokenDecimals } from './chain.js';

export const DELAY = 600; // seconds
const TOKEN = (process.env.PRELISTED_TOKEN || '').trim();
const MIN = process.env.HOLDER_MIN ? Number(process.env.HOLDER_MIN) : null;
const SECRET = process.env.SESSION_SECRET || (() => {
  if (process.env.VERCEL_ENV === 'production') console.error('[access] SESSION_SECRET is missing: sessions will reset on every cold start');
  return crypto.randomBytes(32).toString('hex');
})();

export const holdersOpen = () => /^0x[0-9a-fA-F]{40}$/.test(TOKEN) && MIN !== null && MIN > 0;

const b64 = s => Buffer.from(s).toString('base64url');
const unb64 = s => Buffer.from(s, 'base64url').toString();
const mac = s => crypto.createHmac('sha256', SECRET).update(s).digest('base64url');
export function seal(obj) { const p = b64(JSON.stringify(obj)); return p + '.' + mac(p); }
export function open(token) {
  if (!token || !token.includes('.')) return null;
  const [p, m] = token.split('.');
  const good = mac(p);
  if (m.length !== good.length || !crypto.timingSafeEqual(Buffer.from(m), Buffer.from(good))) return null;
  try { const o = JSON.parse(unb64(p)); return o.exp > Date.now() / 1000 ? o : null; } catch { return null; }
}

export function cookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('='); if (i < 0) continue;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
export function setCookie(res, name, value, maxAge) {
  const secure = process.env.VERCEL ? '; Secure' : '';
  const prev = res.getHeader('set-cookie') || [];
  res.setHeader('set-cookie', [].concat(prev, `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`));
}

export const signInMessage = (address, nonce) =>
  `Prelisted wants you to sign in with ${address}.\n\nThis only proves the wallet is yours. It costs nothing and sends no transaction.\n\nNonce: ${nonce}`;

let decimals = null;
const balances = new Map(); // address -> { ok, at }
export async function isHolder(address) {
  if (!holdersOpen()) return false;
  const key = address.toLowerCase();
  const hit = balances.get(key);
  if (hit && Date.now() - hit.at < 5 * 60 * 1000) return hit.ok;
  if (decimals === null) decimals = await tokenDecimals(TOKEN);
  const bal = await balanceOf(TOKEN, key);
  const ok = bal >= BigInt(Math.round(MIN * 1e6)) * 10n ** BigInt(decimals) / 1000000n;
  balances.set(key, { ok, at: Date.now() });
  return ok;
}

// The trade button: hidden where Stock Tokens are not allowed (US, UK, Canada, Switzerland) and wherever the country is unknown.
const BLOCKED = new Set(['US', 'GB', 'CA', 'CH']);
export function country(req) {
  return (req.headers['x-vercel-ip-country'] || process.env.DEV_COUNTRY || '').toUpperCase() || null;
}
export function tradeAllowed(req) {
  const c = country(req);
  return !!c && !BLOCKED.has(c);
}
export const tradeUrl = () => (process.env.TRADE_URL || '').trim() || null; // e.g. https://…/swap?outputCurrency={address}
