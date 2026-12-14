/**
 * SolPayClear — Rate-Limit-Safe CoinGecko + GeckoTerminal + Jupiter + Solana RPC Client.
 * Features:
 *  - Paced per-host queues (zero 429 bursts on public API)
 *  - In-memory + localStorage SWR cache (fast reloads, transparent stale timestamp)
 *  - In-flight request deduplication
 *  - Session-only optional CoinGecko Demo / Pro API key (never committed or sent anywhere else)
 */

import { PAY_TOKENS, SUPPORTED_FIATS, USDC_MINT, SOL_MINT } from '../math/consumer.js';

const CACHE_PREFIX = 'solpayclear_v1:';
const MEM_CACHE = new Map();
const IN_FLIGHT = new Map();

function createPacedQueue(minGapMs) {
  let last = 0;
  let chain = Promise.resolve();
  return (fn) => {
    const task = chain.then(async () => {
      const wait = Math.max(0, last + minGapMs - Date.now());
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      last = Date.now();
      return fn();
    });
    chain = task.catch(() => {});
    return task;
  };
}

const cgQueue = createPacedQueue(1350);
const gtQueue = createPacedQueue(950);
const jupQueue = createPacedQueue(250);

export const telemetry = {
  cacheHits: 0,
  liveCalls: 0,
  lastRateLimit: null,
};

export function getApiConfig() {
  try {
    return {
      key: sessionStorage.getItem('spc_cg_key') || '',
      tier: sessionStorage.getItem('spc_cg_tier') || 'public',
    };
  } catch {
    return { key: '', tier: 'public' };
  }
}

export function setApiConfig(key, tier) {
  try {
    if (key) sessionStorage.setItem('spc_cg_key', key.trim());
    else sessionStorage.removeItem('spc_cg_key');
    sessionStorage.setItem('spc_cg_tier', tier || 'public');
  } catch { /* ignore */ }
}

function readCache(key, ttlMs) {
  const now = Date.now();
  const mem = MEM_CACHE.get(key);
  if (mem && now - mem.ts < ttlMs) {
    telemetry.cacheHits++;
    return { data: mem.data, stale: false, ts: mem.ts };
  }
  try {
    const raw = localStorage.getItem(CACHE_PREFIX + key);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.data !== undefined) {
        MEM_CACHE.set(key, parsed);
        if (now - parsed.ts < ttlMs) {
          telemetry.cacheHits++;
          return { data: parsed.data, stale: false, ts: parsed.ts };
        }
        return { data: parsed.data, stale: true, ts: parsed.ts };
      }
    }
  } catch { /* ignore */ }
  return null;
}

function writeCache(key, data) {
  const entry = { ts: Date.now(), data };
  MEM_CACHE.set(key, entry);
  try {
    localStorage.setItem(CACHE_PREFIX + key, JSON.stringify(entry));
  } catch { /* quota */ }
}

async function fetchJsonCached(cacheKey, url, { ttlMs = 60_000, queue = jupQueue, headers = {}, retries = 1 } = {}) {
  const cached = readCache(cacheKey, ttlMs);
  if (cached && !cached.stale) {
    return { ok: true, data: cached.data, fromCache: true, ts: cached.ts };
  }
  if (IN_FLIGHT.has(cacheKey)) {
    return IN_FLIGHT.get(cacheKey);
  }

  const promise = (async () => {
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        const res = await queue(() => fetch(url, { headers: { Accept: 'application/json', ...headers } }));
        if (res.status === 429) {
          telemetry.lastRateLimit = Date.now();
          if (attempt < retries) {
            await new Promise((r) => setTimeout(r, 1800 * (attempt + 1)));
            continue;
          }
          if (cached) return { ok: true, data: cached.data, fromCache: true, stale: true, rateLimited: true, ts: cached.ts };
          return { ok: false, status: 429, error: 'Rate limit reached — please wait a few seconds or add an optional CoinGecko key.' };
        }
        if (!res.ok) {
          if (cached) return { ok: true, data: cached.data, fromCache: true, stale: true, ts: cached.ts };
          return { ok: false, status: res.status, error: `HTTP ${res.status}` };
        }
        const data = await res.json();
        telemetry.liveCalls++;
        writeCache(cacheKey, data);
        return { ok: true, data, fromCache: false, ts: Date.now() };
      } catch (err) {
        if (attempt < retries) {
          await new Promise((r) => setTimeout(r, 1400));
          continue;
        }
        if (cached) return { ok: true, data: cached.data, fromCache: true, stale: true, rateLimited: true, ts: cached.ts };
        return { ok: false, error: err?.message || 'Network error' };
      }
    }
    return { ok: false, error: 'Request failed' };
  })().finally(() => {
    IN_FLIGHT.delete(cacheKey);
  });

  IN_FLIGHT.set(cacheKey, promise);
  return promise;
}

function isVercelRuntime() {
  try {
    return typeof location !== 'undefined' && /\.vercel\.app$/i.test(location.hostname);
  } catch {
    return false;
  }
}

export function getBlinkApiOrigin() {
  if (isVercelRuntime()) return location.origin;
  return 'https://solpay-clear.vercel.app';
}

function buildCgRequest(pathAndQuery) {
  const { key, tier } = getApiConfig();
  if (isVercelRuntime()) {
    const [rawPath, rawQuery = ''] = pathAndQuery.split('?');
    const sep = rawQuery ? '&' : '';
    const headers = key ? (tier === 'pro' ? { 'x-cg-pro-api-key': key } : { 'x-cg-demo-api-key': key }) : {};
    return {
      url: `/api/cg?host=cg&path=${encodeURIComponent(rawPath)}${sep}${rawQuery}`,
      headers,
    };
  }
  if (key && tier === 'pro') {
    return {
      url: `https://pro-api.coingecko.com/api/v3${pathAndQuery}`,
      headers: { 'x-cg-pro-api-key': key },
    };
  }
  const headers = key ? { 'x-cg-demo-api-key': key } : {};
  return { url: `https://api.coingecko.com/api/v3${pathAndQuery}`, headers };
}

function buildGtUrl(pathAndQuery) {
  if (isVercelRuntime()) {
    const [rawPath, rawQuery = ''] = pathAndQuery.split('?');
    const sep = rawQuery ? '&' : '';
    return `/api/cg?host=gt&path=${encodeURIComponent(rawPath)}${sep}${rawQuery}`;
  }
  return `https://api.geckoterminal.com/api/v2${pathAndQuery}`;
}

export async function requestBlinkTransaction({ merchant, fiatAmount, fiatCode, label, tokenSymbol, payerPubkey }) {
  const origin = getBlinkApiOrigin();
  const qs = new URLSearchParams({
    to: merchant,
    amt: String(fiatAmount),
    ccy: fiatCode,
    label,
    token: tokenSymbol,
  });
  try {
    const res = await fetch(`${origin}/api/actions/pay?${qs.toString()}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ account: payerPubkey }),
    });
    const data = await res.json();
    if (!res.ok || !data?.transaction) {
      return { ok: false, error: data?.message || `Blink API HTTP ${res.status}` };
    }
    return { ok: true, transactionBase64: data.transaction, message: data.message || '' };
  } catch (err) {
    return { ok: false, error: err?.message || 'Could not reach SolPayClear Blink API' };
  }
}

export async function verifyOnChainReceipt(signature) {
  const origin = getBlinkApiOrigin();
  try {
    const res = await fetch(`${origin}/api/verify-tx?sig=${encodeURIComponent(signature.trim())}`);
    const data = await res.json();
    return data;
  } catch (err) {
    return { ok: false, error: err?.message || 'On-chain verification failed' };
  }
}

/**
 * 1 single batched CoinGecko call for all 7 built-in tokens across all 11 global fiat currencies!
 */
export async function fetchMultiFiatPrices() {
  const ids = PAY_TOKENS.map((t) => t.cgId).join(',');
  const fiats = SUPPORTED_FIATS.map((f) => f.code).join(',');
  const { url, headers } = buildCgRequest(
    `/simple/price?ids=${encodeURIComponent(ids)}&vs_currencies=${encodeURIComponent(fiats)}&include_24hr_change=true`
  );
  return fetchJsonCached('cg_multi_fiat', url, { ttlMs: 90_000, queue: cgQueue, headers, retries: 1 });
}

export async function fetchTokenOnchainInfo(mint) {
  const clean = String(mint || '').trim();
  const url = buildGtUrl(`/networks/solana/tokens/${encodeURIComponent(clean)}/info`);
  return fetchJsonCached(`gt_info_${clean}`, url, { ttlMs: 180_000, queue: gtQueue, retries: 1 });
}

export async function fetchTokenPools(mint) {
  const clean = String(mint || '').trim();
  const url = buildGtUrl(`/networks/solana/tokens/${encodeURIComponent(clean)}/pools?page=1`);
  return fetchJsonCached(`gt_pools_${clean}`, url, { ttlMs: 90_000, queue: gtQueue, retries: 1 });
}

export async function fetchTrendingSolanaPools() {
  const url = buildGtUrl('/networks/solana/trending_pools?page=1');
  return fetchJsonCached('gt_trending_sol', url, { ttlMs: 120_000, queue: gtQueue, retries: 1 });
}

export async function fetchJupiterTokenAudit(mint) {
  const clean = String(mint || '').trim();
  const url = `https://lite-api.jup.ag/tokens/v2/search?query=${encodeURIComponent(clean)}`;
  const res = await fetchJsonCached(`jup_tok_${clean}`, url, { ttlMs: 120_000, queue: jupQueue, retries: 1 });
  if (res.ok && Array.isArray(res.data)) {
    const exact = res.data.find((t) => t.id === clean) || res.data[0] || null;
    return { ...res, data: exact };
  }
  return res;
}

export async function fetchJupiterQuote({ inputMint, outputMint, amountRaw, slippageBps = 50 }) {
  const url = `https://lite-api.jup.ag/swap/v1/quote?inputMint=${encodeURIComponent(inputMint)}&outputMint=${encodeURIComponent(outputMint)}&amount=${encodeURIComponent(String(amountRaw))}&slippageBps=${slippageBps}`;
  return fetchJsonCached(`jup_q_${inputMint}_${outputMint}_${amountRaw}`, url, { ttlMs: 25_000, queue: jupQueue, retries: 1 });
}

/**
 * Live $100 round-trip friction check (USDC -> token -> USDC) via Jupiter Swap v1.
 */
export async function fetchRoundTrip100(mint) {
  if (mint === USDC_MINT) return { ok: true, inputUsd: 100, returnedUsd: 100 };
  const q1 = await fetchJupiterQuote({ inputMint: USDC_MINT, outputMint: mint, amountRaw: 100_000_000, slippageBps: 100 });
  if (!q1.ok || !q1.data?.outAmount) return { ok: false, error: 'Buy quote unavailable' };
  const q2 = await fetchJupiterQuote({ inputMint: mint, outputMint: USDC_MINT, amountRaw: q1.data.outAmount, slippageBps: 100 });
  if (!q2.ok || !q2.data?.outAmount) return { ok: false, error: 'Sell quote unavailable' };
  return {
    ok: true,
    inputUsd: 100,
    returnedUsd: Number(q2.data.outAmount) / 1e6,
    buyImpactPct: Math.abs(Number(q1.data.priceImpactPct || 0)) * 100,
    sellImpactPct: Math.abs(Number(q2.data.priceImpactPct || 0)) * 100,
  };
}

/**
 * Build an unsigned Solana VersionedTransaction preview via Jupiter Swap v1 (NEVER auto-signed!).
 */
export async function buildJupiterSwapPreview({ quoteResponse, userPublicKey, destinationTokenAccount = null }) {
  try {
    const body = {
      quoteResponse,
      userPublicKey,
      wrapAndUnwrapSol: true,
      dynamicComputeUnitLimit: true,
    };
    if (destinationTokenAccount) body.destinationTokenAccount = destinationTokenAccount;
    const res = await jupQueue(() =>
      fetch('https://lite-api.jup.ag/swap/v1/swap', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body),
      })
    );
    const data = await res.json();
    if (!res.ok || !data.swapTransaction) {
      return { ok: false, error: data.error || `Swap builder HTTP ${res.status}` };
    }
    return {
      ok: true,
      swapTransactionBase64: data.swapTransaction,
      lastValidBlockHeight: data.lastValidBlockHeight,
      byteLength: Math.floor((data.swapTransaction.length * 3) / 4),
    };
  } catch (err) {
    return { ok: false, error: err?.message || 'Swap builder error' };
  }
}

export async function fetchWalletBalances(walletAddress) {
  const clean = String(walletAddress || '').trim();
  const url = `https://lite-api.jup.ag/ultra/v1/balances/${encodeURIComponent(clean)}`;
  return fetchJsonCached(`jup_bal_${clean}`, url, { ttlMs: 45_000, queue: jupQueue, retries: 1 });
}

export async function fetchJupiterPrices(mints) {
  const clean = (mints || []).filter(Boolean).slice(0, 25);
  if (!clean.length) return { ok: true, data: {} };
  const url = `https://lite-api.jup.ag/price/v3?ids=${encodeURIComponent(clean.join(','))}`;
  return fetchJsonCached(`jup_p3_${clean.slice(0, 5).join('_')}_${clean.length}`, url, { ttlMs: 45_000, queue: jupQueue, retries: 1 });
}

export async function fetchSolanaRecentTxCount(walletAddress) {
  const clean = String(walletAddress || '').trim();
  const key = `rpc_sigs_${clean}`;
  const cached = readCache(key, 60_000);
  if (cached && !cached.stale) return { ok: true, count: cached.data };
  try {
    const res = await fetch('https://api.mainnet-beta.solana.com', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'getSignaturesForAddress',
        params: [clean, { limit: 25 }],
      }),
    });
    if (!res.ok) return { ok: false, count: 0 };
    const j = await res.json();
    const count = Array.isArray(j?.result) ? j.result.length : 0;
    writeCache(key, count);
    return { ok: true, count };
  } catch {
    return { ok: false, count: 0 };
  }
}

export { SOL_MINT, USDC_MINT };
