/**
 * SolPayClear v2.0 — Live Solana Actions / Blinks API Server (Spec v2.2, Zero Dependencies).
 *
 * - GET  /api/actions/pay?to=<MERCHANT>&amt=<24.50>&ccy=<eur>&label=<Shop>&token=<SOL>
 *        Fetches live CoinGecko multi-fiat FX & token prices and returns a Solana Action Card
 *        verifiable directly on https://dial.to/, Phantom, Solflare & Backpack.
 * - POST /api/actions/pay
 *        Accepts { account: "<payer_pubkey>" }, computes exact live CoinGecko FX amount, and
 *        returns a real serialized Solana Mainnet transaction (Jupiter Swap v1 -> USDC or raw
 *        SystemProgram.transfer + SPL Memo wire transaction with live Mainnet recentBlockhash).
 */
import { USDC_MINT, SOL_MINT, SUPPORTED_FIATS, PAY_TOKENS, isValidSolanaAddress, formatFiat } from '../../src/math/consumer.js';

const SOLANA_MAINNET_RPC = 'https://api.mainnet-beta.solana.com';
const DEFAULT_MERCHANT = 'HJUSU7uADvXj9SRrj4a79Ueov2sMRoCvC41bwrU4ZuyM';
const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const BASE58_MAP = Object.fromEntries([...BASE58_ALPHABET].map((c, i) => [c, i]));
const SYSTEM_PROGRAM_ID = '11111111111111111111111111111111';
const MEMO_PROGRAM_ID = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';

function decodeBase58(str) {
  if (!str) return new Uint8Array(0);
  const bytes = [];
  for (const ch of str) {
    const val = BASE58_MAP[ch];
    if (val === undefined) throw new Error(`Invalid Base58 character: ${ch}`);
    let carry = val;
    for (let j = 0; j < bytes.length; j++) {
      carry += bytes[j] * 58;
      bytes[j] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) {
      bytes.push(carry & 0xff);
      carry >>= 8;
    }
  }
  let leadingZeros = 0;
  for (const ch of str) {
    if (ch === '1') leadingZeros++;
    else break;
  }
  const out = new Uint8Array(leadingZeros + bytes.length);
  for (let i = 0; i < bytes.length; i++) {
    out[leadingZeros + i] = bytes[bytes.length - 1 - i];
  }
  return out;
}

function encodeShortVec(len) {
  const out = [];
  let rem = len;
  while (true) {
    let elem = rem & 0x7f;
    rem >>= 7;
    if (rem === 0) {
      out.push(elem);
      break;
    }
    out.push(elem | 0x80);
  }
  return Uint8Array.from(out);
}

function concatBytes(...arrays) {
  const total = arrays.reduce((s, a) => s + a.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const a of arrays) {
    out.set(a, off);
    off += a.length;
  }
  return out;
}

/**
 * Pure-JS zero-dependency Solana Legacy Wire Transaction builder:
 * SystemProgram.transfer (payer -> merchant) + SPL Memo instruction.
 */
export function buildUnsignedSolTransferTxBase64({ payerPubkey, recipientPubkey, lamports, recentBlockhash, memoText }) {
  const payer = decodeBase58(payerPubkey);
  const recipient = decodeBase58(recipientPubkey);
  const systemProg = decodeBase58(SYSTEM_PROGRAM_ID);
  const memoProg = decodeBase58(MEMO_PROGRAM_ID);
  const blockhash = decodeBase58(recentBlockhash);
  if (payer.length !== 32 || recipient.length !== 32 || blockhash.length !== 32) {
    throw new Error('Invalid 32-byte Solana key or blockhash');
  }

  const sameAccount = payerPubkey === recipientPubkey;
  const accounts = sameAccount
    ? [payer, systemProg, memoProg]
    : [payer, recipient, systemProg, memoProg];

  const header = Uint8Array.from([
    1, // numRequiredSignatures (payer)
    0, // numReadonlySignedAccounts
    2, // numReadonlyUnsignedAccounts (systemProg, memoProg)
  ]);

  // Instruction 0: SystemProgram::Transfer (u32 LE = 2, u64 LE = lamports)
  const xferData = new Uint8Array(12);
  const dv = new DataView(xferData.buffer);
  dv.setUint32(0, 2, true);
  dv.setBigUint64(4, BigInt(Math.max(1, Math.round(lamports))), true);
  const sysIdx = sameAccount ? 1 : 2;
  const memoIdx = sameAccount ? 2 : 3;
  const ix0 = concatBytes(
    Uint8Array.from([sysIdx]),
    encodeShortVec(2),
    Uint8Array.from([0, sameAccount ? 0 : 1]),
    encodeShortVec(xferData.length),
    xferData
  );

  // Instruction 1: SPL Memo v2
  const memoBytes = new TextEncoder().encode(String(memoText || 'SolPayClear · CoinGecko FX').slice(0, 120));
  const ix1 = concatBytes(
    Uint8Array.from([memoIdx]),
    encodeShortVec(1),
    Uint8Array.from([0]),
    encodeShortVec(memoBytes.length),
    memoBytes
  );

  const message = concatBytes(
    header,
    encodeShortVec(accounts.length),
    ...accounts,
    blockhash,
    encodeShortVec(2),
    ix0,
    ix1
  );

  // Legacy Transaction wire: shortvec(1) + 64-byte zero placeholder signature + message
  const emptySig = new Uint8Array(64);
  const txBytes = concatBytes(encodeShortVec(1), emptySig, message);
  return Buffer.from(txBytes).toString('base64');
}

function setBlinkHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, Content-Encoding, Accept-Encoding, X-Accept-Action-Version, X-Accept-Blockchain-Ids'
  );
  res.setHeader('X-Action-Version', '2.2');
  res.setHeader('X-Blockchain-Ids', 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
}

async function fetchLiveCoinGeckoRates() {
  const ids = PAY_TOKENS.map((t) => t.cgId).join(',');
  const vs = SUPPORTED_FIATS.map((f) => f.code).join(',');
  const url = `https://api.coingecko.com/api/v3/simple/price?ids=${ids}&vs_currencies=${vs}`;
  const headers = { Accept: 'application/json', 'User-Agent': 'SolPayClear-Blink/2.0' };
  if (process.env.COINGECKO_DEMO_API_KEY) headers['x-cg-demo-api-key'] = process.env.COINGECKO_DEMO_API_KEY;
  const r = await fetch(url, { headers, signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error(`CoinGecko HTTP ${r.status}`);
  return r.json();
}

async function fetchLatestBlockhash() {
  const r = await fetch(SOLANA_MAINNET_RPC, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getLatestBlockhash', params: [{ commitment: 'confirmed' }] }),
    signal: AbortSignal.timeout(10000),
  });
  const data = await r.json();
  const bh = data?.result?.value?.blockhash;
  if (!bh) throw new Error('Could not fetch Solana mainnet blockhash');
  return bh;
}

export default async function handler(req, res) {
  setBlinkHeaders(res);
  if (req.method === 'OPTIONS') return res.status(204).end();

  const proto = req.headers['x-forwarded-proto'] || 'https';
  const host = req.headers['x-forwarded-host'] || req.headers.host || 'solpay-clear.vercel.app';
  const origin = `${proto}://${host}`;

  const merchant = isValidSolanaAddress(String(req.query.to || '')) ? String(req.query.to) : DEFAULT_MERCHANT;
  const rawAmt = Number(req.query.amt ?? 24.5);
  const fiatAmount = Number.isFinite(rawAmt) && rawAmt > 0 ? Math.min(rawAmt, 1_000_000) : 24.5;
  const ccyReq = String(req.query.ccy || 'eur').toLowerCase();
  const fiatObj = SUPPORTED_FIATS.find((f) => f.code === ccyReq) || SUPPORTED_FIATS[1];
  const label = String(req.query.label || 'SolPayClear Merchant Checkout').slice(0, 64);
  const tokenSym = String(req.query.token || 'SOL').toUpperCase();
  const tokenObj = PAY_TOKENS.find((t) => t.symbol === tokenSym) || PAY_TOKENS[0];

  try {
    const cg = await fetchLiveCoinGeckoRates();
    const fiatPerUsdc = Number(cg?.['usd-coin']?.[fiatObj.code] || 1);
    const usdcAmount = fiatAmount / fiatPerUsdc;
    const solUsd = Number(cg?.solana?.usd || 100);
    const solNeeded = usdcAmount / solUsd;
    const tokenUsd = Number(cg?.[tokenObj.cgId]?.usd || 1);
    const tokenNeeded = usdcAmount / tokenUsd;

    if (req.method === 'GET') {
      const qs = (tok, amtExpr = fiatAmount) =>
        `/api/actions/pay?to=${encodeURIComponent(merchant)}&amt=${encodeURIComponent(amtExpr)}&ccy=${encodeURIComponent(fiatObj.code)}&label=${encodeURIComponent(label)}&token=${encodeURIComponent(tok)}`;

      res.setHeader('Cache-Control', 'public, s-maxage=20, stale-while-revalidate=60');
      return res.status(200).json({
        type: 'action',
        icon: `${origin}/docs/01_checkout_light.png`,
        title: `Pay ${formatFiat(fiatAmount, fiatObj.code)} — ${label}`,
        description: `Live CoinGecko FX: ${formatFiat(fiatAmount, fiatObj.code)} = ${usdcAmount.toFixed(2)} USDC (≈ ${solNeeded.toFixed(4)} SOL). Choose any Solana token below; merchant settles cleanly on Solana Mainnet.`,
        label: `Pay ${tokenNeeded.toFixed(tokenObj.decimals > 6 ? 4 : 2)} ${tokenObj.symbol}`,
        links: {
          actions: [
            {
              type: 'transaction',
              label: `Pay ${solNeeded.toFixed(4)} SOL`,
              href: qs('SOL'),
            },
            {
              type: 'transaction',
              label: `Swap & Pay ${usdcAmount.toFixed(2)} USDC (via BONK)`,
              href: qs('BONK'),
            },
            {
              type: 'transaction',
              label: `Swap & Pay ${usdcAmount.toFixed(2)} USDC (via JUP)`,
              href: qs('JUP'),
            },
            {
              type: 'transaction',
              label: `Custom ${fiatObj.code.toUpperCase()} Bill`,
              href: `/api/actions/pay?to=${encodeURIComponent(merchant)}&amt={amount}&ccy=${encodeURIComponent(fiatObj.code)}&label=${encodeURIComponent(label)}&token=${encodeURIComponent(tokenObj.symbol)}`,
              parameters: [
                {
                  name: 'amount',
                  label: `Enter bill amount in ${fiatObj.code.toUpperCase()}`,
                  required: true,
                },
              ],
            },
          ],
        },
      });
    }

    if (req.method === 'POST') {
      const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
      const payer = String(body.account || '').trim();
      if (!isValidSolanaAddress(payer)) {
        return res.status(400).json({ message: 'Invalid payer Solana public key in request body.account' });
      }

      // Mode 1: Non-SOL SPL token (BONK/JUP/WIF) -> Live Jupiter Swap v1 VersionedTransaction into USDC
      if (tokenObj.mint !== SOL_MINT && tokenObj.mint !== USDC_MINT) {
        const atomicIn = Math.max(1, Math.round(tokenNeeded * Math.pow(10, tokenObj.decimals)));
        const qUrl = `https://lite-api.jup.ag/swap/v1/quote?inputMint=${tokenObj.mint}&outputMint=${USDC_MINT}&amount=${atomicIn}&slippageBps=50`;
        const qRes = await fetch(qUrl, { signal: AbortSignal.timeout(10000) });
        if (qRes.ok) {
          const quoteResponse = await qRes.json();
          const sRes = await fetch('https://lite-api.jup.ag/swap/v1/swap', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              quoteResponse,
              userPublicKey: payer,
              wrapAndUnwrapSol: true,
              dynamicComputeUnitLimit: true,
            }),
            signal: AbortSignal.timeout(12000),
          });
          if (sRes.ok) {
            const swapJson = await sRes.json();
            if (swapJson?.swapTransaction) {
              return res.status(200).json({
                type: 'transaction',
                transaction: swapJson.swapTransaction,
                message: `Swapping ${tokenNeeded.toFixed(2)} ${tokenObj.symbol} -> ~${usdcAmount.toFixed(2)} USDC (${formatFiat(fiatAmount, fiatObj.code)}) via Jupiter + CoinGecko FX`,
              });
            }
          }
        }
      }

      // Mode 2: Native SOL transfer + SPL Memo wire transaction with live Solana Mainnet blockhash
      const lamports = Math.max(5000, Math.round(solNeeded * 1e9));
      const recentBlockhash = await fetchLatestBlockhash();
      const memoText = `SolPayClear|${label}|${formatFiat(fiatAmount, fiatObj.code)}|${usdcAmount.toFixed(2)}USDC|CGFX`;
      const txBase64 = buildUnsignedSolTransferTxBase64({
        payerPubkey: payer,
        recipientPubkey: merchant,
        lamports,
        recentBlockhash,
        memoText,
      });

      return res.status(200).json({
        type: 'transaction',
        transaction: txBase64,
        message: `Pay ${formatFiat(fiatAmount, fiatObj.code)} (${solNeeded.toFixed(4)} SOL ≈ ${usdcAmount.toFixed(2)} USDC) to ${label} · Live CoinGecko FX`,
      });
    }

    return res.status(405).json({ message: 'Method not allowed' });
  } catch (err) {
    return res.status(500).json({ message: err?.message || 'SolPayClear Blink action error' });
  }
}
