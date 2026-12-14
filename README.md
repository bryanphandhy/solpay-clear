# SolPayClear — Everyday Solana Checkout & Plain-English Safety Check

**Live Production App (Vercel + Solana Blinks Server + Wallet Execution):** https://solpay-clear.vercel.app/  
**Live Solana Action / Blink API (`dial.to` Spec v2.2):** https://solpay-clear.vercel.app/api/actions/pay (`https://solpay-clear.vercel.app/actions.json`)  
**GitHub Pages Mirror:** https://bryanphandhy.github.io/solpay-clear/  
**Demo Video (HD, 2m 14s):** https://x.com/BryanPhanMF/status/2132374701028909421  
**Track:** CoinGecko *Long Tail* Hackathon — **Consumer Apps**  
**License:** MIT · **Runtime Dependencies:** `0` (`Node >= 20`, pure ESM + Solana Wire Tx Builder + ISO/IEC 18004 SVG QR engine) · **Tests:** `34 / 34` passing

> *"Crypto that speaks plain English."*  
> Price a bill in **11 local fiat currencies** (`USD`, `EUR`, `GBP`, `VND`, `JPY`, `SGD`, `MYR`, `PHP`, `NGN`, `AUD`, `CAD`) and let customers pay with **any Solana token** settled cleanly in **USDC** via scannable Solana Pay QR & Blinks — or paste any Solana token address before you buy to get a **5-point traffic-light safety verdict** (`LOOKS SAFE` / `BE CAREFUL` / `HIGH RISK`) and live $100 round-trip cost in plain English.

---

## Live Screenshots

| Everyday Multi-Fiat Checkout & Solana Pay QR | Plain-English Pre-Swap Token Safety Card | Calm Home-Currency Wallet Note |
| :---: | :---: | :---: |
| ![Checkout Light Mode](./docs/01_checkout_light.png) | ![Pre-Swap Safety Check](./docs/02_safety_check.png) | ![Wallet Digest](./docs/03_wallet_digest.png) |

---

## Why SolPayClear? (Designed for Everyday Users — Not 10-Tab Pro Terminals)

Most crypto tools overwhelm normal users with tick charts, basis points, and raw hex addresses. **SolPayClear** hides all the quantitative plumbing in deterministic client-side code and gives everyday users **one clear answer on one calm screen**:

1. **Pay Anyone (`Pay With Any Token`):**
   - A café, freelancer, or shop prices a bill in their own currency (`€24.50`, `₫150,000`, `¥2,800`, `£19.80`, `₱850`, `₦25,000`, etc.).
   - The customer picks any Solana token they hold (`SOL`, `USDC`, `BONK`, `JUP`, `JTO`, `WIF`, `PYTH`, or any pasted SPL mint).
   - SolPayClear converts the local fiat bill via **CoinGecko multi-fiat rates**, checks real **Solana DEX pool liquidity**, quotes the live **Jupiter Swap v1** route into exact USDC, prints the cost in plain English, and renders a **100% standard scannable Solana Pay QR code** + **Solana Blink (`dial.to`)** + **shareable Checkout URL (`?pay=1&amt=...`)** + **unsigned Solana VersionedTransaction preview** (dry-run only; never auto-signed!).
2. **Check Before Buying (`Pre-Swap Token Safety Card`):**
   - Paste any Solana token address (or pick from live trending Solana pools).
   - Returns an instant **0–100 Traffic-Light Verdict** (`LOOKS SAFE` / `BE CAREFUL` / `HIGH RISK`) answering the 5 questions beginners actually ask:
     1. *Can someone print infinite tokens or freeze my wallet?* (Mint & Freeze Authority check)
     2. *Is there enough real liquidity to sell later?* (Tracked Solana DEX pool TVL & oldest pool age)
     3. *Are insiders holding too much?* (Top-holder share, wallet count & organic score)
     4. *Are people panic-selling right now?* (1h & 24h live buy/sell flow & price change)
     5. *What does a live $100 buy-and-sell actually return?* (Live Jupiter Swap v1 round-trip test)
   - Includes **1-click Copy Plain-English Card** for Telegram/X and **shareable deep links (`?check=<mint>`)**.
3. **My Wallet Note (`Plain-English Home-Currency Digest`):**
   - Connect Phantom/Solflare or paste any Solana address + pick your home currency → generates a calm 3-sentence wallet note showing total value in local money, 24h estimated gain/dip, biggest mover, and stablecoin spending cushion.

---

## How CoinGecko API Is Used

All market pricing, local currency conversions, and Solana DEX pool health telemetry are powered directly by **CoinGecko API & CoinGecko Onchain (GeckoTerminal)** with dual paced queues, `localStorage` SWR caching, in-flight deduplication, and an optional browser-only Demo/Analyst/Pro API key setting (`sessionStorage` only — never committed):

| Module | CoinGecko Endpoint | What It Drives |
| :--- | :--- | :--- |
| **Multi-Fiat Checkout & Wallet Pricing** | `GET /api/v3/simple/price?ids=...&vs_currencies=usd,eur,gbp,vnd,jpy,sgd,myr,php,ngn,aud,cad&include_24hr_change=true` | 1 single batched request powering live conversion across 11 global fiat currencies + 24h changes |
| **Token Identity & Metadata** | `GET /networks/solana/tokens/{mint}/info` | Token name, symbol, decimals, official icon, CoinGecko ID & metadata for any pasted SPL mint |
| **Pool Liquidity Depth & Age** | `GET /networks/solana/tokens/{mint}/pools` | Aggregate Solana DEX TVL, oldest pool creation date, 1h & 24h buy/sell counts and 24h price change |
| **Live Trending Discovery** | `GET /networks/solana/trending_pools` | 1-click quick-check chips for active trending Solana tokens |

---

## How Solana Is Used

- **Solana Pay Transfer Requests (`solana:<recipient>?amount=...&spl-token=EPjFW...`):** Built from scratch with an embedded zero-dependency **ISO/IEC 18004 QR Code SVG encoder** (`src/qr.js`) so Phantom & Solflare mobile apps scan checkout codes directly.
- **Solana Actions / Blinks:** Every checkout generates a clickable `https://dial.to/?action=...` Blink link plus shareable URL deep links (`?pay=...`, `?check=<mint>`, `?wallet=<addr>`).
- **Live Jupiter Swap v1 (`/swap/v1/quote` & `POST /swap/v1/swap`):** Computes real multi-hop swap routes into USDC, measures real $100 buy→sell round-trip friction, and builds a live serialized **unsigned Solana `VersionedTransaction`** preview (zero custody, never auto-signed).
- **Live Jupiter Tokens v2 & Ultra Balances + Solana Mainnet RPC (`getSignaturesForAddress`):** Verifies Mint/Freeze Authority locks, top-holder concentration, live wallet token balances, and recent on-chain transaction activity.
- **Browser Wallet Connect:** Native Phantom / Solflare browser connection for one-click wallet digest and transaction preview.

---

## Quick Start (Zero Dependencies — Runs in <5 Seconds)

```bash
git clone https://github.com/bryanphandhy/solpay-clear.git
cd solpay-clear
cp .env.example .env   # optional — works out-of-the-box with NO API keys!
npm run check          # syntax check + 32 deterministic unit tests
npm run dev            # opens at http://127.0.0.1:4174/
```

Requires **Node.js `>= 20.0.0`**. Zero `npm install` needed!

---

## Architecture & Test Verification

```text
solpay-clear/
├── index.html                  # Light Mode default consumer UI + Moon Night toggle
├── server.mjs                  # Zero-dependency static dev server
├── .env.example                # Optional CoinGecko key template (zero secrets)
├── src/
│   ├── qr.js                   # Zero-dependency ISO/IEC 18004 QR Code SVG engine (GF(256) RS)
│   ├── math/consumer.js        # Pure deterministic fiat conversion, safety scoring & wallet digest
│   ├── api/client.js           # Paced CoinGecko + GeckoTerminal + Jupiter + Solana RPC SWR client
│   ├── app.js                  # Interactive checkout, token safety & wallet digest controller
│   └── styles.css              # CoinGecko Moon Light & Dark responsive CSS (0px overflow)
├── test/consumer.test.mjs      # 32 deterministic unit tests (fiat, QR, safety score, wallet note)
└── .github/workflows/pages.yml # Automated CI test gate + GitHub Pages deploy
```

---

## Attribution

Market pricing, global fiat exchange rates, and Solana on-chain pool data are **Powered by [CoinGecko API](https://www.coingecko.com/en/api)**, with live Solana swap routing and token authority audits by Jupiter and Solana Mainnet RPC.
