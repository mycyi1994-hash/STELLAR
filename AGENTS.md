# Running Orbit7

## The demo: one command

Node 22.12+. No environment variables, no keys.

```bash
npm ci && npm run demo -- --dry-run   # reads and simulates, sends nothing
npm run demo                          # sends testnet transactions from a new account
```

With the market open, it makes a new testnet account, gets $1,000 of testnet USDC on the Stellar DEX, buys $100 of sMAG7, waits for the fill, sells it back and prints a link for every transaction, in about two minutes. When the market is closed or the guard holds the price, it reads MarketClock and the guard, prints the reason and the next open, and sends nothing (no account, no order).

Nothing to install: https://mycyi1994-hash.github.io/STELLAR/ (add `#demo` for a simulation with no wallet, at any hour).

## Everything else

For contracts: Rust (see `rust-toolchain.toml`) and the `stellar` CLI 30.0.1.

```bash
npm ci               # tools and web
npm run scenarios    # the guard refusing on-chain: private copy, scripted prices (needs the market in session)
npm run e2e          # the app in Chromium (Playwright; npx playwright install chromium first); app.spec.ts uses the live contracts and places test orders unless E2E_TRADE=0
npm run build:deployed && npm run verify   # deployed wasm = this repo's build; every stored price = its Chainlink round or Binance candle
npm run watchdog     # is the relayer alive? age of each relay's last confirmation, no key (exit 0 ok, 1 down, 2 degraded, 3 unreadable)
npm run refusal -- <tx hash>   # decode a transaction's held / refund / fill events, reason as a sentence, no key
npm run closures     # every closure since 5 Aug 2026: reopen gap on the NAV feeds vs a 24/7 Binance price, plus a Yahoo daily proxy since 2012 (tools/data/closure-history.json), no key
npm run weekend      # Friday-close to Sunday-reopen move in the recorded NAV history, no network
npm run blend -- --demo   # new account: buy sMAG7, post it on the Blend pool, borrow USDC, get refused more, repay
npm run stress       # scripted load test: 100 testnet wallets, 20,000 transactions (--unwind, --report)
npm run economics    # the pool's rules measured on 12 days of recorded prices (tools/data/economics.json, docs/economics.md)
npm run chart        # 30-day history for the charts: both Chainlink sources and the open hours (web/public/history.json)
npm run web          # app on http://localhost:5173
cargo test           # contract tests (cargo llvm-cov for coverage)
(cd fuzz && cargo +nightly fuzz run vault)   # fuzzing; also gap, session
npm run video -w web # the demo video from the live app (needs vite preview on :4173 and the market open)
npm run build        # production build of the app into web/dist
```

The live deployment is `deployments/testnet.json`. Fills need the market open (Sunday 20:00 to Friday 20:00 New York, NYSE holidays off) and the relayer running. Outside those hours `npm run demo` reports why it cannot fill and when the market opens, and sends nothing.

Your own deployment:

```bash
npm run deploy                                   # stellar CLI identities orbit7-admin and orbit7-relayer / -relayer-backup / -relayer-check (one key per relay), created if missing
npm run deploy -- --keep-feeds                   # only a new guard and vault, on the current clock and relays (pins each relay's current relayer)
npm run deploy -- --keep-feeds --hand-over-backup G… --hand-over-check G…   # and hand those relays to new keys first
npm run deploy -- --keep-feeds --keep-guard      # only a new vault, on the current guard
RELAYER_SECRET="$(stellar keys secret orbit7-relayer)" RELAY_SOURCE=primary npm run relay   # also backup / check, each with its own key
npm run blend                                    # NavFeed + a Blend pool for sMAG7 (identity orbit7-blend; resumes from deployments/blend-testnet.json)
```

Environment (all optional): `BASE_RPC_URL`, `ARBITRUM_RPC_URL`, `STELLAR_RPC_URL`, `INDEX_RELAY_ID`, `BACKUP_RELAY_ID`, `CHECK_RELAY_ID`, `VAULT_ID`, `GUARD_ID`, `CLOCK_ID`, `INTERVAL_SECONDS`, `E2E_URL` (run the e2e tests against a deployed copy).

The local practice route is `#demo`. It runs with no wallet, account restoration or RPC. The optional `ORBIT_CHROMIUM` variable selects a system Chromium for Playwright. Run `E2E_TRADE=0 npm run e2e` for the suite without public orders. To regenerate the separate practice clip, start Vite preview on port 4173 and run `node web/scripts/practice-video.mjs web/public/practice.mp4` with Chromium and FFmpeg installed.
