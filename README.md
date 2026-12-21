# Orbit7: is this stock price safe to act on right now?

Three Soroban contracts any lender or vault on Stellar can call. **MarketClock** puts the NYSE calendar on-chain. **PriceGuard** passes a stock price only while the market is open and two of three sources agree within 3%; it also checks USDC's peg and pins each price relay's relayer. **NavFeed** is a SEP-40 price that Blend reads, and it goes silent, so lending stops, while the market is closed or the sources disagree. **sMAG7**, a synthetic index vault of seven US tech stocks, is the live demo that uses all three, with a Blend pool lending against it.

**Testnet only. sMAG7 is a synthetic price exposure, not shares. Unaudited. Nobody outside the team uses it yet.** Scripted activity (demo, CI and load-test accounts) is labelled wherever it appears. Built for Stellar Hacks: Full Orbit (14–29 Dec 2026); see [Timeline](#timeline) for what existed before the window.

## What is new for Stellar

We found no contract on Stellar that says whether the US market is open, and Chainlink's Stellar feeds (checked 19 Dec 2026) list none of these seven stocks.

| Piece | What it does | Check it |
| --- | --- | --- |
| **MarketClock** | The NYSE calendar as a contract: 24/5 sessions, holidays and early closes for 2026–2035. `status()` and `status_at(t)`; no admin, no storage | [`CBOGTZQE…HYMA`](https://stellar.expert/explorer/testnet/contract/CBOGTZQEKSZYD6EJMTPUW724BUIAMOWJP6RFCGB47VCJHIVFUYQVHYMA); tested day by day against `exchange_calendars` |
| **PriceGuard** | A stock price only when the market is open and two fresh sources agree within 3%: Coinbase's Chainlink NAV on Base, Binance's tokenized-stock market, Chainlink on Arbitrum (regular hours only). In regular hours one source that is down or wrong cannot stop or move a price alone. **Outside regular hours only Coinbase and Binance vote, and both must be live and agree.** USDC must be within 2% of $1 on Reflector; a relay whose relayer or move limit changed loses its vote. `prices()` refuses with a named error; `verdict()` says why | [`CB4PBHIU…MIIL`](https://stellar.expert/explorer/testnet/contract/CB4PBHIUEHTOB5AFZ5XJQJI3LJURSRKYKYT4W76WPLAZGQ3QWAAPMIIL); [refusals on-chain](docs/evidence.md) |
| **NavFeed** | What the vault pays for one sMAG7 now, as a SEP-40 price, and nothing while the guard refuses. Our Blend v2 pool uses it as its oracle, so Blend stops borrowing against a closed or disputed price | [`CC5SNXIP…4A52`](https://stellar.expert/explorer/testnet/contract/CC5SNXIPDFOD74KKID2LLDLVDA7R6RZ6TPZ3PVEESXWIQNRPBZPY4A52); [a recorded loan](docs/blend.md) |
| **sMAG7 vault** (the demo) | Apple, Microsoft, NVIDIA, Amazon, Meta, Tesla and Alphabet in equal parts, in one SEP-41 token from $25. Orders fill at the next price the guard passes; liquidity providers take the other side | `npm run demo` |

Also used: [Reflector](https://reflector.network) (USDC/USD), [Blend](https://blend.capital) v2 through its own factory and backstop, Stellar Registry (names and wasm hashes for the 18 Dec contracts, [not the 21 Dec ones](#on-testnet)), the Stellar DEX, Smart Account Kit passkeys and Stellar Wallets Kit. How an order moves through all of it: [docs/design.md](docs/design.md).

## Judge path (5 minutes)

**If the market is closed** (Friday 20:00 to Sunday 20:00 New York, and all day 25 Dec and 1 Jan). Every step works while it is closed:

1. **The chain says it is closed.** Open the [Guard tab](https://mycyi1994-hash.github.io/STELLAR/#guard): "US market closed" with the reopening time, the guard's verdict "Held · market closed", and the next two weeks of hours read live from MarketClock (the 24 Dec early close, 25 Dec and 1 Jan off). *Proves:* the clock and the guard are live contracts answering now. *30 s.*
2. **Any app gets the refusal.** `npm ci && npm run demo` (Node 22.12+, no keys). With the market closed it sends nothing: it prints MarketClock's state, the guard's reason (`#4`), the error `guard.prices()` returns to any caller, and the next open. Then `npm run watchdog`: how many seconds ago each of the three relays was confirmed. *Proves:* the refusal is the contract's, and prices keep arriving on a closed day. *2 min.*
3. **A recorded refusal, decoded.** `npm run refusal -- 7a2a7bb968f3770f7733e3d1aae7a625520fabf1dcdba44183abc6e0fda9ff1b` prints `held, reason #9: No two price sources agree within 3%`, and `… 27738b755310e52a3c112f32bfaf74ff31581fd18a5426159c4b027c208d39d7` prints `#19` (USDC off its peg). *Proves:* the [scripted on-chain run](docs/evidence.md) refused for the reasons it states, which stellar.expert shows only as `settle → 0`. *30 s.*
4. **Prices match their sources.** [Proof center](https://mycyi1994-hash.github.io/STELLAR/#studio/proof) → **Check source rounds**. *Proves:* each stored price equals its Chainlink round or its Binance candles. *30 s.*
5. **Break it yourself, on-chain.** [Guard lab · One source wrong](https://mycyi1994-hash.github.io/STELLAR/#studio/lab/outvoted): move Coinbase's NVDA price, then press **Run on testnet**. It sends real testnet transactions from throwaway Friendbot accounts to a fresh copy of the deployed PriceGuard's code, works any day, and needs no wallet. In regular NYSE hours Binance and Arbitrum outvote a wrong Coinbase price (NVDA stays $100.00); off-hours Arbitrum sits out, so the wrong price is held instead. **Binance wrong too** shows two wrong sources holding the price. *Proves:* the guard's own code refuses or outvotes a bad source, with a receipt. *1 min.* Or [Practice](https://mycyi1994-hash.github.io/STELLAR/#demo), a local simulation.

**If the market is open** (Sunday 20:00 to Friday 20:00 New York, outside holidays): `npm run demo` makes a testnet account, buys $100 of sMAG7, waits for the fill at the next confirmed price, sells it back and links every transaction (about two minutes). Or in the [app](https://mycyi1994-hash.github.io/STELLAR/#market): **Create test account** (a passkey, no seed phrase), buy $100, and Portfolio links the fill. *Proves:* the whole loop on the live vault. A recorded fill after the regular close: [order](https://stellar.expert/explorer/testnet/tx/d61f354d7c555da2597ccca83568e6417aff65d70730195d2380bbaf85e6983e), [fill](https://stellar.expert/explorer/testnet/tx/15d7c03d4931311bf9150229c8fe34f8efc4eaffa26ee513784b53a4cd92b018).

**Longer:** `npm run build:deployed && npm run verify` (Rust and Stellar CLI 30.0.1) checks every deployed wasm against this repo's build, checks the 18 Dec Registry names and compares all stored prices with their source rounds. Every command: [docs/app.md](docs/app.md).

## Who it is for

**First: builders who lend against, or price, stocks on Soroban.** Stellar holds more than $5B of tokenized assets, but about 0.1% is used as loan collateral, against 2.5% on Ethereum; DTCC expects DTC-tokenized assets on Stellar in the first half of 2027, from the Russell 1000 that all seven stocks belong to. Sources for these figures: [docs/market.md](docs/market.md). A lender can call MarketClock and PriceGuard, or read NavFeed as our Blend pool does ([contract reference](docs/contracts.md)). No Soroban lender has said it will use them; we do not claim one.

**Second, later: non-US USDC holders who want the largest US companies.** sMAG7 shows the primitives working with a $25 order and a passkey, but a synthetic stock exposure is a regulated product in most countries and needs a licensed operator first. Sources, prior art and the staged path: [docs/market.md](docs/market.md).

**Withhold the price, or price it 24/7?** Chainlink launched 24/7 stock pricing on 29 Oct 2026, with Aave as launch partner on Horizon: when exchanges close, prices come from perpetual futures, so liquidations can continue over a weekend ([Crypto Briefing](https://cryptobriefing.com/chainlink-24-7-weekend-pricing-aave/)). NavFeed withholds instead: from Friday 20:00 to Sunday 20:00 New York and on NYSE holidays nobody borrows, withdraws collateral or is liquidated, and the reopening gap lands at once. `npm run closures` measures every closure since the Coinbase NAV feeds' current phase began, with no key ([data](tools/data/closure-history.json)):

- **What withholding took:** over 20 closures (7 Aug to 13 Dec 2026) the seven-stock index reopened a median 0.31% from its last price, at most +1.71%, and the worst fall was −0.96% (one stock: NVDA −2.62%). A loan at Blend's limit is 47.5% of its collateral, so it stays covered through a fall of 52.5%: the largest gap was 3% of that.
- **What a 24/7 price would have done:** Binance's bStocks market, the 24/7 market we can read (not Chainlink's perp-based feed), went more than 1 point below where the reopening landed in 6 of 20 closures, and up to 2.9 points. That market traded a median $0.12M to $0.19M per closure in MSFT, AMZN and META, and as little as $28k. It would have liquidated a loan within 1% of its limit in 5 closures the reopening did not justify. The reopening itself never fell 1%.
- **Where it did better:** its last price before the reopening had the gap's sign in 19 of 20 closures and was closer to the reopening than the withheld price in 16 (median miss 0.11% against 0.31%).
- **Longer, as an upper estimate:** Yahoo daily close to next open over 801 closures since May 2012 also counts hours the 24/5 feeds price. Median 0.49%, 99th percentile 4.9%, worst −11.4% (13–16 Mar 2020). Twenty closures are a short sample, and no sample is a bound. Full comparison: [docs/market.md](docs/market.md#withhold-the-price-or-price-it-247).

**Who takes the other side.** Liquidity providers: they gain when the index falls, pay when it rises, and keep the 0.30% fee each way; buys stop when holders' claims reach 80% of LP equity. At a 10% yearly rise, a holder who keeps sMAG7 more than about 22 days costs an unhedged LP more than the 0.60% round trip ([measured](docs/economics.md#what-this-does-not-solve)). That is why the vault is the demo and the contracts above are the product.

## What you trust, and what is not done

- **Three relayer keys, one operator.** Our relayer copies prices to the three relays and must stay online. Each relay has its own key (Coinbase `GAEE…XR6U`, Binance `GC36…ITRO`, Arbitrum `GB2C…MB2L`), each a separate GitHub Actions secret used only by that relay's job, and the guard pins all three, so one leaked key casts one vote and cannot price a stock alone. We hold all three keys: two-of-three protects against a bad source or one leaked key, not against us. A relay refuses a back-dated price, a move over 30% in one post and a second change in one ledger. `npm run verify` audits every stored price against its Chainlink round or Binance candle.
- **The relay admin cannot swap the relayer.** The guard pins it with the move limit. A rotated relay loses its vote; with two rotated, every price stops (`#20`), so the admin can halt prices but not replace their source.
- **Outside regular hours (about 73% of the 24/5 week) only Coinbase and Binance vote, and both must agree.** If either is down, or Binance trades more than 3% from Coinbase on any stock, every order and the NavFeed price wait until they agree again. The Binance relay posts the median close of the last five traded minutes, so one trade moves one candle, not the price: it takes trades in three separate minutes. Binance's MSFT and AMZN markets trade about $0.2M a day, so a borrower could still do that on purpose to delay a liquidation. Over 6–20 Dec the newest close was more than 3% from that median in 3 minutes, all real moves on thousands of trades (TSLA −11% before the 7 Dec open), which the median followed within three minutes (`npm run median`). A sustained push still holds prices ([SECURITY.md](SECURITY.md)).
- **MarketClock knows the scheduled calendar only.** An unscheduled closure (such as a national day of mourning) reads as open; the guard then still needs two live sources that agree.
- **If the relayer stops, orders wait.** It runs in this repository's GitHub Actions, each run queuing the next, with a [watchdog](.github/workflows/watchdog.yml) every 15 minutes that restarts it and opens an issue if that fails. Orders can be cancelled while they wait.
- **This is not legal to offer as is.** A synthetic stock exposure is a regulated product in most countries; a real launch needs a licensed operator. The vault takes no fee, and LPs are unhedged.
- **Unaudited.** Scout static analysis, fuzzing and the contract tests, not an audit. The vault admin can pause buys and LP deposits; sells, cancels and withdrawals cannot be paused. The sMAG7 token is our own SEP-41 code, not a library's.
- **Studio** (the app's fourth tab) is a builder playground deployed separately, on an older 17 Dec guard, not the live one ([docs/studio.md](docs/studio.md)). That guard's relays have not been posted since 21 Dec, so Studio vaults fill no orders. Nothing above depends on it.

[SECURITY.md](SECURITY.md) has the threat model; [docs/evidence.md](docs/evidence.md) every recorded transaction.

## On testnet

| Contract | ID |
| --- | --- |
| Vault and sMAG7 token (SEP-41) | [`CAOQYHXJ…NBMJ`](https://stellar.expert/explorer/testnet/contract/CAOQYHXJ3I62BFO4LXKVIQYICJHZONXEG3UYTVLQZXULGF35V4GRNBMJ) |
| PriceGuard | [`CB4PBHIU…MIIL`](https://stellar.expert/explorer/testnet/contract/CB4PBHIUEHTOB5AFZ5XJQJI3LJURSRKYKYT4W76WPLAZGQ3QWAAPMIIL) |
| MarketClock | [`CBOGTZQE…HYMA`](https://stellar.expert/explorer/testnet/contract/CBOGTZQEKSZYD6EJMTPUW724BUIAMOWJP6RFCGB47VCJHIVFUYQVHYMA) |
| Coinbase price relay, Chainlink NAV on Base (SEP-40) | [`CBJFL5SD…SOB3`](https://stellar.expert/explorer/testnet/contract/CBJFL5SDCPH7DZBI3CKVBIDVU7CTJEVROZ5RWNSLFKVVDGLIVTMJSOB3) |
| Binance price relay, bStocks median of the last five traded minutes (SEP-40) | [`CCPHB7PE…KV62`](https://stellar.expert/explorer/testnet/contract/CCPHB7PETS7WI2MJURD3I2RDF3ZXQFT4Z4OCCE5O62BRH6MERUOBKV62) |
| Arbitrum price relay, Chainlink price on Arbitrum (SEP-40) | [`CCRGSUCJ…KOGM`](https://stellar.expert/explorer/testnet/contract/CCRGSUCJ2OW2CGSETAMKNKUCI3KORTCWKXLHPFCPQ2TBWTZ5MZEAKOGM) |
| NavFeed, sMAG7's price for lenders (SEP-40) | [`CC5SNXIP…4A52`](https://stellar.expert/explorer/testnet/contract/CC5SNXIPDFOD74KKID2LLDLVDA7R6RZ6TPZ3PVEESXWIQNRPBZPY4A52) |
| Blend pool "Orbit7 sMAG7" (Blend's code, our pool) | [`CAG7FR6J…WJB3`](https://stellar.expert/explorer/testnet/contract/CAG7FR6JUVQ5JRI26XO7RBJNMDII444KTHSJWON6OWAVGA6R2EK7WJB3) |
| Reflector USDC/USD oracle (not ours) | [`CCYOZJCO…RN63`](https://stellar.expert/explorer/testnet/contract/CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63) |
| USDC, Circle's testnet issuer (not ours) | [`CBIELTK6…DAMA`](https://stellar.expert/explorer/testnet/contract/CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA) |

All IDs and configurations are in [`deployments/testnet.json`](deployments/testnet.json). This is the ninth vault; earlier ones were replaced on 15, 17, 18 and 21 Dec 2026 as the guard and the pool's rules changed. Their relays are no longer posted, so they fill no orders (checked on 21 Dec: each holds with `#5`, stale price). The 18 Dec contracts can no longer be administered: their admin key was lost when a dev container was replaced, so the 21 Dec market has a new admin (`GCC3…DZIW`).

**Stellar Registry.** The `unverified/orbit7-*` names and wasm versions ([`deployments/registry-testnet.json`](deployments/registry-testnet.json)) were published by the 18 Dec admin and still point to the 18 Dec contracts and code. Only that lost key can move them, so they do not name the 21 Dec contracts. `npm run verify` checks them as the record of the 18 Dec deployment. `unverified/` is the Registry's open testnet namespace, usable without a governance vote.

## Timeline

The [submission window](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail) opened on 14 Dec 2026 at 16:00 UTC. A first version existed before it: a session calendar library, one NAV relay, a vault that traded instantly at the stored price, a test-dollar token and a Freighter web app. Its history was squashed into the first commit, [`de11a0a`](https://github.com/mycyi1994-hash/STELLAR/commit/de11a0a) (16:33 UTC, 22,642 lines in 39 files, including lockfiles and 13,200 lines of recorded price data). Only `git diff de11a0a` is work from the window.

**MarketClock's calendar rules (`contracts/session`, including `xnys.rs`) predate the window.** In the window we added the MarketClock contract around them (`contracts/clock`), PriceGuard, NavFeed, the second and third price sources, next-price orders and the LP rules in the vault, the Blend pool, the relayer, verifier and tools, the passkey app and Studio.

Lines of each `de11a0a` file that still come from `de11a0a`, by `git blame` at `9d7e1a1` (20 Dec 2026):

| Path in `de11a0a` | Lines from `de11a0a` / now | What it is |
| --- | --- | --- |
| `contracts/session/src/lib.rs` | 417 / 455 | NYSE session rules behind MarketClock |
| `contracts/session/src/xnys.rs` | 124 / 124 | Holiday and early-close table, 2026–2035 |
| `scripts/xnys_calendar.py` | 28 / 28 | Generates that table from `exchange_calendars` |
| `contracts/sep41/src/lib.rs` | 281 / 281 | The sMAG7 SEP-41 token |
| `contracts/oracle/src/lib.rs`, `test.rs` | 251 / 321, 125 / 233 | PriceRelay |
| `contracts/index/src/lib.rs`, `test.rs` | 448 / 1,078, 145 / 1,098 | The vault |
| `web/src/App.tsx`, `chain.ts`, `main.tsx`, `styles.css` | 14 / 488, 17 / 378, 9 / 46, 22 / 401 | The app |
| Build and config: `Cargo.toml`s, `Cargo.lock`, `.github/workflows/*`, `web/index.html`, `web/package.json`, `web/tsconfig.json`, `web/vite.config.ts`, `web/public/logo.svg`, `.gitignore`, `LICENSE`, `README.md` | 2,499 / 3,108 (`Cargo.lock` 2,272 of them) | |
| `contracts/test-usd`, `relayer/*`, `web/src/deploy.json`, two lockfiles | removed | Replaced by Circle testnet USDC and `tools/` |

Across all code files (`.rs .ts .tsx .mjs .js .css .py`, no lockfiles) 1,993 of 40,222 lines (5.0%) come from `de11a0a`. Reproduce: `git blame --line-porcelain <commit> -- <file> | grep -c '^de11a0a'` per file.

**Testnet transactions before 16:00 UTC.** The deployer [`GAUVNQ…X2RQ`](https://stellar.expert/explorer/testnet/account/GAUVNQXUE4XHVBEVMVMM4PKS7IFPWJOIV6PCTAQ3GDOKVHHVIDZSX2RQ) was created at 15:05:03 UTC and sent 17 transactions before 16:00 (15:05:03–15:14:33): its creation by Friendbot, 5 wasm uploads, 5 contract deployments (among them the test-dollar token `CA5FN6GL…DOQ4` and the price relay `CDCTH2UQ…AQIL` named in `de11a0a`) and 6 contract calls. A second account, [`GB67EW3Y…FXDG`](https://stellar.expert/explorer/testnet/account/GB67EW3YONVEMQXG27AJH76KME7FQVNLLKLEEHMFSOYWU6YTLTQFFXDG), the relayer of that first version, sent 47 more (15:05:08–15:59:28): its creation and 46 contract calls, among them the [first price post](https://stellar.expert/explorer/testnet/tx/7ebc569e19e72148c209d03b9a3435ce2bb588ee9bb0d7a9847a7cc9422b7b57) at 15:14:03. The [first sMAG7 purchase](https://stellar.expert/explorer/testnet/tx/b42434649c41b57aa332c5006cb715a938364d031e869409a0662e265951f9c6) was at 16:31 UTC, in the window. None of those contracts is in the deployment above.

## More

[How an order fills](docs/design.md) · [Market, competition and LP economics](docs/market.md) · [On-chain evidence](docs/evidence.md) · [The app and every command](docs/app.md) · [Contract reference](docs/contracts.md) · [The pool's economics, measured](docs/economics.md) · [Borrowing on Blend](docs/blend.md) · [Scripted load test](docs/stress.md) · [Studio (optional)](docs/studio.md) · [SDK](sdk/README.md) · [Freeze plan](docs/freeze.md)

Toolchain: Rust 1.97 with `wasm32v1-none`, soroban-sdk 30.0.0, Stellar CLI 30.0.1, Node 22.12+, @stellar/stellar-sdk 17.5.0. MIT licensed.
