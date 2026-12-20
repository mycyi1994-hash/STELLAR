# Who it is for, what else exists, and who takes the other side

Moved here from the README on 20 Dec 2026. Every number has its source next to it; numbers from our own recordings name the file and the command that rebuilds them.

## Who it is for

**First: builders who lend against, or price, stocks on Soroban.** They need to know two things before they act on a stock price: is the US market open now, and do independent sources agree on the price. MarketClock answers the first, PriceGuard the second, and NavFeed turns both into a SEP-40 price a lender already knows how to read. Our Blend pool reads NavFeed today ([docs/blend.md](blend.md)); a lender can call MarketClock and PriceGuard directly ([contract reference](contracts.md)). The [integrator example](../examples/integrator) reads a Studio vault and still uses Studio's 17 Dec guard, not the live one.

- Stellar holds more than $5B of tokenized assets ([Crypto Briefing, Nov 2026](https://cryptobriefing.com/stellar-tokenized-assets-near-6b/)), but only about 0.1% ($4.2M) is used as loan collateral, against 2.5% on Ethereum ([Crypto Briefing, citing RedStone](https://cryptobriefing.com/stellar-rwas-top-4-billion-defi-low/)). Templar's CEO: "Listing a real-world asset as collateral works best if we can price it reliably around the clock" ([crypto.news](https://crypto.news/stellars-3b-rwa-market-faces-a-2m-defi-gap/)).
- DTCC expects ["DTC-tokenized assets to be available on the Stellar network in the first half of 2027"](https://www.dtcc.com/news/2026/may/27/tokenization-service-to-connect-with-stellar-public-blockchain-as-dtc-advances-multi-chain-strategy) and is evaluating Russell 1000 stocks for it; all seven here are in the Russell 1000. A lender needs session rules and a price check before it can take those as collateral.
- RedStone names the gap for Stellar: "clear rules for pricing equities and Treasuries overnight and on weekends" ([RedStone Research](https://www.redstone.finance/research/next-phase-rwa-stellar-2026/)). MarketClock and the guard's freshness rules are such rules, written as contracts.
- We found no contract on Stellar that says whether the US market is open, and Chainlink's Stellar feeds (checked 19 Dec 2026) list none of these seven stocks.

No Soroban lender has said it will list single stocks or use these contracts; we do not claim one. **Nobody outside the team uses them yet.**

**Second, and later: people outside the US who hold USDC on Stellar and want an index of the largest US companies.** sMAG7 is how we show the primitives working, with a $25 order and a passkey. It cannot be offered to them as is: a synthetic stock exposure is a regulated product in most countries, so it needs a licensed operator first (stage 3 below).

- USDC on Stellar was about $360M on 7 Aug 2026 ([Crypto Briefing](https://cryptobriefing.com/usdc-stellar-market-cap-growth/)); stablecoin transfers reached $11.4B in Q2 2026 ([SDF](https://stellar.org/blog/foundation-news/q2-2026-what-stellar-was-built-for-has-arrived)).
- rwa.xyz counted 5.21M tokenized-stock holders on 19 Dec 2026, against 1.31M on 15 Aug 2026 ([rwa.xyz](https://app.rwa.xyz/stocks), [Cointelegraph](https://www.cointelegraph.com/news/tokenized-stock-holders-double-to-13m-as-activity-grows)). In a Robinhood survey of 6,811 EU investors, 48% had been unable to trade a stock because its exchange was closed ([Robinhood, Jun 2026](https://robinhood.com/us/en/newsroom/europe-investment-gap-why-investors-are-turning-to-new-technologies-to-access-markets/)). These people are already served by share-backed tokens on other chains (below).
- On Stellar, the one US-stock product, JQQQ (Nasdaq-100), is for eligible non-US investors with a 100,000 USDC minimum ([rwa.xyz, 14 Dec 2026](https://app.rwa.xyz/assets/JQQQ); [Janus Henderson](https://www.janushenderson.com/corporate/press-releases/janus-henderson-and-centrifuge-launch-blockchain-native-fund-tracking-the-nasdaq-100-index-jqqq/)).

We found no survey of how many of these people cannot open a US brokerage account, so we do not quote one.

## Why the problem is real

- **One bad price has already cost money on Stellar.** On 22 Feb 2026 an attacker pushed one asset's oracle price from about $1.06 to $107 and borrowed over $10M of USDC and XLM against it ([RedStone Research](https://www.redstone.finance/research/next-phase-rwa-stellar-2026/)). SDF says the ecosystem "returned 100% of lost funds" ([SDF](https://stellar.org/blog/ecosystem/what-the-defi-is-happening-on-stellar)). This hackathon's [Resources tab](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/resources): "Never trust a single price feed for anything that moves money. Check freshness and the liquidity behind it."
- **Weekend stock-token prices barely predict Monday's.** Over 13 weekends from July to October 2026, tokens had covered about 10% of Monday's opening move by Sunday 18:00 New York, and got its direction right 56% of the time; with four more weekends, 54%, against 55% for guessing that every stock opens higher ([Bitquery, updated 3 Nov 2026](https://bitquery.io/investigations/tokenized-stocks-weekend-trading)).
- **One off-hours print can liquidate.** On 28 Jul 2026 a single pre-market SK Hynix print reached a Hyperliquid perp's oracle as it switched sessions, and more than $50M of longs were liquidated ([Galaxy Research](https://www.galaxy.com/insights/research/hyperliquid-tradexyz-oracle-liquidations)). That was a Korean stock on a perp, not a US stock token, but it is the failure a session clock and a two-of-three check stop.

We found no recorded weekend liquidation cascade on a US stock token, and do not claim one.

## Withhold the price, or price it 24/7?

**What the competition does.** On 29 Oct 2026 Chainlink launched 24/7 pricing for stocks and other traditional assets, with Aave as launch partner: when the exchanges close, the price comes from aggregated perpetual-futures quotes, and Aave plans to use it on Horizon, its institutional lending platform, so collateral keeps a price through weekends and holidays ([Crypto Briefing, 29 Oct 2026](https://cryptobriefing.com/chainlink-24-7-weekend-pricing-aave/)). A lender on that feed can liquidate on a Saturday.

**What NavFeed does instead.** It returns no price while the market is closed or the sources disagree, so Blend stops borrowing, collateral withdrawals and liquidations until the reopening. Both choices are defensible; they put the weekend risk in different places:

| | Price 24/7 (Chainlink 24/7 on Aave Horizon) | Withhold (NavFeed on our Blend pool) |
| --- | --- | --- |
| Weekend liquidations | Possible, at a perp-derived price | None. Friday 20:00 to Sunday 20:00 New York, and on holidays (25 Dec, 1 Jan), the loan is frozen |
| What the risk rests on | That the weekend price is right. Weekend token prices covered about 10% of Monday's opening move and got its direction right about as often as a guess (Bitquery, above) | That the reopening gap is smaller than the collateral margin. A loan at Blend's limit is 47.5% of its collateral (collateral factor 50% × USDC liability factor 95%), so the collateral still covers it after any fall under 52.5% |
| Failure mode | A liquidation at a weekend price the reopen does not confirm | The whole weekend gap lands at once at the reopen; a fall over 52.5% leaves bad debt that nobody could act on for two days |
| Available on Stellar today | No: Chainlink's Stellar feeds (checked 19 Dec 2026) list none of these seven stocks | Yes, on testnet |

**Our own weekend data.** The recorded Coinbase NAV history ([`tools/data/feed-history.json`](../tools/data/feed-history.json), 30 Nov to 12 Dec 2026) holds one weekend. From the last round before Friday 4 Dec 20:00 New York to the first round after the Sunday 6 Dec 20:00 reopening, the equal-weight index moved **+0.85%**, and single stocks between +0.22% (AAPL) and +2.18% (NVDA). `npm run weekend` recomputes it. One weekend is one observation, not a distribution, and we do not claim it bounds the next gap; it is the size of jump the 52.5% margin is built for, by a wide margin. The gap history over the same window, regular and off-hours, is in [`tools/data/gap-history.json`](../tools/data/gap-history.json) and [`tools/data/backup-history.json`](../tools/data/backup-history.json).

**Where withholding is weaker.** Outside regular hours only Coinbase and Binance vote, and they must agree within 3% on every stock. If either stops, or one Binance trade on a thin market (MSFT and AMZN trade about $0.2M a day there) lands more than 3% from Coinbase, every fill and the NavFeed price stop until the two agree again. An underwater borrower could do that on purpose to delay a liquidation. In the 12-day replay that rule stopped 0.01% of off-hours minutes (one minute, [`backup-history.json`](../tools/data/backup-history.json)), but nobody was trying. We have not built a fix; [SECURITY.md](../SECURITY.md) lists it.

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
| 1 | MarketClock and PriceGuard for any lender. They hold no money and sell nothing | An audit, and prices that do not rest on one relayer (see the README's trust section) |
| 2 | The index with hedged LPs | Tokenized shares an open Soroban pool can hold or hedge with, such as the DTC assets due in 2027. If those can move only between registered participants, the hedge sits off Stellar or in a permissioned pool. Studio runs both ideas with mock tokens ([LP hedge](hedge.md), [asset backing](backing.md)) |
| 3 | sMAG7 for retail outside the US | A licensed operator. A synthetic stock exposure is a regulated product in most countries. Routes others took: an EU derivatives licence under MiFID II ([Robinhood's EU stock tokens](https://robinhood.com/eu/en/invest/)), a prospectus in Abu Dhabi's ADGM (bStocks), a Jersey issuer (xStocks, Robinhood's new tokens) |

Stage 1 is the credible path, and it is what the README leads with.
