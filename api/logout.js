import { setCookie } from '../lib/access.js';
import { send } from '../lib/http.js';

export default function handler(req, res) {
  setCookie(res, 'pl_s', '', 0);
  send(res, 200, { signedIn: false });
}
