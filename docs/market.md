# Who it is for, and why the price stops

Ready to use it? The steps, the cost and the margin are in [for a lending app](lenders.md).

## Who it is for

**Builders who lend against tokenized stocks on Soroban, or price them.** They need two answers before acting on a stock price: is the market open, and is the price right.

- Stellar holds more than $5B of tokenized assets ([Crypto Briefing, Nov 2026](https://cryptobriefing.com/stellar-tokenized-assets-near-6b/)). About 0.1% of it is used as collateral, against 2.5% on Ethereum ([Crypto Briefing, citing RedStone](https://cryptobriefing.com/stellar-rwas-top-4-billion-defi-low/)). Prices are one reason among several; many tokens may be held only by approved accounts.
- DTCC expects ["DTC-tokenized assets to be available on the Stellar network in the first half of 2027"](https://www.dtcc.com/news/2026/may/27/tokenization-service-to-connect-with-stellar-public-blockchain-as-dtc-advances-multi-chain-strategy).
- RedStone names the gap for Stellar: "clear rules for pricing equities and Treasuries overnight and on weekends" ([RedStone Research](https://www.redstone.finance/research/next-phase-rwa-stellar-2026/)).

Not everyone wants a price that stops: Templar's CEO says a real-world asset works best as collateral "if we can price it reliably around the clock" ([crypto.news](https://crypto.news/stellars-3b-rwa-market-faces-a-2m-defi-gap/)).

## Why the problem is real

- **On Stellar.** On 22 Feb 2026 an attacker pushed one asset's oracle price from about $1.06 to $107 and borrowed over $10M against it ([RedStone Research](https://www.redstone.finance/research/next-phase-rwa-stellar-2026/)).
- **In stocks.** On 28 Jul 2026 one pre-market print of SK Hynix reached a perpetual's oracle as its session changed, and more than $50M of longs were liquidated ([Galaxy Research](https://www.galaxy.com/insights/research/hyperliquid-tradexyz-oracle-liquidations)). That was a Korean stock on another chain.
- **In the feed we use.** Chainlink's nodes signed Tesla 3% too low on 20 Oct 2026, and Amazon almost 3% too high on 10 Sep. We found both by comparing every round with Binance ([replay them](evidence.md#real-incidents-with-loans-open)).

## Stop the price, or keep it running?

Chainlink has offered 24/7 stock prices since 29 Oct 2026, with Aave as launch partner: when the exchange is shut, the price comes from perpetual futures ([Crypto Briefing](https://cryptobriefing.com/chainlink-24-7-weekend-pricing-aave/)). A lender on that feed can liquidate on a Saturday. Ours cannot.

| | A price at weekends | No price at weekends (this) |
| --- | --- | --- |
| Liquidations at weekends | Yes, at a price from thin trading | None |
| What the lender bets on | The weekend price is right all the way through | The jump at the reopening is smaller than the margin |
| When it goes wrong | A liquidation the reopening does not confirm | The whole jump lands at once |

Both are defensible. What we could measure, over the 21 closures from 7 Aug to 20 Dec 2026, for an equal-weight index of the seven stocks ([`closure-history.json`](../tools/data/closure-history.json), `npm run closures`, no key):

- The reopening moved the index by 0.30% in the median closure, 1.71% at most, and 0.96% down at worst. The worst single stock was NVDA, −2.6%.
- During 6 of the 21 closures, Binance's price dipped more than 1% below where the reopening then landed. A loan within 1% of its limit would have been liquidated in 5 closures that the reopening did not justify, and in none that it did.
- Three of the seven traded about $0.1M to $0.2M in a whole closure. A price made there is cheap to push.
- The weekend price was not useless: just before the reopening it pointed the right way 20 times in 21.

Twenty-one closures are four months of one market. They do not bound the next one.

## How much margin a closure needs

Our Blend pool lends at most 47.5% of the collateral's value, so its bad debt starts after a fall of 52.5% that nobody could act on. For comparison, the largest falls of the seven since May 2012 from one close to the next open, on any night (Yahoo daily bars, dividends not removed):

| Stock | Largest fall | Night of |
| --- | --- | --- |
| META | −24.5% | 2022-10-26 |
| NVDA | −19.3% | 2018-11-15 |
| TSLA | −14.9% | 2020-09-04 |
| AAPL | −13.0% | 2020-03-13 |
| MSFT | −11.9% | 2020-03-13 |
| AMZN | −11.8% | 2022-10-27 |
| GOOGL | −11.7% | 2026-10-28 |

Single stocks jump on earnings, on weekday nights, when this price does run; there the danger is a wrong price, not a missing one. A lender that lends 80% against one stock, as our example does, would have had bad debt from the worst of these. The example is there to be read, not to set terms.

## How it compares

| | What it is | When the exchange is shut |
| --- | --- | --- |
| **Orbit7** | Chainlink's signatures checked on Soroban, a second source, a calendar | No price |
| Pyth on Stellar ([docs](https://docs.pyth.network/pro/use-prices-on-blockchain/stellar)) | Signed prices of many assets, stocks included, live on mainnet | The last price carried forward, with a session flag; the app decides ([reference](https://docs.pyth.network/pro/payload-reference)) |
| Chainlink on Stellar | A [verifier for its Data Streams reports](https://docs.chain.link/data-streams/tutorials/stellar-onchain-report-verification), for accounts it admits. Its ordinary Stellar feeds have none of these seven stocks (checked 19 Dec 2026) | A market status in the report; the app decides |
| Oracle guards such as Parallax and CrossCheck in this hackathon | Compare oracles that are already on Stellar, or stop on a jump | They know no market hours |

### What their code does

We read the contracts of the six nearest projects on 28 December 2026, at the commits linked here. Each is that day's state, and may have changed since.

| Project | Whose signature the contract checks | What it knows of the market's hours | Past incidents |
| --- | --- | --- | --- |
| **Orbit7** | Chainlink's nodes, on the reports they publish for Base and Arbitrum | The NYSE calendar to 2035 in the contract, an unannounced closure, a halted stock | Real prices, with the signatures of that day |
| [Guarded Feed](https://github.com/jf-cmyk/stellar-guarded-feed) | [Ed25519 keys of Blocksize](https://github.com/jf-cmyk/stellar-guarded-feed/blob/9868d1bccefe2ba8d58f23bee551959337063b4d/contracts/guarded-feed/src/lib.rs#L641), the company that makes the price; its admin changes them after a delay | [A status inside the signed price](https://github.com/jf-cmyk/stellar-guarded-feed/blob/9868d1bccefe2ba8d58f23bee551959337063b4d/contracts/guarded-feed/src/lib.rs#L424-L427): live, closed or halted, as the signer says. No calendar | A wrong price signed for the demo |
| [Weekend Bell](https://github.com/LeonardoRyuta/weekend-bell) | Pyth's, through Pyth's contract, for Monday's opening price | [The weekend, and a list of closures its admin keeps](https://github.com/LeonardoRyuta/weekend-bell/blob/e75a779edbc033b9f5425eced12b4ca5fc2ea274/contracts/weekend-guard/src/lib.rs#L39). It makes a price for those hours instead of stopping | — |
| [Moku](https://github.com/0xsawit/moku) | None: prices are pushed by named keys or read from other oracles | [A daily window in UTC and the days of the week](https://github.com/0xsawit/moku/blob/8803bead3872a3a920d9464a0d00d7674bcd8ed0/contracts/guard-oracle/src/hours.rs#L18-L25) | — |
| [Parallax](https://github.com/vincentofweb3/parallax) | None: [the median of the SEP-40 oracles it is given](https://github.com/vincentofweb3/parallax/blob/ba653d843f24362b6694cac8ec4267c183875c56/contracts/parallax/src/guard.rs#L32) | None | The attack of 22 February 2026, [on feeds made for it](https://github.com/vincentofweb3/parallax/blob/ba653d843f24362b6694cac8ec4267c183875c56/contracts/arena/src/lib.rs#L1-L14) |
| [CrossCheck](https://github.com/0xaje/crosscheck) | None: [the median of one to five SEP-40 oracles](https://github.com/0xaje/crosscheck/blob/37ae36962bc3f74afc7ad02dbe4bde7bfb999f4a/contracts/crosscheck/src/lib.rs#L1-L14) | None | The same attack, [on a feed anyone can move](https://github.com/0xaje/crosscheck/blob/37ae36962bc3f74afc7ad02dbe4bde7bfb999f4a/contracts/demo-oracle/src/lib.rs#L1-L11) |
| [Relink](https://github.com/RelinkServices/relink-contracts-rust-soroban) (2023) | [Its own relay nodes](https://github.com/RelinkServices/relink-contracts-rust-soroban/blob/9a50d6a080afc06746fcd52128b85ca1f7719639/relink/src/consumer.rs#L199-L215), on Chainlink's random numbers. The nodes are set by the owner | None | — |

**Where the others are better.** Pyth and Chainlink are on mainnet, have users, and cover far more assets. Orbit7 is on testnet, covers seven stocks, and depends on a poster we run to stay current. What it adds is the refusal: a checked second source and the market's hours inside the contract, on reports anyone can compare with the chain they came from. Parallax and CrossCheck need no poster at all and cover any asset several oracles price; for coins we do the same with [our guard over Stellar's own oracles](contracts.md#the-guard-over-stellars-own-oracles).

## What it would take

1. **Chainlink's agreement, an audit, and a second operator** for the confirming keys.
2. **Mainnet in regular hours first**, where two signed prices must agree and Binance can only hold one back. [Cost and steps](mainnet.md).
3. **More stocks.** Nineteen have a Coinbase feed on Base, but of those only our seven and Coinbase's own share also have an exchange price on Arbitrum. The others would have Binance as their only second source, or none.
4. sMAG7 stays a demo. A synthetic stock product needs a licence in most countries, and its LPs would need a hedge.
