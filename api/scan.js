// GET /api/scan : run by a cron every minute, with "Authorization: Bearer <CRON_SECRET>".
import { loadState, saveState, takeLock, dropLock } from '../lib/store.js';
import { scan } from '../lib/scan.js';
import { send } from '../lib/http.js';

export default async function handler(req, res) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.authorization !== `Bearer ${secret}`) return send(res, 401, { error: 'unauthorized' });
  if (!await takeLock(55)) return send(res, 200, { skipped: 'another scan is running' });
  try {
    const state = await loadState();
    const out = await scan(state, { budgetMs: 25000, maxWindows: 60 });
    await saveState(state);
    send(res, 200, { ...out, lastBlock: state.lastBlock, head: state.head, assets: Object.keys(state.assets).length });
  } catch (e) {
    send(res, 500, { error: e.message });
  } finally { await dropLock(); }
}
