# Orbit7: the Magnificent Seven in one token, on Stellar

**sMAG7 follows Apple, Microsoft, NVIDIA, Amazon, Meta, Tesla and Alphabet in equal parts. An order fills any time the 24/5 US market is open (pre-market, regular hours, after-hours and overnight), two of three price sources agree on every stock within 3% (Coinbase's Chainlink NAV, Binance's tokenized-stock market, and Chainlink on Arbitrum in regular hours), and USDC is within 2% of $1 on Reflector.**

**Testnet only.** sMAG7 is a synthetic price exposure, not shares, and nothing here has real value. Built for Stellar Hacks: Full Orbit (14–29 Dec 2026).

## New for Stellar

Stellar has a tokenized fund that tracks US stocks: JQQQ follows the Nasdaq-100 and launched in October 2026; Janus Henderson's release says ["exclusively on the Stellar network"](https://www.janushenderson.com/corporate/press-releases/janus-henderson-and-centrifuge-launch-blockchain-native-fund-tracking-the-nasdaq-100-index-jqqq/), and rwa.xyz lists Ethereum too. It is open only to eligible investors outside the US, and [its rwa.xyz listing](https://app.rwa.xyz/assets/JQQQ) gave a 100,000 USDC minimum on 14 Dec 2026. We found no contract on Stellar that can tell whether the US market is open, and Chainlink's Stellar feeds (checked 19 Dec 2026) list none of these seven stocks. Orbit7 builds those pieces as contracts any app can call, and runs a small index on them that anyone can try with testnet USDC.

| Piece | What it does | Check it |
| --- | --- | --- |
| **MarketClock** | The NYSE calendar as a contract: 24/5 sessions, holidays and early closes for 2026–2035 | `status()` on [`CDURDFNF…Y2Y7`](https://stellar.expert/explorer/testnet/contract/CDURDFNF2JJZ7JOZ4UXKVZWSZA4IIYVLKZYUEAVIJG3GYFP7BHGKY2Y7); tested day by day against `exchange_calendars` |
| **PriceGuard** | A stock price only when the market is open and two of three fresh sources agree within 3%, so one source that is down or wrong cannot stop or move a price alone; USDC must be within 2% of $1 on Reflector, and each relay is pinned to its own relayer key, so one key casts at most one vote | [The scripted on-chain run](#the-guard-refusing-on-chain) |
| **sMAG7 vault** | Seven stocks in one SEP-41 token from $25, filled at the next confirmed price | `npm run demo` |
| **NavFeed + Blend** | What the vault pays for one sMAG7 now, as a price for lenders (SEP-40), withheld whenever the guard refuses. A Blend pool lends USDC against sMAG7 | [A recorded loan](docs/blend.md) |
| **Stellar Registry** | Every market contract named, every wasm published by hash | `npm run verify` resolves each name and compares the code with this repo's build |

**Stellar features used**: Soroban (SEP-40, SEP-41), the [Reflector](https://reflector.network) oracle, [Blend](https://blend.capital) v2 through its own factory and backstop, Stellar Registry, the Stellar DEX (testnet USDC), Smart Account Kit passkeys, and Stellar Wallets Kit (Varial, formerly Freighter; LOBSTR, MetaMask and others).

## How to run

One command. Node 22.12+, no environment variables, no keys:

```bash
npm ci && npm run demo
```

It makes a new testnet account, buys $1,000 of testnet USDC on the Stellar DEX with Friendbot XLM, buys $100 of sMAG7, waits for the fill at the next confirmed price, sells it back and prints a link for every transaction. It takes about two minutes. When the market is closed or the guard holds the price, it says why, cancels the order and returns the dollars.

**Nothing to install:** open **https://mycyi1994-hash.github.io/STELLAR/**, press **Launch app** and sign up with a passkey or your Stellar wallet; you get $1,000 of testnet USDC. **No wallet, any hour:** [practice mode](https://mycyi1994-hash.github.io/STELLAR/#demo) runs the same flow as a simulation. **[Demo video, 113 s](https://mycyi1994-hash.github.io/STELLAR/demo.mp4)**, recorded in one take from the live app early on 18 Dec 2026 (UTC). It is older than the two-of-three guard: it shows that morning's vault and two price sources, where the app now shows three.

<details><summary>More commands</summary>

| Command | What it does |
| --- | --- |
| `npm run web` | The app at http://localhost:5173: market, portfolio, guard, pool and Studio tabs |
| `npm run scenarios` | The guard refusing on-chain: a private copy of the guard and vault with scripted prices (below) |
| `npm run e2e` | The app in a browser on the live contracts: every tab; a new passkey account gets USDC, buys, borrows on Blend and repays (or cancels while the market is closed); a Varial (formerly Freighter) wallet connects through Stellar Wallets Kit and trades (a stand-in answers the extension's page messages, the `@stellar/freighter-api` protocol the kit's Varial module uses, and signs; the kit and the app are real). CI places these orders on the weekday schedule and by hand only; on push, `E2E_TRADE=0` checks the pages without trading |
| `npm run blend -- --demo` | A new account buys sMAG7, posts it on the Blend pool, borrows USDC, is refused more, and repays part |
| `npm run verify` | Checks the live deployment without trusting us: each contract's wasm equals this repo's build (`npm run build:deployed` first, Stellar CLI 30.0.1; it builds the market contracts first, then Studio's, which also need the CLI's `additional-libs` feature), and every stored price equals its Chainlink round on Base or Arbitrum or its Binance candle |
| `npm run watchdog` | Is the relayer alive? Reads, with no key, how long ago each of the three relays was confirmed, the market state, the guard's verdict, each relay's relayer and every relayer key's XLM |
| `cargo test` | 149 native contract tests, including a 10-year day-by-day calendar check, a 300-step random money-conservation test and every checked-arithmetic overflow path; CI fails under 90% line coverage (`cargo llvm-cov`) |
| `cd fuzz && cargo +nightly fuzz run vault` | Fuzzing (`cargo-fuzz`, also in CI): the vault's books under any sequence of orders, transfers, price moves, source splits and closures; the guard's gap arithmetic; the market calendar at any time |
| `npm run test:js` | 98 JavaScript unit tests, also in CI: the SDK, the app's math, and the relayer, watchdog, keeper and hedge tools. No keys |
| `cargo scout-audit` | CoinFabrik's Scout static analysis, also in CI; every finding class, Studio crates included, explained in [`audits/SCOUT.md`](audits/SCOUT.md) |
| `npm run stress` | Scripted load test: 100 testnet wallets, 20,000 transactions on the live vault (below) |
| `npm run deploy` | Your own full deployment on testnet (needs the `stellar` CLI 30.0.1); writes `deployments/testnet.json` |
| `RELAYER_SECRET=S… RELAY_SOURCE=primary npm run relay` | The relayer for your deployment: one process per relay (`primary`, `backup`, `check`), each with that relay's own key. Until the backup and check relays are handed to their own keys, the primary process posts them too |
| `npm run gap` | Recomputes the price guard's limits from two weeks of Chainlink history |
| `npm run economics` | Measures the pool's rules on 12 days of recorded prices: the fill price against Binance, an LP stepping out and back in, the value of a cancellable order ([the result](docs/economics.md)) |
| `npm run chart` | Writes the app's 30-day history: both Chainlink sources and the MarketClock's open hours |

</details>

## Three minutes: try it and verify it

1. **Trade.** [Open the app](https://mycyi1994-hash.github.io/STELLAR/#market), tap **Create test account** (a passkey: no seed phrase, no XLM) and buy $100. Portfolio links the fill. Fills need the market open (Sunday 20:00 to Friday 20:00 New York, NYSE holidays off). When it is closed, the app says when it reopens and offers practice mode.
2. **Watch the guard refuse.** [The scripted on-chain run](#the-guard-refusing-on-chain) links every step to its transaction.
3. **Check it yourself.** `npm run verify` compares every deployed wasm with this repo's build, resolves every Stellar Registry name, compares all 21 stored prices with their exact Chainlink rounds on Base and Arbitrum and their Binance one-minute candles, and prints the Reflector USDC quote the guard sees. In the browser, [Proof center](https://mycyi1994-hash.github.io/STELLAR/#studio/proof) → **Check source rounds** does the price part.

## Who it is for

**First: people outside the US who hold USDC on Stellar and want the biggest US companies.** For example, a MoneyGram app user in Colombia who keeps savings as USDC on Stellar and wants Apple and NVIDIA without a US brokerage account. They would reach sMAG7 inside a wallet they already use: the vault's `buy` is a public contract call any Stellar wallet can add, and the [SDK](sdk/README.md) reads its prices and market state. No wallet offers it yet.

- **They hold dollars on Stellar.** USDC on Stellar was about $360M on 7 Aug 2026, up 35% in 30 days ([Crypto Briefing](https://cryptobriefing.com/usdc-stellar-market-cap-growth/)). Stablecoin transfers reached $11.4B in Q2 2026, and active accounts passed 10.7 million ([SDF, Q2 2026](https://stellar.org/blog/foundation-news/q2-2026-what-stellar-was-built-for-has-arrived)). MoneyGram's app keeps a USDC balance on Stellar in Colombia and El Salvador ([SDF](https://stellar.org/press/moneygram-and-stellar-extend-partnership-to-scale-real-world-stablecoin-utility-globally)).
- **They already buy stock tokens on other chains.** rwa.xyz counted 5.21M tokenized-stock holders on 19 Dec 2026, against 1.31M on 15 Aug 2026 ([rwa.xyz](https://app.rwa.xyz/stocks), [Cointelegraph](https://www.cointelegraph.com/news/tokenized-stock-holders-double-to-13m-as-activity-grows)). In a Robinhood survey of 6,811 EU investors, 48% had been unable to trade a stock because its exchange was closed, and 55% were interested in stock tokens ([Robinhood, Jun 2026](https://robinhood.com/us/en/newsroom/europe-investment-gap-why-investors-are-turning-to-new-technologies-to-access-markets/)).
- **On Stellar there is nothing for them to buy.** The one US-stock product, JQQQ, is for non-US professional investors and needs 100,000 USDC. sMAG7 starts at $25, with a passkey and no XLM.

We found no survey of how many of these people cannot open a US brokerage account, so we do not quote one.

**Second: builders who lend against stocks on Soroban.** Stellar holds more than $5B of tokenized assets ([Crypto Briefing, Nov 2026](https://cryptobriefing.com/stellar-tokenized-assets-near-6b/)), but only about 0.1% ($4.2M) is used as loan collateral, against 2.5% on Ethereum ([Crypto Briefing, citing RedStone](https://cryptobriefing.com/stellar-rwas-top-4-billion-defi-low/)). Templar's CEO: "Listing a real-world asset as collateral works best if we can price it reliably around the clock" ([crypto.news](https://crypto.news/stellars-3b-rwa-market-faces-a-2m-defi-gap/)). A lender can call MarketClock and PriceGuard, or read NavFeed as our Blend pool does ([contract reference](docs/contracts.md), [an integrator example](examples/integrator)). No Soroban lender has said it will list single stocks; we do not claim one.

**Why on Stellar.** SDF's strategy aims to make Stellar "the best platform for competitive DeFi protocols" and to "tokenize funds, treasuries, and other assets" ([SDF](https://stellar.org/strategy)). Its CEO says what matters is "how many of these assets are actually being used" ([Crypto Briefing](https://cryptobriefing.com/stellar-tokenized-assets-near-6b/)). DTCC expects ["DTC-tokenized assets to be available on the Stellar network in the first half of 2027"](https://www.dtcc.com/news/2026/may/27/tokenization-service-to-connect-with-stellar-public-blockchain-as-dtc-advances-multi-chain-strategy) and is evaluating Russell 1000 stocks for it; all seven here are in the Russell 1000. The clock and the guard are what a lender needs before it can take those as collateral.

### Why the problem is real

- **One bad price has already cost money on Stellar.** On 22 Feb 2026 an attacker pushed one asset's oracle price from about $1.06 to $107 and borrowed over $10M of USDC and XLM against it ([RedStone Research](https://www.redstone.finance/research/next-phase-rwa-stellar-2026/)). SDF says the ecosystem "returned 100% of lost funds" ([SDF](https://stellar.org/blog/ecosystem/what-the-defi-is-happening-on-stellar)). This hackathon's [Resources tab](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/resources): "Never trust a single price feed for anything that moves money. Check freshness and the liquidity behind it." PriceGuard needs two of three fresh sources within 3%, and counts the thin Binance market only for an hour after its last trade.
- **Weekend stock-token prices barely predict Monday's.** Over 13 weekends from July to October 2026, tokens had covered about 10% of Monday's opening move by Sunday 18:00 New York, and got its direction right 56% of the time; with four more weekends, 54%, against 55% for guessing that every stock opens higher ([Bitquery, updated 3 Nov 2026](https://bitquery.io/investigations/tokenized-stocks-weekend-trading)). Aave V4 lends USDC against these seven stocks on Base ([The Block](https://theblock.co/news/defi/2026-09-25-aave-v4-on-base-adds-coinbase-tokenized-stocks-as-collateral-for-usdc-loans-416372)). Their price stays frozen over the weekend while the market stays open, and its risk model assumes liquidation within five minutes of the next regular open ([Coinalertnews, summarising CryptoSlate](https://coinalertnews.com/news/2026/09/28/aave-tokenized-stock-loans-risk)).
- **One off-hours print can liquidate.** On 28 Jul 2026 a single pre-market SK Hynix print reached a Hyperliquid perp's oracle as it switched sessions, and more than $50M of longs were liquidated ([Galaxy Research](https://www.galaxy.com/insights/research/hyperliquid-tradexyz-oracle-liquidations)). That was a Korean stock on a perp, not a US stock token, but it is the failure a session clock and a two-of-three check stop.
- **RedStone names the gap for Stellar:** "clear rules for pricing equities and Treasuries overnight and on weekends" ([RedStone Research](https://www.redstone.finance/research/next-phase-rwa-stellar-2026/)). MarketClock and the guard's freshness rules are such rules, written as contracts.

We found no recorded weekend liquidation cascade on a US stock token, and do not claim one.

### How it compares

| | Where | Minimum | Backed by shares | When the market is closed | Cost |
| --- | --- | --- | --- | --- | --- |
| **sMAG7** | Stellar, **testnet only** | $25, passkey | **No.** LPs take the other side | Orders wait for a price from after the reopening; NavFeed withholds the price, so the Blend pool stops lending | 0.30% to buy, 0.30% to sell, nothing a year |
| [JQQQ](https://app.rwa.xyz/assets/JQQQ) (Nasdaq-100 fund) | Stellar (rwa.xyz also lists Ethereum) | 100,000 USDC, non-US professional investors | A fund that tracks the index | Redeems on business days at NAV | 0.10% a year |
| [Coinbase stock tokens on Aave V4](https://coinalertnews.com/news/2026/09/28/aave-tokenized-stock-loans-risk) | Base | Non-US users | Yes | Price frozen at Friday's; borrowing stays open | Aave rates |
| xStocks, bStocks, Robinhood stock tokens | Solana, BNB Chain, Robinhood Chain and others | $1–$5, non-US users | Yes, or debt securities (Robinhood) | Trade 24/7. TSLA tokens' weekend median was about −0.5% against Friday's close ([Binance Square](https://www.binance.com/en/square/post/390150185808311)) | Exchange fees |
| [Roundhill MAGS ETF](https://www.roundhillinvestments.com/etf/MAGS) | US exchange | 1 share, through a broker | Yes, shares and swaps | Closed | 0.30% a year |

**Where the others are better.** They hold or are backed by real shares, are regulated, and have users and liquidity today; sMAG7 has none of these. Several trade 24/7, while sMAG7 stops on weekends, on holidays, and whenever its sources disagree or its relayer is down. Aave reads Chainlink directly; sMAG7's prices pass through one relayer we run. A holder who keeps the index for more than two years pays less in MAGS (0.30% a year against our 0.60% round trip). Seven-stock tokens also exist on other chains (Reserve's MAG7 on Base, Ondo's MAG7Xon).

**Where sMAG7 is different.** It is the only US-stock basket on Stellar we found that a retail user can buy. It never fills at a weekend's stale price, and its lending price stops when the market is closed instead of freezing. Its market calendar and price check are public contracts any app can call. `npm run verify` checks every stored price against its source round.

### Who pays, who earns

| | Pays | Gets |
| --- | --- | --- |
| **Holder** | 0.30% to buy, 0.30% to sell | The index's move, at a price from the open market |
| **Liquidity provider** | The index's rise on what holders are owed | Every trade fee, the 0.30% fee on other LPs' moves, the index's fall |
| **Lender on Blend** | — | A collateral price that stops when the guard refuses |
| **Us** | The relayer's testnet fees | Nothing: the vault takes no fee today |

Fees are paid per trade, but an LP's risk runs per day. If the index rises 10% a year, a holder who keeps sMAG7 longer than about 22 days costs an unhedged LP more than the 0.60% round trip ([measured](docs/economics.md)). So today sMAG7 is built for holds of days to weeks: for years, MAGS is cheaper for whoever can buy it, and the pool would need LPs who hedge (stage 2 below), after which the holding period no longer matters to them. A real operator would also need its own income, such as a share of the fee; none is built.

### From testnet to real use

| Stage | What ships | What must be true first |
| --- | --- | --- |
| 1 | MarketClock and PriceGuard for any lender. They hold no money and sell nothing | An audit, and prices that do not rest on our relayer. Chainlink's Stellar feeds (checked 19 Dec 2026) list BTC, ETH, EURC, FLHY, LINK, USDC and USDT; none of these seven stocks |
| 2 | The index with hedged LPs | Tokenized shares on Stellar to hedge with or hold, such as the DTC assets due in 2027. Studio runs both with mock tokens ([LP hedge](docs/hedge.md), [asset backing](docs/backing.md)) |
| 3 | sMAG7 for retail outside the US | A licensed operator. A synthetic stock exposure is a regulated product in most countries. Routes others took: an EU derivatives licence under MiFID II ([Robinhood's EU stock tokens](https://robinhood.com/eu/en/invest/)), a prospectus in Abu Dhabi's ADGM (bStocks), a Jersey issuer (xStocks, Robinhood's new tokens) |

**Nobody outside the team uses it yet.** The only integration is our own Blend pool, and the stress-test wallets are scripted.

## The guard refusing, on-chain

`npm run scenarios` deploys a private copy of the guard and the vault from the same wasm as the live ones (no Rust needed), on three price relays the script controls (standing in for Coinbase, Binance and Arbitrum), and plays scripted prices through it: real Chainlink prices copied from the live relay, then changed on purpose. The live deployment is never touched. Every `settle` that finds orders waiting records why in a `held` event. The last run, on 2026-12-18 at 15:00 New York (regular hours), against the current guard and vault code ([`deployments/scenarios-testnet.json`](deployments/scenarios-testnet.json), guard [`CAJ2Y3QZ…QM2D`](https://stellar.expert/explorer/testnet/contract/CAJ2Y3QZWXXDHVZBXPC4PKYWXVDC6KJ3MSI7VIGI7YDDVMD3LDQ4QM2D), vault [`CCTA5QDE…3NIT`](https://stellar.expert/explorer/testnet/contract/CCTA5QDENMLBNHG5WR2KJRV5KFKTG5KD3M7WARQOXA2LGQMZV2ZS3NIT)):

| | Scripted | What the contracts did | Transaction |
| --- | --- | --- | --- |
| 1 | Prices from before the session opened | Skipped on Fridays: the session is over 4 days old, past the vault's launch limit. Unit test: `weekend_orders_wait_for_a_price_from_after_the_reopening` | — |
| 2 | Fresh prices, all three sources agree | Filled | [settle](https://stellar.expert/explorer/testnet/tx/bd67a26adadd6bf98b9d436dd38f9aec6318d45852c75f31f77740728cc2b7ea) |
| 3 | Coinbase puts NVDA 10% higher; Binance and Arbitrum do not | Filled at Binance's price: Coinbase is outvoted (`sources()`: priced by Binance, agreed by Arbitrum) | [settle](https://stellar.expert/explorer/testnet/tx/776cf0b438887a5466e11bcc2454bfb8a8cf3e0d6dd6dee655dab15dd24ba829) |
| 4 | All three apart on NVDA (+10%, +5%, −5%) | Order waits: `held`, sources disagree; `guard.prices()` refuses with `#9 PriceMismatch` | [settle](https://stellar.expert/explorer/testnet/tx/7a2a7bb968f3770f7733e3d1aae7a625520fabf1dcdba44183abc6e0fda9ff1b) |
| 5 | Back within 3% | Filled | [settle](https://stellar.expert/explorer/testnet/tx/09d35834daa15c7251c531781fdd72b84a9258508f08bb42daec7329b7744c88) |
| 6 | No relayer confirmation for 65 s (limit 60 s here) | Order waits: `held`, stale | [settle](https://stellar.expert/explorer/testnet/tx/70d8e38c7885b362822ff4c876a6862ded9be05e318726dfb00b443da494bdeb) |
| 7 | Coinbase silent; Binance and Arbitrum confirmed (regular hours) | Filled on Binance and Arbitrum | [settle](https://stellar.expert/explorer/testnet/tx/0587daa4a74880655e61a2e784a0858539dd422fa2e471aedde833abc0a7e11e) |
| 8 | A buy that would push holders' claims past 80% of LP equity | Refunded: `refund`, exposure cap | [settle](https://stellar.expert/explorer/testnet/tx/a97b805cbe238e0090bad6a5f2e6e700cb270a9e3fd92c03b45bc83dd9429d01) |
| 9 | A $250 order above this copy's $200 limit (the live vault's is $1,000) | Refused before sending: `#8 TradeTooLarge` | — |
| 10 | USDC at $0.96 on a stand-in dollar oracle | Order waits: `held`, USDC off peg; `guard.prices()` refuses with `#19 DollarOffPeg` | [settle](https://stellar.expert/explorer/testnet/tx/27738b755310e52a3c112f32bfaf74ff31581fd18a5426159c4b027c208d39d7) |
| 11 | USDC back at $1 | Filled | [settle](https://stellar.expert/explorer/testnet/tx/c9d3bf9371d001ce91ad8c8ac9a4aca0e487d6fef0261ecef037a31ee3cb273d) |
| 12 | The Arbitrum relay's admin rotates its relayer | Filled: that relay lost its vote, two remain | [settle](https://stellar.expert/explorer/testnet/tx/5675643562d04b6a110bc0041d89989003688ba557c5f8e2073eb46a72e71d16) |
| 13 | The Binance relay is rotated too | Order waits: `held`, relay changed (`#20`) | [settle](https://stellar.expert/explorer/testnet/tx/ddbd5a06c5ab4f4e55a61232742cb340eb192b012f4df11f9bd9102731bbe192) |
| 14 | Both relayers put back | Filled | [settle](https://stellar.expert/explorer/testnet/tx/b98fa5bbf72120051e474bf26e8625aeef14ea035bc1fa55b2892c0870571118) |

Outside regular hours, steps 3 and 7 wait instead (`held`), because only Coinbase and Binance vote then. CI runs the script every weekday during US hours; on Fridays, when the session is over four days old, step 1 is skipped.

## How an order fills

```
Chainlink NAV, Base          Binance bStocks spot           Chainlink US price, Arbitrum
(Coinbase AAPL … GOOGL)      (AAPLB/USDT … GOOGLB/USDT)     (AAPL / USD … GOOGL / USD)
   24/5                         24/7, last traded minute       regular NYSE hours only
          └──── three relayer keys, one per relay: each reads its source every 30 s and posts ────┘
                                     ▼
  Coinbase relay + Binance relay + Arbitrum relay   (a source time only moves forward; ≤ 30% a post)
                                     ▼
  PriceGuard passes a stock's price only if       (any app can call it; MarketClock inside)
    · the market is open, and the price is from after the last reopening
    · two sources that vote now agree within 3%: Coinbase+Binance first, then Coinbase+Arbitrum,
      then Binance+Arbitrum; the price is the first of the pair (Coinbase unless it is out)
    · a source votes if its relay confirmed it in the last 5 minutes and it is current: Binance
      traded in the last hour; Arbitrum only in regular hours, round under 26 hours old
    · its relay still has its own relayer and the move limit the guard pinned (three different keys)
  and USDC is within 2% of $1 on Reflector, quoted in the last hour
                                     ▼
  Vault.settle (anyone may call) fills an order with the guard's prices, if the index price was
  confirmed at least 20 s after the order was placed; otherwise the order waits (`held` says why)
                                     ▼
                        sMAG7 (buy) or USDC (sell)
```

**Why orders, not instant trades.** A relayed price is always a little old. If buys filled at the stored price, anyone watching Base could buy just before a rise reaches Stellar. Here an order fills only at a price confirmed 20 seconds or more after it was placed, and the relayer re-reads any price more than 15 seconds old before posting it. An order can be cancelled until its price has arrived, not after.

**Why market hours.** Tokenized-stock feeds freeze from Friday's close to Sunday evening, then reprice. An order placed on Saturday waits, and fills only at a price set after the reopening, never at Friday's.

**Why two of three.** The Arbitrum feed moves only in regular hours; overnight it holds the last close while the Coinbase NAV keeps trading, so against it alone a 3% rule stopped 10.5% of off-hours minutes, and any wider band would let a real 20% pre-market move through only by accident. Binance's tokenized stocks trade around the clock. `npm run backup-history` replays 30 Nov to 12 Dec 2026 minute by minute ([`tools/data/backup-history.json`](tools/data/backup-history.json)): Coinbase and Binance were within 0.66% in 99% of regular-hours minutes and 0.64% outside them, and the oldest last Binance trade across the seven stocks was 40 minutes. Under the rule above, with Binance counted for an hour after its last trade, 0% of regular-hours minutes and 0.01% (one minute) of the rest would have stopped. A real 20% move passes when two markets show it; one source alone cannot move a price. An after-hours fill on the live vault, by a scripted `npm run demo` account on 18 Dec 2026 at 16:42 New York, with Coinbase and Binance voting and Arbitrum closed (`sources()`: priced by Coinbase, agreed by Binance): [buy order](https://stellar.expert/explorer/testnet/tx/d61f354d7c555da2597ccca83568e6417aff65d70730195d2380bbaf85e6983e), [fill](https://stellar.expert/explorer/testnet/tx/15d7c03d4931311bf9150229c8fe34f8efc4eaffa26ee513784b53a4cd92b018), [sell order](https://stellar.expert/explorer/testnet/tx/c2a0e499b017520745124d54c9556a65916050b132f84cbf5db0ec330793d37b), [fill](https://stellar.expert/explorer/testnet/tx/c58106d33df4e701212d8360e8c6c6492440ba7d808bd7520e6ad0a2713859b2).

**The pool.** The vault holds no shares. Liquidity providers fund a dollar pool and take the other side of every trade: they gain when the index falls, pay when it rises, and keep the 0.30% fees. A buy is refunded if holders' claims would pass 80% of LP equity. If the pool is ever short, buys stop and sellers get a pro-rata share. The admin can pause new buys and LP deposits; sells, cancels and withdrawals cannot be paused.

**Why an LP move has a fee.** An LP who deposits takes over a share of what holders are owed, and one who withdraws hands it back, so each pays the 0.30% trade fee on that share to the other LPs; a pool that owes holders nothing charges nothing. Without it an LP could step out just before the NAV is marked up and back in after, at the others' expense: replayed on 12 days of recorded prices that took 31.8% of the mover's stake when LP moves were free, and 1.9% with the fee. [The pool's economics, measured](docs/economics.md) has the method, the fill price against a second market (the fee covers the gap in 98 minutes of 100), and what is still open.

## On testnet

| Contract | ID | Stellar Registry |
| --- | --- | --- |
| Vault and sMAG7 token (SEP-41) | [`CCQOOWDV…NV2Z`](https://stellar.expert/explorer/testnet/contract/CCQOOWDVIDRA4SRN7CGD2ZUCWGX262KK7AOK5FMFU6MMVA2MYLNUNV2Z) | `unverified/orbit7-smag7` |
| PriceGuard | [`CCOOHQG7…VQ2U`](https://stellar.expert/explorer/testnet/contract/CCOOHQG7WGRIT3R7NAII3MEJDSSNJCSMX5GL2UYLTGWT5I66OCKQVQ2U) | `unverified/orbit7-price-guard` |
| MarketClock | [`CDURDFNF…Y2Y7`](https://stellar.expert/explorer/testnet/contract/CDURDFNF2JJZ7JOZ4UXKVZWSZA4IIYVLKZYUEAVIJG3GYFP7BHGKY2Y7) | `unverified/orbit7-market-clock` |
| Coinbase price relay, Chainlink NAV on Base (SEP-40) | [`CANBACWN…SVSL`](https://stellar.expert/explorer/testnet/contract/CANBACWNDI3GIWZ6BGT7RO6S55HWBYZURVG34NTHCC7TOBEO3VS3SVSL) | `unverified/orbit7-index-relay` |
| Binance price relay, bStocks last traded minute (SEP-40) | [`CAD4SQCF…CQGZ`](https://stellar.expert/explorer/testnet/contract/CAD4SQCFSOLV4LL3CEP4HKURZ6U22OEOMN27DWXJJMHE5YJXKKECQGZG) | `unverified/orbit7-binance-relay` |
| Arbitrum price relay, Chainlink price on Arbitrum (SEP-40) | [`CCEGMZ5F…WCDE`](https://stellar.expert/explorer/testnet/contract/CCEGMZ5FDSKCNWMFTEZVN6W6ZKK2XMDO6DE4YY54NFCOWSFC3UWUWCDE) | `unverified/orbit7-check-relay` |
| NavFeed, sMAG7's price for lenders (SEP-40) | [`CC5SNXIP…4A52`](https://stellar.expert/explorer/testnet/contract/CC5SNXIPDFOD74KKID2LLDLVDA7R6RZ6TPZ3PVEESXWIQNRPBZPY4A52) | `unverified/orbit7-navfeed` |
| Blend pool "Orbit7 sMAG7" (Blend's code, our pool) | [`CAG7FR6J…WJB3`](https://stellar.expert/explorer/testnet/contract/CAG7FR6JUVQ5JRI26XO7RBJNMDII444KTHSJWON6OWAVGA6R2EK7WJB3) | — |
| Reflector USDC/USD oracle (not ours) | [`CCYOZJCO…RN63`](https://stellar.expert/explorer/testnet/contract/CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63) | — |
| USDC, Circle's testnet issuer (not ours) | [`CBIELTK6…DAMA`](https://stellar.expert/explorer/testnet/contract/CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA) | — |

All IDs and configurations are in [`deployments/testnet.json`](deployments/testnet.json), and the Registry names and transactions in [`deployments/registry-testnet.json`](deployments/registry-testnet.json). This is the eighth vault. Earlier ones were replaced on 15, 17 and 18 Dec 2026 (five times) as the guard and the pool's rules changed. Each is paused for buys, and holders can still sell.

## What you trust, and what is not done

- **Our relayers** copy prices and must stay online. The relays stop them from back-dating a price or moving one more than 30% in a post, and a bad price would have to be faked on two relays to pass. Each relay has its own key, the guard pins all three and refuses two relays on one key, and each key is a separate CI secret used by its own job, so one leaked key can bias a price only within the 3% gap of a second source, or hold prices while only two sources vote. All three keys are ours: this separates keys, not operators. `npm run verify` audits every stored price against its Chainlink round or Binance candle. Removing this trust needs signed reports verified on-chain (Chainlink Data Streams or Pyth Pro); both need paid access.
- **The relay admin cannot swap a relayer.** The guard pins each relay's relayer and the move limit. A rotated relay loses only its own vote; with two rotated, every price stops (`#20`), so the admin can halt prices but not replace their source. Changing the relayer for real means deploying a new guard and vault.
- **Outside regular hours only two sources vote.** From 16:00 to 09:30 New York, Arbitrum's feed is closed, so Coinbase and Binance must both be live and agree. If either is down then, orders wait until it is back or until the regular open. Binance quotes in USDT, not dollars; the 3% band absorbs USDT's normal drift, and a thin Binance market (MSFT and AMZN trade about $0.2M a day there) counts only for an hour after its last trade.
- **If the relayer stops, orders wait.** It runs in this repository's GitHub Actions: each 55-minute run queues the next, with a five-minute schedule as a fallback. A separate [watchdog workflow](.github/workflows/watchdog.yml) reads the relays every 15 minutes: if none was confirmed in that time it replaces the relayer run, and if a relay is still unconfirmed it opens an issue here. GitHub starts scheduled runs late under load, so this shortens an outage; it does not rule one out. Orders placed while it is down fill when it is back (the app and `npm run demo` call `settle` themselves), or can be cancelled.
- **The liquidity pool is the other side of every trade.** LPs gain when the index falls and pay when it rises. Buys stop past 80% exposure. Fees are paid per trade, but the risk is carried per day: if the index rises 10% a year, a holder who keeps sMAG7 longer than about 22 days costs an unhedged LP more than the 0.60% they pay. An LP share is a short position in the index that collects fees, not a yield product. Real LPs would hedge with real tokenized shares; nobody does here ([measured](docs/economics.md#what-this-does-not-solve)).
- **This is not legal to offer as is.** A synthetic stock exposure is a regulated product in most countries. A real launch needs a licensed operator.
- **Unaudited.** The contracts, the Smart Account Kit and the Blend pool setup have had Scout static analysis, fuzzing and 149 tests, not an audit. The vault admin can pause buys and LP deposits; sells, cancels and withdrawals cannot be paused.
- **Testnet USDC comes from the testnet DEX** pool, which we do not control.

[SECURITY.md](SECURITY.md) has the threat model.

## The app

The four original market tabs share an account with Studio. Create an account with a passkey (Face ID, Touch ID, Windows Hello) through Stellar's [Smart Account Kit](https://github.com/stellar/smart-account-kit): no seed phrase, no XLM. A throwaway fee account in the browser, funded by Friendbot, pays testnet fees and buys your testnet USDC on the Stellar DEX (`pathPaymentStrictReceive` against the XLM/USDC pool, about 20 refills of $1,000 per Friendbot grant); it cannot move your money. When your order's price has arrived, the app calls `settle` itself rather than wait for the relayer. Or connect your own Stellar wallet (Varial, formerly Freighter; LOBSTR, xBull, Albedo, Hana, MetaMask and others) through [Stellar Wallets Kit](https://stellarwalletskit.dev): it signs every transaction and pays its own testnet fees, the app adds the USDC trustline in one signature, and Friendbot funds a new testnet address. Devices without passkeys can also use a test key kept in the browser. Each tab has its own link (`#portfolio`, `#guard`, `#pool`).

- **Market.** sMAG7's price over a day, a week or a month, from every Chainlink round of the seven NAV feeds on Base, priced with the vault's units. The last point is the vault's live NAV; green and red dots are real fills, a yellow ring marks yours, a dashed line marks the launch. The seven stocks show as a list (sparkline, price, a ring that fills as the two sources that agree on the stock drift apart against the 3% limit) or a heatmap. Tap a stock to chart its two Chainlink prices, Base solid and Arbitrum dashed, and to see which source prices it now, which one agreed, its weight, gap, value per sMAG7 and round age. Pick $25–$250 and press Buy: three dots follow the order from placed, to price confirmed (a 20-second ring), to filled, and a browser notification arrives if the tab is in the background.
- **Portfolio.** Your total, split into sMAG7, cash, pool and open order; profit and loss on sMAG7 (fees included) worked out from your own fills; the dollars you hold in each of the seven stocks through your sMAG7; a Borrow card for the Blend pool (a ring for how much of your limit you use, one tap to borrow, one to repay); every action you took, read back from the contracts' events with a link to each transaction; sending and receiving sMAG7 (SEP-41 `transfer`, with a QR code of your address); and another $1,000 of testnet USDC, with a ring for how many refills the fee account's XLM still pays for.
- **Guard.** The vault's checks now (market open, largest gap, age of the last confirmed price, the 20-second fill delay, USDC on Reflector); the next two weeks of market hours read live from the MarketClock contract (`status_at`), with the Christmas holiday and the 24 December early close; for each stock, the source that prices it, the source that agreed and their gap against the limit; the largest gap between the two Chainlink sources over the last day, week or month with the closed hours shaded and the share of open hours it stayed under 3%; the scripted on-chain run above, each step linked to its transaction; and a diagram of the pipeline with links to every contract.
- **Pool.** How much of the pool holders can claim against the 80% cap, what backs it, LP equity and the price of a pool share, open orders, the next rebalance, and adding or withdrawing your own dollars, with the fee the move pays to the other LPs.

The charts come from `web/public/history.json`, which `npm run chart` builds from Chainlink on Base and Arbitrum and the MarketClock contract; the Pages workflow rebuilds it on every push and on an hourly schedule (GitHub starts scheduled runs late or skips them under load, so it can be a few hours old). Activity is read with the RPC's `getEvents`, which keeps about seven days on testnet: profit and loss shows only while every fill since launch is still there, and only for sMAG7 that was not sent or received.

## More

- [Contract reference](docs/contracts.md): every function, refusal code and admin power.
- [The pool's economics, measured](docs/economics.md): who pays whom, what each rule is for, and how large each exposure was on recorded prices.
- [Borrowing on Blend](docs/blend.md): the pool and a recorded loan.
- [Studio](docs/studio.md) (optional): launch your own weighted index from a factory, LP risk, a two-of-three price quorum, eight guard scenarios. The sMAG7 vault does not depend on it.
- [Stress test](docs/stress.md): 100 scripted wallets and 20,075 transactions against an earlier vault. These wallets are not users.
- [SDK](sdk/README.md): a read-only TypeScript client.

## Timeline

Times are in Korea (KST, UTC+9). The [submission window](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail) opened at 01:00 KST on 15 December (14 December, 16:00 UTC).

A first version existed before the window opened: a session calendar library, one NAV relay, a vault that traded instantly at the stored price, and a Freighter web app. Its first testnet transaction was at 00:05 KST (15:05 UTC on 14 December). Its history was squashed into the first commit, `de11a0a`.

| 15 December (KST) | Milestone |
| --- | --- |
| 00:14 | [Testnet price relay](https://stellar.expert/explorer/testnet/tx/7ebc569e19e72148c209d03b9a3435ce2bb588ee9bb0d7a9847a7cc9422b7b57) before submissions opened |
| 01:31 | [First testnet purchase of sMAG7](https://stellar.expert/explorer/testnet/tx/b42434649c41b57aa332c5006cb715a938364d031e869409a0662e265951f9c6) |
| 01:33 | [First Git commit, `de11a0a`](https://github.com/mycyi1994-hash/STELLAR/commit/de11a0a) |

Everything after `de11a0a` was written during the submission window: MarketClock, the second and third price sources and PriceGuard, next-price orders, the relayer and verifier, the deployment above (redeployed on 17 December with the Scout fixes, and on 18 December with the USDC and relayer checks, with a wider off-hours limit that was removed the same day, with the two-of-three guard, and with the fee on LP moves), and the passkey app. Run `git diff de11a0a` to see it. Studio followed after `80b6ebb`. Its weighted vault reuses the sMAG7 vault's source, so the two share some code.

## Repository

| Path | |
| --- | --- |
| `contracts/session`, `contracts/clock` | NYSE calendar rules and the MarketClock contract |
| `contracts/oracle` | PriceRelay (three instances) |
| `contracts/guard` | PriceGuard |
| `contracts/index`, `contracts/sep41` | Vault and the sMAG7 SEP-41 token |
| `contracts/navfeed` | NavFeed |
| `contracts/factory`, `weighted`, `quorum`, `backing`, `hedge`, `lab-fixture` | Studio (optional) |
| `fuzz`, `audits` | `cargo-fuzz` targets; the Scout report and its triage |
| `tools` | Relayer and its watchdog, demo, verify, scenarios, Blend pool, deploy, stress |
| `web` | The app (React, Vite) and its Playwright tests |
| `sdk` | Read-only TypeScript client |
| `deployments` | Everything deployed, and every recorded run |

Toolchain: Rust 1.97 with `wasm32v1-none`, soroban-sdk 30.0.0, Stellar CLI 30.0.1, Node 22.12+, @stellar/stellar-sdk 17.5.0. MIT licensed.
