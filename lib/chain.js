// Robinhood Chain (chain id 4663) over its public RPC.
// The RPC refuses requests without a User-Agent (403) and rate-limits fast (429): every call retries with backoff.
export const RPC = process.env.RH_RPC || 'https://rpc.mainnet.chain.robinhood.com';
export const CHAIN_ID = 4663;
export const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36';

const sleep = ms => new Promise(r => setTimeout(r, ms));
export const hex = n => '0x' + n.toString(16);
export const num = h => parseInt(h, 16);

export async function rpc(method, params, tries = 5) {
  let last;
  for (let t = 0; t < tries; t++) {
    try {
      const r = await fetch(RPC, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'user-agent': UA },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      });
      if (r.status === 429 || r.status >= 500) { last = new Error(`rpc ${method} http ${r.status}`); await sleep(1500 * (t + 1)); continue; }
      const j = await r.json();
      if (j.error) { const e = new Error(`rpc ${method}: ${j.error.message}`); e.rpc = j.error; throw e; }
      return j.result;
    } catch (e) {
      if (e.rpc) throw e;
      last = e; await sleep(1500 * (t + 1));
    }
  }
  throw last;
}

export const head = async () => num(await rpc('eth_blockNumber', []));

export async function blockTs(n) {
  const b = await rpc('eth_getBlockByNumber', [hex(n), false]);
  return b ? num(b.timestamp) : null;
}

function decodeString(h) {
  if (!h || h === '0x') return null;
  const b = Buffer.from(h.slice(2), 'hex');
  if (b.length < 64) return b.toString('utf8').replace(/\0/g, '').trim() || null; // bytes32 tokens
  const len = Number(BigInt('0x' + b.subarray(32, 64).toString('hex')));
  return b.subarray(64, 64 + len).toString('utf8');
}

const call = (to, data) => rpc('eth_call', [{ to, data }, 'latest']);
export const tokenName = async a => decodeString(await call(a, '0x06fdde03').catch(() => null));
export const tokenSymbol = async a => decodeString(await call(a, '0x95d89b41').catch(() => null));
export const tokenDecimals = async a => num(await call(a, '0x313ce567'));
export async function balanceOf(token, owner) {
  const data = '0x70a08231' + owner.slice(2).toLowerCase().padStart(64, '0');
  return BigInt(await call(token, data));
}
