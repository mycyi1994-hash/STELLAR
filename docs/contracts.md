# Contracts

```
Chainlink's nodes sign a price for Base or Arbitrum
        │  the same report, carried by anyone
        ▼
SignedFeed (Coinbase)   SignedFeed (exchange)   Witness (Binance, unsigned)
        └───────────────────┬───────────────────────┘
   MarketClock ──►  PriceGuard  ◄── Reflector (USDC)
                            │  a price, or the reason there is none
        ┌───────────────────┼────────────────────┐
     your contract      NavFeed (SEP-40)      sMAG7 vault
                            │
                        Blend pool
```

Prices have 8 decimals, dollars and shares 7, times are Unix seconds. The rules and every error are written out at the top of each source file.

## On testnet

| | Contract |
| --- | --- |
| SignedFeed, Coinbase on Base | [`CAW7…VWUK`](https://stellar.expert/explorer/testnet/contract/CAW7SQ6RKPPAGQIUWO5RJIANFVEEHE7J6DMAAB26FVMWDGR2EEX7VWUK) |
| SignedFeed, exchange price on Arbitrum | [`CCYE…W565`](https://stellar.expert/explorer/testnet/contract/CCYEMYV74OCEZUYHXTNLEHBFWAGK32KSG7MNUJ34HPFZBZVLJXTMW565) |
| Witness, Binance | [`CCJA…O4QK`](https://stellar.expert/explorer/testnet/contract/CCJAUOGIMPYYIQ5EGXEWLEFZ2C3YBEUQMBKCKBKRVBWITHNG7BDPO4QK) |
| MarketClock | [`CDRC…NN6J`](https://stellar.expert/explorer/testnet/contract/CDRCWP7BEKIRKF4RG5SEZGPA2ABJCZTR2KTN2PGCNM26RD6ROZKYNN6J) |
| **PriceGuard** | [`CDDJ…RACL`](https://stellar.expert/explorer/testnet/contract/CDDJEAKHETIT7EN7WYRZ5UVDYJVKLWK4XDOZZLIU27DIUIK5LU3RRACL) |
| Bundle | [`CBPP…AL7F`](https://stellar.expert/explorer/testnet/contract/CBPPYPQOUJ52YAPRBC5DONBOXJYZ7U3EP5YVJ4CSGABLLU474KUNAL7F) |
| sMAG7 vault | [`CDV7…RJ4Z`](https://stellar.expert/explorer/testnet/contract/CDV7SZQJCSSL43F5I76WKFUIMNKKPLHFVQLAVMQOET23POKFXXJIRJ4Z) |
| NavFeed | [`CB5A…KYQZ`](https://stellar.expert/explorer/testnet/contract/CB5ATE2AZLW2BUBDKSPV7ILRGOWIUZI3IZ2QSQX765Q6UPDDJR6EKYQZ) |
| Blend pool | [`CBUT…MANW`](https://stellar.expert/explorer/testnet/contract/CBUTOK363FA4DMALWIM2JRNM6OOTOGZI4VPBHBH7JLGNMIWWJRGUMANW) |

The replay runs the same guard on past prices: replay [`CAOI…EIWZ`](https://stellar.expert/explorer/testnet/contract/CAOIZPHPKEW4OI2VBUJXBYE3KF642AR45GKIGIMLAMZCGJMISAMSEIWZ), its guard [`CBFC…HXYK`](https://stellar.expert/explorer/testnet/contract/CBFCQDYXT3B4W4ZFFLR55FC3Z5WNKA67I3OUJ4RIXYKN6TJ2SFQCHXYK). It is not a price source. Everything in one file: [`deployments/testnet.json`](../deployments/testnet.json).

## SignedFeed

[`contracts/signed`](../contracts/signed/src/lib.rs). One feed per chain, seven stocks each. No admin.

| Function | Who | What |
| --- | --- | --- |
| `post(reports)` | anyone | Stores each report that is newer than the stored one and signed by enough nodes |
| `verify(report)` | anyone, free | What a report says, or the reason it is refused. Stores nothing |
| `confirm(by, reports, newest)` | a watcher | Posts, and says which stored rounds are still the newest |
| `replace_nodes(config, report)` | anyone | Takes Chainlink's new node list for a stock, if enough of the present nodes signed a report under it |
| `propose(by, asset, nodes)`, `withdraw(by, asset)` | a watcher | Announces a feed's new nodes when the old ones cannot hand over, which count a week later; calls one off |
| `quotes`, `moved_at`, `nodes`, `next_nodes`, `watchers`, `source` | anyone | Reads |

A report's price is the median of what the nodes observed. The hash they signed is `keccak256(keccak256(report) ‖ context)`, and the context begins with the feed's config digest. Checking one report costs about 10 million instructions, of the 400 million a transaction may use.

Errors: `3` another feed's report, `4` a signature that is not a node's, `5` too few nodes, `6` malformed, `7` not a price, `8` from the future, `9` not a watcher, `12` not a later configuration of this feed.

**When a price counts as a move.** Chainlink makes a new round 24 hours after the last one even if nothing trades, and on Arbitrum that daily renewal is often a few hundredths of a percent off the round before it. So a change that comes 24 hours (± 30 minutes) after the last round does not show that the market is open. On 40 closed days since 10 August that rule never took a renewal for trading, and after each of 21 reopenings a real move was seen within 33 seconds.

## PriceGuard

[`contracts/guard`](../contracts/guard/src/lib.rs). No admin; its rules are fixed at deployment.

A stock has a price when all of this holds:

1. MarketClock says the market is open.
2. Some price of the source has moved since it opened, and since the last 09:30 for the feed that runs day and night. Without that, no price from it counts (`24`).
3. The price was confirmed as the newest in the last 5 minutes, and is under 26 hours old (Binance's last trade: 1 hour).
4. Another source is within 1%, and none that votes is over 2% away. With three sources the price is the middle one, or the signed one nearest to it if the middle one is Binance's. The price is never Binance's. The last price of a signed feed that does not vote, such as Arbitrum's in the evening, still counts for one thing: if it is over 30% from the price used, a split is likely and there is no price. (Arbitrum's stops counting after a week, in case Chainlink ends that feed.)
5. USDC is within 2% of $1 on Reflector, quoted in the last hour.

| Function | Gives |
| --- | --- |
| `checked_prices(assets)` | All the prices, or the reason as a contract error |
| `verdict(assets)` | The reason (0 if none), prices, gaps, ages and the market's state |
| `sources(assets)` | For each stock, which source priced it and which agreed: 0 Coinbase, 1 Binance, 2 exchange, 3 none |
| `lastprice(asset)`, `price`, `prices` | SEP-40: the price while the guard passes, else `None` |
| `dollar()`, `config()` | USDC's quote; the rules and the addresses it reads |

| Code | Reason |
| --- | --- |
| 4 | The market is closed |
| 5 | A price is too old, or nobody confirmed it |
| 9 | The sources disagree: none within 1%, or one over 2% away |
| 14 | Not a price |
| 19 | USDC is off its peg |
| 24 | The calendar says open, but nothing has moved |

Ask for the stocks you need together: they pass or fail together. An empty list passes, so check that yours is not.

**Without trusting Binance.** With `witness_alone: false` the witness can only hold a price back: the two signed feeds must agree with each other, so there are prices in regular hours only. With no witness at all nothing unsigned is involved, but nothing shows a halted stock either: its signed prices stand still together.

### The limits, measured

`npm run limits` replays the guard over every open minute from 10 Aug to 22 Dec 2026: 19,234 signed rounds and 238,224 Binance candles ([`limits.json`](../tools/data/limits.json)).

| Minutes with a price | Regular hours | Other open hours |
| --- | --- | --- |
| **As deployed** | **99.73%** | **99.90%** |
| Second source within 0.5%, instead of 1% | 99.71% | 98.47% |
| Second source within 2% | 99.73% | 99.94% |
| No source over 1% away, instead of 2% | 99.64% | 99.90% |
| No limit on how far a third source is | 99.74% | 99.90% |
| Binance trade up to 10 minutes old, instead of 1 hour | 99.73% | 96.80% |
| Still for 1 hour counts as shut, instead of 12 | 99.11% | 69.19% |
| No Binance | 99.70% | 0.00% |

Most of the 0.27% missing in regular hours is the first minute after 09:30, before anything has moved. Closed minutes are not counted. This is a replay of recorded prices, and it assumes that our posters never stop.

**In a fast fall it stops more often.** In the 455 minutes in which a stock had lost 3% or more within half an hour on Binance, that stock had a price 96.3% of the time. The longest it went without one was 4 minutes.

**The longest time without a price**, over all open minutes: AAPL 32 minutes (20 Oct), MSFT 34 minutes (20 Oct), NVDA 35 minutes (20 Oct), AMZN 109 minutes (10 Sep), META 18 minutes (20 Oct), TSLA 37 minutes (20 Oct), GOOGL 3 minutes (11 Dec). The long ones on 10 September and 20 October are evenings on which Chainlink's nodes signed wrong prices.

**How thin Binance is** outside regular hours, by five-minute candles while the feeds are open:

| | Traded in a typical five minutes | Five minutes with no trade |
| --- | --- | --- |
| AAPL | $903 | 5% |
| MSFT | $48 | 27% |
| NVDA | $17,106 | 1% |
| AMZN | $76 | 22% |
| META | $308 | 12% |
| TSLA | $2,376 | 1% |
| GOOGL | $4,052 | 5% |

Whoever trades against that can hold a price back.

The signed prices were 0.15% from Binance's in the median and 0.6% at the 99th percentile. At worst it was 3.8% on Base and 11.8% on Arbitrum.

## MarketClock

[`contracts/clock`](../contracts/clock/src/lib.rs), calendar in [`contracts/session`](../contracts/session/src/lib.rs). No admin. `status()` gives the state (0 open, 1 weekend, 2 holiday, 3 early close, 4 outside 2026–2035), when it opened, closes and next opens, and whether regular hours are on. `status_at(t)` gives it for any time, `is_trading_day(y, m, d)` for a date.

Open means the price feeds' week, Sunday 20:00 to Friday 20:00 New York, less NYSE holidays and early closes. Nasdaq and NYSE Arca have traded nearly around the clock on weekdays since 6 December 2026; regular hours, 09:30 to 16:00, did not change. Tested day by day against `exchange_calendars`.

## NavFeed

[`contracts/navfeed`](../contracts/navfeed/src/lib.rs). A SEP-40 oracle for lending pools. No admin. `lastprice(Stellar(token))` gives:

- **a stock token:** the guard's price times the shares one token stands for. (The guard's price is that of Coinbase's token: a share's, times a multiplier that grows a little with each dividend.) A token stands for one share, or for what the issuer's contract reports through SEP-56's `convert_to_assets`, within a range set at deployment;
- **sMAG7:** what the vault pays for one now;
- **a dollar token:** $1.

While the guard refuses, or a contract it reads fails, the first two are `None`. List your own token without us:

```sh
stellar contract deploy --wasm target/wasm32v1-none/release/orbit7_navfeed.wasm --source <you> --network testnet -- \
  --dollars '["<USDC contract>"]' --guard CDDJEAKHETIT7EN7WYRZ5UVDYJVKLWK4XDOZZLIU27DIUIK5LU3RRACL \
  --stocks '[{"token":"<your AAPL token>","ticker":"AAPL","shares":"One"}]'
```

## Bundle

[`contracts/bundle`](../contracts/bundle/src/lib.rs). `call(user, prices, contract, function, args)` posts signed reports and then makes the user's call, in one transaction. Both happen or neither. It holds no money, and the user signs exactly the inner call. The SDK builds it: [`withPrices`](../sdk/README.md#in-the-same-transaction).

## Vault, witness, replay

- [`contracts/index`](../contracts/index/src/lib.rs): the sMAG7 vault ([how it works](smag7.md)).
- [`contracts/witness`](../contracts/witness/src/lib.rs): Binance's price, posted by one key: the median close of the last five one-minute candles with a trade.
- [`contracts/replay`](../contracts/replay/src/lib.rs), [`contracts/stage`](../contracts/stage/src/lib.rs): play a past moment through the guard.
- [`examples/lender`](../examples/lender/src/lib.rs): the example to copy.
