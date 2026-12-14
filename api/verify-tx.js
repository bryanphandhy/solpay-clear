/**
 * Live Solana Mainnet Payment Receipt Verifier (getTransaction JSON-RPC).
 * Verifies any Solana transaction signature on-chain and returns human-readable confirmation details.
 */
const SOLANA_MAINNET_RPC = 'https://api.mainnet-beta.solana.com';
const SIG_RE = /^[1-9A-HJ-NP-Za-km-z]{64,96}$/;

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'GET') return res.status(405).json({ ok: false, error: 'Method not allowed' });

  const sig = String(req.query.sig || '').trim();
  if (!SIG_RE.test(sig)) {
    return res.status(400).json({ ok: false, error: 'Invalid Solana transaction signature format.' });
  }

  try {
    const rpc = await fetch(SOLANA_MAINNET_RPC, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'getTransaction',
        params: [sig, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 0, commitment: 'confirmed' }],
      }),
      signal: AbortSignal.timeout(12000),
    });
    const json = await rpc.json();
    const tx = json?.result;
    if (!tx) {
      return res.status(404).json({ ok: false, error: 'Transaction not found or not yet confirmed on Solana Mainnet.' });
    }
    const err = tx.meta?.err || null;
    const feeLamports = Number(tx.meta?.fee || 0);
    const preBal = tx.meta?.preBalances || [];
    const postBal = tx.meta?.postBalances || [];
    const accounts = tx.transaction?.message?.accountKeys || [];
    const payer = typeof accounts[0] === 'string' ? accounts[0] : accounts[0]?.pubkey || '';
    const solDeltaLamports = preBal.length && postBal.length ? preBal[0] - postBal[0] - feeLamports : 0;

    return res.status(200).json({
      ok: true,
      confirmed: err === null,
      error: err,
      signature: sig,
      slot: tx.slot,
      blockTimeIso: tx.blockTime ? new Date(tx.blockTime * 1000).toISOString() : null,
      payer,
      feeSol: Number((feeLamports / 1e9).toFixed(6)),
      netSolSpent: Number((Math.max(0, solDeltaLamports) / 1e9).toFixed(6)),
      solscanUrl: `https://solscan.io/tx/${sig}`,
    });
  } catch (e) {
    return res.status(502).json({ ok: false, error: e?.message || 'Solana RPC verification failed' });
  }
}
