// The scanner. Three public sources, each signal kept with its proof:
// 1. Robinhood Chain, chain-wide: the first mint of every new Stock Token contract.
//    Every Stock Token emits the same share event (topic STOCK_EVT); a mint is that event from the zero address.
//    Without an address filter the RPC allows 30,000 blocks per query (~50 min of chain), so one query per run is enough.
// 2. Robinhood's public list (api.robinhood.com/rhj/assets): additions and removals.
// 3. GeckoTerminal: the first real pool of each stock token (the token is in the pool, reserve >= $5,000, opened after the first mint).
import { rpc, head, hex, num, blockTs, tokenName, tokenSymbol, UA } from './chain.js';

export const STOCK_EVT = '0x37e7f0db430edc9dd31bc66f25f8449353aa0818f503b906747dd8f286cd3802';
const ZERO32 = '0x' + '0'.repeat(64);
const MINTER = '0x2b94105fff37630f98e1f24811dad588fc5c3a87'; // signs every Stock Token mint seen so far
const WINDOW = 30000;
const MIN_RESERVE = 5000;
const LIST_URL = 'https://api.robinhood.com/rhj/assets';
const GT = 'https://api.geckoterminal.com/api/v2/networks/robinhood';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const now = () => Math.floor(Date.now() / 1000);

export const cleanName = n => (n || '').split(/\s+(?:â€¢|•|·)\s+/)[0].replace(/\s*Robinhood Token\s*$/i, '').trim();

function signal(state, s) {
  const id = `${s.kind}:${s.address.toLowerCase()}`;
  if (state.signals.some(x => x.id === id)) return false;
  state.signals.unshift({ id, ...s, seen: now() });
  state.signals.length = Math.min(state.signals.length, 300);
  return true;
}

async function gt(pathname) {
  const r = await fetch(GT + pathname, { headers: { accept: 'application/json', 'user-agent': UA } });
  if (r.status === 429) throw new Error('geckoterminal 429');
  if (!r.ok) return [];
  return (await r.json()).data || [];
}

// A pool counts if the stock is one side of it, it holds real money, and it opened after the first mint.
function poolFor(a, p) {
  const at = p.attributes || {};
  const created = at.pool_created_at ? Math.floor(Date.parse(at.pool_created_at) / 1000) : null;
  const me = 'robinhood_' + a.address.toLowerCase();
  const base = p.relationships?.base_token?.data?.id?.toLowerCase();
  const quote = p.relationships?.quote_token?.data?.id?.toLowerCase();
  if (!created || (base !== me && quote !== me)) return null;
  if (Number(at.reserve_in_usd || 0) < MIN_RESERVE) return null;
  if (a.ts && created < a.ts) return null;
  return { pool: at.address.toLowerCase(), pool_ts: created, dex: p.relationships?.dex?.data?.id || null };
}

function setPool(state, a, found, out) {
  if (!found || (a.pool && a.pool_ts <= found.pool_ts)) return;
  a.pool = found.pool; a.pool_ts = found.pool_ts; a.dex = found.dex;
  // an old pool found late is a correction of the logbook, not news: public at once, no signal
  if (found.pool_ts < now() - 86400) { a.pool_seen = 0; return; }
  a.pool_seen = now();
  if (signal(state, { kind: 'pool', symbol: a.symbol, name: a.name, address: a.address, ts: found.pool_ts, proof: { pool: found.pool, dex: found.dex } })) out.pools++;
}

export async function scan(state, { budgetMs = 8000, maxWindows = 40, log = () => {} } = {}) {
  const t0 = Date.now();
  const left = () => budgetMs - (Date.now() - t0);
  const out = { blocks: 0, mints: 0, listed: 0, delisted: 0, pools: 0, errors: [] };

  // 1 · chain-wide first mints
  try {
    const h = await head();
    let from = state.lastBlock + 1, n = 0;
    while (from <= h && n < maxWindows && left() > 1500) {
      const to = Math.min(from + WINDOW - 1, h);
      const logs = await rpc('eth_getLogs', [{ fromBlock: hex(from), toBlock: hex(to), topics: [STOCK_EVT, ZERO32] }]);
      for (const l of logs) {
        const key = l.address.toLowerCase();
        if (state.assets[key]) continue;
        const block = num(l.blockNumber);
        const [ts, tx, name, symbol] = await Promise.all([
          blockTs(block), rpc('eth_getTransactionByHash', [l.transactionHash]), tokenName(l.address), tokenSymbol(l.address),
        ]);
        const a = state.assets[key] = {
          symbol: symbol || '?', name: cleanName(name), logo: null, address: l.address, block, ts,
          tx: l.transactionHash, minter: tx?.from?.toLowerCase() === MINTER, listed: false,
          pool: null, pool_ts: null, seen: now(), pool_seen: null,
        };
        signal(state, { kind: 'mint', symbol: a.symbol, name: a.name, address: a.address, ts, proof: { tx: a.tx, block } });
        out.mints++;
        log(`new stock token minted: ${a.symbol} ${a.address} block ${block}`);
      }
      out.blocks += to - from + 1;
      state.lastBlock = to; from = to + 1; n++;
      if (from <= h) await sleep(120);
    }
    state.head = h;
  } catch (e) { out.errors.push('chain: ' + e.message); }

  // 2 · Robinhood's public list
  if (left() > 1500) try {
    const r = await fetch(LIST_URL, { headers: { accept: 'application/json', 'user-agent': UA } });
    if (!r.ok) throw new Error('http ' + r.status);
    const list = (await r.json()).assets || [];
    if (list.length < 50) throw new Error('list looks wrong (' + list.length + ' assets), skipped');
    const onList = new Set();
    for (const x of list) {
      const dep = (x.deployments || []).find(d => d.chainId === 4663);
      if (!dep) continue;
      const key = dep.contractAddress.toLowerCase();
      onList.add(key);
      let a = state.assets[key];
      if (!a) a = state.assets[key] = { symbol: x.tokenSymbol, name: cleanName(x.tokenName), address: dep.contractAddress, block: null, ts: null, pool: null, pool_ts: null, seen: now(), pool_seen: null, listed: false, needsMint: true };
      a.symbol = x.tokenSymbol || a.symbol; a.name = cleanName(x.tokenName) || a.name; a.logo = x.logoUrl || a.logo;
      if (!a.listed) {
        a.listed = true;
        if (state.listInit) {
          a.listed_ts = now();
          signal(state, { kind: 'listed', symbol: a.symbol, name: a.name, address: a.address, ts: a.listed_ts, proof: { url: LIST_URL } });
          out.listed++; log(`added to Robinhood's list: ${a.symbol}`);
        }
      }
    }
    for (const a of Object.values(state.assets)) {
      if (a.listed && !onList.has(a.address.toLowerCase())) {
        a.listed = false; a.delisted_ts = now();
        signal(state, { kind: 'delisted', symbol: a.symbol, name: a.name, address: a.address, ts: a.delisted_ts, proof: { url: LIST_URL } });
        out.delisted++; log(`removed from Robinhood's list: ${a.symbol}`);
      }
    }
    state.listInit = true;
  } catch (e) { out.errors.push('list: ' + e.message); }

  // 3 · first pools : the newest pools of the chain, then a few tokens without a pool, in turn
  if (left() > 1500 && now() >= (state.gtPauseUntil || 0)) try {
    for (const p of await gt('/new_pools?page=1&include=base_token,quote_token')) {
      for (const side of ['base_token', 'quote_token']) {
        const id = p.relationships?.[side]?.data?.id || '';
        const a = state.assets[id.replace(/^robinhood_/, '').toLowerCase()];
        if (a) setPool(state, a, poolFor(a, p), out);
      }
    }
    const waiting = Object.values(state.assets).filter(a => !a.pool && a.ts).sort((x, y) => y.ts - x.ts);
    for (let k = 0; k < 2 && waiting.length && left() > 2500; k++) {
      const a = waiting[state.poolCursor++ % waiting.length];
      let best = null;
      for (const p of await gt(`/tokens/${a.address.toLowerCase()}/pools?page=1`)) {
        const f = poolFor(a, p);
        if (f && (!best || f.pool_ts < best.pool_ts)) best = f;
      }
      setPool(state, a, best, out);
      await sleep(400);
    }
  } catch (e) {
    out.errors.push('pools: ' + e.message);
    if (/429/.test(e.message)) state.gtPauseUntil = now() + 120; // GeckoTerminal asks us to slow down: skip two runs
  }

  // listed tokens whose contract we have not dated yet: find the first mint by address (10M-block windows)
  for (const a of Object.values(state.assets).filter(a => a.needsMint).slice(0, 1)) {
    if (left() < 3000) break;
    try {
      const h = state.head || await head();
      for (let s = 0; s <= h; s += 10_000_000) {
        const logs = await rpc('eth_getLogs', [{ address: a.address, fromBlock: hex(s), toBlock: hex(Math.min(s + 9_999_999, h)), topics: ['0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef', ZERO32] }]);
        if (logs.length) { a.block = Math.min(...logs.map(l => num(l.blockNumber))); a.ts = await blockTs(a.block); a.tx = logs.find(l => num(l.blockNumber) === a.block).transactionHash; break; }
      }
      delete a.needsMint;
    } catch (e) { out.errors.push('date: ' + e.message); }
  }

  state.checked = now();
  state.lastRun = now();
  return out;
}
