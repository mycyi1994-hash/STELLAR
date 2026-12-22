# Who it is for, what else exists, and who takes the other side

Moved here from the README on 20 Dec 2026. Every number has its source next to it; numbers from our own recordings name the file and the command that rebuilds them.

## Who it is for

**First: builders who lend against, or price, stocks on Soroban.** They need to know two things before they act on a stock price: is the US market open now, and do independent sources agree on the price. MarketClock answers the first, PriceGuard the second, and NavFeed turns both into a SEP-40 price a lender already knows how to read. Our Blend pool reads NavFeed today ([docs/blend.md](blend.md)); a lender can call MarketClock and PriceGuard directly ([contract reference](contracts.md)). The [integrator example](../examples/integrator) reads a Studio vault and still uses Studio's 17 Dec guard, not the live one.

- Stellar holds more than $5B of tokenized assets ([Crypto Briefing, Nov 2026](https://cryptobriefing.com/stellar-tokenized-assets-near-6b/)), but only about 0.1% ($4.2M) is used as loan collateral, against 2.5% on Ethereum ([Crypto Briefing, citing RedStone](https://cryptobriefing.com/stellar-rwas-top-4-billion-defi-low/)). Not every lender wants what we built: Templar's CEO says "Listing a real-world asset as collateral works best if we can price it reliably around the clock" ([crypto.news](https://crypto.news/stellars-3b-rwa-market-faces-a-2m-defi-gap/)), which is the opposite choice from withholding a price over a weekend ([below](#withhold-the-price-or-price-it-247)). The low collateral share also has causes a price feed does not fix, such as tokens only approved holders may own.
- DTCC expects ["DTC-tokenized assets to be available on the Stellar network in the first half of 2027"](https://www.dtcc.com/news/2026/may/27/tokenization-service-to-connect-with-stellar-public-blockchain-as-dtc-advances-multi-chain-strategy) and is evaluating Russell 1000 stocks for it; all seven here are in the Russell 1000. A lender needs session rules and a price check before it can take those as collateral.
- RedStone names the gap for Stellar: "clear rules for pricing equities and Treasuries overnight and on weekends" ([RedStone Research](https://www.redstone.finance/research/next-phase-rwa-stellar-2026/)). MarketClock and the guard's freshness rules are such rules, written as contracts.
- **Stock prices already exist on Stellar.** Pyth launched on Stellar in September 2026 with equities ([SDF](https://stellar.org/blog/developers/real-time-prices-for-stellars-4b-tokenized-assets-economy), [Pyth docs](https://docs.pyth.network/pro/use-prices-on-blockchain/stellar)). Chainlink's Stellar feeds (checked 19 Dec 2026) list none of these seven stocks. What we did not find on Stellar is a contract that says whether the US market is open, or one that compares independent sources and refuses. PriceGuard takes any three relays that speak its interface; a Pyth reader could be one, but we have not built it.

No Soroban lender has said it will list single stocks or use these contracts; we do not claim one. **Nobody outside the team uses them yet.**

**Second, and later: people outside the US who hold USDC on Stellar and want an index of the largest US companies.** sMAG7 is how we show the primitives working, with a $25 order and a passkey. It cannot be offered to them as is: a synthetic stock exposure is a regulated product in most countries, so it needs a licensed operator first (stage 3 below).

- USDC on Stellar was about $360M on 7 Aug 2026 ([Crypto Briefing](https://cryptobriefing.com/usdc-stellar-market-cap-growth/)); stablecoin transfers reached $11.4B in Q2 2026 ([SDF](https://stellar.org/blog/foundation-news/q2-2026-what-stellar-was-built-for-has-arrived)).
- rwa.xyz counted 5.21M tokenized-stock holders on 19 Dec 2026, against 1.31M on 15 Aug 2026 ([rwa.xyz](https://app.rwa.xyz/stocks), [Cointelegraph](https://www.cointelegraph.com/news/tokenized-stock-holders-double-to-13m-as-activity-grows)). In a Robinhood survey of 6,811 EU investors, 48% had been unable to trade a stock because its exchange was closed ([Robinhood, Jun 2026](https://robinhood.com/us/en/newsroom/europe-investment-gap-why-investors-are-turning-to-new-technologies-to-access-markets/)). These people are already served by share-backed tokens on other chains (below).
- On Stellar, the one US-stock product, JQQQ (Nasdaq-100), is for eligible non-US investors with a 100,000 USDC minimum ([rwa.xyz, 14 Dec 2026](https://app.rwa.xyz/assets/JQQQ); [Janus Henderson](https://www.janushenderson.com/corporate/press-releases/janus-henderson-and-centrifuge-launch-blockchain-native-fund-tracking-the-nasdaq-100-index-jqqq/)).

We found no survey of how many of these people cannot open a US brokerage account, so we do not quote one.

## Why the problem is real

- **One bad price has already cost money on Stellar.** On 22 Feb 2026 an attacker pushed one asset's oracle price from about $1.06 to $107 and borrowed over $10M of USDC and XLM against it ([RedStone Research](https://www.redstone.finance/research/next-phase-rwa-stellar-2026/)). SDF says the ecosystem "returned 100% of lost funds" ([SDF](https://stellar.org/blog/ecosystem/what-the-defi-is-happening-on-stellar)). This hackathon's [Resources tab](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/resources): "Never trust a single price feed for anything that moves money. Check freshness and the liquidity behind it."
- **Weekend stock-token prices barely predict Monday's.** Over 13 weekends from July to October 2026, tokens had covered about 10% of Monday's opening move by Sunday 18:00 New York, and got its direction right 56% of the time; with four more weekends, 54%, against 55% for guessing that every stock opens higher ([Bitquery, updated 3 Nov 2026](https://bitquery.io/investigations/tokenized-stocks-weekend-trading)). Against the 24/5 reopening at Sunday 20:00, which is earlier, we measured the opposite: Binance's last price before the reopening had the right sign in 19 of 20 closures ([below](#withhold-the-price-or-price-it-247)).
- **One off-hours print can liquidate.** On 28 Jul 2026 a single pre-market SK Hynix print reached a Hyperliquid perp's oracle as it switched sessions, and more than $50M of longs were liquidated ([Galaxy Research](https://www.galaxy.com/insights/research/hyperliquid-tradexyz-oracle-liquidations)). That was a Korean stock on a perp, not a US stock token, but it is the failure a session clock and a two-of-three check stop.

We found no recorded weekend liquidation cascade on a US stock token, and do not claim one.

## Withhold the price, or price it 24/7?

**What the competition does.** On 29 Oct 2026 Chainlink launched 24/7 pricing for stocks and other traditional assets, with Aave as launch partner: when the exchanges close, the price comes from aggregated perpetual-futures quotes, and Aave plans to use it on Horizon, its institutional lending platform, so collateral keeps a price through weekends and holidays ([Crypto Briefing, 29 Oct 2026](https://cryptobriefing.com/chainlink-24-7-weekend-pricing-aave/)). A lender on that feed can liquidate on a Saturday.

**What NavFeed does instead.** It returns no price while the market is closed or the sources disagree, so Blend stops new borrowing, collateral withdrawals and new liquidations until the reopening. An auction opened before the close is not frozen: in Blend v2's source its terms keep improving with every ledger, and a filler who repays the debt in the same call needs no price. A lender should open none in the last 40 minutes before Friday 20:00. That is the cost: for the whole closure a borrower cannot take collateral out and a lender cannot liquidate. Both choices are defensible; they put the closure risk in different places:

| | Price 24/7 (Chainlink 24/7 on Aave Horizon) | Withhold (NavFeed on our Blend pool) |
| --- | --- | --- |
| Weekend liquidations | Possible, at the closed-market price | None. Friday 20:00 to Sunday 20:00 New York, and on holidays (25 Dec, 1 Jan), the loan is frozen |
| What the risk rests on | That the closed-market price is right all the way through the closure. In our 20 closures the 24/7 price we can observe went more than 1% below where the reopening landed in 6, on thin trading (below) | That the reopening gap is smaller than the collateral margin. A loan at Blend's limit is 47.5% of its collateral (collateral factor 50% × USDC liability factor 95%), so the collateral still covers it after any fall under 52.5%. The largest of our 20 reopening gaps was 1.71% |
| Failure mode | A liquidation at a closed-market price the reopening does not confirm | The whole closure's gap lands at once at the reopening; a fall over 52.5% leaves bad debt that nobody could act on for two days |
| Available on Stellar today | Chainlink's 24/7 feed: no (its Stellar feeds, checked 19 Dec 2026, list none of these seven stocks). Pyth: yes, its stock feeds have been readable on Stellar since September 2026 | Yes, on testnet |

**Every closure we can observe.** `npm run closures` ([`tools/closures.mjs`](../tools/closures.mjs), no key) reads every round of the seven Coinbase NAV feeds on Base since their current Chainlink phase began (5 Aug 2026). It takes each closure of the 24/5 session from the same NYSE rules as MarketClock (weekends, Labor Day, Thanksgiving and the 13:00 early close after it, daylight saving included) and reads Binance bStocks one-minute klines through each closure. It writes [`tools/data/closure-history.json`](../tools/data/closure-history.json): each closure's rows, the Chainlink rounds used, and the summary.

- **Reopen gap** (what withholding takes at once): the equal-weight move of the seven from the last Coinbase round before the closure to the first round after the reopening.
- **24/7 price:** Binance's bStocks spot market, the round-the-clock market for these stocks we can read without a key. Each stock is its last traded one-minute close, the way our relayer posts it, as an equal-weight index against the same pre-closure Coinbase price, so it includes the Binance–Coinbase basis (median 0.12% at the close). It is not Chainlink's perp-derived 24/7 feed, whose history we did not measure.
- **Below the reopening:** the reopen gap minus the 24/7 low. This is how far below the reopening price a lender marking to the 24/7 price would have marked the collateral, at worst.

| Closed (New York, to the 20:00 reopening) | Kind | Reopen gap (withheld) | 24/7 low (when, New York) | 24/7 high | 24/7 just before the reopening | 24/7 low below the reopening (points) | Binance volume in the closure, MSFT / AMZN / META |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 7–9 Aug | weekend | +0.02% | −0.18% (Sat 03:49) | +0.61% | +0.20% | 0.20 | $57k / $29k / $80k |
| 14–16 Aug | weekend | +0.23% | +0.12% (Fri 20:05) | +0.50% | +0.46% | 0.10 | $120k / $40k / $45k |
| 21–23 Aug | weekend | +0.30% | −0.62% (Sat 01:12) | +0.51% | +0.51% | 0.92 | $297k / $116k / $228k |
| 28–30 Aug | weekend | −0.40% | −0.43% (Sun 19:49) | +0.60% | −0.34% | 0.03 | $189k / $133k / $87k |
| 4–7 Sep | weekend + Labor Day | +0.09% | −0.06% (Mon 11:44) | +0.53% | +0.13% | 0.14 | $250k / $190k / $269k |
| 11–13 Sep | weekend | −0.96% | −1.04% (Sun 19:59) | +0.24% | −1.04% | 0.09 | $128k / $103k / $135k |
| 18–20 Sep | weekend | +0.12% | −0.52% (Sun 07:27) | +0.18% | +0.13% | 0.65 | $61k / $122k / $130k |
| 25–27 Sep | weekend | −0.14% | −0.28% (Fri 21:24) | +0.18% | −0.15% | 0.15 | $79k / $208k / $195k |
| 2–4 Oct | weekend | +0.24% | +0.01% (Fri 20:45) | +0.38% | +0.32% | 0.23 | $74k / $245k / $79k |
| 9–11 Oct | weekend | +0.12% | −0.18% (Sun 00:03) | +0.29% | +0.29% | 0.29 | $39k / $53k / $28k |
| 16–18 Oct | weekend | +0.75% | −0.74% (Sun 16:17) | +1.07% | +1.05% | 1.49 | $95k / $61k / $426k |
| 23–25 Oct | weekend | +0.09% | −0.47% (Sat 11:20) | +0.59% | 0.00% | 0.56 | $48k / $96k / $214k |
| 30 Oct – 1 Nov | weekend | +0.46% | −0.01% (Sat 09:26) | +0.58% | +0.58% | 0.47 | $114k / $78k / $311k |
| 6–8 Nov | weekend | −0.34% | −1.42% (Sun 17:48) | +0.22% | −0.48% | 1.08 | $131k / $386k / $237k |
| 13–15 Nov | weekend | +0.92% | −1.52% (Sat 15:55) | +1.38% | +0.95% | 2.44 | $132k / $221k / $484k |
| 20–22 Nov | weekend | +1.71% | −1.17% (Fri 23:29) | +2.51% | +2.42% | 2.88 | $858k / $353k / $1.28M |
| 25–26 Nov | Thanksgiving | +0.20% | −0.18% (Thu 05:53) | +0.94% | +0.26% | 0.38 | $188k / $177k / $93k |
| 27–29 Nov (from 13:00) | early close + weekend | +0.87% | −0.47% (Sat 08:55) | +1.22% | +1.20% | 1.34 | $160k / $259k / $207k |
| 4–6 Dec | weekend | +0.85% | −1.05% (Sat 08:10) | +2.31% | +1.00% | 1.90 | $125k / $132k / $152k |
| 11–13 Dec | weekend | +0.32% | +0.03% (Sat 19:06) | +0.60% | +0.38% | 0.30 | $79k / $50k / $182k |

| Across the 20 closures, 7 Aug to 13 Dec 2026 | |
| --- | --- |
| Reopen gap, median absolute | 0.31% |
| Reopen gap, largest | +1.71% (20–22 Nov); worst fall −0.96% (11–13 Sep); worst single stock NVDA −2.62% (6–8 Nov) |
| Largest gap as a share of the 52.5% cushion | 3% |
| 24/7 low, worst | −1.52% (Saturday 14 Nov), on a closure that reopened at +0.92% |
| 24/7 low more than 1 / 2 points below the reopening | 6 / 2 closures; at worst 2.88 points (20–22 Nov: −1.17% on Friday night, reopened at +1.71%) |
| 24/7 high more than 1 / 2 points above the reopening | 2 / 0 closures |
| A loan that a 1% fall liquidates: liquidated by the 24/7 price, not by the reopening | 5 closures (0 for a 2% fall) |
| Closures where the reopening itself fell 1% or more, so a 24/7 price would have let the lender act first | 0 |
| 24/7 price just before the reopening had the gap's sign | 19 of 20 |
| 24/7 price just before the reopening was closer to the reopening than the withheld price | 16 of 20 (median miss 0.11%, against 0.31%) |
| Binance volume per closure, median (lowest) | MSFT $123k ($39k), AMZN $127k ($29k), META $189k ($28k); AAPL $0.79M, TSLA $1.06M, GOOGL $1.12M, NVDA $4.3M; all seven $9.5M ($2.9M) |

**What it says.** The largest reopening jump that withholding left to land at once was 1.71% (up), and the largest fall 0.96%. Both are under a thirtieth of the margin a loan at the limit has. Marking to the 24/7 price would have marked collateral more than a point below where the reopening landed in 6 of 20 closures. That price rested on weekend trading of about $0.1M to $0.2M per closure in three of the seven stocks, which also makes it cheap to push. A loan within 1% of its limit would have been liquidated in 5 closures that the reopening did not justify. In no closure did the reopening fall 1% or more, the case where liquidating before the reopening would have helped the lender. That split depends on the 1% cut: the worst reopening fell 0.96%, so at 0.95% the count is 4 unjustified and 1 justified.

The 24/7 price was not useless. By the last minute before the reopening it pointed the right way 19 times in 20 and was closer to the reopening than the withheld price in 16: as a forecast at the end of the closure it was better. It was its path before then that would have liquidated loans. The Bitquery figure above (about 10% of the move, direction near a guess) is against Monday's 09:30 open, which includes the Sunday-night and Monday pre-market hours. The 24/5 feeds reopen at Sunday 20:00, so it is not evidence against a 24/7 price at this reopening; our case rests on the path and the thin volume.

**A longer proxy: an upper estimate, not Orbit7's closure.** Twenty closures are four months of one market, and no sample bounds the next gap. For a longer view the same script reads Yahoo Finance's free daily bars for the seven since 18 May 2012 (META's first trading day). It takes every closure of two or more calendar days, from the previous regular close to the next regular open, equal weight, with split-adjusted prices and dividends left in. Only the per-closure rows are stored. That window also holds Friday 16:00 to 20:00 and the Sunday-night and Monday pre-market hours, which the 24/5 feeds do price, so it overstates the gap NavFeed withholds through. Over the same 20 closures its median was 0.53% against the 0.31% measured. For 20–23 Nov it shows +9.36% against +1.71% measured, because NVDA jumped in Monday's pre-market, after the 24/5 reopening. Over 801 closures:

| Since 18 May 2012, close to next open, equal weight | |
| --- | --- |
| Median absolute move | 0.49% |
| 99th percentile of the absolute move | 4.88% |
| Closures beyond −5% / −10% | 6 / 1 |
| Worst five | −11.37% (13–16 Mar 2020), −8.79% (2–5 Aug 2024), −8.44% (6–9 Mar 2020), −8.23% (21–24 Aug 2015), −6.22% (4–8 Sep 2020) |
| Worst single stock | TSLA −14.9% (4–8 Sep 2020) |

Even the worst, March 2020, is about a fifth of the 52.5% cushion. A loan at the limit is liquidated by any fall at the reopening. What the cushion bounds is bad debt, and none of these gaps would have left any. The earlier single-weekend figure (`npm run weekend`, 4–6 Dec 2026, +0.85%) is one row of the table above.

**Where withholding is weaker.** Outside regular hours only Coinbase and Binance vote, and they must agree within 1% on every stock. If either stops, or Binance's five-minute median on a thin market (MSFT and AMZN trade about $0.2M a day there) moves more than 1% from Coinbase, every fill and the NavFeed price stop until the two agree again. An underwater borrower could do that on purpose to delay a liquidation. Replayed over 10 Aug to 18 Dec, that rule held 0.34% of off-hours minutes (3% would have held 0.09%), but nobody was trying. We have not built a fix; [SECURITY.md](../SECURITY.md) lists it.

**Why we still think withholding is the right default for a Soroban lender now:** it needs no off-hours price source that Stellar does not have, it never liquidates at a price nobody can trade at, and its failure is bounded by a number the lender sets (the collateral factor). A lender that wants weekend liquidations can keep MarketClock and PriceGuard and add a closed-market price of its own choosing; NavFeed is one SEP-40 adapter, not a requirement.

## How it compares

| | Where | Minimum | Backed by shares | When the market is closed | Cost |
| --- | --- | --- | --- | --- | --- |
| **sMAG7** | Stellar, **testnet only** | $25, passkey | **No.** LPs take the other side | Orders wait for a price from after the reopening; NavFeed withholds the price, so the Blend pool stops lending | 0.30% to buy, 0.30% to sell, nothing a year |
| [JQQQ](https://app.rwa.xyz/assets/JQQQ) (Nasdaq-100 fund) | Stellar (rwa.xyz also lists Ethereum) | 100,000 USDC, non-US professional investors | A fund that tracks the index | Redeems on business days at NAV | 0.10% a year |
| [Chainlink 24/7 on Aave Horizon](https://cryptobriefing.com/chainlink-24-7-weekend-pricing-aave/) (from 29 Oct 2026) | Aave Horizon | Institutional | Depends on the token | Priced from perpetual futures, so lending and liquidation continue | Aave rates |
| [Coinbase stock tokens on Aave V4](https://coinalertnews.com/news/2026/09/28/aave-tokenized-stock-loans-risk) (as reported Sep 2026) | Base | Non-US users | Yes | Price frozen at Friday's; borrowing stays open | Aave rates |
| xStocks, bStocks, Robinhood stock tokens | Solana, BNB Chain, Robinhood Chain and others | $1–$5, non-US users | Yes, or debt securities (Robinhood) | Trade 24/7. TSLA tokens' weekend median was about −0.5% against Friday's close ([Binance Square](https://www.binance.com/en/square/post/390150185808311)) | Exchange fees |
| [Roundhill MAGS ETF](https://www.roundhillinvestments.com/etf/MAGS) | US exchange | 1 share, through a broker | Yes, shares and swaps | Closed | 0.30% a year |

**Where the others are better.** They hold or are backed by real shares, are regulated, and have users and liquidity today; sMAG7 has none of these. Several trade or price 24/7, while sMAG7 stops on weekends, on holidays, and whenever its sources disagree or its relayer is down. Aave reads Chainlink directly; sMAG7's prices pass through a relayer we run. A holder who keeps the index for more than two years pays less in MAGS (0.30% a year against our 0.60% round trip). Seven-stock tokens also exist on other chains (Reserve's MAG7 on Base, Ondo's MAG7Xon). An LP pool as the counterparty of a synthetic stock is a known model with a known failure history elsewhere; what we add is the session clock and the two-of-three guard in front of it.

**Where Orbit7 is different.** Its market calendar and price check are public Soroban contracts any app can call, with no admin and no upgrade path. Orders never fill at a weekend's stale price, and the lending price stops when the market is closed instead of freezing. `npm run verify` checks every stored price against its source round.

## Who takes the other side, and when it breaks even

The vault holds no shares. **Liquidity providers take the other side of every trade**: they fund a dollar pool, gain when the index falls, pay when it rises, and keep the 0.30% fee on each buy and sell. A buy is refunded if holders' claims would pass 80% of LP equity.

| | Pays | Gets |
| --- | --- | --- |
| **Holder** | 0.30% to buy, 0.30% to sell | The index's move, at a price from the open market |
| **Liquidity provider** | The index's rise on what holders are owed | Every trade fee, the 0.30% fee on other LPs' moves, the index's fall |
| **Lender on Blend** | — | A collateral price that stops when the guard refuses |
| **Us** | The relayer's testnet fees | Nothing: the vault takes no fee today |

**Break-even.** Fees are paid per trade, but an LP's risk runs per day. If the index rises 10% a year, a holder who keeps sMAG7 longer than about **22 days** costs an unhedged LP more than the 0.60% round trip (44 days at 5% a year, 11 days at 20%; [measured](economics.md#what-this-does-not-solve)). An LP share is a short position in the index that collects fees, not a yield product. It suits someone who already holds the stocks elsewhere. So the vault's size is capped by how much capital will be short the index for 0.60% a round trip, which today is close to none, and the vault is a demo of the primitives, not the business. A real operator would also need its own income; none is built.

## From testnet to real use

| Stage | What ships | What must be true first |
| --- | --- | --- |
| 1 | MarketClock and PriceGuard for any lender. They hold no money and sell nothing | An audit, and prices that do not rest on one operator's three relayer keys (see the README's trust section) |
| 2 | The index with hedged LPs | Tokenized shares an open Soroban pool can hold or hedge with, such as the DTC assets due in 2027. If those can move only between registered participants, the hedge sits off Stellar or in a permissioned pool. Studio runs both ideas with mock tokens ([LP hedge](hedge.md), [asset backing](backing.md)) |
| 3 | sMAG7 for retail outside the US | A licensed operator. A synthetic stock exposure is a regulated product in most countries. Routes others took: an EU derivatives licence under MiFID II ([Robinhood's EU stock tokens](https://robinhood.com/eu/en/invest/)), a prospectus in Abu Dhabi's ADGM (bStocks), a Jersey issuer (xStocks, Robinhood's new tokens) |

Stage 1 is the credible path, and it is what the README leads with.
