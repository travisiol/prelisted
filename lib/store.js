// Where the logbook lives between runs.
// Production: Upstash Redis over REST (UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN, free plan is enough).
// Local: a JSON file in .state/ (never served: the dev server refuses dot folders).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import seed from '../data/arrivals.json' with { type: 'json' };

const KEY = 'prelisted:state';
const LOCK = 'prelisted:lock';
const URL_ = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL; // the Vercel Storage integration names them KV_*
const TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
const remote = !!(URL_ && TOKEN);
const here = path.dirname(fileURLToPath(import.meta.url));
const FILE = process.env.VERCEL ? '/tmp/prelisted-state.json' : path.join(here, '..', '.state', 'state.json');

async function redis(...cmd) {
  const r = await fetch(URL_, { method: 'POST', headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }, body: JSON.stringify(cmd) });
  const j = await r.json();
  if (j.error) throw new Error('store: ' + j.error);
  return j.result;
}

// First run: the snapshot checked by hand on 1 Dec 2026 (205 stock tokens, first mints, first pools).
// Everything in it counts as already public (seen = 0).
function fromSeed() {
  const assets = {};
  for (const a of seed.assets) {
    assets[a.address.toLowerCase()] = { ...a, listed: true, seen: 0, pool_seen: a.pool ? 0 : null };
  }
  const lastBlock = Math.max(...seed.assets.map(a => a.block || 0));
  return { v: 1, lastBlock, listInit: false, poolCursor: 0, checked: seed.checked, lastRun: 0, assets, signals: [] };
}

export async function loadState() {
  try {
    if (remote) { const s = await redis('GET', KEY); if (s) return JSON.parse(s); }
    else if (fs.existsSync(FILE)) return JSON.parse(fs.readFileSync(FILE, 'utf8'));
  } catch (e) { console.error('[store] load failed, starting from the snapshot', e.message); }
  return fromSeed();
}

export async function saveState(s) {
  const body = JSON.stringify(s);
  if (remote) return redis('SET', KEY, body);
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE + '.tmp', body);
  fs.renameSync(FILE + '.tmp', FILE);
}

// One scan at a time across all instances.
let localLock = 0;
export async function takeLock(seconds = 55) {
  if (remote) return (await redis('SET', LOCK, '1', 'NX', 'EX', String(seconds))) === 'OK';
  if (Date.now() < localLock) return false;
  localLock = Date.now() + seconds * 1000; return true;
}
export async function dropLock() {
  if (remote) return redis('DEL', LOCK);
  localLock = 0;
}
