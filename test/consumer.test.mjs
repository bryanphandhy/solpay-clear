import test from 'node:test';
import assert from 'node:assert/strict';

import {
  USDC_MINT,
  SOL_MINT,
  SUPPORTED_FIATS,
  PAY_TOKENS,
  isValidSolanaAddress,
  formatFiat,
  formatCompactUsd,
  formatTokenAmount,
  convertFiatToUsdc,
  assessCheckoutQuote,
  buildSolanaPayUri,
  scoreTokenSafety,
  summarizeWalletDigest,
} from '../src/math/consumer.js';
import { encodeQrMatrix, renderQrSvg } from '../src/qr.js';
import { buildUnsignedSolTransferTxBase64 } from '../api/actions/pay.js';

const SAMPLE_CG_PRICES = {
  'usd-coin': {
    usd: 1.0, eur: 0.927, gbp: 0.79, vnd: 26000, jpy: 161.5,
    sgd: 1.34, myr: 4.45, php: 58.2, ngn: 1580, aud: 1.54, cad: 1.41,
    usd_24h_change: 0.01,
  },
  solana: { usd: 58.0, eur: 53.77, vnd: 1508000, jpy: 9367, usd_24h_change: 2.4 },
  bonk: { usd: 0.0000019, eur: 0.00000176, vnd: 0.0494, usd_24h_change: -4.2 },
  'jupiter-exchange-solana': { usd: 0.20, usd_24h_change: 5.1 },
};

const VALID_WALLET = 'HJUSU7uADvXj9SRrj4a79Ueov2sMRoCvC41bwrU4ZuyM';

test('1. Supported fiats cover 11 global currencies including EUR/GBP/VND/JPY/MYR/NGN/PHP', () => {
  const codes = SUPPORTED_FIATS.map((f) => f.code);
  for (const c of ['usd', 'eur', 'gbp', 'vnd', 'jpy', 'sgd', 'myr', 'php', 'ngn', 'aud', 'cad']) {
    assert.ok(codes.includes(c), `Missing fiat ${c}`);
  }
  assert.equal(SUPPORTED_FIATS.length, 11);
});

test('2. Built-in pay tokens have valid Solana Base58 mints', () => {
  for (const t of PAY_TOKENS) {
    assert.ok(isValidSolanaAddress(t.mint), `Invalid mint for ${t.symbol}`);
  }
});

test('3. isValidSolanaAddress rejects invalid characters and short strings', () => {
  assert.equal(isValidSolanaAddress(VALID_WALLET), true);
  assert.equal(isValidSolanaAddress('0x1234567890abcdef1234567890abcdef12345678'), false);
  assert.equal(isValidSolanaAddress('short'), false);
  assert.equal(isValidSolanaAddress(''), false);
});

test('4. formatFiat respects zero-decimal currencies (VND, JPY, NGN) and 2-decimal (USD, EUR)', () => {
  assert.equal(formatFiat(150000, 'vnd'), '₫150,000');
  assert.equal(formatFiat(2800, 'jpy'), '¥2,800');
  assert.equal(formatFiat(24.5, 'eur'), '€24.50');
  assert.equal(formatFiat(18.5, 'usd'), '$18.50');
});

test('5. formatCompactUsd formats billions, millions, thousands, and dollars', () => {
  assert.equal(formatCompactUsd(2_500_000_000), '$2.50B');
  assert.equal(formatCompactUsd(5_400_000), '$5.40M');
  assert.equal(formatCompactUsd(12_300), '$12.3K');
  assert.equal(formatCompactUsd(45.678), '$45.68');
});

test('6. formatTokenAmount adapts precision cleanly across BONK and SOL scales', () => {
  assert.equal(formatTokenAmount(9500000, 'BONK'), '9,500,000 BONK');
  assert.equal(formatTokenAmount(0.312456, 'SOL'), '0.312456 SOL');
  assert.equal(formatTokenAmount(18.5, 'USDC'), '18.5000 USDC');
});

test('7. convertFiatToUsdc converts EUR bill accurately via CoinGecko rate', () => {
  const r = convertFiatToUsdc(24.5, 'eur', SAMPLE_CG_PRICES);
  assert.equal(r.ok, true);
  assert.ok(Math.abs(r.usdcAmount - 24.5 / 0.927) < 1e-6);
});

test('8. convertFiatToUsdc converts VND bill accurately', () => {
  const r = convertFiatToUsdc(260000, 'vnd', SAMPLE_CG_PRICES);
  assert.equal(r.ok, true);
  assert.ok(Math.abs(r.usdcAmount - 10.0) < 1e-6);
});

test('9. convertFiatToUsdc rejects zero or negative bills', () => {
  assert.equal(convertFiatToUsdc(0, 'usd', SAMPLE_CG_PRICES).ok, false);
  assert.equal(convertFiatToUsdc(-12, 'eur', SAMPLE_CG_PRICES).ok, false);
});

test('10. convertFiatToUsdc fails cleanly if currency quote missing', () => {
  assert.equal(convertFiatToUsdc(25, 'zzz', SAMPLE_CG_PRICES).ok, false);
});

test('11. assessCheckoutQuote for direct USDC reports zero swap fee and PLENTY health', () => {
  const usdc = PAY_TOKENS.find((t) => t.symbol === 'USDC');
  const q = assessCheckoutQuote({ fiatAmount: 18.5, fiatCode: 'usd', token: usdc, cgPrices: SAMPLE_CG_PRICES });
  assert.equal(q.ok, true);
  assert.equal(q.swapFeeFiat, 0);
  assert.equal(q.liquidityHealth, 'PLENTY');
  assert.match(q.plainSentence, /zero swap cost/i);
});

test('12. assessCheckoutQuote with live Jupiter quote computes real SOL cost and swap spread', () => {
  const sol = PAY_TOKENS.find((t) => t.symbol === 'SOL');
  const q = assessCheckoutQuote({
    fiatAmount: 58.0,
    fiatCode: 'usd',
    token: sol,
    cgPrices: SAMPLE_CG_PRICES,
    poolLiquidityUsd: 12_000_000,
    jupQuote: {
      inAmount: String(1_005_000_000), // 1.005 SOL for 58 USDC
      outAmount: String(58_000_000),
      priceImpactPct: '0.002',
      routePlan: [{ swapInfo: { label: 'Raydium CLMM' } }],
    },
  });
  assert.equal(q.ok, true);
  assert.equal(q.quoteSource, 'jupiter_swap_v1');
  assert.ok(Math.abs(q.customerTokenQty - 1.005) < 1e-4);
  assert.ok(q.swapFeeFiat > 0.25 && q.swapFeeFiat < 0.35);
  assert.equal(q.liquidityHealth, 'PLENTY');
  assert.match(q.routeSummary, /Raydium CLMM/);
});

test('13. assessCheckoutQuote flags THIN liquidity when pool depth is low', () => {
  const bonk = PAY_TOKENS.find((t) => t.symbol === 'BONK');
  const q = assessCheckoutQuote({
    fiatAmount: 500,
    fiatCode: 'usd',
    token: bonk,
    cgPrices: SAMPLE_CG_PRICES,
    poolLiquidityUsd: 4000,
  });
  assert.equal(q.ok, true);
  assert.equal(q.liquidityHealth, 'THIN');
  assert.match(q.liquidityMessage, /Thin pool liquidity/i);
});

test('14. assessCheckoutQuote flags MODERATE liquidity for medium pools', () => {
  const jup = PAY_TOKENS.find((t) => t.symbol === 'JUP');
  const q = assessCheckoutQuote({
    fiatAmount: 100,
    fiatCode: 'usd',
    token: jup,
    cgPrices: SAMPLE_CG_PRICES,
    poolLiquidityUsd: 50000,
  });
  assert.equal(q.ok, true);
  assert.equal(q.liquidityHealth, 'MODERATE');
});

test('15. buildSolanaPayUri builds valid USDC SPL transfer request and dial.to Blink URL', () => {
  const r = buildSolanaPayUri({
    recipient: VALID_WALLET,
    amount: 26.4293,
    splToken: USDC_MINT,
    label: 'Cafe Saigon',
    message: 'Order #42',
  });
  assert.equal(r.ok, true);
  assert.ok(r.uri.startsWith(`solana:${VALID_WALLET}?`));
  assert.ok(r.uri.includes(`spl-token=${USDC_MINT}`));
  assert.ok(r.uri.includes('amount=26.4293'));
  assert.ok(r.blinkUrl.startsWith('https://dial.to/?action='));
});

test('16. buildSolanaPayUri omits spl-token for native SOL transfers', () => {
  const r = buildSolanaPayUri({ recipient: VALID_WALLET, amount: 0.25, splToken: SOL_MINT });
  assert.equal(r.ok, true);
  assert.ok(!r.uri.includes('spl-token='));
});

test('17. buildSolanaPayUri rejects malformed recipient address', () => {
  const r = buildSolanaPayUri({ recipient: 'not-a-wallet', amount: 10 });
  assert.equal(r.ok, false);
});

test('18. QR encoder produces valid Version 1..10 square matrix with 3 finder patterns', () => {
  const qr = encodeQrMatrix('solana:HJUSU7uADvXj9SRrj4a79Ueov2sMRoCvC41bwrU4ZuyM?amount=18.5');
  assert.ok(qr.version >= 2 && qr.version <= 10);
  assert.equal(qr.size, 17 + 4 * qr.version);
  assert.equal(qr.matrix.length, qr.size);
  // Top-left finder corners (0,0), (0,6), (6,0), center (3,3) must be dark (1)
  assert.equal(qr.matrix[0][0], 1);
  assert.equal(qr.matrix[0][6], 1);
  assert.equal(qr.matrix[6][0], 1);
  assert.equal(qr.matrix[3][3], 1);
  // Inner ring (1,1) must be light (0)
  assert.equal(qr.matrix[1][1], 0);
  // Top-right & bottom-left finder centers
  assert.equal(qr.matrix[3][qr.size - 4], 1);
  assert.equal(qr.matrix[qr.size - 4][3], 1);
});

test('19. renderQrSvg returns crisp inline SVG containing quiet zone and dark path', () => {
  const out = renderQrSvg('https://bryanphandhy.github.io/solpay-clear/?pay=1', { pixelSize: 220 });
  assert.ok(out.svg.startsWith('<svg'));
  assert.ok(out.svg.includes('width="220"'));
  assert.ok(out.svg.includes('<path d="M'));
  assert.ok(out.svg.endsWith('</svg>'));
});

test('20. QR encoder handles long Solana Pay URI with SPL token & memo cleanly', () => {
  const longUri = buildSolanaPayUri({
    recipient: VALID_WALLET,
    amount: 12.34,
    splToken: USDC_MINT,
    label: 'Bistro Paris Checkout',
    message: 'Paid with BONK settled to USDC',
    memo: 'SPC-2026-001',
  }).uri;
  const qr = encodeQrMatrix(longUri);
  assert.ok(qr.version >= 5 && qr.version <= 10);
  assert.equal(qr.matrix.length, qr.size);
});

test('21. scoreTokenSafety rates liquid bluechip token as LOOKS SAFE (>=75)', () => {
  const now = Date.parse('2026-12-14T00:00:00Z');
  const res = scoreTokenSafety({
    mint: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
    tokenInfo: { name: 'Bonk', symbol: 'BONK' },
    jupToken: {
      holderCount: 1_020_000,
      organicScore: 92,
      audit: { mintAuthorityDisabled: true, freezeAuthorityDisabled: true, topHoldersPercentage: 14.2 },
    },
    pools: [{
      attributes: {
        reserve_in_usd: '5400000',
        pool_created_at: '2025-05-01T00:00:00Z',
        price_change_percentage: { h24: '3.2' },
        transactions: { h1: { buys: 95, sells: 78 }, h24: { buys: 2000, sells: 1850 } },
      },
    }],
    roundTrip: { inputUsd: 100, returnedUsd: 99.65 },
    nowMs: now,
  });
  assert.equal(res.verdict, 'LOOKS SAFE');
  assert.ok(res.score >= 90);
  assert.equal(res.checks.length, 5);
  assert.match(res.shareText, /LOOKS SAFE/);
});

test('22. scoreTokenSafety flags rug/honeypot pattern as HIGH RISK (<45)', () => {
  const now = Date.parse('2026-12-14T00:00:00Z');
  const res = scoreTokenSafety({
    mint: 'FakeMint111111111111111111111111111111111111',
    tokenInfo: { name: 'SketchyRug', symbol: 'RUG' },
    jupToken: {
      holderCount: 42,
      audit: { mintAuthorityDisabled: false, freezeAuthorityDisabled: false, topHoldersPercentage: 84.5 },
    },
    pools: [{
      attributes: {
        reserve_in_usd: '1800',
        pool_created_at: '2026-12-13T21:00:00Z',
        price_change_percentage: { h24: '-68.4' },
        transactions: { h1: { buys: 4, sells: 49 } },
      },
    }],
    roundTrip: { inputUsd: 100, returnedUsd: 78.2 },
    nowMs: now,
  });
  assert.equal(res.verdict, 'HIGH RISK');
  assert.ok(res.score < 25, `Expected <25, got ${res.score}`);
  assert.equal(res.checks.filter((c) => c.status === 'danger').length, 5);
});

test('23. scoreTokenSafety rates mid-cap token with yellow flags as BE CAREFUL (45..74)', () => {
  const now = Date.parse('2026-12-14T00:00:00Z');
  const res = scoreTokenSafety({
    mint: 'MidCap11111111111111111111111111111111111111',
    jupToken: {
      name: 'MidToken',
      symbol: 'MID',
      holderCount: 1500,
      audit: { mintAuthorityDisabled: true, freezeAuthorityDisabled: false, topHoldersPercentage: 41.0 },
    },
    pools: [{
      attributes: {
        reserve_in_usd: '65000',
        pool_created_at: '2026-11-25T00:00:00Z',
        price_change_percentage: { h24: '-16.0' },
        transactions: { h1: { buys: 20, sells: 35 } },
      },
    }],
    roundTrip: { inputUsd: 100, returnedUsd: 97.5 },
    nowMs: now,
  });
  assert.equal(res.verdict, 'BE CAREFUL');
  assert.ok(res.score >= 45 && res.score < 75, `Expected 45..74, got ${res.score}`);
});

test('24. scoreTokenSafety treats native SOL as authority-locked automatically', () => {
  const res = scoreTokenSafety({
    mint: SOL_MINT,
    pools: [{ attributes: { reserve_in_usd: '90000000', pool_created_at: '2023-01-01T00:00:00Z', transactions: { h1: { buys: 200, sells: 190 } } } }],
    roundTrip: { inputUsd: 100, returnedUsd: 99.85 },
  });
  assert.equal(res.checks[0].status, 'safe');
});

test('25. scoreTokenSafety handles USDC round-trip cleanly as 100% retention', () => {
  const res = scoreTokenSafety({
    mint: USDC_MINT,
    jupToken: { name: 'USD Coin', symbol: 'USDC', holderCount: 3_000_000, audit: { mintAuthorityDisabled: false, freezeAuthorityDisabled: false, topHoldersPercentage: 20 } },
    pools: [{ attributes: { reserve_in_usd: '50000000', pool_created_at: '2022-01-01T00:00:00Z', transactions: { h1: { buys: 100, sells: 100 } } } }],
  });
  const rtCheck = res.checks.find((c) => c.id === 'roundtrip');
  assert.equal(rtCheck.status, 'safe');
  assert.match(rtCheck.plain, /\$100\.00/);
});

test('26. scoreTokenSafety gracefully handles empty pools and missing Jupiter data', () => {
  const res = scoreTokenSafety({ mint: 'UnknownMint111111111111111111111111111111111' });
  assert.equal(res.checks.length, 5);
  assert.ok(res.score >= 0 && res.score <= 100);
});

test('27. summarizeWalletDigest writes 3 plain-English sentences in home currency (VND)', () => {
  const d = summarizeWalletDigest({
    fiatCode: 'vnd',
    cgPrices: SAMPLE_CG_PRICES,
    recentTxCount: 12,
    holdings: [
      { symbol: 'SOL', amount: 10, valueUsd: 580, change24hPct: 4.5 },
      { symbol: 'USDC', amount: 420, valueUsd: 420, change24hPct: 0.0 },
    ],
  });
  assert.equal(d.sentences.length, 3);
  assert.ok(Math.abs(d.totalUsd - 1000) < 1e-6);
  assert.ok(Math.abs(d.totalFiat - 26_000_000) < 1);
  assert.ok(Math.abs(d.stablePct - 42) < 1e-6);
  assert.match(d.sentences[0], /₫26,000,000/);
  assert.match(d.sentences[2], /comfortable everyday spending cushion/i);
});

test('28. summarizeWalletDigest warns gently when stablecoin buffer < 20%', () => {
  const d = summarizeWalletDigest({
    fiatCode: 'eur',
    cgPrices: SAMPLE_CG_PRICES,
    recentTxCount: 5,
    holdings: [
      { symbol: 'BONK', amount: 1e8, valueUsd: 190, change24hPct: -8.5 },
      { symbol: 'USDC', amount: 10, valueUsd: 10, change24hPct: 0 },
    ],
  });
  assert.ok(d.stablePct < 20);
  assert.match(d.sentences[2], /move with crypto market swings/i);
});

test('29. summarizeWalletDigest handles empty wallet cleanly', () => {
  const d = summarizeWalletDigest({ fiatCode: 'usd', cgPrices: SAMPLE_CG_PRICES, holdings: [], recentTxCount: 0 });
  assert.equal(d.totalUsd, 0);
  assert.ok(d.sentences.length >= 2);
  assert.match(d.sentences[0], /no valued tokens/i);
});

test('30. scoreTokenSafety flags quiet zero-trade pools as warn rather than crashing', () => {
  const res = scoreTokenSafety({
    mint: 'QuietMint11111111111111111111111111111111111',
    pools: [{ attributes: { reserve_in_usd: '25000', transactions: { h1: { buys: 0, sells: 0 } } } }],
  });
  const flow = res.checks.find((c) => c.id === 'flow');
  assert.equal(flow.status, 'warn');
  assert.match(flow.plain, /quiet/i);
});

test('31. assessCheckoutQuote handles custom pasted non-preset token with explicit usdPrice', () => {
  const custom = { symbol: 'JLP', mint: '27G8MtK7VtTcCHkpASjSDdkWWYfoqT6ggEuKidVJidD4', decimals: 6, usdPrice: 3.5 };
  const q = assessCheckoutQuote({
    fiatAmount: 35,
    fiatCode: 'usd',
    token: custom,
    cgPrices: SAMPLE_CG_PRICES,
    poolLiquidityUsd: 2_500_000,
  });
  assert.equal(q.ok, true);
  assert.ok(Math.abs(q.customerTokenQty - 10) < 1e-4);
  assert.equal(q.liquidityHealth, 'PLENTY');
});

test('32. All 11 fiats convert round-trip consistently in convertFiatToUsdc', () => {
  for (const f of SUPPORTED_FIATS) {
    const r = convertFiatToUsdc(f.sampleBill, f.code, SAMPLE_CG_PRICES);
    assert.equal(r.ok, true, `Failed for ${f.code}`);
    assert.ok(r.usdcAmount > 0);
  }
});

test('33. Zero-dependency Solana Legacy Wire Transaction builder emits valid base64 SystemProgram+Memo tx', () => {
  const b64 = buildUnsignedSolTransferTxBase64({
    payerPubkey: VALID_WALLET,
    recipientPubkey: 'GThUX1Atko4tqhN2NaiTazWSeFWMuiUvfFnyJyUghFMJ',
    lamports: 125_000_000,
    recentBlockhash: 'EkSnNWid2cvwEVnVx9aBqawnmiCNiDgp3gUdkDPTKN1N',
    memoText: 'SolPayClear|Bistro|€24.50',
  });
  const raw = Buffer.from(b64, 'base64');
  // 1 signature header (1 byte = 0x01) + 64-byte zero sig + message header (1,0,2)
  assert.equal(raw[0], 1);
  assert.equal(raw[65], 1);
  assert.equal(raw[66], 0);
  assert.equal(raw[67], 2);
  assert.ok(raw.length > 200);
});

test('34. Wire Transaction builder handles self-transfer (same payer & merchant) cleanly', () => {
  const b64 = buildUnsignedSolTransferTxBase64({
    payerPubkey: VALID_WALLET,
    recipientPubkey: VALID_WALLET,
    lamports: 1_000_000,
    recentBlockhash: 'EkSnNWid2cvwEVnVx9aBqawnmiCNiDgp3gUdkDPTKN1N',
    memoText: 'SelfTest',
  });
  const raw = Buffer.from(b64, 'base64');
  assert.equal(raw[68], 3); // 3 unique accounts when payer === recipient
});
