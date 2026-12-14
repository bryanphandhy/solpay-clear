/**
 * SolPayClear — Pure Deterministic Consumer Math & Plain-English Verdict Engine.
 * Zero jargon, transparent equations, 100% unit-tested.
 */

export const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
export const SOL_MINT = 'So11111111111111111111111111111111111111112';

export const SUPPORTED_FIATS = [
  { code: 'usd', symbol: '$',  name: 'US Dollar',          decimals: 2, sampleBill: 18.50,  sampleLabel: 'Artisan Coffee & Pastry' },
  { code: 'eur', symbol: '€',  name: 'Euro',               decimals: 2, sampleBill: 24.50,  sampleLabel: 'Bistro Lunch — Paris' },
  { code: 'gbp', symbol: '£',  name: 'British Pound',      decimals: 2, sampleBill: 19.80,  sampleLabel: 'Bookshop — London' },
  { code: 'vnd', symbol: '₫',  name: 'Vietnamese Dong',    decimals: 0, sampleBill: 150000, sampleLabel: 'Bánh Mì & Cà Phê — Huế' },
  { code: 'jpy', symbol: '¥',  name: 'Japanese Yen',       decimals: 0, sampleBill: 2800,   sampleLabel: 'Ramen Counter — Tokyo' },
  { code: 'sgd', symbol: 'S$', name: 'Singapore Dollar',   decimals: 2, sampleBill: 22.00,  sampleLabel: 'Hawker Dinner — SG' },
  { code: 'myr', symbol: 'RM', name: 'Malaysian Ringgit',  decimals: 2, sampleBill: 48.00,  sampleLabel: 'Kopitiam — Kuala Lumpur' },
  { code: 'php', symbol: '₱',  name: 'Philippine Peso',    decimals: 2, sampleBill: 850.00, sampleLabel: 'Co-working Day Pass — Manila' },
  { code: 'ngn', symbol: '₦',  name: 'Nigerian Naira',     decimals: 0, sampleBill: 25000,  sampleLabel: 'Design Invoice — Lagos' },
  { code: 'aud', symbol: 'A$', name: 'Australian Dollar',  decimals: 2, sampleBill: 29.00,  sampleLabel: 'Flat White & Brunch — Sydney' },
  { code: 'cad', symbol: 'C$', name: 'Canadian Dollar',    decimals: 2, sampleBill: 26.50,  sampleLabel: 'Bakery Order — Toronto' },
];

export const PAY_TOKENS = [
  { symbol: 'SOL',  name: 'Solana',       cgId: 'solana',                  mint: SOL_MINT,                                      decimals: 9 },
  { symbol: 'USDC', name: 'USD Coin',     cgId: 'usd-coin',                mint: USDC_MINT,                                     decimals: 6 },
  { symbol: 'BONK', name: 'Bonk',         cgId: 'bonk',                    mint: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263', decimals: 5 },
  { symbol: 'JUP',  name: 'Jupiter',      cgId: 'jupiter-exchange-solana', mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN', decimals: 6 },
  { symbol: 'JTO',  name: 'Jito',         cgId: 'jito-governance-token',   mint: 'jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL',  decimals: 9 },
  { symbol: 'WIF',  name: 'dogwifhat',    cgId: 'dogwifcoin',              mint: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm', decimals: 6 },
  { symbol: 'PYTH', name: 'Pyth Network', cgId: 'pyth-network',            mint: 'HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3', decimals: 6 },
];

const BASE58_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export function isValidSolanaAddress(addr) {
  return typeof addr === 'string' && BASE58_RE.test(addr.trim());
}

export function getFiatMeta(code) {
  const c = String(code || 'usd').toLowerCase();
  return SUPPORTED_FIATS.find((f) => f.code === c) || SUPPORTED_FIATS[0];
}

export function formatFiat(amount, fiatCode) {
  const meta = getFiatMeta(fiatCode);
  const n = Number(amount);
  if (!Number.isFinite(n)) return `${meta.symbol}0`;
  const formatted = n.toLocaleString('en-US', {
    minimumFractionDigits: meta.decimals,
    maximumFractionDigits: meta.decimals,
  });
  return `${meta.symbol}${formatted}`;
}

export function formatCompactUsd(val) {
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) return '$0';
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  return `$${n.toFixed(2)}`;
}

export function formatTokenAmount(amount, symbol) {
  const n = Number(amount);
  if (!Number.isFinite(n) || n <= 0) return `0 ${symbol}`;
  if (n >= 10000) return `${Math.round(n).toLocaleString('en-US')} ${symbol}`;
  if (n >= 100) return `${n.toFixed(2)} ${symbol}`;
  if (n >= 1) return `${n.toFixed(4)} ${symbol}`;
  return `${n.toFixed(6)} ${symbol}`;
}

/**
 * Convert a merchant bill in local fiat currency into exact USDC settlement amount
 * using CoinGecko's live multi-fiat `/api/v3/simple/price` quotes for `usd-coin`.
 */
export function convertFiatToUsdc(amountFiat, fiatCode, cgPrices) {
  const amt = Number(amountFiat);
  const code = String(fiatCode || 'usd').toLowerCase();
  if (!Number.isFinite(amt) || amt <= 0) {
    return { ok: false, error: 'Bill amount must be greater than zero.' };
  }
  const usdcRow = cgPrices?.['usd-coin'];
  const fiatPerUsdc = Number(usdcRow?.[code]);
  if (!Number.isFinite(fiatPerUsdc) || fiatPerUsdc <= 0) {
    return { ok: false, error: `Missing CoinGecko fiat rate for ${code.toUpperCase()}.` };
  }
  const usdcAmount = amt / fiatPerUsdc;
  const usdPerUsdc = Number(usdcRow?.usd || 1);
  return {
    ok: true,
    fiatAmount: amt,
    fiatCode: code,
    fiatPerUsdc,
    usdcAmount,
    usdEquivalent: usdcAmount * usdPerUsdc,
  };
}

/**
 * Compute everyday checkout breakdown for paying a fiat bill with ANY Solana token.
 * Combines CoinGecko multi-fiat pricing, CoinGecko Onchain pool liquidity, and live Jupiter Swap v1 quote.
 */
export function assessCheckoutQuote({
  fiatAmount,
  fiatCode,
  token,
  cgPrices,
  poolLiquidityUsd = 0,
  jupQuote = null,
}) {
  const conv = convertFiatToUsdc(fiatAmount, fiatCode, cgPrices);
  if (!conv.ok) return conv;

  const isUsdc = token.mint === USDC_MINT;
  const tokenRow = cgPrices?.[token.cgId] || {};
  const tokenUsd = isUsdc
    ? Number(cgPrices?.['usd-coin']?.usd || 1)
    : Number(token.usdPrice || tokenRow.usd || 0);

  if (!Number.isFinite(tokenUsd) || tokenUsd <= 0) {
    return { ok: false, error: `Live CoinGecko USD price unavailable for ${token.symbol}.` };
  }

  // Exact settlement USDC micro-units (6 decimals)
  const usdcOutRaw = Math.max(1, Math.round(conv.usdcAmount * 1e6));
  const decimals = Number(token.decimals ?? 6);
  const midTokenQty = conv.usdcAmount / tokenUsd;

  let customerTokenQty = midTokenQty;
  let priceImpactPct = 0;
  let swapFeeFiat = 0;
  let routeSummary = isUsdc ? 'Direct USDC transfer (0% swap cost)' : 'Estimated from CoinGecko spot';
  let quoteSource = isUsdc ? 'direct_usdc' : 'coingecko_spot';

  if (!isUsdc && jupQuote && jupQuote.inAmount && jupQuote.outAmount) {
    const inUnits = Number(jupQuote.inAmount) / Math.pow(10, decimals);
    const outUsdc = Number(jupQuote.outAmount) / 1e6;
    if (Number.isFinite(inUnits) && inUnits > 0 && Number.isFinite(outUsdc) && outUsdc > 0) {
      // Scale proportionally if exact-in quote slightly differs from target USDC
      const scale = conv.usdcAmount / outUsdc;
      customerTokenQty = inUnits * scale;
      const customerValueUsd = customerTokenQty * tokenUsd;
      const spreadUsd = Math.max(0, customerValueUsd - conv.usdEquivalent);
      swapFeeFiat = spreadUsd * (conv.fiatPerUsdc / Number(cgPrices?.['usd-coin']?.usd || 1));
      const jupImpact = Math.abs(Number(jupQuote.priceImpactPct || 0)) * 100;
      const impliedPct = conv.usdEquivalent > 0 ? (spreadUsd / conv.usdEquivalent) * 100 : 0;
      priceImpactPct = Math.max(jupImpact, impliedPct);
      const hops = (jupQuote.routePlan || [])
        .map((r) => r?.swapInfo?.label)
        .filter(Boolean);
      routeSummary = hops.length ? `Auto-swapped via ${hops.slice(0, 3).join(' → ')}` : 'Live Jupiter route';
      quoteSource = 'jupiter_swap_v1';
    }
  }

  const effectiveTotalFiat = conv.fiatAmount + swapFeeFiat;
  const liquidityRatio = conv.usdEquivalent > 0 ? poolLiquidityUsd / conv.usdEquivalent : 0;

  let liquidityHealth = 'PLENTY';
  let liquidityMessage = 'Plenty of Solana pool liquidity — smooth instant settlement.';
  if (isUsdc) {
    liquidityHealth = 'PLENTY';
    liquidityMessage = 'Direct USDC settlement — no swap or slippage needed.';
  } else if (poolLiquidityUsd <= 0) {
    liquidityHealth = 'MODERATE';
    liquidityMessage = 'Using live Jupiter routing; check pool depth before large payments.';
  } else if (poolLiquidityUsd < 10000 || liquidityRatio < 15 || priceImpactPct >= 2.0) {
    liquidityHealth = 'THIN';
    liquidityMessage = `Thin pool liquidity (${formatCompactUsd(poolLiquidityUsd)}). Paying with SOL or USDC will save money.`;
  } else if (poolLiquidityUsd < 100000 || liquidityRatio < 80 || priceImpactPct >= 0.75) {
    liquidityHealth = 'MODERATE';
    liquidityMessage = `Moderate liquidity (${formatCompactUsd(poolLiquidityUsd)}). Fine for everyday bills.`;
  } else {
    liquidityHealth = 'PLENTY';
    liquidityMessage = `Deep pool liquidity (${formatCompactUsd(poolLiquidityUsd)}) — safe and fast to pay.`;
  }

  const plainSentence = isUsdc
    ? `You pay ${formatTokenAmount(conv.usdcAmount, 'USDC')} (${formatFiat(conv.fiatAmount, conv.fiatCode)}). The merchant receives exactly ${conv.usdcAmount.toFixed(2)} USDC with zero swap cost.`
    : `You pay about ${formatTokenAmount(customerTokenQty, token.symbol)} (${formatFiat(effectiveTotalFiat, conv.fiatCode)}). The merchant receives exactly ${conv.usdcAmount.toFixed(2)} USDC (${formatFiat(conv.fiatAmount, conv.fiatCode)}). Estimated swap cost: ${formatFiat(swapFeeFiat, conv.fiatCode)} (${priceImpactPct.toFixed(2)}%).`;

  return {
    ok: true,
    ...conv,
    usdcOutRaw,
    tokenSymbol: token.symbol,
    tokenMint: token.mint,
    tokenDecimals: decimals,
    tokenUsd,
    customerTokenQty,
    customerTokenRaw: Math.max(1, Math.round(customerTokenQty * Math.pow(10, decimals))),
    priceImpactPct: Number(priceImpactPct.toFixed(3)),
    swapFeeFiat,
    effectiveTotalFiat,
    poolLiquidityUsd,
    liquidityHealth,
    liquidityMessage,
    routeSummary,
    quoteSource,
    plainSentence,
  };
}

/**
 * Build a spec-compliant Solana Pay transfer request URI (`solana:<recipient>?amount=...`).
 */
export function buildSolanaPayUri({
  recipient,
  amount,
  splToken = '',
  label = 'SolPayClear Checkout',
  message = '',
  memo = '',
}) {
  const cleanRecipient = String(recipient || '').trim();
  if (!isValidSolanaAddress(cleanRecipient)) {
    return { ok: false, error: 'Recipient must be a valid Solana Base58 address.' };
  }
  const amt = Number(amount);
  if (!Number.isFinite(amt) || amt <= 0) {
    return { ok: false, error: 'Payment amount must be greater than zero.' };
  }
  const params = new URLSearchParams();
  params.set('amount', amt.toFixed(amt < 1 ? 6 : 4).replace(/\.?0+$/, ''));
  if (splToken && splToken !== SOL_MINT && isValidSolanaAddress(splToken)) {
    params.set('spl-token', splToken);
  }
  if (label) params.set('label', String(label).slice(0, 80));
  if (message) params.set('message', String(message).slice(0, 120));
  if (memo) params.set('memo', String(memo).slice(0, 64));

  const uri = `solana:${cleanRecipient}?${params.toString()}`;
  const blinkUrl = `https://dial.to/?action=${encodeURIComponent(uri)}`;
  return { ok: true, uri, blinkUrl };
}

/**
 * 5-Pillar Plain-English Pre-Swap Token Safety Model (0..100).
 * Answers the 5 real questions an everyday buyer asks before clicking Swap.
 */
export function scoreTokenSafety({
  mint,
  tokenInfo = null,
  jupToken = null,
  pools = [],
  roundTrip = null,
  nowMs = Date.now(),
}) {
  const checks = [];
  let score = 0;

  // 1. Token Controls (Mint & Freeze Authority) — 30 pts
  const audit = jupToken?.audit || {};
  const isNativeSol = mint === SOL_MINT;
  const mintDisabled = isNativeSol ? true : audit.mintAuthorityDisabled;
  const freezeDisabled = isNativeSol ? true : audit.freezeAuthorityDisabled;

  if (mintDisabled === true && freezeDisabled === true) {
    score += 30;
    checks.push({
      id: 'controls',
      status: 'safe',
      title: 'Supply & wallet controls locked',
      plain: 'No one can secretly print extra tokens or freeze your wallet balance.',
      detail: 'Mint authority: Disabled · Freeze authority: Disabled',
    });
  } else if (mintDisabled === false || freezeDisabled === false) {
    const pts = (mintDisabled === true ? 15 : 0) + (freezeDisabled === true ? 10 : 0);
    score += pts;
    const issues = [];
    if (mintDisabled === false) issues.push('creator can still mint new tokens');
    if (freezeDisabled === false) issues.push('creator can freeze holder accounts');
    checks.push({
      id: 'controls',
      status: mintDisabled === false && freezeDisabled === false ? 'danger' : 'warn',
      title: 'Creator still holds admin powers',
      plain: `Heads up: ${issues.join(' and ')}. Common for regulated stablecoins (like USDC), but risky for meme tokens.`,
      detail: `Mint disabled: ${String(mintDisabled)} · Freeze disabled: ${String(freezeDisabled)}`,
    });
  } else {
    score += 14;
    checks.push({
      id: 'controls',
      status: 'warn',
      title: 'Authority status unverified',
      plain: 'Could not confirm mint/freeze lock from on-chain registry — double-check on Solscan before buying.',
      detail: 'Audit metadata unavailable',
    });
  }

  // 2. Real Liquidity Depth & Pool Age — 25 pts
  const poolAttrs = (pools || []).map((p) => p?.attributes || p || {});
  const totalTvl = poolAttrs.reduce((acc, p) => acc + Math.max(0, Number(p.reserve_in_usd || 0)), 0)
    || Number(jupToken?.liquidity || 0);
  const agesDays = poolAttrs
    .map((p) => p.pool_created_at ? (nowMs - Date.parse(p.pool_created_at)) / 86400000 : NaN)
    .filter((d) => Number.isFinite(d) && d >= 0);
  const oldestDays = agesDays.length ? Math.max(...agesDays) : null;

  let liqPts = 0;
  if (totalTvl >= 1_000_000) liqPts += 17;
  else if (totalTvl >= 100_000) liqPts += 13;
  else if (totalTvl >= 25_000) liqPts += 7;
  else if (totalTvl >= 5_000) liqPts += 3;

  if (oldestDays === null) liqPts += 4;
  else if (oldestDays >= 90) liqPts += 8;
  else if (oldestDays >= 14) liqPts += 6;
  else if (oldestDays >= 3) liqPts += 3;
  else liqPts += 1;

  score += liqPts;
  const ageLabel = oldestDays === null
    ? 'age unknown'
    : oldestDays >= 365
      ? `${(oldestDays / 365).toFixed(1)} years old`
      : oldestDays >= 1
        ? `${Math.round(oldestDays)} days old`
        : `${Math.max(1, Math.round(oldestDays * 24))} hours old`;

  checks.push({
    id: 'liquidity',
    status: liqPts >= 19 ? 'safe' : liqPts >= 11 ? 'warn' : 'danger',
    title: liqPts >= 19 ? 'Deep, established market liquidity' : liqPts >= 11 ? 'Moderate market liquidity' : 'Very thin or brand-new pool',
    plain: liqPts >= 19
      ? `${formatCompactUsd(totalTvl)} sits across ${Math.max(1, poolAttrs.length)} Solana pools (${ageLabel}) — easy to sell anytime.`
      : liqPts >= 11
        ? `${formatCompactUsd(totalTvl)} in tracked pools (${ageLabel}). Keep orders modest to avoid slippage.`
        : `Only ${formatCompactUsd(totalTvl)} in liquidity (${ageLabel}). Even small trades can swing the price sharply.`,
    detail: `Tracked Pool TVL: ${formatCompactUsd(totalTvl)} · Oldest pool: ${ageLabel}`,
  });

  // 3. Holder Concentration & Organic Activity — 15 pts
  const topHoldersPct = Number(audit.topHoldersPercentage);
  const holderCount = Number(jupToken?.holderCount || 0);
  const organicScore = Number(jupToken?.organicScore);
  let holdPts = 8;
  let holdStatus = 'warn';
  let holdPlain = 'Holder concentration data is partial — check Solscan Holders tab before putting in large amounts.';

  if (Number.isFinite(topHoldersPct)) {
    if (topHoldersPct <= 25) {
      holdPts = 15; holdStatus = 'safe';
      holdPlain = `Widely distributed: top holders own ${topHoldersPct.toFixed(1)}% across ${holderCount ? holderCount.toLocaleString('en-US') + ' wallets' : 'many wallets'}.`;
    } else if (topHoldersPct <= 50) {
      holdPts = 10; holdStatus = 'warn';
      holdPlain = `Moderate concentration: top holders control ${topHoldersPct.toFixed(1)}%. Large wallet sales could dip the price.`;
    } else {
      holdPts = 3; holdStatus = 'danger';
      holdPlain = `Heavy whale concentration: top holders control ${topHoldersPct.toFixed(1)}% — a few wallets could crash the price.`;
    }
  } else if (holderCount >= 50000) {
    holdPts = 14; holdStatus = 'safe';
    holdPlain = `Held by ${holderCount.toLocaleString('en-US')} Solana wallets — broad community ownership.`;
  }
  score += holdPts;
  checks.push({
    id: 'holders',
    status: holdStatus,
    title: holdStatus === 'safe' ? 'Healthy wallet ownership' : holdStatus === 'warn' ? 'Watch top wallet share' : 'High insider concentration',
    plain: holdPlain,
    detail: `${holderCount ? holderCount.toLocaleString('en-US') + ' holders' : 'Holders n/a'}${Number.isFinite(topHoldersPct) ? ` · Top holders: ${topHoldersPct.toFixed(1)}%` : ''}${Number.isFinite(organicScore) ? ` · Organic score: ${Math.round(organicScore)}/100` : ''}`,
  });

  // 4. Recent Buy / Sell Balance (1h & 24h) — 15 pts
  const primaryPool = poolAttrs[0] || {};
  const tx1h = primaryPool?.transactions?.h1 || {};
  const tx24 = primaryPool?.transactions?.h24 || {};
  const buys = Number(tx1h.buys ?? jupToken?.stats1h?.numBuys ?? 0);
  const sells = Number(tx1h.sells ?? jupToken?.stats1h?.numSells ?? 0);
  const totalTx1h = buys + sells;
  const sellShare = totalTx1h > 0 ? sells / totalTx1h : 0.5;
  const chg24h = Number(primaryPool?.price_change_percentage?.h24 ?? jupToken?.stats24h?.priceChange ?? 0);

  let flowPts = 10;
  let flowStatus = 'safe';
  let flowPlain = `Balanced trading in the last hour (${buys} buys vs ${sells} sells).`;
  if (totalTx1h === 0) {
    flowPts = 6; flowStatus = 'warn';
    flowPlain = 'Almost no trades in the past hour — market is quiet right now.';
  } else if (sellShare >= 0.72 || chg24h <= -30) {
    flowPts = 4; flowStatus = 'danger';
    flowPlain = `Heavy selling right now (${Math.round(sellShare * 100)}% sells in the last hour, 24h ${chg24h.toFixed(1)}%). Avoid rushing in during a dump.`;
  } else if (sellShare >= 0.62 || chg24h <= -15) {
    flowPts = 9; flowStatus = 'warn';
    flowPlain = `More sellers than buyers recently (${buys} buys vs ${sells} sells in 1h; 24h ${chg24h.toFixed(1)}%).`;
  } else {
    flowPts = 15; flowStatus = 'safe';
    flowPlain = `Healthy two-way trading (${buys} buys vs ${sells} sells in the past hour; 24h ${chg24h >= 0 ? '+' : ''}${chg24h.toFixed(1)}%).`;
  }
  score += flowPts;
  checks.push({
    id: 'flow',
    status: flowStatus,
    title: flowStatus === 'safe' ? 'Balanced recent trading' : flowStatus === 'warn' ? 'Elevated selling pressure' : 'Heavy recent sell-off',
    plain: flowPlain,
    detail: `1h: ${buys} buys / ${sells} sells · 24h: ${Number(tx24.buys || 0)}B / ${Number(tx24.sells || 0)}S · 24h Δ: ${chg24h >= 0 ? '+' : ''}${chg24h.toFixed(2)}%`,
  });

  // 5. Real $100 Round-Trip Cost (Live Buy -> Sell Test) — 15 pts
  let rtPts = 10;
  let rtStatus = 'warn';
  let rtPlain = 'Live $100 buy-and-sell test not available for this pair.';
  let rtDetail = 'Round-trip quote unavailable';

  if (mint === USDC_MINT) {
    rtPts = 15; rtStatus = 'safe';
    rtPlain = 'USDC is the dollar reference token — $100 stays $100.00.';
    rtDetail = '100.00% round-trip retention';
  } else if (roundTrip && Number.isFinite(roundTrip.returnedUsd) && roundTrip.inputUsd > 0) {
    const lossUsd = Math.max(0, roundTrip.inputUsd - roundTrip.returnedUsd);
    const lossPct = (lossUsd / roundTrip.inputUsd) * 100;
    if (lossPct <= 1.2) {
      rtPts = 15; rtStatus = 'safe';
      rtPlain = `If you buy $${roundTrip.inputUsd} and sell right away, you get back ~$${roundTrip.returnedUsd.toFixed(2)} (only ${lossPct.toFixed(2)}% spread).`;
    } else if (lossPct <= 4.0) {
      rtPts = 9; rtStatus = 'warn';
      rtPlain = `Buying $${roundTrip.inputUsd} and selling right away returns ~$${roundTrip.returnedUsd.toFixed(2)} (${lossPct.toFixed(2)}% friction — noticeable spread).`;
    } else {
      rtPts = 2; rtStatus = 'danger';
      rtPlain = `High exit cost! A $${roundTrip.inputUsd} buy-and-sell returns only ~$${roundTrip.returnedUsd.toFixed(2)} (${lossPct.toFixed(2)}% lost to slippage or fees).`;
    }
    rtDetail = `$${roundTrip.inputUsd} → $${roundTrip.returnedUsd.toFixed(2)} (${lossPct.toFixed(2)}% round-trip cost)`;
  }
  score += rtPts;
  checks.push({
    id: 'roundtrip',
    status: rtStatus,
    title: rtStatus === 'safe' ? 'Low buy-and-sell friction' : rtStatus === 'warn' ? 'Moderate swap friction' : 'Expensive to enter & exit',
    plain: rtPlain,
    detail: rtDetail,
  });

  score = Math.max(0, Math.min(100, Math.round(score)));
  const verdict = score >= 75 ? 'LOOKS SAFE' : score >= 45 ? 'BE CAREFUL' : 'HIGH RISK';
  const verdictTone = score >= 75 ? 'safe' : score >= 45 ? 'warn' : 'danger';
  const name = tokenInfo?.name || jupToken?.name || 'Solana Token';
  const symbol = (tokenInfo?.symbol || jupToken?.symbol || 'TOKEN').toUpperCase();

  const summaryHeadline =
    verdict === 'LOOKS SAFE'
      ? `${symbol} passed the key everyday safety checks (${score}/100).`
      : verdict === 'BE CAREFUL'
        ? `${symbol} has a few yellow flags (${score}/100) — read the notes below before swapping.`
        : `${symbol} triggered serious risk warnings (${score}/100) — proceed with extreme caution.`;

  const shareText = [
    `SolPayClear Safety Check: ${name} (${symbol}) — ${verdict} (${score}/100)`,
    ...checks.map((c) => `${c.status === 'safe' ? '✅' : c.status === 'warn' ? '⚠️' : '🚨'} ${c.title}: ${c.plain}`),
    `Data by CoinGecko API + Jupiter on Solana`,
  ].join('\n');

  return {
    score,
    verdict,
    verdictTone,
    name,
    symbol,
    mint,
    imageUrl: tokenInfo?.image_url || jupToken?.icon || '',
    priceUsd: Number(primaryPool?.base_token_price_usd || jupToken?.usdPrice || 0),
    totalTvl,
    oldestDays,
    checks,
    summaryHeadline,
    shareText,
  };
}

/**
 * Turn raw Solana wallet balances into a calm, 3-sentence plain-English digest in the user's home currency.
 */
export function summarizeWalletDigest({ holdings = [], fiatCode = 'usd', cgPrices = {}, recentTxCount = 0 }) {
  const usdcRow = cgPrices?.['usd-coin'] || {};
  const fiatPerUsd = Number(usdcRow[String(fiatCode).toLowerCase()] || 1) / Number(usdcRow.usd || 1);
  const enriched = holdings
    .map((h) => {
      const valueUsd = Number(h.valueUsd || 0);
      const valueFiat = valueUsd * fiatPerUsd;
      const change24h = Number(h.change24hPct || 0);
      const isStable = ['USDC', 'USDT', 'PYUSD', 'USDG', 'USDS'].includes(String(h.symbol || '').toUpperCase());
      return { ...h, valueUsd, valueFiat, change24h, isStable };
    })
    .filter((h) => h.valueUsd >= 0.01)
    .sort((a, b) => b.valueUsd - a.valueUsd);

  const totalUsd = enriched.reduce((s, h) => s + h.valueUsd, 0);
  const totalFiat = totalUsd * fiatPerUsd;
  const stableUsd = enriched.filter((h) => h.isStable).reduce((s, h) => s + h.valueUsd, 0);
  const stablePct = totalUsd > 0 ? (stableUsd / totalUsd) * 100 : 0;
  const top = enriched[0] || null;
  const topPct = totalUsd > 0 && top ? (top.valueUsd / totalUsd) * 100 : 0;

  const nonStable = enriched.filter((h) => !h.isStable && Number.isFinite(h.change24h));
  const biggestMover = nonStable.sort((a, b) => Math.abs(b.change24h) - Math.abs(a.change24h))[0] || null;
  const est24hDeltaUsd = enriched.reduce((s, h) => s + (h.valueUsd * (h.change24h / 100)), 0);
  const est24hDeltaFiat = est24hDeltaUsd * fiatPerUsd;

  let sentences = [];
  if (totalUsd <= 0) {
    sentences = [
      `This wallet currently holds no valued tokens above $0.01 (${recentTxCount} recent Solana transactions found).`,
      'Try pasting an active Solana address or connect Phantom/Solflare to see your home-currency summary.',
    ];
  } else {
    sentences.push(
      `Your Solana wallet is worth ${formatFiat(totalFiat, fiatCode)} (${formatCompactUsd(totalUsd)}) across ${enriched.length} token${enriched.length === 1 ? '' : 's'}, with ${est24hDeltaFiat >= 0 ? 'an estimated gain of +' : 'an estimated dip of -'}${formatFiat(Math.abs(est24hDeltaFiat), fiatCode)} over the last 24 hours.`
    );
    if (biggestMover) {
      sentences.push(
        `Your biggest mover is ${biggestMover.symbol} (${biggestMover.change24h >= 0 ? '+' : ''}${biggestMover.change24h.toFixed(1)}% in 24h), while ${top.symbol} makes up ${topPct.toFixed(0)}% of your total balance.`
      );
    } else if (top) {
      sentences.push(`${top.symbol} makes up ${topPct.toFixed(0)}% of your total wallet value.`);
    }
    const txNote = recentTxCount > 0 ? ` (${recentTxCount} recent on-chain transactions)` : '';
    sentences.push(
      stablePct >= 20
        ? `You keep ${stablePct.toFixed(0)}% in dollar-pegged stablecoins — a comfortable everyday spending cushion${txNote}.`
        : `Only ${stablePct.toFixed(0)}% of your wallet is in stablecoins — your balance will move with crypto market swings${txNote}.`
    );
  }

  return {
    fiatCode: String(fiatCode).toLowerCase(),
    fiatPerUsd,
    totalUsd,
    totalFiat,
    est24hDeltaFiat,
    stablePct,
    topSymbol: top?.symbol || '—',
    topPct,
    holdings: enriched,
    sentences,
  };
}
