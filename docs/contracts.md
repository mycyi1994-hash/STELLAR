# Contracts

> **What runs on testnet.** This page describes the contracts on `main`. The sMAG7 market on testnet runs the same code: it was redeployed on 21 Dec 2026 from commit `896a29a`, which `npm run build:deployed` rebuilds byte for byte.

Seven contracts run the sMAG7 market: three price relays from one wasm, and four others. Their ids are in [`deployments/testnet.json`](../deployments/testnet.json). The Stellar Registry names below, and the wasm versions published under them, still point to the 18 Dec 2026 contracts and code ([`deployments/registry-testnet.json`](../deployments/registry-testnet.json)): they belong to the 18 Dec admin key, which was lost, so they cannot be moved to the 21 Dec contracts. `npm run verify` checks that each name still resolves to its 18 Dec contract and code, and that the live contracts' code matches this repository's build.

You can reuse MarketClock, PriceGuard and NavFeed without the vault. MarketClock and NavFeed have no admin. PriceGuard has no admin and fixes its limits at deployment.

| Contract | Registry name (18 Dec contract) | Source | Admin |
| --- | --- | --- | --- |
| MarketClock | `unverified/orbit7-market-clock` | [`contracts/clock`](../contracts/clock/src/lib.rs), calendar rules in [`contracts/session`](../contracts/session/src/lib.rs) | none |
| PriceRelay (three instances) | `unverified/orbit7-index-relay`, `unverified/orbit7-binance-relay`, `unverified/orbit7-check-relay` | [`contracts/oracle`](../contracts/oracle/src/lib.rs) | yes: rotates the relayer, sets the move limit |
| PriceGuard | `unverified/orbit7-price-guard` | [`contracts/guard`](../contracts/guard/src/lib.rs) | none |
| Vault and sMAG7 token | `unverified/orbit7-smag7` | [`contracts/index`](../contracts/index/src/lib.rs), SEP-41 in [`contracts/sep41`](../contracts/sep41/src/lib.rs) | yes: pauses buys and LP deposits |
| NavFeed | `unverified/orbit7-navfeed` | [`contracts/navfeed`](../contracts/navfeed/src/lib.rs) | none |

Prices have 8 decimals. Times are Unix seconds. Dollar and share amounts have 7 decimals, as USDC does.

## MarketClock

The NYSE calendar as a contract: 24/5 sessions (Sunday 20:00 to Friday 20:00 New York), holidays and early closes for 2026–2035. It is tested day by day against `exchange_calendars`.

| Function | Returns |
| --- | --- |
| `is_open()` | whether the US equity feeds are live now |
| `status()` | `{ state, stretch_open, closes_at, next_open }` now. `state`: 0 open, 1 weekend, 2 holiday, 3 early close, 4 outside 2026–2035 |
| `status_at(t)` | the same at any time `t` |
| `is_trading_day(year, month, day)` | whether that date has a regular session |

## PriceRelay

It stores one relayer's copies of a set of feeds. Each post carries the source's own round id and time: a Chainlink round and its `updatedAt`, or, for Binance, the newest traded one-minute candle's open and close (the price is that candle's close, or the median close of the last five traded candles: the rule each relay's `source()` states, `tools/binance.mjs`). A source time only moves forward, and one post can move a price at most `max_move_bps`. A post names each stock once (`#9 DuplicateAsset`), a price changes at most once per ledger (`#10 OneChangePerLedger`; a heartbeat of the same round is always fine), and no price may exceed `MAX_PRICE`, $1e9 (`#11 PriceTooHigh`), so the move limit cannot be compounded inside one transaction or ledger.

| Function | Who | What |
| --- | --- | --- |
| `post(posts)` | relayer | stores `{ asset, price, source_time, round }` for each stock and stamps `checked_at` |
| `quote(asset)`, `quotes(assets)` | anyone | the stored `Quote { price, source_time, round, checked_at }` |
| `lastprice(Other(symbol))`, `assets()`, `base()`, `decimals()`, `resolution()` | anyone | SEP-40 reads |
| `relayer()`, `admin()`, `source()`, `max_move_bps()` | anyone | configuration |
| `set_relayer(relayer)`, `set_max_move_bps(bps)` | admin | rotation. The guard pins both values per relay; a relay that changes either loses its vote |

## PriceGuard

It answers "may this stock price be used now?" for any list of tickers. A price passes only when all of these hold:

1. The market is in session, and the price was set after the session opened.
2. Two of three sources vote and agree within `max_gap_bps` (1%). The relays are `primary` (Coinbase NAV), `backup` (Binance bStocks) and `check` (Chainlink on Arbitrum). A source votes when its relay confirmed it within `max_age` (300 s) and it is current: the primary's round under `primary_max_age` (26 h); the backup's last trade within `backup_max_age` (1 h); the check only in regular NYSE hours, round under `check_max_age` (26 h: the feed's heartbeat is 24 h) and set at or after that day's 09:30 open, since the heartbeat re-stamps the last close. When all three vote, the price is the middle one, if at least one other source is within the limit of it. When two vote, both must agree and the price is the first one's (Coinbase before Binance). `sources()` says which source priced and which agreed. A gap that does not fit an i128 is a disagreement.
3. Optional: each relay votes only while it has its own pinned relayer and the pinned move limit (`pins: Pinned { primary_relayer, backup_relayer, check_relayer, max_move_bps }`). The three relayers must be different keys (the constructor refuses otherwise), so one key casts at most one vote. If too few votes remain, the reason is `#20 RelayChanged`.
4. Optional: USDC is within `max_depeg_bps` (2%) of $1 on a SEP-40 dollar oracle (Reflector), quoted in the last `max_age` (1 h) (`dollar`).

| Function | Returns |
| --- | --- |
| `checked_prices(assets)` | the prices in use, all of them, or the reason as a contract error |
| `verdict(assets)` | never refuses: `reason` (0 if usable), the prices used, the agreeing prices, gaps, ages, market status. It also does not refuse on absurd relay prices or a failing dollar oracle (that holds with `5`) |
| `sources(assets)` | per stock: the source that priced it, the one that agreed (0 primary, 1 backup, 2 check, 3 none) and a bit per voting source |
| `verdict_and_sources(assets)` | both of the above from one read of the relays, so they describe the same prices |
| `lastprice(Other(symbol))`, `price(asset, timestamp)`, `prices(asset, records)` | SEP-40: a price only while that stock passes, otherwise `None`. The guard keeps no history: `price` answers for the current period and `prices` returns at most the current price |
| `dollar()` | the dollar oracle's quote now: `{ price, time, depeg_bps }`, or `None` without a dollar check |
| `config()`, `assets()`, `base()`, `decimals()`, `resolution()` | configuration and SEP-40 reads |

Refusal codes are shared with the vault: `4` market closed, `5` stale price, `9` sources disagree, `19` USDC off its peg, `20` a relay changed hands.

```rust
let guard = PriceGuardClient::new(&env, &guard_id);
let prices = guard.checked_prices(&assets);             // or the reason as a contract error
let p = guard.lastprice(&Asset::Other(symbol)); // SEP-40: None unless this stock passes
```

## Vault and sMAG7

It issues sMAG7, a SEP-41 token whose NAV is the equal-weight basket at the guard's prices. Liquidity providers fund a dollar pool that takes the other side of every trade.

| Function | Who | What |
| --- | --- | --- |
| `place_buy(user, usd_in)`, `place_sell(user, shares)` | user | queues an order. It fills at a price confirmed at least `fill_delay` (20 s) after it was placed |
| `cancel(user)` | user | returns the order's dollars or sMAG7. Refused (`#17 OrderReady`) while the guard passes, because the order is then about to fill. Always possible when the guard refuses or cannot answer, and once the order could have filled for 15 minutes (`CANCEL_ANY_TIME_AFTER`) and nobody settled it |
| `settle(max)` | anyone | fills ready orders and extends every queued order's storage. While the guard refuses, it emits `held` with the code and its name (`market_closed`, `price_mismatch`, …); before a fill, `priced` with the NAV and the pair of sources behind each stock (`primary_backup`, …); for each order closed without a fill, `refund` with the code and its name. Dollars that cannot be delivered (no USDC trustline), for a sale or a refund, wait outside the pool for the owner's `cancel` (`unpaid`). The sale stands, and the other orders go on. Live prices whose NAV does not fit an i128 are held with `90` (`overflow`) instead of failing |
| `lp_deposit(user, usd_in)`, `lp_withdraw(user, lp_shares)` | LP | at the pool's equity per share, less the 0.30% fee on the share of holders' claims the move takes over or hands back, paid to the other LPs (nothing when holders are owed nothing); needs live prices. The first deposit is at least $1 and leaves 0.1 LP share ($0.10) locked for good. [Why](economics.md#2-lps-stepping-out-and-back-in-the-gap-this-review-found) |
| `rebalance()` | anyone | resets equal weights, at most every 30 days |
| `nav_info()`, `components()`, `pool()`, `order(user)`, `order_ready(user)`, `queue()`, `recent_fills()`, `quote_buy(usd)`, `quote_sell(shares)`, `lp_balance(who)`, `lp_value(who)` | anyone | reads |
| `schedule_split(symbol, num, den, at)`, `cancel_split()`, `pending_split()` | admin; anyone reads | announces a stock split one to seven days ahead, at least 3:2 either way. The units change at the first use after `at` at which the guard's price has jumped by the ratio (within 10%) from the last one before it, so NAV does not jump. A price near neither level holds orders (`#23 SplitUnclear`) until it is, or the admin withdraws the announcement. A split that does not happen changes nothing and lapses after a week. [Runbook](freeze.md#a-stock-split) |
| `set_paused(bool)` | admin | pauses buys and LP deposits only. Sells, cancels and withdrawals cannot be paused |
| SEP-41 `transfer`, `approve`, `balance`, ... | holder | the token |

Limits: $1 to $1,000 per order (a sell is measured at the current NAV; below $1 is `#21 TooSmall`), buys refunded if holders' claims would pass 80% of LP equity, 0.30% fee each way. `lp_add` and `lp_remove` events carry the fee the move paid.

## NavFeed

A SEP-40 oracle for lending pools, with no admin. Its `lastprice(Stellar(token))` answers for the tokens named at deployment:

- **A stock token** (`stocks: [{ token, ticker }]`): PriceGuard's price for the ticker, for one token that stands for one share, with the time the relayers last confirmed it. A token whose balance or multiplier changes with dividends or splits needs that factor applied first; NavFeed does not know it.
- **sMAG7** (`vault`, optional): what the vault pays for one now (its `quote_sell`: NAV less the 0.30% fee, or the pro-rata amount if the pool is short).
- **Dollars** (`dollars`): exactly $1.

The first two are `None` while PriceGuard refuses, and also when the vault or the guard cannot be read: NavFeed itself does not fail, so a pool can still act on its other reserves. `price` and `prices` answer from the current price only.

An issuer or a lender lists its own stock token without us:

```sh
stellar contract deploy --wasm target/wasm32v1-none/release/orbit7_navfeed.wasm --source <you> --network testnet -- \
  --dollars '["<USDC contract>"]' --guard <PriceGuard id> \
  --stocks '[{"token":"<your AAPL token>","ticker":"AAPL"}]'
```

Our Blend pool uses NavFeed for sMAG7 and for a test AAPL token we issue ourselves ([Blend](blend.md)).

## TypeScript

[`sdk`](../sdk/README.md) reads all of the above with simulations only, and rechecks a guard verdict against your own limits.
