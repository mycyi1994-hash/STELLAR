# Orbit7: the Magnificent Seven in one token, on Stellar

**sMAG7 follows Apple, Microsoft, NVIDIA, Amazon, Meta, Tesla and Alphabet in equal parts. An order fills only when two independent Chainlink sources agree on every stock and the US market is open.**

Stellar has tokenized funds that track US stocks (JQQQ follows the Nasdaq-100), but they sit behind whitelists and $100,000 minimums, and no contract on Stellar can ask whether the US market is open. Orbit7 adds the two pieces any stock product on Soroban needs, and shows them working on a small index anyone can try:

- **MarketClock**: the NYSE calendar as a contract. 24/5 sessions, holidays and early closes for 2026–2035, computed from the exchange rules and checked day by day against `exchange_calendars`.
- **A two-source price guard**: every stock is priced by Chainlink's tokenized-stock NAV on Base and checked against Chainlink's US stock price on Arbitrum. If any pair is more than 3% apart, or either is stale, nothing fills.

**Try it: https://mycyi1994-hash.github.io/STELLAR/** (passkey, $1,000 test dollars, one tap).

Built for Stellar Hacks: Full Orbit (14–29 Dec 2026). **Testnet only.** sMAG7 is a synthetic price exposure, not shares; the test dollars have no value.

## Run it

Needs Node 22.12+.

```bash
npm install
npm run demo
```

`npm run demo` makes a brand-new testnet account, takes $1,000 test dollars from the faucet, buys $100 of sMAG7, waits for the fill at the next confirmed price, sells it back, and prints a link for every transaction. When the market is closed it says so, cancels the order and gets the dollars back.

| Command | What it does |
| --- | --- |
| `npm run web` | The app at http://localhost:5173: passkey account, buy and sell, order tracking, pool |
| `npm run verify` | Checks the live deployment without trusting us: each contract's wasm equals this repo's build, and every stored price equals its Chainlink round on Base or Arbitrum |
| `cargo test` | 30 contract tests, including a 10-year day-by-day calendar check and a 300-step random money-conservation test |
| `npm run deploy` | Your own full deployment on testnet (needs the `stellar` CLI 30.0.1); writes `deployments/testnet.json` |
| `RELAYER_SECRET=S… npm run relay` | The relayer for your deployment |
| `npm run gap` | Recomputes the price guard's limits from two weeks of Chainlink history |
| `npm run chart` | Writes the app's 30-day price history from Chainlink on Base |

## On testnet

| Contract | ID |
| --- | --- |
| Vault and sMAG7 token (SEP-41) | [`CB4573JA…4T7Y`](https://stellar.expert/explorer/testnet/contract/CB4573JAIQS3XQJISLYXD7FAZGS442DZUCTBIPH2KPSQJESNAEQ24T7Y) |
| MarketClock | [`CCHFBEYY…ZXRI`](https://stellar.expert/explorer/testnet/contract/CCHFBEYYKZVKOTLR2IXUBDELYQQUSDWQOB4PL3PJHKODIILAI22BZXRI) |
| Index price relay, Chainlink NAV on Base (SEP-40) | [`CCHAFAMH…6FNB`](https://stellar.expert/explorer/testnet/contract/CCHAFAMH2S3NNIWWPXAEOTMC3ZCWJLJ3XLIA54FJ6TWIS3WLVE656FNB) |
| Check price relay, Chainlink price on Arbitrum (SEP-40) | [`CBYNAUR3…4GS6`](https://stellar.expert/explorer/testnet/contract/CBYNAUR3TC62XAERM7QNXCNNFYNLM2AB6FKTIWSEOMHABUF72QT24GS6) |
| Test dollar with faucet (SEP-41) | [`CDQAYVNW…K6OJ`](https://stellar.expert/explorer/testnet/contract/CDQAYVNWJBOM2QGHDA2XEMMKOBLZ3E7OMHAW4BXPQIFMXQEATEH2K6OJ) |

All IDs, the admin and relayer addresses and the vault's configuration are in [`deployments/testnet.json`](deployments/testnet.json).

First round trip, by `npm run demo` on 14 Dec 2026 with the market open: a [buy order](https://stellar.expert/explorer/testnet/tx/bb46fe78a51d2d187562ccaaa2729aa40766a6bfe7241555b8e8dd3ebca9b1a1) filled by the relayer's `settle` about 50 seconds later at NAV 99.7675, then a [sell order](https://stellar.expert/explorer/testnet/tx/9196b4f4e42de7302e49aa4dfc242083ae5c35267269a2e29989f37df6a7f77d) at the same NAV; $1,000.00 became $999.40 (0.30% fee each way). Every account that has traded so far is ours, made while testing.

## How an order fills

```
Chainlink NAV, Base                         Chainlink US stock price, Arbitrum
(Coinbase AAPL … GOOGL)                     (AAPL / USD … GOOGL / USD)
          │                                             │
          └── relayer: reads both every 30 s, posts each round with its id and time ──┘
                                     ▼
      Index relay  +  Check relay   (a source time only moves forward; one post moves a price ≤ 30%)
                                     ▼
  Vault.settle (anyone may call) fills an order only if
    · MarketClock says the market is open, and every price is from after the last reopening
    · both relays confirmed their prices in the last 5 minutes; the check price is under 2 days old
    · every stock's two prices are within 3%
    · the index price was confirmed at least 20 s after the order was placed
                                     ▼
                        sMAG7 (buy) or dollars (sell)
```

**Why orders, not instant trades.** A relayed price is always a little old. If buys filled at the stored price, anyone watching Base could buy just before a rise reaches Stellar. Here an order fills only at a price confirmed 20 seconds or more after it was placed, and the relayer re-reads any price more than 15 seconds old before posting it. An order can be cancelled until its price has arrived, not after.

**Why market hours.** Tokenized-stock feeds freeze from Friday's close to Sunday evening, then reprice. An order placed on Saturday waits, and fills only at a price set after the reopening, never at Friday's.

**Why 3%.** `npm run gap` replays every Chainlink round from 30 Nov to 12 Dec 2026, minute by minute ([`tools/data/gap-history.json`](tools/data/gap-history.json)). In regular hours the two sources were within 0.59% in 99% of minutes. Overnight the Arbitrum price stays at the last close while the NAV keeps moving, and the gap passed 3% in 10.5% of overnight minutes. So a 3% limit stops 0.05% of regular-hours minutes and pauses fills through large overnight moves until the open confirms them. The oldest check price during feed hours was 23 hours, so the 2-day limit only fires if that feed stops.

**The pool.** The vault holds no shares. Liquidity providers fund a dollar pool and take the other side of every trade: they gain when the index falls, pay when it rises, and keep the 0.30% fees. A buy is refunded if holders' claims would pass 80% of LP equity. If the pool is ever short, buys stop and sellers get a pro-rata share. The admin can pause new buys and LP deposits; sells, cancels and withdrawals cannot be paused.

## The app

One screen. Create an account with a passkey (Face ID, Touch ID, Windows Hello) through Stellar's [Smart Account Kit](https://github.com/stellar/smart-account-kit): no seed phrase, no XLM. A throwaway fee account in the browser, funded by Friendbot, pays testnet fees; it cannot move your money. Pick $25–$250 and press Buy, and three dots follow the order from placed, to price confirmed (a 20-second ring), to filled.

The screen is mostly pictures, not words:

- **The chart** is sMAG7's price over a day, a week or a month, from every Chainlink round of the seven NAV feeds on Base, priced with the vault's units (`npm run chart` builds `web/public/history.json`; the Pages workflow rebuilds it every hour). The last point is the vault's live NAV. Green and red dots are real fills on the vault, a yellow ring marks yours, and a dashed line marks the launch; before it the line shows what the index would have been. Drag across the chart to read any point.
- **The seven stocks** each have a sparkline, a price and a ring that fills as the stock's two price sources drift apart, against the 3% limit. Tap one to chart it.
- **The guard lights** are the vault's own checks: market open, the largest gap between the two sources, and the age of the last confirmed price. Green means orders fill now.
- **Your holdings**: total value, sMAG7 and test dollars, and a donut of the seven stocks inside your sMAG7.

Tap any light for a one-line label. The two buttons in the header open the pool and a one-picture diagram of how an order fills.

Devices without passkeys can use a test key kept in the browser instead.

## What you trust, and what is not done

- **Our relayer** (`GB67…FDXG`) copies prices and must stay online. The contracts stop it from back-dating a price or moving one more than 30% in a post, and a price more than 3% off would have to be faked on both relays to pass the guard. It posts both, so it could. `npm run verify` lets anyone audit every stored price against Chainlink. Removing this trust needs signed reports verified on-chain (Chainlink Data Streams or Pyth Pro on Stellar); both need paid access, so they are not here.
- **Both sources are Chainlink.** They are different feeds on different chains with different inputs (tokenized-stock NAV vs. exchange price), not different oracle networks. We found no third source of these seven prices that is free to read without a key.
- **If the relayer stops, orders wait.** It runs on a schedule in this repository's GitHub Actions (`.github/workflows/relayer.yml`), which can start late. Orders placed while it is down fill when it is back, or can be cancelled.
- **Testnet only.** The contracts and the Smart Account Kit are unaudited. The admin key can pause buys, rotate the relayer and change a relay's per-post move limit.

[SECURITY.md](SECURITY.md) has the threat model and the known edges.

## Timeline

The submission period opened on 14 Dec 2026 at 16:00 UTC. A first version existed before that: a session calendar library, one NAV relay, a vault that traded instantly at the stored price, and a Freighter web app (first testnet transaction at 15:05 UTC). Its history was squashed into the first commit, `de11a0a` (16:33 UTC). Everything after it was written during the submission period: MarketClock, the second price source and the guard, next-price orders, the relayer and verifier, the deployment above, and the passkey app. `git diff de11a0a` shows it.

## Repository

| Path | |
| --- | --- |
| `contracts/session` | NYSE calendar rules (library), tested against `exchange_calendars` for every day of 2026–2035 |
| `contracts/clock` | MarketClock contract |
| `contracts/oracle` | PriceRelay contract (two instances) |
| `contracts/index` | Vault and sMAG7 token |
| `contracts/test-usd`, `contracts/sep41` | Test dollar, and the SEP-41 token code both tokens share |
| `tools` | Relayer, verify, demo, deploy, history and gap calibration |
| `web` | The app (React, Vite) |
| `deployments/testnet.json` | What is deployed |

Toolchain: Rust 1.97 with `wasm32v1-none`, soroban-sdk 30.0.0, stellar CLI 30.0.1, Node 22.12+, @stellar/stellar-sdk 17.5.0. MIT licensed.
