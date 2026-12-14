import {
  USDC_MINT,
  SOL_MINT,
  SUPPORTED_FIATS,
  PAY_TOKENS,
  isValidSolanaAddress,
  formatFiat,
  formatCompactUsd,
  formatTokenAmount,
  assessCheckoutQuote,
  buildSolanaPayUri,
  scoreTokenSafety,
  summarizeWalletDigest,
} from './math/consumer.js';
import {
  telemetry,
  getApiConfig,
  setApiConfig,
  getBlinkApiOrigin,
  fetchMultiFiatPrices,
  fetchTokenOnchainInfo,
  fetchTokenPools,
  fetchTrendingSolanaPools,
  fetchJupiterTokenAudit,
  fetchJupiterQuote,
  fetchRoundTrip100,
  buildJupiterSwapPreview,
  requestBlinkTransaction,
  verifyOnChainReceipt,
  fetchWalletBalances,
  fetchJupiterPrices,
  fetchSolanaRecentTxCount,
} from './api/client.js';
import { renderQrSvg } from './qr.js';

const $ = (id) => document.getElementById(id);

const state = {
  cgPrices: null,
  selectedToken: PAY_TOKENS[0],
  connectedWallet: null,
  lastCheckout: null,
  lastJupQuote: null,
  lastSafety: null,
  trendingLoaded: false,
  quoteSeq: 0,
};

function esc(s) {
  return String(s ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function showBanner(msg, autoHideMs = 0) {
  const el = $('statusBanner');
  if (!msg) {
    el.classList.add('hidden');
    el.textContent = '';
    return;
  }
  el.textContent = msg;
  el.classList.remove('hidden');
  if (autoHideMs > 0) {
    setTimeout(() => {
      if (el.textContent === msg) el.classList.add('hidden');
    }, autoHideMs);
  }
}

function updateTelemetryFooter() {
  const cfg = getApiConfig();
  $('footerTelemetry').textContent = `Tier: ${cfg.tier.toUpperCase()} · Live: ${telemetry.liveCalls} · Cache: ${telemetry.cacheHits}`;
}

function populateFiatSelects() {
  const html = SUPPORTED_FIATS.map(
    (f) => `<option value="${f.code}">${f.code.toUpperCase()} (${f.symbol}) · ${f.name}</option>`
  ).join('');
  $('billFiat').innerHTML = html;
  $('walletFiat').innerHTML = html;
  $('billFiat').value = 'eur';
  $('walletFiat').value = 'usd';
}

function renderTokenPicker() {
  const box = $('tokenPicker');
  box.innerHTML = PAY_TOKENS.map((t) => {
    const px = state.cgPrices?.[t.cgId]?.usd;
    const active = state.selectedToken.mint === t.mint ? 'active' : '';
    const pxStr = Number.isFinite(px)
      ? px >= 1
        ? `$${px.toFixed(2)}`
        : `$${px.toPrecision(3)}`
      : 'Live';
    return `<button class="token-btn ${active}" data-mint="${t.mint}" type="button">
      <span class="token-sym">${esc(t.symbol)}</span>
      <span class="token-px mono">${pxStr}</span>
    </button>`;
  }).join('');

  box.querySelectorAll('.token-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const found = PAY_TOKENS.find((t) => t.mint === btn.dataset.mint);
      if (found) {
        state.selectedToken = found;
        $('customPayMint').value = '';
        renderTokenPicker();
        refreshCheckout();
      }
    });
  });
}

function setActiveTab(tabName) {
  document.querySelectorAll('.mode-pill').forEach((b) => {
    const on = b.dataset.tab === tabName;
    b.classList.toggle('active', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  document.querySelectorAll('.view-panel').forEach((p) => {
    p.classList.toggle('active', p.id === `panel-${tabName}`);
  });
  if (tabName === 'check') {
    if (!state.trendingLoaded) loadTrendingQuickPicks();
    if (!state.lastSafety) runSafetyCheck($('safetyMintInput').value.trim() || 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263');
  }
  if (tabName === 'wallet' && $('walletResultCard').querySelector('.empty-state')) {
    runWalletScan();
  }
}

async function ensurePrices() {
  if (state.cgPrices) return state.cgPrices;
  const res = await fetchMultiFiatPrices();
  updateTelemetryFooter();
  if (res.ok && res.data && res.data['usd-coin']) {
    state.cgPrices = res.data;
    const solUsd = state.cgPrices.solana?.usd;
    $('liveRatePill').textContent = solUsd ? `SOL $${solUsd.toFixed(2)} · Live CoinGecko` : 'Live CoinGecko';
    renderTokenPicker();
    if (res.stale) showBanner('Showing cached CoinGecko rates while public API cools down.', 5000);
    return state.cgPrices;
  }
  showBanner(res.error || 'Could not reach CoinGecko right now — please retry in a few seconds.');
  return null;
}

let checkoutTimer = null;
function scheduleCheckoutRefresh() {
  clearTimeout(checkoutTimer);
  checkoutTimer = setTimeout(refreshCheckout, 280);
}

async function refreshCheckout() {
  const seq = ++state.quoteSeq;
  const prices = await ensurePrices();
  if (!prices || seq !== state.quoteSeq) return;

  const fiatAmount = Number($('billAmount').value);
  const fiatCode = $('billFiat').value;
  const label = $('billLabel').value.trim() || 'SolPayClear Checkout';
  const merchant = $('merchantAddr').value.trim();
  const token = state.selectedToken;

  // Immediate instant estimate from CoinGecko multi-fiat prices (zero waiting!)
  let quote = assessCheckoutQuote({ fiatAmount, fiatCode, token, cgPrices: prices });
  if (!quote.ok) {
    $('quoteCustomerSend').textContent = 'Enter a valid amount';
    $('quotePlainEnglish').textContent = quote.error;
    return;
  }
  renderCheckoutCard(quote, label, merchant);

  if (token.mint === USDC_MINT) {
    state.lastCheckout = quote;
    state.lastJupQuote = null;
    return;
  }

  // Enrich gently with live Jupiter Swap v1 quote + CoinGecko Onchain pool liquidity
  const approxInRaw = Math.max(1, Math.round(quote.customerTokenQty * Math.pow(10, token.decimals)));
  const [jupRes, poolsRes] = await Promise.all([
    fetchJupiterQuote({ inputMint: token.mint, outputMint: USDC_MINT, amountRaw: approxInRaw, slippageBps: 50 }),
    fetchTokenPools(token.mint),
  ]);
  updateTelemetryFooter();
  if (seq !== state.quoteSeq) return;

  const poolList = poolsRes.ok && Array.isArray(poolsRes.data?.data) ? poolsRes.data.data : [];
  const totalPoolLiq = poolList.reduce((acc, p) => acc + Math.max(0, Number(p?.attributes?.reserve_in_usd || 0)), 0);
  const jupQuote = jupRes.ok ? jupRes.data : null;
  state.lastJupQuote = jupQuote;

  quote = assessCheckoutQuote({
    fiatAmount,
    fiatCode,
    token,
    cgPrices: prices,
    poolLiquidityUsd: totalPoolLiq,
    jupQuote,
  });
  state.lastCheckout = quote;
  if (quote.ok) renderCheckoutCard(quote, label, merchant);
}

function renderCheckoutCard(quote, label, merchant) {
  $('quoteCustomerSend').textContent = formatTokenAmount(quote.customerTokenQty, quote.tokenSymbol);
  $('quoteMerchantGets').textContent = `Settles ${quote.usdcAmount.toFixed(2)} USDC (${formatFiat(quote.fiatAmount, quote.fiatCode)}) · ${quote.routeSummary}`;
  $('quotePlainEnglish').textContent = quote.plainSentence;

  const healthTone = quote.liquidityHealth === 'PLENTY' ? 'safe' : quote.liquidityHealth === 'MODERATE' ? 'warn' : 'danger';
  const healthLabel = quote.liquidityHealth === 'PLENTY' ? '● Ready to Pay' : quote.liquidityHealth === 'MODERATE' ? '● Moderate Depth' : '● Thin Liquidity';
  $('liqHealthBadge').className = `verdict-pill ${healthTone}`;
  $('liqHealthBadge').textContent = healthLabel;
  $('liqMessageBox').className = `info-strip ${healthTone}`;
  $('liqMessageText').textContent = quote.liquidityMessage;

  const payUriRes = buildSolanaPayUri({
    recipient: isValidSolanaAddress(merchant) ? merchant : 'HJUSU7uADvXj9SRrj4a79Ueov2sMRoCvC41bwrU4ZuyM',
    amount: quote.usdcAmount,
    splToken: USDC_MINT,
    label,
    message: `${formatFiat(quote.fiatAmount, quote.fiatCode)} paid via ${quote.tokenSymbol}`,
  });

  if (payUriRes.ok) {
    const qr = renderQrSvg(payUriRes.uri, { pixelSize: 168 });
    $('qrBox').innerHTML = qr.svg;
    const blinkQs = new URLSearchParams({
      to: isValidSolanaAddress(merchant) ? merchant : 'HJUSU7uADvXj9SRrj4a79Ueov2sMRoCvC41bwrU4ZuyM',
      amt: String(quote.fiatAmount),
      ccy: quote.fiatCode,
      label,
      token: quote.tokenSymbol,
    });
    const actionUrl = `${getBlinkApiOrigin()}/api/actions/pay?${blinkQs.toString()}`;
    $('btnOpenBlink').href = `https://dial.to/?action=${encodeURIComponent(`solana-action:${actionUrl}`)}`;
    $('btnOpenBlink').dataset.uri = actionUrl;
  }

  $('checkoutMathDetails').textContent = [
    `CoinGecko Rate: 1 USDC = ${quote.fiatPerUsdc} ${quote.fiatCode.toUpperCase()}`,
    `${quote.tokenSymbol} Spot (CoinGecko): $${quote.tokenUsd}`,
    `Quote Source: ${quote.quoteSource}`,
    `Price Impact / Spread: ${quote.priceImpactPct.toFixed(3)}% (${formatFiat(quote.swapFeeFiat, quote.fiatCode)})`,
    `Tracked Solana Pool Depth: ${quote.poolLiquidityUsd ? formatCompactUsd(quote.poolLiquidityUsd) : 'Direct USDC / Jupiter'}`,
    `Solana Actions Blink API: ${$('btnOpenBlink').dataset.uri || ''}`,
    `Solana Pay URI: ${payUriRes.ok ? payUriRes.uri : payUriRes.error}`,
  ].join('\n');
}

async function handleCustomPayMint() {
  const mint = $('customPayMint').value.trim();
  if (!isValidSolanaAddress(mint)) {
    showBanner('Please paste a valid Solana token mint address (Base58, 32–44 chars).', 4000);
    return;
  }
  showBanner('Looking up token on CoinGecko Onchain & Jupiter…');
  const [jupTok, gtInfo] = await Promise.all([fetchJupiterTokenAudit(mint), fetchTokenOnchainInfo(mint)]);
  updateTelemetryFooter();
  const jt = jupTok.ok ? jupTok.data : null;
  const gi = gtInfo.ok ? gtInfo.data?.attributes : null;
  const sym = (gi?.symbol || jt?.symbol || 'TOKEN').toUpperCase();
  const decimals = Number(gi?.decimals ?? jt?.decimals ?? 6);
  const usdPrice = Number(jt?.usdPrice || 0);
  if (!usdPrice) {
    showBanner('Could not find an active USD price for this mint on Solana.', 5000);
    return;
  }
  state.selectedToken = { symbol: sym, name: gi?.name || jt?.name || sym, cgId: gi?.coingecko_coin_id || '', mint, decimals, usdPrice };
  document.querySelectorAll('.token-btn').forEach((b) => b.classList.remove('active'));
  showBanner(`Switched payment token to ${sym} ($${usdPrice < 0.01 ? usdPrice.toPrecision(3) : usdPrice.toFixed(4)}).`, 3500);
  refreshCheckout();
}

async function handleBuildSwapTxPreview() {
  const box = $('txPreviewBox');
  if (!state.lastCheckout) return;
  const pubkey = state.connectedWallet || $('merchantAddr').value.trim();
  if (!isValidSolanaAddress(pubkey)) {
    showBanner('Connect a wallet or enter a valid Solana address to build the unsigned transaction.', 4000);
    return;
  }
  box.classList.remove('hidden');
  box.textContent = 'Requesting live unsigned Solana Mainnet transaction from SolPayClear Blink API…';
  const blinkTx = await requestBlinkTransaction({
    merchant: $('merchantAddr').value.trim(),
    fiatAmount: state.lastCheckout.fiatAmount,
    fiatCode: state.lastCheckout.fiatCode,
    label: $('billLabel').value.trim() || 'SolPayClear Checkout',
    tokenSymbol: state.lastCheckout.tokenSymbol,
    payerPubkey: pubkey,
  });
  if (blinkTx.ok) {
    const rawLen = Math.floor((blinkTx.transactionBase64.length * 3) / 4);
    box.innerHTML = `<strong>Live Solana Blink Transaction Built (Zero Auto-Sign):</strong><br/>
      ${esc(blinkTx.message)}<br/>
      Wire Size: <code>${rawLen} bytes</code> · Payer: <code>${esc(pubkey.slice(0, 6))}…${esc(pubkey.slice(-4))}</code><br/>
      Base64 prefix: <code>${esc(blinkTx.transactionBase64.slice(0, 64))}…</code>`;
    return;
  }
  if (!state.lastJupQuote) {
    box.textContent = `Blink preview note: ${blinkTx.error}`;
    return;
  }
  const tx = await buildJupiterSwapPreview({ quoteResponse: state.lastJupQuote, userPublicKey: pubkey });
  if (!tx.ok) {
    box.textContent = `Dry-run preview note: ${tx.error}`;
    return;
  }
  box.innerHTML = `<strong>Live Unsigned Solana VersionedTransaction Built (Dry-Run):</strong><br/>
    Size: <code>${tx.byteLength} bytes</code> · Valid until block <code>${tx.lastValidBlockHeight}</code><br/>
    Payload prefix: <code>${esc(tx.swapTransactionBase64.slice(0, 64))}…</code>`;
}

function base64ToUint8Array(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

async function handlePayWithWallet() {
  if (!state.lastCheckout) return;
  const provider = window.phantom?.solana || window.solflare || window.backpack || window.solana;
  if (!provider) {
    showBanner('No browser wallet extension found — opening the Blink transaction preview & dial.to link below instead!', 4500);
    await handleBuildSwapTxPreview();
    return;
  }
  const box = $('txPreviewBox');
  box.classList.remove('hidden');
  try {
    if (!state.connectedWallet) {
      const resp = await provider.connect();
      const pk = resp?.publicKey?.toString?.() || provider.publicKey?.toString?.();
      if (pk && isValidSolanaAddress(pk)) {
        state.connectedWallet = pk;
        $('btnWallet').textContent = `${pk.slice(0, 4)}…${pk.slice(-4)}`;
      }
    }
    const payer = state.connectedWallet;
    if (!payer) throw new Error('Wallet public key unavailable');

    box.textContent = 'Building live transaction from /api/actions/pay with CoinGecko FX…';
    const blinkTx = await requestBlinkTransaction({
      merchant: $('merchantAddr').value.trim(),
      fiatAmount: state.lastCheckout.fiatAmount,
      fiatCode: state.lastCheckout.fiatCode,
      label: $('billLabel').value.trim() || 'SolPayClear Checkout',
      tokenSymbol: state.lastCheckout.tokenSymbol,
      payerPubkey: payer,
    });
    if (!blinkTx.ok) throw new Error(blinkTx.error);

    const bytes = base64ToUint8Array(blinkTx.transactionBase64);
    const solWeb3 = window.solanaWeb3;
    const txObj = solWeb3?.VersionedTransaction
      ? solWeb3.VersionedTransaction.deserialize(bytes)
      : null;

    if (!txObj || typeof provider.signAndSendTransaction !== 'function') {
      box.innerHTML = `<strong>Unsigned Blink Transaction Ready (${bytes.length} bytes):</strong> ${esc(blinkTx.message)}<br/>
        Use Phantom/Solflare via <a href="${esc($('btnOpenBlink').href)}" target="_blank" rel="noopener">dial.to Blink ↗</a> to complete wallet signing.`;
      return;
    }

    box.textContent = 'Awaiting explicit approval in your Solana wallet…';
    const sent = await provider.signAndSendTransaction(txObj);
    const sig = sent?.signature || String(sent || '');
    $('receiptSigInput').value = sig;
    box.innerHTML = `<strong>Payment Submitted!</strong><br/>Signature: <a href="https://solscan.io/tx/${esc(sig)}" target="_blank" rel="noopener"><code>${esc(sig)}</code> ↗</a>`;
    showBanner('Transaction broadcast! Verifying confirmation on Solana Mainnet…', 5000);
    await handleVerifyReceipt(sig);
  } catch (e) {
    box.innerHTML = `<strong>Wallet Payment Cancelled / Notice:</strong> ${esc(e?.message || 'User cancelled wallet confirmation.')}`;
  }
}

async function handleVerifyReceipt(explicitSig) {
  const sig = String(explicitSig || $('receiptSigInput').value || '').trim();
  const out = $('receiptVerifyOut');
  out.classList.remove('hidden');
  if (!sig) {
    out.textContent = 'Paste a Solana transaction signature above first.';
    return;
  }
  out.textContent = 'Querying Solana Mainnet RPC getTransaction…';
  const res = await verifyOnChainReceipt(sig);
  if (!res.ok) {
    out.textContent = `Verification note: ${res.error || 'Not found yet'}`;
    return;
  }
  out.innerHTML = `<strong>${res.confirmed ? '✅ CONFIRMED ON SOLANA MAINNET' : '⚠️ ON-CHAIN ERROR'}</strong><br/>
    Slot: <code>${res.slot}</code> · Time: <code>${esc(res.blockTimeIso || 'n/a')}</code><br/>
    Payer: <code>${esc(res.payer)}</code> · Fee: <code>${res.feeSol} SOL</code><br/>
    <a href="${esc(res.solscanUrl)}" target="_blank" rel="noopener">Inspect on Solscan ↗</a>`;
}

// ==================== VIEW 2: PRE-SWAP TOKEN SAFETY ====================
async function loadTrendingQuickPicks() {
  state.trendingLoaded = true;
  const res = await fetchTrendingSolanaPools();
  updateTelemetryFooter();
  if (!res.ok || !Array.isArray(res.data?.data)) return;
  const seen = new Set();
  const picks = [];
  for (const pool of res.data.data) {
    const id = pool?.relationships?.base_token?.data?.id || '';
    const mint = id.startsWith('solana_') ? id.slice(7) : '';
    const label = String(pool?.attributes?.name || '').split('/')[0].trim();
    if (mint && isValidSolanaAddress(mint) && label && !seen.has(mint) && picks.length < 5) {
      seen.add(mint);
      picks.push({ mint, label });
    }
  }
  if (!picks.length) return;
  $('trendingPickRow').classList.remove('hidden');
  $('trendingPickList').innerHTML = picks
    .map((p) => `<button class="chip-token" data-mint="${esc(p.mint)}" type="button">${esc(p.label)}</button>`)
    .join('');
  $('trendingPickList').querySelectorAll('.chip-token').forEach((b) => {
    b.addEventListener('click', () => {
      $('safetyMintInput').value = b.dataset.mint;
      runSafetyCheck(b.dataset.mint);
    });
  });
}

async function runSafetyCheck(rawMint) {
  const mint = String(rawMint || '').trim();
  if (!isValidSolanaAddress(mint)) {
    showBanner('Please enter a valid Solana Base58 token address.', 4000);
    return;
  }
  $('safetyMintInput').value = mint;
  const card = $('safetyResultCard');
  card.innerHTML = `<div class="empty-state">Running live 5-point safety check on CoinGecko Onchain + Jupiter…</div>`;

  const [infoRes, poolsRes, jupRes, rtRes] = await Promise.all([
    fetchTokenOnchainInfo(mint),
    fetchTokenPools(mint),
    fetchJupiterTokenAudit(mint),
    fetchRoundTrip100(mint),
  ]);
  updateTelemetryFooter();

  const report = scoreTokenSafety({
    mint,
    tokenInfo: infoRes.ok ? infoRes.data?.attributes : null,
    jupToken: jupRes.ok ? jupRes.data : null,
    pools: poolsRes.ok && Array.isArray(poolsRes.data?.data) ? poolsRes.data.data : [],
    roundTrip: rtRes.ok ? rtRes : null,
  });
  state.lastSafety = report;

  const iconHtml = report.imageUrl
    ? `<img class="token-avatar" src="${esc(report.imageUrl)}" alt="${esc(report.symbol)}" />`
    : `<div class="token-avatar" style="display:grid;place-items:center;font-weight:800;">${esc(report.symbol.slice(0, 2))}</div>`;

  const statusEmoji = (st) => (st === 'safe' ? '✅' : st === 'warn' ? '⚠️' : '🚨');
  const pxLabel = report.priceUsd > 0
    ? (report.priceUsd < 0.01 ? `$${report.priceUsd.toPrecision(4)}` : `$${report.priceUsd.toFixed(4)}`)
    : 'Price n/a';

  card.innerHTML = `
    <div class="safety-hero ${report.verdictTone}">
      <div class="safety-id">
        ${iconHtml}
        <div>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <h2 style="margin:0;">${esc(report.name)} (${esc(report.symbol)})</h2>
            <span class="verdict-pill ${report.verdictTone}">${esc(report.verdict)}</span>
          </div>
          <div style="font-size:13.5px;margin-top:4px;">${esc(report.summaryHeadline)}</div>
          <div class="mono" style="font-size:12px;color:var(--text-muted);margin-top:4px;">${pxLabel} · Pool TVL: ${formatCompactUsd(report.totalTvl)}</div>
        </div>
      </div>
      <div class="score-ring">
        <div class="score-num">${report.score}</div>
        <div class="score-cap">out of 100</div>
      </div>
    </div>

    <div class="checks-grid">
      ${report.checks.map((c) => `
        <div class="check-item ${c.status}">
          <div class="check-title">${statusEmoji(c.status)} ${esc(c.title)}</div>
          <p class="check-plain">${esc(c.plain)}</p>
          <div class="check-detail mono">${esc(c.detail)}</div>
        </div>
      `).join('')}
    </div>

    <div class="qr-buttons">
      <button id="btnCopySafetyCard" class="btn-primary" type="button">Copy Plain-English Card</button>
      <button id="btnCopySafetyLink" class="btn-soft" type="button">Copy Share Link</button>
      <a class="btn-soft" href="https://solscan.io/token/${encodeURIComponent(mint)}" target="_blank" rel="noopener">Verify on Solscan ↗</a>
      <button id="btnPayWithCheckedToken" class="btn-soft" type="button">Pay With ${esc(report.symbol)}</button>
    </div>
  `;

  $('btnCopySafetyCard').addEventListener('click', () => copyText(report.shareText, 'Copied plain-English safety summary!'));
  $('btnCopySafetyLink').addEventListener('click', () => {
    const u = `${location.origin}${location.pathname}?check=${encodeURIComponent(mint)}`;
    copyText(u, 'Copied shareable token check link!');
  });
  $('btnPayWithCheckedToken').addEventListener('click', () => {
    $('customPayMint').value = mint;
    setActiveTab('pay');
    handleCustomPayMint();
  });
}

// ==================== VIEW 3: PLAIN-ENGLISH WALLET DIGEST ====================
async function runWalletScan() {
  const wallet = $('walletInput').value.trim();
  if (!isValidSolanaAddress(wallet)) {
    showBanner('Please paste a valid Solana wallet address (Base58).', 4000);
    return;
  }
  const fiatCode = $('walletFiat').value;
  const card = $('walletResultCard');
  card.innerHTML = `<div class="empty-state">Reading wallet holdings on Solana Mainnet &amp; pricing in ${esc(fiatCode.toUpperCase())} via CoinGecko…</div>`;

  const [prices, balRes, txRes] = await Promise.all([
    ensurePrices(),
    fetchWalletBalances(wallet),
    fetchSolanaRecentTxCount(wallet),
  ]);
  updateTelemetryFooter();

  if (!prices) {
    card.innerHTML = `<div class="empty-state">CoinGecko currency rates are temporarily cooling down — retry in a moment.</div>`;
    return;
  }

  const rawBal = balRes.ok && balRes.data && typeof balRes.data === 'object' ? balRes.data : {};
  const knownByMint = new Map(PAY_TOKENS.map((t) => [t.mint, t]));
  const extraSymbols = {
    J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn: 'JitoSOL',
    mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So: 'mSOL',
    Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB: 'USDT',
    bSo13r4TkiE4KumL71LsHTPpL2euBYLFx6h9HP3piy1: 'bSOL',
    '27G8MtK7VtTcCHkpASjSDdkWWYfoqT6ggEuKidVJidD4': 'JLP',
  };
  const mintEntries = [];

  for (const [k, v] of Object.entries(rawBal)) {
    const uiAmount = Number(v?.uiAmount ?? v?.amount ?? 0);
    if (!Number.isFinite(uiAmount) || uiAmount <= 0) continue;
    const mint = k === 'SOL' ? SOL_MINT : k;
    mintEntries.push({
      mint,
      symbol: k === 'SOL' ? 'SOL' : (knownByMint.get(mint)?.symbol || extraSymbols[mint] || `${mint.slice(0, 4)}…${mint.slice(-3)}`),
      amount: uiAmount,
    });
  }

  const jupPxRes = await fetchJupiterPrices(mintEntries.map((m) => m.mint));
  updateTelemetryFooter();
  const jupPx = jupPxRes.ok && jupPxRes.data ? jupPxRes.data : {};

  const holdings = mintEntries.map((m) => {
    const known = knownByMint.get(m.mint);
    const pxObj = jupPx[m.mint] || {};
    const usdPrice = Number(pxObj.usdPrice || (known ? prices[known.cgId]?.usd : 0) || 0);
    const change24hPct = Number(pxObj.priceChange24h ?? (known ? prices[known.cgId]?.usd_24h_change : 0) ?? 0);
    return {
      mint: m.mint,
      symbol: m.symbol,
      amount: m.amount,
      usdPrice,
      valueUsd: m.amount * usdPrice,
      change24hPct,
    };
  });

  const digest = summarizeWalletDigest({
    holdings,
    fiatCode,
    cgPrices: prices,
    recentTxCount: txRes.count || 0,
  });

  const rowsHtml = digest.holdings.slice(0, 12).map((h) => `
    <tr>
      <td><strong>${esc(h.symbol)}</strong></td>
      <td class="num-col mono">${formatTokenAmount(h.amount, '')}</td>
      <td class="num-col mono">${formatFiat(h.valueFiat, fiatCode)}</td>
      <td class="num-col mono" style="color:${h.change24h >= 0 ? 'var(--safe-ink)' : 'var(--danger-ink)'};">${h.change24h >= 0 ? '+' : ''}${h.change24h.toFixed(1)}%</td>
    </tr>
  `).join('');

  card.innerHTML = `
    <div class="card-head">
      <div>
        <h2>Plain-English Wallet Note</h2>
        <div class="mono" style="font-size:12px;color:var(--text-muted);">${esc(wallet.slice(0, 8))}…${esc(wallet.slice(-6))} · Priced in ${esc(fiatCode.toUpperCase())}</div>
      </div>
      <span class="verdict-pill ${digest.stablePct >= 20 ? 'safe' : 'warn'}">${formatFiat(digest.totalFiat, fiatCode)} Total</span>
    </div>

    <div class="digest-letter">
      ${digest.sentences.map((s) => `<p>${esc(s)}</p>`).join('')}
    </div>

    ${digest.holdings.length ? `
      <div class="table-wrap">
        <table class="clean-table">
          <thead>
            <tr>
              <th>Token</th>
              <th class="num-col">Balance</th>
              <th class="num-col">Value (${esc(fiatCode.toUpperCase())})</th>
              <th class="num-col">24h Move</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
    ` : ''}

    <div class="qr-buttons" style="margin-top:16px;">
      <button id="btnCopyWalletDigest" class="btn-primary" type="button">Copy Note</button>
      <a class="btn-soft" href="https://solscan.io/account/${encodeURIComponent(wallet)}" target="_blank" rel="noopener">View on Solscan ↗</a>
    </div>
  `;

  $('btnCopyWalletDigest').addEventListener('click', () => {
    copyText(`SolPayClear Wallet Note (${fiatCode.toUpperCase()}):\n${digest.sentences.join('\n')}`, 'Copied plain-English wallet note!');
  });
}

// ==================== UTILITIES, WALLET CONNECT & URL DEEP LINKS ====================
async function copyText(text, toast) {
  try {
    await navigator.clipboard.writeText(text);
    showBanner(toast, 3000);
  } catch {
    showBanner('Copy blocked by browser — you can highlight and copy manually.', 3500);
  }
}

async function connectWallet() {
  const provider = window.phantom?.solana || window.solflare || window.solana;
  if (!provider) {
    showBanner('No browser Solana wallet detected — you can still paste any address or scan the QR with Phantom/Solflare mobile!', 5000);
    return;
  }
  try {
    const resp = await provider.connect();
    const pk = resp?.publicKey?.toString?.() || provider.publicKey?.toString?.();
    if (pk && isValidSolanaAddress(pk)) {
      state.connectedWallet = pk;
      $('btnWallet').textContent = `${pk.slice(0, 4)}…${pk.slice(-4)}`;
      $('walletInput').value = pk;
      showBanner(`Connected Solana wallet ${pk.slice(0, 6)}…${pk.slice(-4)} (read-only until you explicitly approve a transaction).`, 4000);
    }
  } catch (e) {
    showBanner(`Wallet connection cancelled: ${e?.message || 'user rejected'}`, 3500);
  }
}

function toggleTheme() {
  const root = document.documentElement;
  const next = root.dataset.theme === 'dark' ? 'light' : 'dark';
  root.dataset.theme = next;
  $('btnTheme').textContent = next === 'dark' ? '☀️' : '🌙';
}

function applyUrlParams() {
  const sp = new URLSearchParams(location.search);
  if (sp.get('check') && isValidSolanaAddress(sp.get('check'))) {
    $('safetyMintInput').value = sp.get('check');
    setActiveTab('check');
    return;
  }
  if (sp.get('wallet') && isValidSolanaAddress(sp.get('wallet'))) {
    $('walletInput').value = sp.get('wallet');
    if (sp.get('ccy')) $('walletFiat').value = sp.get('ccy').toLowerCase();
    setActiveTab('wallet');
    return;
  }
  if (sp.get('amt')) $('billAmount').value = sp.get('amt');
  if (sp.get('ccy')) $('billFiat').value = sp.get('ccy').toLowerCase();
  if (sp.get('label')) $('billLabel').value = sp.get('label');
  if (sp.get('to') && isValidSolanaAddress(sp.get('to'))) $('merchantAddr').value = sp.get('to');
  if (sp.get('token')) {
    const found = PAY_TOKENS.find((t) => t.symbol.toUpperCase() === sp.get('token').toUpperCase());
    if (found) state.selectedToken = found;
  }
}

function bindEvents() {
  document.querySelectorAll('.mode-pill').forEach((b) => {
    b.addEventListener('click', () => setActiveTab(b.dataset.tab));
  });

  document.querySelectorAll('.chip-preset').forEach((b) => {
    b.addEventListener('click', () => {
      $('billFiat').value = b.dataset.fiat;
      $('billAmount').value = b.dataset.amt;
      $('billLabel').value = b.dataset.label;
      const tok = PAY_TOKENS.find((t) => t.symbol === b.dataset.token);
      if (tok) {
        state.selectedToken = tok;
        renderTokenPicker();
      }
      refreshCheckout();
    });
  });

  $('billAmount').addEventListener('input', scheduleCheckoutRefresh);
  $('billFiat').addEventListener('change', refreshCheckout);
  $('billLabel').addEventListener('input', scheduleCheckoutRefresh);
  $('merchantAddr').addEventListener('input', scheduleCheckoutRefresh);
  $('btnUseCustomMint').addEventListener('click', handleCustomPayMint);
  $('btnPayWallet').addEventListener('click', handlePayWithWallet);
  $('btnBuildTx').addEventListener('click', handleBuildSwapTxPreview);
  $('btnVerifyReceipt').addEventListener('click', () => handleVerifyReceipt());
  $('btnPrintReceipt').addEventListener('click', () => window.print());
  $('btnCopyCheckoutLink').addEventListener('click', () => {
    const p = new URLSearchParams({
      pay: '1',
      amt: $('billAmount').value,
      ccy: $('billFiat').value,
      label: $('billLabel').value.trim(),
      to: $('merchantAddr').value.trim(),
      token: state.selectedToken.symbol,
    });
    copyText(`${location.origin}${location.pathname}?${p.toString()}`, 'Copied shareable checkout link!');
  });

  $('btnRunSafety').addEventListener('click', () => runSafetyCheck($('safetyMintInput').value));
  $('safetyMintInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') runSafetyCheck($('safetyMintInput').value); });
  document.querySelectorAll('.chip-token').forEach((b) => {
    b.addEventListener('click', () => runSafetyCheck(b.dataset.mint));
  });

  $('btnScanWallet').addEventListener('click', runWalletScan);
  $('walletFiat').addEventListener('change', runWalletScan);
  document.querySelectorAll('.chip-wallet').forEach((b) => {
    b.addEventListener('click', () => {
      $('walletInput').value = b.dataset.wallet;
      runWalletScan();
    });
  });

  $('btnWallet').addEventListener('click', connectWallet);
  $('btnTheme').addEventListener('click', toggleTheme);

  $('btnApiModal').addEventListener('click', () => {
    const cfg = getApiConfig();
    $('cgTierInput').value = cfg.tier;
    $('cgKeyInput').value = cfg.key;
    $('apiModal').classList.remove('hidden');
  });
  $('btnCloseApiModal').addEventListener('click', () => $('apiModal').classList.add('hidden'));
  $('btnSaveApiKey').addEventListener('click', () => {
    setApiConfig($('cgKeyInput').value, $('cgTierInput').value);
    state.cgPrices = null;
    $('apiModal').classList.add('hidden');
    updateTelemetryFooter();
    showBanner('Saved CoinGecko API session settings.', 3000);
    refreshCheckout();
  });
  $('btnClearApiKey').addEventListener('click', () => {
    setApiConfig('', 'public');
    $('cgKeyInput').value = '';
    $('cgTierInput').value = 'public';
    state.cgPrices = null;
    $('apiModal').classList.add('hidden');
    updateTelemetryFooter();
    refreshCheckout();
  });
}

populateFiatSelects();
renderTokenPicker();
applyUrlParams();
bindEvents();
refreshCheckout();
