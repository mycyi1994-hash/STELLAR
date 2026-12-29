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
| SignedFeed, Coinbase on Base | [`CC5A…B6QL`](https://stellar.expert/explorer/testnet/contract/CC5AYBDR4CIMDV6RXNJ4EXWYOHC34KQ3MDXFKSZV4TOJP4DNZPXVB6QL) |
| SignedFeed, exchange price on Arbitrum | [`CA6Q…ZD3V`](https://stellar.expert/explorer/testnet/contract/CA6Q3L67AQIRDOSFO7JRCLZRINUCEDUDSDB5DK4F3JI63AJVJ45BZD3V) |
| Witness, Binance | [`CAUY…DQYD`](https://stellar.expert/explorer/testnet/contract/CAUYPXYOARGXFDTENZASVOVL2CZPBB773YMBBYTFTSL67I2AUQ26DQYD) |
| MarketClock | [`CDAQ…CPR6`](https://stellar.expert/explorer/testnet/contract/CDAQG5BOPRYSFGCHVZUGUQHRWN54YRTZHDNF26GTQGGSP5I527OTCPR6) |
| **PriceGuard** | [`CA7B…WTSG`](https://stellar.expert/explorer/testnet/contract/CA7B7QY6KFKA44TTPFBWGEJOSARZADS4CDVTRNIFN4BQC5BKTTFRWTSG) |
| PriceGuard, regular hours only (two signed prices) | [`CCDR…XK5L`](https://stellar.expert/explorer/testnet/contract/CCDR6JUO2R3GJDEVOVO2Z3JBM5WMCMPBCZGU7YTCR43C2TWPTHPUXK5L) |
| Bundle | [`CALL…R5AL`](https://stellar.expert/explorer/testnet/contract/CALLY6NDQTUJYCT5ZXFTYXQJSVFWRDPP7AX6JWVOO3OADMJD436WR5AL) |
| sMAG7 vault | [`CDPF…GZBD`](https://stellar.expert/explorer/testnet/contract/CDPFONBO3VEU2LQ3HSPH66JV7HNMBFVSQWA7VULEJJL3PDFFQKJFGZBD) |
| NavFeed | [`CAFH…4WLD`](https://stellar.expert/explorer/testnet/contract/CAFHTZHRDVD5V77VYL65H4YUBOXMS7XLAZRPYFWO6RQWZIHJCSNK4WLD) |
| Blend pool | [`CCOY…AWL3`](https://stellar.expert/explorer/testnet/contract/CCOYHKY4DHQWIVQD4L3P5R7T3RAGA6WMY7QLWBESEAG4PMUODPXHAWL3) |
| NavFeed over the strict guard | [`CA2N…HYFT`](https://stellar.expert/explorer/testnet/contract/CA2NVSF7XYVKF7UN7QG5YNUCW5L25OPITRZWN7MQNTUDNFI27QWVHYFT) |
| Blend pool, regular hours only | [`CARZ…4HUS`](https://stellar.expert/explorer/testnet/contract/CARZ5Q2XUI42HEJ62VBQ6PZDZWIJPUJLAC64SZSZXDK4VP64OMTZ4HUS) |

Every contract of ours on testnet is in [Stellar Registry](https://testnet.rgstry.xyz/contracts) under a name, with its code published by hash: these, the replay's, and those of the guard over Stellar's own oracles ([`deployments/registry-testnet.json`](../deployments/registry-testnet.json); the Blend pools are Blend's code). `npm run registry -- --check` resolves every name and compares the code behind it with this repository's build. The app's Developers page asks the chain whether each guard still is the contract its name leads to and still runs the code published under it, and then shows "Source verified" with the commit that code is built from. The Registry also lists names from our deployments before 22 December: `orbit7-price-guard`, `orbit7-market-clock`, `orbit7-navfeed`, `orbit7-price-relay`, `orbit7-index-relay`, `orbit7-check-relay`, `orbit7-binance-relay`, `orbit7-smag7` and `orbit7-smag7-vault`. They lead to contracts and binaries no longer in use; the record, and `npm run verify`, cover only the current ones. A name cannot be moved to another contract, so the guard over Stellar's own oracles, two of its adapters and the XLM pool's feed, all replaced on 23 Dec 2026, keep their first names for the first contracts, and the ones in use end in `-2`; the table marks them. The binaries were built without a container, so the Registry's own page lists no SEP-58 build recipe for them: what reproduces them is `npm run build:deployed`, with the toolchain pinned in `rust-toolchain.toml` and the Stellar CLI 30.0.1.

| Name in Stellar Registry | Contract | Code |
| --- | --- | --- |
| `unverified/orbit7-clock` | [`CDAQ…CPR6`](https://stellar.expert/explorer/testnet/contract/CDAQG5BOPRYSFGCHVZUGUQHRWN54YRTZHDNF26GTQGGSP5I527OTCPR6) | `orbit7-clock@1.0.0` |
| `unverified/orbit7-primary-feed` | [`CC5A…B6QL`](https://stellar.expert/explorer/testnet/contract/CC5AYBDR4CIMDV6RXNJ4EXWYOHC34KQ3MDXFKSZV4TOJP4DNZPXVB6QL) | `orbit7-signed-feed@1.0.0` |
| `unverified/orbit7-check-feed` | [`CA6Q…ZD3V`](https://stellar.expert/explorer/testnet/contract/CA6Q3L67AQIRDOSFO7JRCLZRINUCEDUDSDB5DK4F3JI63AJVJ45BZD3V) | `orbit7-signed-feed@1.0.0` |
| `unverified/orbit7-witness` | [`CAUY…DQYD`](https://stellar.expert/explorer/testnet/contract/CAUYPXYOARGXFDTENZASVOVL2CZPBB773YMBBYTFTSL67I2AUQ26DQYD) | `orbit7-witness@1.0.0` |
| `unverified/orbit7-guard` | [`CA7B…WTSG`](https://stellar.expert/explorer/testnet/contract/CA7B7QY6KFKA44TTPFBWGEJOSARZADS4CDVTRNIFN4BQC5BKTTFRWTSG) | `orbit7-guard@1.0.0` |
| `unverified/orbit7-strict-guard` | [`CCDR…XK5L`](https://stellar.expert/explorer/testnet/contract/CCDR6JUO2R3GJDEVOVO2Z3JBM5WMCMPBCZGU7YTCR43C2TWPTHPUXK5L) | `orbit7-guard@1.0.0` |
| `unverified/orbit7-open-guard` (replaced on 23 Dec 2026: see the name ending in `-2`) | [`CAFS…L4SK`](https://stellar.expert/explorer/testnet/contract/CAFSLUXPAKRHTKBKJMWSDQZGLJFNVWJN6VRMCPK3DEBVOJIYUOABL4SK) | `orbit7-guard@1.0.0` |
| `unverified/orbit7-vault` | [`CDPF…GZBD`](https://stellar.expert/explorer/testnet/contract/CDPFONBO3VEU2LQ3HSPH66JV7HNMBFVSQWA7VULEJJL3PDFFQKJFGZBD) | `orbit7-vault@1.0.0` |
| `unverified/orbit7-bundle` | [`CALL…R5AL`](https://stellar.expert/explorer/testnet/contract/CALLY6NDQTUJYCT5ZXFTYXQJSVFWRDPP7AX6JWVOO3OADMJD436WR5AL) | `orbit7-bundle@1.0.0` |
| `unverified/orbit7-nav-feed` | [`CAFH…4WLD`](https://stellar.expert/explorer/testnet/contract/CAFHTZHRDVD5V77VYL65H4YUBOXMS7XLAZRPYFWO6RQWZIHJCSNK4WLD) | `orbit7-nav-feed@1.0.0` |
| `unverified/orbit7-nav-feed-xlm` (replaced on 23 Dec 2026: see the name ending in `-2`) | [`CBMO…MORW`](https://stellar.expert/explorer/testnet/contract/CBMO6CMFNYDZBQYT5QNTLNGWVMNS3P6JJFSXXPJYZSC7DWEN5IQNMORW) | `orbit7-nav-feed@1.0.0` |
| `unverified/orbit7-nav-feed-strict` | [`CA2N…HYFT`](https://stellar.expert/explorer/testnet/contract/CA2NVSF7XYVKF7UN7QG5YNUCW5L25OPITRZWN7MQNTUDNFI27QWVHYFT) | `orbit7-nav-feed@2.0.0` |
| `unverified/orbit7-open-clock` | [`CB5N…AW7E`](https://stellar.expert/explorer/testnet/contract/CB5NH7Z5IJ4EWXZ7ODYGW2BMDBROYHC34YJB5ZJTIF5T7KWBDALNAW7E) | `orbit7-always-clock@1.0.0` |
| `unverified/orbit7-oracle-chainlink` | [`CDJR…SVW3`](https://stellar.expert/explorer/testnet/contract/CDJRXJ7NAZGIUXLTNDMZHASIALKXOJVZ53OG4RTW2JYAYEOKCMD4SVW3) | `orbit7-oracle-adapter@1.0.0` |
| `unverified/orbit7-oracle-redstone` (replaced on 23 Dec 2026: see the name ending in `-2`) | [`CBF7…LZPV`](https://stellar.expert/explorer/testnet/contract/CBF7WJDLSMV3J3A5FAQH4HKXJCLRUQK4YG64YP6O52FV56F2KWZSLZPV) | `orbit7-oracle-adapter@1.0.0` |
| `unverified/orbit7-oracle-reflector` (replaced on 23 Dec 2026: see the name ending in `-2`) | [`CC7H…RLVQ`](https://stellar.expert/explorer/testnet/contract/CC7HWDPKTSW6RKENB524R6YB4EPMF2DIXHMP4SLHFQWMAWSLEH7HRLVQ) | `orbit7-oracle-adapter@1.0.0` |
| `unverified/orbit7-replay` | [`CB75…BT22`](https://stellar.expert/explorer/testnet/contract/CB75LKONSMPEF572T4DIZQVCDYS6PUR6TVUIL7EQ567457AFXDFYBT22) | `orbit7-replay@1.0.0` |
| `unverified/orbit7-replay-guard` | [`CCBE…ZB2M`](https://stellar.expert/explorer/testnet/contract/CCBEN75L5OE4FKW47UK4IUTTHAKIALLLGPBXOEBR6UGLGVUNGX2WZB2M) | `orbit7-guard@1.0.0` |
| `unverified/orbit7-replay-clock` | [`CBRV…Z7UP`](https://stellar.expert/explorer/testnet/contract/CBRVXLYA5TA37TWDLZPU6XGFMQLJQWEVNUCB5J5VBJFQW6LWGNGXZ7UP) | `orbit7-replay-stage@1.0.0` |
| `unverified/orbit7-replay-primary` | [`CA5V…OOFI`](https://stellar.expert/explorer/testnet/contract/CA5V4VSZPFN4VMZEJGTRFQFUUNKTFKEA6ZUUCZVGSRW2YAW7REZ3OOFI) | `orbit7-replay-stage@1.0.0` |
| `unverified/orbit7-replay-check` | [`CBKC…A2GB`](https://stellar.expert/explorer/testnet/contract/CBKCWSCN4VPMALE3VZWV4IYF4UA6V3HJ6PLZIRR5AG33YNMX5JA7A2GB) | `orbit7-replay-stage@1.0.0` |
| `unverified/orbit7-replay-witness` | [`CCGG…OQAM`](https://stellar.expert/explorer/testnet/contract/CCGG3HLH7VDVKJTL6B6LUIJXN3P2UGDTJ2BD2O5ACPCUAMCTJL7YOQAM) | `orbit7-replay-stage@1.0.0` |
| `unverified/orbit7-open-guard-2` | [`CCGQ…TCM2`](https://stellar.expert/explorer/testnet/contract/CCGQKRHWRRWWTCLU3FHRNUBY7SP4HLQXY7AX7GGN6NMPOKBHPTSZTCM2) | `orbit7-guard@1.0.0` |
| `unverified/orbit7-nav-feed-xlm-2` | [`CCHH…UG7K`](https://stellar.expert/explorer/testnet/contract/CCHHBHTEWMVKJHYC2I7WSXWVMWYZEI5RV34K2PDEMWPLNKZ2U7CPUG7K) | `orbit7-nav-feed@3.0.0` |
| `unverified/orbit7-nav-feed-share` | [`CC3Z…KR3C`](https://stellar.expert/explorer/testnet/contract/CC3ZMWEZU3MZXKATWMC3K42L2MUK53CRI5TUMYAJHEF3WHVDHD5RKR3C) | `orbit7-nav-feed@3.0.0` |
| `unverified/orbit7-share-ratio` | [`CAS6…L4PZ`](https://stellar.expert/explorer/testnet/contract/CAS6BI3E77V6YTOZAETG6MPA3GZNLRKNMLT24GFGKL7NKCXMRBNWL4PZ) | `orbit7-test-ratio@1.0.0` |
| `unverified/orbit7-oracle-redstone-2` | [`CA5Y…O76E`](https://stellar.expert/explorer/testnet/contract/CA5YFBJ5XQFJPIACZZGFUL43HX346S4MDVMLVL37E7G5G4HFHA67O76E) | `orbit7-oracle-adapter@1.0.0` |
| `unverified/orbit7-oracle-reflector-2` | [`CAOR…MKXA`](https://stellar.expert/explorer/testnet/contract/CAORBTQRHXWFYSMHYK4H2J2DPHFK3UVVJNKJ3OWRIAI5QTB6MSLDMKXA) | `orbit7-oracle-adapter@1.0.0` |

The replay runs the same guard on past prices: replay [`CB75…BT22`](https://stellar.expert/explorer/testnet/contract/CB75LKONSMPEF572T4DIZQVCDYS6PUR6TVUIL7EQ567457AFXDFYBT22), its guard [`CCBE…ZB2M`](https://stellar.expert/explorer/testnet/contract/CCBEN75L5OE4FKW47UK4IUTTHAKIALLLGPBXOEBR6UGLGVUNGX2WZB2M). It is not a price source. The same guard code also runs [over the oracles Stellar already has](#the-guard-over-stellars-own-oracles). Everything in one file: [`deployments/testnet.json`](../deployments/testnet.json).

## SignedFeed

[`contracts/signed`](../contracts/signed/src/lib.rs). One feed per chain, seven stocks each. No admin.

| Function | Who | What |
| --- | --- | --- |
| `post(reports)` | anyone | Stores each report that is newer than the stored one and signed by enough nodes |
| `verify(report)` | anyone, free | What a report says, or the reason it is refused. Stores nothing |
| `confirm(by, reports, newest)` | a watcher | Posts, and says which stored rounds are still the newest |
| `replace_nodes(config, report)` | anyone | Takes Chainlink's new node list for a stock, if enough of the present nodes signed a report under it |
| `propose(by, asset, nodes)`, `withdraw(by, asset)` | a watcher | Announces a feed's new nodes when the old ones cannot hand over, which count a week later; calls one off. The present nodes call it off too, by signing |
| `quotes`, `moved_at`, `nodes`, `next_nodes`, `watchers`, `source` | anyone | Reads |

A report's price is the median of what the nodes observed. The hash they signed is `keccak256(keccak256(report) ‖ context)`, and the context begins with the feed's config digest. Checking one report costs about 10 million instructions, of the 400 million a transaction may use.

Errors: `3` another feed's report, `4` a signature that is not a node's, `5` too few nodes, `6` malformed, `7` not a price, `8` from the future, `9` not a watcher, `12` not a later configuration of this feed.

**A node list Chainlink did not choose.** A watcher's announcement waits a week, and in that week two things call it off: the other watcher, or the present nodes themselves, by signing one more report, which anyone can post. So an announcement stands only for a feed whose nodes have signed nothing since it was made. That has two costs. When Chainlink moves a feed to a new contract and the old nodes cannot hand over, the feed has no price here for a week. And if a feed's node keys are ever stolen, the thieves can call off every announcement, so that feed cannot be taken back here: it needs a new deployment. With one feed's keys they still set no price, because the guard needs a second source to agree.

**When a price counts as a move.** Chainlink makes a new round 24 hours after the last one even if nothing trades, and on Arbitrum that daily renewal is often a few hundredths of a percent off the round before it. So a change that comes 24 hours (± 30 minutes) after the last round does not show that the market is open. On 40 closed days since 10 August that rule never took a renewal for trading, and after each of 21 reopenings a real move was seen within 33 seconds.

## PriceGuard

[`contracts/guard`](../contracts/guard/src/lib.rs). No admin; its rules are fixed at deployment.

A stock has a price when all of this holds:

1. MarketClock says the market is open.
2. Some price of the source has moved since it opened, and since the last 09:30 for the feed that runs day and night. Without that, no price from it counts (`24`).
3. The price was confirmed as the newest in the last 5 minutes, and is under 26 hours old (Binance's last trade: 1 hour).
4. Another source is within 1%, and none that votes is over 2% away. With three sources the price is the middle one, or the signed one nearest to it if the middle one is Binance's. The price is never Binance's. The last price of a signed feed that does not vote, such as Arbitrum's in the evening, still counts for one thing: if it is over 30% from the price used, a split is likely and there is no price until [its ratio is in force](#a-stock-split). (Arbitrum's stops counting after a week, in case Chainlink ends that feed.)
5. USDC is within 2% of $1 on Reflector, quoted in the last hour.

| Function | Gives |
| --- | --- |
| `checked_prices(assets)` | All the prices, or the reason as a contract error |
| `verdict(assets)` | The reason (0 if none), prices, gaps, ages and the market's state |
| `sources(assets)` | For each stock, which source priced it and which agreed: 0 Coinbase, 1 Binance, 2 exchange, 3 none |
| `lastprice(asset)`, `price`, `prices` | SEP-40: the price while the guard passes, else `None` |
| `dollar()`, `config()` | USDC's quote; the rules and the addresses it reads |
| `scales(asset)`, `was(asset)`, `next_split(asset)` | The ratios in force for a stock's check and witness prices, the ones before them, and the announced ones |
| `announce_split`, `withdraw_split`, `apply_split` | [A stock split](#a-stock-split) |

| Code | Reason |
| --- | --- |
| 4 | The market is closed |
| 5 | A price is too old, or nobody confirmed it |
| 9 | The sources disagree: none within 1%, or one over 2% away |
| 14 | Not a price |
| 19 | USDC is off its peg |
| 24 | The calendar says open, but nothing has moved |
| 25 to 29 | A split ratio: not a watcher, already announced, none announced (or its week is over), too early, not shown by the prices |

Ask for the stocks you need together: they pass or fail together. An empty list passes, so check that yours is not.

**Without trusting Binance.** A second guard, [`CCDR…XK5L`](https://stellar.expert/explorer/testnet/contract/CCDR6JUO2R3GJDEVOVO2Z3JBM5WMCMPBCZGU7YTCR43C2TWPTHPUXK5L), reads the same sources with `witness_alone: false`: the two signed feeds must agree with each other, so it has prices in regular hours only, and Binance can only hold one back. It is the one a lender should read, and the one the [SDK](../sdk/README.md) asks unless told otherwise. With no witness at all nothing unsigned is involved, but nothing shows a halted stock either: its signed prices stand still together.

### A stock split

Coinbase's token keeps its value through a split, and the exchange price on Arbitrum falls by the ratio. The guard's price stays in Coinbase's unit, and a ratio per stock brings the check's and the witness's prices into it. A ratio takes two things, and neither is enough alone:

1. A watcher announces it (`announce_split`). It waits a week, and lapses a week after that if nobody used it. A watcher can call it off. A ratio changes by the step a split makes, or not at all: a whole number for one up to twenty, either way round, or three for two. Twenty for one is the most any of the seven has made.
2. Then anyone applies it (`apply_split`). That works only in regular hours, at a moment when both signed prices are of that session and of the last hour, both vote, the stock passes under the new ratio, and Arbitrum's price under it is within 1% of Coinbase's.

So a watcher cannot set a ratio the signed prices do not show, and a wrong print cannot set one nobody announced. The limits in step 1 are there for the watchers too. With a ratio of 1.02 they could lean a price by 2%, and with 2.04 on the day of a real two-for-one. No two steps a split makes are that close: nineteen and twenty for one are 5% apart. With an announcement that waits for years they could wait for the morning a stock opens 50% up against yesterday's close.

What is left to a watcher: on a day a stock moves by a third within an hour, one who also keeps a signed price from being renewed could bring in a ratio that no split made. On the day of a real nineteen or twenty for one, the number next to the true one could go in the same way, at a moment a source stands 3% off. No wrong price comes of either. The stock has none until the ratio is put right, a week or more. A number one off can be put right because the split next to the last one may be announced too, from the ratio before it (`was`): twenty for one where nineteen went in. The same door stands open the other way: after a real twenty for one a watcher could announce nineteen, and it would go in if the stock then moved 5% within an hour while a signed price was kept from renewing. The right number is back a week later. A number two off would take a source 8% off, and could not be put right on this guard. And the price of the rule: dividends move Coinbase's token and the share apart by about 0.1% a year, and no ratio can take that back. In years that takes a new guard.

Nobody knows ahead how Binance's token will count a split. So the witness has a ratio of its own, and one announcement names both. The check's goes in on the two signed prices. The witness's goes in only at a moment when the witness votes as well and is within 2% of Coinbase's price under it, as far as it may stand on any other day: with the check's or after it, never before, and never at all if Binance's price does not show it.

Announced between two weeks and one week before the split's day, the stock is without a price only from the split until both signed prices have been renewed after 09:30 that morning, when the posters apply the ratio. On the 24 trading days to 22 Dec 2026 both were renewed 3 minutes after 09:30 in the median, 23 minutes at the 90th percentile, and once only after 284 (a quiet Apple morning): `node tools/split-wait.mjs 2026-12-22`. `npm run split` prints the ratios; [`split.yml`](../.github/workflows/split.yml) announces one.

### The limits, measured

`npm run limits` replays the guard over every open minute from 10 Aug to 22 Dec 2026: 19,242 signed rounds and 238,443 Binance candles ([`limits.json`](../tools/data/limits.json)).

| Minutes with a price | Regular hours | Other open hours |
| --- | --- | --- |
| **As deployed** | **99.73%** | **98.91%** |
| Second source within 0.5%, instead of 1% | 99.71% | 97.49% |
| Second source within 2% | 99.73% | 98.95% |
| No source over 1% away, instead of 2% | 99.64% | 98.91% |
| No limit on how far a third source is | 99.74% | 98.91% |
| Binance trade up to 10 minutes old, instead of 1 hour | 99.73% | 96.05% |
| Binance votes however little it traded, instead of $250 in the hour | 99.73% | 99.90% |
| Binance votes only over $1,000 in the hour | 99.73% | 94.39% |
| Still for 1 hour counts as shut, instead of 12 | 99.09% | 68.89% |
| No Binance | 99.70% | 0.00% |

Most of the 0.27% missing in regular hours is the first minute after 09:30, before anything has moved. Closed minutes are not counted. This is a replay of recorded prices, and it assumes that our posters never stop; what they did is in the app under Prices, [Check it yourself](https://mycyi1994-hash.github.io/STELLAR/#guard/record), counted from Stellar's own history (`npm run uptime`).

The replay's rule is TypeScript ([`web/src/vote.ts`](../web/src/vote.ts)), not the contract. So it keeps 778 of its minutes, a few of every kind ([`corpus.json`](../tools/data/corpus.json)), and [a test](../contracts/guard/src/corpus_test.rs) puts each of them through the guard. They give the same answer, or CI fails.

**Binance's floor.** Binance does not vote for a stock that traded under $250 in the last hour, and its last vote lapses after five minutes. All seven stocks had a price together, which is what sMAG7 needs, in 93.2% of the minutes outside regular hours; without a floor it would be 99.6%, at $1,000 an hour 70.1%. The live record of 22 December to 08:22 UTC on 29 December says 87.9%. Until 29 December this page said 98.3%: the replay had let a vote stand for up to an hour after the trading fell under the floor, which the contract does not. The floor keeps out a dead book, not a liar: one's own trades count as dollars too.

**In a fast fall it stops more often.** In the 455 minutes in which a stock had lost 3% or more within half an hour on Binance, that stock had a price 96.3% of the time. The longest it went without one was 4 minutes.

**The longest time without a price**, over all open minutes: AAPL 32 minutes (20 Oct), MSFT 295 minutes (24 Aug), NVDA 35 minutes (20 Oct), AMZN 109 minutes (10 Sep), META 50 minutes (21 Dec), TSLA 37 minutes (20 Oct), GOOGL 50 minutes (28 Aug). The long ones on 10 September and 20 October are evenings on which Chainlink's nodes signed wrong prices.

**How thin Binance is** outside regular hours, by five-minute candles while the feeds are open:

| | Traded in a typical five minutes | Five minutes with no trade |
| --- | --- | --- |
| AAPL | $902 | 5% |
| MSFT | $48 | 27% |
| NVDA | $17,186 | 1% |
| AMZN | $77 | 21% |
| META | $306 | 12% |
| TSLA | $2,380 | 1% |
| GOOGL | $4,070 | 5% |

Whoever trades against that can hold a price back.

The signed prices were 0.15% from Binance's in the median and 0.6% at the 99th percentile. At worst it was 3.8% on Base and 11.8% on Arbitrum.

## The guard over Stellar's own oracles

[`contracts/oracle`](../contracts/oracle/src/lib.rs), [`contracts/always`](../contracts/always/src/lib.rs). Chainlink Data Feeds, RedStone and Reflector each keep XLM, BTC, ETH and USDC on Stellar already, each behind an interface of its own. One `OracleSource` stands in front of one of them and answers the way the guard asks its sources. It stores nothing but its configuration, nobody posts to it, and it has no admin. The guard's code is the same: a price needs a second oracle within 1% and none over 2% away, and it is Chainlink's or RedStone's, never Reflector's alone. The clock is one that is always open.

| | Contract | Reads |
| --- | --- | --- |
| PriceGuard for XLM, BTC, ETH, USDC | [`CCGQ…TCM2`](https://stellar.expert/explorer/testnet/contract/CCGQKRHWRRWWTCLU3FHRNUBY7SP4HLQXY7AX7GGN6NMPOKBHPTSZTCM2) | the three below |
| OracleSource, Chainlink Data Feeds (price) | [`CDJR…SVW3`](https://stellar.expert/explorer/testnet/contract/CDJRXJ7NAZGIUXLTNDMZHASIALKXOJVZ53OG4RTW2JYAYEOKCMD4SVW3) | [`CBUF…K6O4`](https://stellar.expert/explorer/testnet/contract/CBUF6IADAWPWIDWRTHJNINKXHG2UTIQ6TU2F2HRAXWAI7OT3KJPKK6O4) |
| OracleSource, RedStone (check) | [`CA5Y…O76E`](https://stellar.expert/explorer/testnet/contract/CA5YFBJ5XQFJPIACZZGFUL43HX346S4MDVMLVL37E7G5G4HFHA67O76E) | [`CBIH…6BK3`](https://stellar.expert/explorer/testnet/contract/CBIHT4HVRIT5OMVLSXZ44J2ZAXYBDDGOSCN3LTN2DOC6SWHDS5IP6BK3) |
| OracleSource, Reflector (witness) | [`CAOR…MKXA`](https://stellar.expert/explorer/testnet/contract/CAORBTQRHXWFYSMHYK4H2J2DPHFK3UVVJNKJ3OWRIAI5QTB6MSLDMKXA) | [`CCYO…RN63`](https://stellar.expert/explorer/testnet/contract/CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63) |
| AlwaysOpen | [`CB5N…AW7E`](https://stellar.expert/explorer/testnet/contract/CB5NH7Z5IJ4EWXZ7ODYGW2BMDBROYHC34YJB5ZJTIF5T7KWBDALNAW7E) | |

A feed the oracle cannot answer gets an empty quote, so one missing feed does not silence the others. So does a price older than its adapter's limit: an oracle that stopped has no say, however far the market has gone since. Each adapter has a limit of its own, the longest its oracle goes without a new price and a margin: Chainlink renews a still price once a day, so 26 hours; RedStone every 6 hours, so 7; Reflector prices every 5 minutes, so 1 hour ([`tools/oracles.mjs`](../tools/oracles.mjs), from each oracle's own record on chain on 23 Dec 2026; [the test](../contracts/oracle/src/guard_test.rs)). The first guard here, of 22 Dec, gave all three 26 hours. This one replaced it a day later, from the same published code, with new adapters for RedStone and Reflector (the first is [`CAFS…L4SK`](https://stellar.expert/explorer/testnet/contract/CAFSLUXPAKRHTKBKJMWSDQZGLJFNVWJN6VRMCPK3DEBVOJIYUOABL4SK)). What is left: with Reflector silent, Chainlink and RedStone standing still together could give a price that nothing newer than 7 hours confirms ([SECURITY.md](../SECURITY.md#if-something-goes-wrong)). A [Blend pool](blend.md#against-xlm) lends against XLM at this price. SDK 0.7.2 asks this guard for XLM, BTC, ETH and USDC. Versions 0.7.1 and earlier, still served, ask the replaced one, which still answers with 26 hours for each oracle; stock prices are the same in every version.

## MarketClock

[`contracts/clock`](../contracts/clock/src/lib.rs), calendar in [`contracts/session`](../contracts/session/src/lib.rs). No admin. `status()` gives the state (0 open, 1 weekend, 2 holiday, 3 early close, 4 outside 2026–2035), when it opened, closes and next opens, and whether regular hours are on. `status_at(t)` gives it for any time (state 4 outside the verified years, however far), `is_trading_day(y, m, d)` for a date.

Open means the price feeds' week, Sunday 20:00 to Friday 20:00 New York, less NYSE holidays and early closes. Nasdaq and NYSE Arca have traded nearly around the clock on weekdays since 6 December 2026; regular hours, 09:30 to 16:00, did not change. Tested day by day against `exchange_calendars`.

## NavFeed

[`contracts/navfeed`](../contracts/navfeed/src/lib.rs), in Stellar Registry as 3.0.0; the strict pool's feed runs 2.0.0, [this file at `e8bd980`](https://github.com/mycyi1994-hash/STELLAR/blob/e8bd980ca71ec80d993474a87fa120d5c88e98a2/contracts/navfeed/src/lib.rs). A SEP-40 oracle for lending pools. No admin. `lastprice(Stellar(token))` gives:

- **a stock token:** the guard's price times the shares one token stands for. (The guard's price is that of Coinbase's token: a share's, times a multiplier that grows a little with each dividend.) A token stands for one share, or for what the issuer's contract reports through SEP-56's `convert_to_assets`, within a range set at deployment. Each token is listed with what it counts in. After a split the guard's price stays in the unit of Coinbase's token, which keeps its count: `Token` is for a token that does the same. `Share` is for one whose contract reports today's shares behind it: its price is the guard's divided by the ratio the guard has applied (`scales`), times that report;
- **sMAG7:** what the vault pays for one now;
- **a dollar token:** $1.

While the guard refuses, or a contract it reads fails, the first two are `None`.

List your own token without us, and without building anything. The code is in Stellar Registry as `unverified/orbit7-nav-feed` 3.0.0, so one command deploys it by its hash. This line gives it the strict guard, and the pool then lends and liquidates in regular hours only. The 24/5 guard is `CA7B7QY6KFKA44TTPFBWGEJOSARZADS4CDVTRNIFN4BQC5BKTTFRWTSG`.

```sh
stellar contract deploy --wasm-hash 6f8d365af9ed29c29826b43fc2034d736b9b08fa68dc9e3222b8ec73968aac30 --source <you> --network testnet -- \
  --dollars '["<USDC contract>"]' --guard CCDR6JUO2R3GJDEVOVO2Z3JBM5WMCMPBCZGU7YTCR43C2TWPTHPUXK5L \
  --stocks '[{"token":"<your AAPL token>","ticker":"AAPL","shares":"One","unit":"Token"}]'
```

`unit` is `Token` for a token that keeps its count through a stock split. `Share` is for one whose contract reports how many of today's shares it stands for: it has to report that ratio, with limits closer together than three for two, and it has no price while only one side, the token or the guard, has counted a split ([limits](../SECURITY.md#known-limits)). That is version 3.0.0, published on 22 Dec 2026 from commit `955f3a3`. The strict pool's feed is 2.0.0 (`7329df910acf28b91dba6003633f2444960eca1b54f86f127d812ab01715e6b8`), fixed when the pool was made: it prices a `Share` token by the guard's ratio alone, off by the split between the two moments, so only `Token` tokens belong in it, and its one stock token is one. Run as written on 22 Dec 2026, with our test token: [`CCZA…2PL7`](https://stellar.expert/explorer/testnet/contract/CCZA5ZUWDHMQG3EV4S3S2WW6AC56QTP5R32CBFSN2GBLVK6FSFMB2PL7), which gives that token the same price as the pool's feed. Two pools made on 23 Dec read 3.0.0: the [XLM pool](blend.md#against-xlm), and [one](blend.md#a-token-that-counts-in-shares) that lists a test `Share` token.

## Bundle

[`contracts/bundle`](../contracts/bundle/src/lib.rs). `call(user, prices, contract, function, args)` posts signed reports and then makes the user's call, in one transaction. Both happen or neither. It holds no money, and the user signs exactly the inner call. The SDK builds it: [`withPrices`](../sdk/README.md#in-the-same-transaction).

## Vault, witness, replay

- [`contracts/index`](../contracts/index/src/lib.rs): the sMAG7 vault ([how it works](smag7.md)).
- [`contracts/witness`](../contracts/witness/src/lib.rs): Binance's price, posted by one key: the median close of the last five one-minute candles with a trade, and the dollars traded in the hour. A post under the floor ($250) changes no price, so the stock's last one there ages out.
- [`contracts/replay`](../contracts/replay/src/lib.rs), [`contracts/stage`](../contracts/stage/src/lib.rs): play a past moment through the guard.
- [`examples/lender`](../examples/lender/src/lib.rs): the example to copy.
