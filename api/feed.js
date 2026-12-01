// GET /api/feed : the logbook. Holders get it live, everyone else 10 minutes late.
// If nobody has scanned for 90 s (no cron, quiet night), the request runs a short scan first.
import { loadState, saveState, takeLock, dropLock } from '../lib/store.js';
import { scan } from '../lib/scan.js';
import { DELAY, cookies, open, isHolder, holdersOpen, tradeAllowed, tradeUrl } from '../lib/access.js';
import { send } from '../lib/http.js';

const now = () => Math.floor(Date.now() / 1000);

export default async function handler(req, res) {
  let state = await loadState();
  if (now() - (state.lastRun || 0) > 90 && await takeLock(30)) {
    try {
      await scan(state, { budgetMs: 6000, maxWindows: 20 });
      await saveState(state);
    } catch (e) { console.error('[feed] scan', e.message); }
    finally { await dropLock(); }
  }

  const session = open(cookies(req).pl_s);
  let live = false;
  if (session?.addr) { try { live = await isHolder(session.addr); } catch (e) { console.error('[feed] balance', e.message); } }
  const cutoff = live ? Infinity : now() - DELAY;

  const assets = [];
  for (const a of Object.values(state.assets)) {
    if ((a.seen || 0) > cutoff) continue;
    const poolShown = a.pool && (a.pool_seen || 0) <= cutoff;
    assets.push({
      symbol: a.symbol, name: a.name, address: a.address, block: a.block, ts: a.ts, tx: a.tx || null,
      listed: !!a.listed, pool: poolShown ? a.pool : null, pool_ts: poolShown ? a.pool_ts : null,
    });
  }
  const signals = state.signals.filter(s => s.seen <= cutoff).slice(0, 40)
    .map(({ kind, symbol, name, address, ts, proof, seen }) => ({ kind, symbol, name, address, ts, proof, seen }));

  send(res, 200, {
    checked: live ? state.checked : Math.min(state.checked, now() - DELAY),
    live,
    delay: live ? 0 : DELAY,
    holders: { open: holdersOpen(), signedIn: !!session?.addr, address: session?.addr || null },
    trade: tradeAllowed(req) ? tradeUrl() : null,
    assets,
    signals,
  });
}
