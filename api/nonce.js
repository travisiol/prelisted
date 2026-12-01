// GET /api/nonce?address=0x… : the message to sign. The nonce rides in a signed cookie (5 min), no database.
import crypto from 'node:crypto';
import { seal, setCookie, signInMessage, holdersOpen } from '../lib/access.js';
import { send } from '../lib/http.js';

export default function handler(req, res) {
  if (!holdersOpen()) return send(res, 409, { error: 'token-not-launched' });
  const address = new URL(req.url, 'http://x').searchParams.get('address') || '';
  if (!/^0x[0-9a-fA-F]{40}$/.test(address)) return send(res, 400, { error: 'bad-address' });
  const nonce = crypto.randomBytes(12).toString('hex');
  setCookie(res, 'pl_n', seal({ nonce, addr: address.toLowerCase(), exp: Math.floor(Date.now() / 1000) + 300 }), 300);
  send(res, 200, { message: signInMessage(address, nonce) });
}
