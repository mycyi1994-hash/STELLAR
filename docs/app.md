# The app, and every command

Moved here from the README on 20 Dec 2026.

## Commands

Node 22.12+ for everything below; Rust (see `rust-toolchain.toml`) and the Stellar CLI 30.0.1 only for the contract commands. No command needs a key unless it says so.

| Command | What it does |
| --- | --- |
| `npm run demo` | With the market open: a new testnet account buys $1,000 of testnet USDC on the Stellar DEX with Friendbot XLM, buys $100 of sMAG7, waits for the fill at the next confirmed price, sells it back and prints a link for every transaction (about two minutes). It says what it will send and waits 5 seconds first. `npm run demo -- --dry-run` only reads and simulates. With the market closed or the guard refusing: reads MarketClock, the guard's verdict and `guard.checked_prices()`, prints the reason and the next open, and sends nothing |
| `npm run watchdog` | Is the relayer alive? Reads how long ago each of the three relays was confirmed, the market state, the guard's verdict and the relayer's XLM |
| `npm run refusal -- <hash>` | Decodes a transaction's vault events: `held` and `refund` with their reason as a sentence, `fill` ([evidence.md](evidence.md)) |
| `npm run weekend` | The Friday-close to Sunday-reopen move of each stock and the index in the recorded NAV history ([market.md](market.md#withhold-the-price-or-price-it-247)) |
| `npm run web` | The app at http://localhost:5173 |
| `npm run scenarios` | The guard refusing on-chain: a private copy of the guard and vault with scripted prices ([evidence.md](evidence.md)). Needs the market in session; exits without sending anything when it is closed |
| `npm run verify` | Checks the live deployment without trusting us: each contract's wasm equals this repo's build (`npm run build:deployed` first; it builds the market contracts, then Studio's, which also need the CLI's `additional-libs` feature), and every stored price equals its Chainlink round on Base or Arbitrum or its Binance candle |
| `npm run e2e` | The app in Chromium (Playwright). `app.spec.ts` runs on the live contracts and, unless `E2E_TRADE=0`, puts real test orders on the shared vault: a new passkey account gets USDC, buys, borrows on Blend and repays (or places and cancels while the market is closed), and a Varial (formerly Freighter) wallet connects through Stellar Wallets Kit and trades (a stand-in answers the extension's page messages and signs; the kit and the app are real). The other specs block every network request. CI runs the network-free specs on every push and `app.spec.ts` with orders on the weekday schedule and by hand only |
| `npm run blend -- --demo` | A new account buys sMAG7, posts it on the Blend pool, borrows USDC, is refused more, repays part, and then borrows against 2 test AAPL |
| `npm run test:js` | JavaScript unit tests, also in CI: the SDK, the app's math, and the relayer, watchdog, demo, keeper and hedge tools |
| `cargo test` | The contract tests, including a 10-year day-by-day calendar check, a 300-step random money-conservation test and every checked-arithmetic overflow path; CI fails under 90% line coverage (`cargo llvm-cov`) |
| `cd fuzz && cargo +nightly fuzz run vault` | Fuzzing (`cargo-fuzz`, also in CI): the vault's books, the guard's gap arithmetic (`gap`), the market calendar (`session`) |
| `cargo scout-audit` | CoinFabrik's Scout static analysis, also in CI; every finding class explained in [`audits/SCOUT.md`](../audits/SCOUT.md) |
| `npm run stress` | Scripted load test: 100 testnet wallets on the live vault ([stress.md](stress.md)) |
| `npm run gap` | Recomputes the price guard's limits from two weeks of Chainlink history |
| `npm run backup-history` | Replays Coinbase against Binance minute by minute, 30 Nov to 12 Dec 2026 |
| `npm run economics` | Measures the pool's rules on 12 days of recorded prices ([economics.md](economics.md)) |
| `npm run chart` | Writes the app's 30-day history: both Chainlink sources and the MarketClock's open hours |
| `npm run deploy` | Your own full deployment on testnet (needs the `stellar` CLI 30.0.1); writes `deployments/testnet.json` |
| `RELAYER_SECRET=S… npm run relay` | The relayer for your deployment (needs its key) |

More for operators: [AGENTS.md](../AGENTS.md).

## The app

Create an account with a passkey (Face ID, Touch ID, Windows Hello) through Stellar's [Smart Account Kit](https://github.com/stellar/smart-account-kit): no seed phrase, no XLM. A throwaway fee account in the browser, funded by Friendbot, pays testnet fees and buys your testnet USDC on the Stellar DEX (`pathPaymentStrictReceive` against the XLM/USDC pool, about 20 refills of $1,000 per Friendbot grant); it cannot move your money. When your order's price has arrived, the app calls `settle` itself rather than wait for the relayer. Or connect your own Stellar wallet (Varial, formerly Freighter; LOBSTR, xBull, Albedo, Hana, MetaMask and others) through [Stellar Wallets Kit](https://stellarwalletskit.dev): it signs every transaction and pays its own testnet fees, the app adds the USDC trustline in one signature, and Friendbot funds a new testnet address. Devices without passkeys can also use a test key kept in the browser. Each tab has its own link (`#portfolio`, `#guard`, `#pool`).

- **Market.** sMAG7's price over a day, a week or a month, from every Chainlink round of the seven NAV feeds on Base, priced with the vault's units. The last point is the vault's live NAV; your own fills show as dots (buy or sell), and a dashed line marks the launch. Before the launch the line is an estimate and says so. The seven stocks show as a list (sparkline, price, and the change over the chart's range, labelled under the heading) or a heatmap. Tap a stock to chart its two Chainlink prices, Base solid and Arbitrum dashed, and to see which source prices it now, which one agreed, its weight, gap, value per sMAG7 and round age. Pick $25–$250 and press Buy: three dots follow the order from placed, to price confirmed (a 20-second ring), to filled.
- **Portfolio.** Your total, split into sMAG7, cash, pool and open order; profit and loss on sMAG7 (fees included) worked out from your own fills; the dollars you hold in each of the seven stocks through your sMAG7; a Borrow card for the Blend pool; every action you took, read back from the contracts' events with a link to each transaction; sending and receiving sMAG7 (SEP-41 `transfer`); and another $1,000 of testnet USDC.
- **Guard.** The vault's checks now (market open, largest gap, age of the last confirmed price, the 20-second fill delay, USDC on Reflector); the next two weeks of market hours read live from the MarketClock contract (`status_at`), with the 24 December early close and the 25 December and 1 January holidays; for each stock, the source that prices it, the source that agreed and their gap against the limit; the largest gap between the two Chainlink sources over the last day, week or month with the closed hours shaded; the scripted on-chain run ([evidence.md](evidence.md)); and a diagram of the pipeline with links to every contract.
- **Pool.** How much of the pool holders can claim against the 80% cap, what backs it, LP equity and the price of a pool share, open orders, the next rebalance, and adding or withdrawing your own dollars, with the fee the move pays to the other LPs.
- **Practice** (`#demo`, no wallet, any hour). The same flow as a local simulation at a fixed $100: buy, fill, borrow, repay, sell, and switch a source off or make the sources disagree to watch the order wait. It says what differs from the live vault.
- **Studio** (optional): a builder playground deployed separately, on an older guard ([studio.md](studio.md)).

The charts come from `web/public/history.json`, which `npm run chart` builds from Chainlink on Base and Arbitrum and the MarketClock contract; the Pages workflow rebuilds it on every push and on an hourly schedule (GitHub starts scheduled runs late or skips them under load, so it can be a few hours old). Activity is read with the RPC's `getEvents`, which keeps about seven days on testnet: profit and loss shows only while every fill since launch is still there, and only for sMAG7 that was not sent or received.
