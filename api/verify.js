// POST /api/verify {address, signature} : checks the signature, then the token balance on Robinhood Chain.
import { verifyMessage } from 'viem';
import { cookies, open, seal, setCookie, signInMessage, isHolder, holdersOpen } from '../lib/access.js';
import { send, readJson } from '../lib/http.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return send(res, 405, { error: 'post-only' });
  if (!holdersOpen()) return send(res, 409, { error: 'token-not-launched' });
  let body;
  try { body = await readJson(req); } catch { return send(res, 400, { error: 'bad-body' }); }
  const { address, signature } = body || {};
  const n = open(cookies(req).pl_n);
  if (!n || !address || n.addr !== String(address).toLowerCase()) return send(res, 400, { error: 'expired' });
  let ok = false;
  try { ok = await verifyMessage({ address, message: signInMessage(address, n.nonce), signature }); } catch { ok = false; }
  if (!ok) return send(res, 401, { error: 'bad-signature' });
  setCookie(res, 'pl_n', '', 0);
  setCookie(res, 'pl_s', seal({ addr: address.toLowerCase(), exp: Math.floor(Date.now() / 1000) + 7 * 86400 }), 7 * 86400);
  let live = false;
  try { live = await isHolder(address); } catch { return send(res, 502, { error: 'chain-unreachable', signedIn: true }); }
  send(res, 200, { signedIn: true, live });
}
