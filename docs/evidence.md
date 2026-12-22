# On-chain evidence

Every transaction below is on Stellar testnet. A refusal shows on stellar.expert only as `settle(10u32) → 0u32`: the reason is in the vault's `held` event. `npm run refusal -- <hash>` prints it as a sentence, with no key, from the transaction's result meta:

```console
$ npm run -s refusal -- 03f1bb2f1c630d5e3cd179f54670de8cf6c122f8c2c4d53d3ff9b34d7ab588e0
03f1bb2f…  held, reason #9: No two price sources agree within 1%, so orders wait.
```

`VERBOSE=1` also prints every raw event (the `held` event above is `[9, 1, 454]`: the reason code first).

## The guard refusing, on-chain (scripted)

`npm run scenarios` deploys a private copy of the guard and the vault from the same wasm as the live ones (no Rust needed), on three price relays the script controls (standing in for Coinbase, Binance and Arbitrum), and plays scripted prices through it: real Chainlink prices copied from the live relay, then changed on purpose. The live deployment is never touched. The last run, on 21 Dec 2026 at 19:56 New York (outside regular hours, when Arbitrum does not vote), against the guard and vault code live since the 22 Dec redeploy ([`deployments/scenarios-testnet.json`](../deployments/scenarios-testnet.json), guard [`CCAQOZBN…7Z6U`](https://stellar.expert/explorer/testnet/contract/CCAQOZBNTU25PXWYHEM3VDGLD3I24HO5BUCL53QASNBK7QSQ65IL7Z6U), vault [`CDVSAKRQ…LJMZ`](https://stellar.expert/explorer/testnet/contract/CDVSAKRQM2Q7PCXXKQCA2MEJNGNTPKK4RY5XHLPOPKETA4E3JLQPLJMZ)). The last column is the event each transaction emitted.

| | Scripted | What the contracts did | Transaction | Decoded event |
| --- | --- | --- | --- | --- |
| 1 | Prices from before this session's open | Order waits: a price must be from this session | [settle](https://stellar.expert/explorer/testnet/tx/cd2bb1172f197d9d71309c72556672700e8e573a5e2f79b89b39f0b46d03da9e) | `held` #5, stale_price |
| 2 | Fresh prices, all three sources agree | Filled | [settle](https://stellar.expert/explorer/testnet/tx/644eda3589921b351b6455c79a1bf6f2565ae86c30e8e4686e45a1cdfde4d2ac) | `fill` |
| 3 | Coinbase puts NVDA 10% higher; Binance and Arbitrum do not | Order waits: Arbitrum does not vote now, and the other two disagree | [settle](https://stellar.expert/explorer/testnet/tx/2ab577c72c1b5a41bb623f4054e7e412f963d42866b273129b7df05e83d36cd2) | `held` #9, price_mismatch |
| 4 | All three apart on NVDA (+10%, +5%, −5%) | Order waits; `guard.checked_prices()` refuses with `#9 PriceMismatch` | [settle](https://stellar.expert/explorer/testnet/tx/03f1bb2f1c630d5e3cd179f54670de8cf6c122f8c2c4d53d3ff9b34d7ab588e0) | `held` #9, price_mismatch |
| 5 | Back within 1% | Filled | [settle](https://stellar.expert/explorer/testnet/tx/080362bfe0453e445eca4405e34f6c8d133832e205fff20df09a7d27e5fe9ae6) | `fill` |
| 6 | No relayer confirmation for 65 s (limit 60 s here) | Order waits | [settle](https://stellar.expert/explorer/testnet/tx/1ae543639a074ffebe750c6fa248dff7b68d9a6708d60567334b4d437f4b7941) | `held` #5, stale_price |
| 7 | Coinbase silent; Binance and Arbitrum confirmed | Order waits: only Binance votes | [settle](https://stellar.expert/explorer/testnet/tx/2ce1c2b4b0c7635a1a353848ed40318d4d3b944aa179e15cf4bb428ba8eba3ff) | `held` #5, stale_price |
| | Coinbase confirmed again | Filled | [settle](https://stellar.expert/explorer/testnet/tx/c89b90c9ada5e863ca943b91cbc6f32440529e6d0bd67c606efe774c7b3f5342) | `fill` |
| 8 | A buy that would push holders' claims past 80% of LP equity | Refunded | [settle](https://stellar.expert/explorer/testnet/tx/37fb96be0e39c6f2f1538a7178d4bdb51c9b21bbd01dae08c11528ae71a57d18) | `refund`, exposure cap |
| 9 | A $250 order above this copy's $200 limit (the live vault's is $1,000); a 50-cent order | Refused before sending: `#8 TradeTooLarge`; `#21 TooSmall` below the $1 minimum | — | — |
| 10 | USDC at $0.96 on a stand-in dollar oracle | Order waits; `guard.checked_prices()` refuses with `#19 DollarOffPeg` | [settle](https://stellar.expert/explorer/testnet/tx/4793369d0cc0fb47c3d319a45dd499999d977ea540c432bb7cea99b854a53054) | `held` #19, dollar_off_peg |
| 11 | USDC back at $1 | Filled | [settle](https://stellar.expert/explorer/testnet/tx/df03214b12b6da54455a6cb935abd698725345ec95a6a986927591e4539e0afa) | `fill` |
| 12 | The Arbitrum relay's admin rotates its relayer | Filled: that relay lost its vote, two remain | [settle](https://stellar.expert/explorer/testnet/tx/4f582014cbeee7d4c1c1e35a625699c91f479377cd90a5b704911e7d756c726f) | `fill` |
| 13 | The Binance relay is rotated too | Order waits | [settle](https://stellar.expert/explorer/testnet/tx/1e437fda8a540ff0395baa5eb858a7fa8f4912cde260f27263749695d75d00ee) | `held` #20, relay_changed |
| 14 | Both relayers put back | Filled | [settle](https://stellar.expert/explorer/testnet/tx/8a88967960b447020ed52470ac3813227a03ca18ee691ac3f5118b376efe346c) | `fill` |

In regular hours, steps 3 and 7 fill instead: Arbitrum votes then, so one wrong or silent source is not enough to stop a price. The `ci` workflow runs the script every weekday during US hours; on Fridays, when the session is over four days old, step 1 is skipped, and on a closed day the script exits without sending anything.

The scripted relays are posted by keys the script holds; on the live deployment each relay has its own relayer key, pinned by the guard (README → What you trust).

## A fill after the regular close, on the 18 Dec vault

By a scripted `npm run demo` account on 18 Dec 2026 at 16:42 New York, after the 16:00 close, when the Arbitrum feed does not vote, so only Coinbase and Binance could price it: [buy order](https://stellar.expert/explorer/testnet/tx/d61f354d7c555da2597ccca83568e6417aff65d70730195d2380bbaf85e6983e), [fill](https://stellar.expert/explorer/testnet/tx/15d7c03d4931311bf9150229c8fe34f8efc4eaffa26ee513784b53a4cd92b018) (vault `CCQOOWDV…NV2Z` emits `fill` and `mint` 0.9940063 sMAG7 for $100), [sell order](https://stellar.expert/explorer/testnet/tx/c2a0e499b017520745124d54c9556a65916050b132f84cbf5db0ec330793d37b), [fill](https://stellar.expert/explorer/testnet/tx/c58106d33df4e701212d8360e8c6c6492440ba7d808bd7520e6ad0a2713859b2). The `fill` event does not name the sources that priced it; that the pair was Coinbase and Binance follows from the time and the guard's rules, not from the event.

## Lending on Blend

Two recorded loans on the Blend pool: [docs/blend.md](blend.md): 1.99 sMAG7 posted as collateral and 79.52 USDC borrowed in [one call](https://stellar.expert/explorer/testnet/tx/eb9f731c6141609787fc6298d13305adc473be54d17234dcbbb593e418b3f55b), then 2 test AAPL and 273.83 USDC in [another](https://stellar.expert/explorer/testnet/tx/51328f5779be0b1132e22e7d4a0bea53f156f1c5847afa335ddbd7205295e706). The sMAG7 loan was part repaid. The pool lends Blend's own testnet USDC (from Blend's faucet), not the Circle testnet USDC the vault takes, so a loan cannot be put straight back into sMAG7.

## Load test (scripted)

100 scripted wallets sent 20,075 transactions to an earlier vault on 17 Dec 2026: [docs/stress.md](stress.md). These wallets are not users.

## Market closures, measured (no key)

Not transactions, but the evidence behind withholding the price over closures. `npm run closures` reads every Chainlink round of the seven Coinbase NAV feeds on Base since 5 Aug 2026, Binance bStocks one-minute klines through each closure, and Yahoo daily bars since 2012, and writes [`tools/data/closure-history.json`](../tools/data/closure-history.json). Every closure row names the Chainlink round ids it used, so each reopen gap can be checked against Base with `getRoundData`. Results and caveats: [market.md](market.md#withhold-the-price-or-price-it-247).

## Checking every hash

`npm run verify` compares every deployed contract's wasm with this repo's build (`npm run build:deployed` first), checks that every Stellar Registry name still resolves to its 18 Dec contract and code, and compares every stored price with its Chainlink round on Base or Arbitrum or its Binance one-minute candle. In the browser, [Proof center](https://mycyi1994-hash.github.io/STELLAR/#studio/proof) → **Check source rounds** does the price part.
