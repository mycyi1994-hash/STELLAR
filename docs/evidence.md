# On-chain evidence

Every transaction below is on Stellar testnet. A refusal shows on stellar.expert only as `settle(10u32) → 0u32`: the reason is in the vault's `held` event. `npm run refusal -- <hash>` prints it as a sentence, with no key, from the transaction's result meta:

```console
$ npm run -s refusal -- 7a2a7bb968f3770f7733e3d1aae7a625520fabf1dcdba44183abc6e0fda9ff1b
7a2a7bb9…  held, reason #9: No two price sources agree within 3%, so orders wait.
```

`VERBOSE=1` also prints every raw event (the `held` event above is `[9, 1, 476]`: the reason code first).

## The guard refusing, on-chain (scripted)

`npm run scenarios` deploys a private copy of the guard and the vault from the same wasm as the live ones (no Rust needed), on three price relays the script controls (standing in for Coinbase, Binance and Arbitrum), and plays scripted prices through it: real Chainlink prices copied from the live relay, then changed on purpose. The live deployment is never touched. The last run, on 2026-12-18 at 15:00 New York (regular hours), against the guard and vault code live on 20 Dec 2026 ([`deployments/scenarios-testnet.json`](../deployments/scenarios-testnet.json), guard [`CAJ2Y3QZ…QM2D`](https://stellar.expert/explorer/testnet/contract/CAJ2Y3QZWXXDHVZBXPC4PKYWXVDC6KJ3MSI7VIGI7YDDVMD3LDQ4QM2D), vault [`CCTA5QDE…3NIT`](https://stellar.expert/explorer/testnet/contract/CCTA5QDENMLBNHG5WR2KJRV5KFKTG5KD3M7WARQOXA2LGQMZV2ZS3NIT)). The last column is what `npm run refusal` printed for each transaction on 20 Dec 2026.

| | Scripted | What the contracts did | Transaction | Decoded event |
| --- | --- | --- | --- | --- |
| 1 | Prices from before the session opened | Skipped on Fridays: the session is over 4 days old, past the vault's launch limit. Unit test: `weekend_orders_wait_for_a_price_from_after_the_reopening` | — | — |
| 2 | Fresh prices, all three sources agree | Filled | [settle](https://stellar.expert/explorer/testnet/tx/bd67a26adadd6bf98b9d436dd38f9aec6318d45852c75f31f77740728cc2b7ea) | `fill` |
| 3 | Coinbase puts NVDA 10% higher; Binance and Arbitrum do not | Filled at Binance's price: Coinbase is outvoted (`sources()`: priced by Binance, agreed by Arbitrum) | [settle](https://stellar.expert/explorer/testnet/tx/776cf0b438887a5466e11bcc2454bfb8a8cf3e0d6dd6dee655dab15dd24ba829) | `fill` |
| 4 | All three apart on NVDA (+10%, +5%, −5%) | Order waits; `guard.prices()` refuses with `#9 PriceMismatch` | [settle](https://stellar.expert/explorer/testnet/tx/7a2a7bb968f3770f7733e3d1aae7a625520fabf1dcdba44183abc6e0fda9ff1b) | `held` #9, sources disagree |
| 5 | Back within 3% | Filled | [settle](https://stellar.expert/explorer/testnet/tx/09d35834daa15c7251c531781fdd72b84a9258508f08bb42daec7329b7744c88) | `fill` |
| 6 | No relayer confirmation for 65 s (limit 60 s here) | Order waits | [settle](https://stellar.expert/explorer/testnet/tx/70d8e38c7885b362822ff4c876a6862ded9be05e318726dfb00b443da494bdeb) | `held` #5, stale |
| 7 | Coinbase silent; Binance and Arbitrum confirmed (regular hours) | Filled on Binance and Arbitrum | [settle](https://stellar.expert/explorer/testnet/tx/0587daa4a74880655e61a2e784a0858539dd422fa2e471aedde833abc0a7e11e) | `fill` |
| 8 | A buy that would push holders' claims past 80% of LP equity | Refunded | [settle](https://stellar.expert/explorer/testnet/tx/a97b805cbe238e0090bad6a5f2e6e700cb270a9e3fd92c03b45bc83dd9429d01) | `refund` #10, exposure cap |
| 9 | A $250 order above this copy's $200 limit (the live vault's is $1,000) | Refused before sending: `#8 TradeTooLarge` | — | — |
| 10 | USDC at $0.96 on a stand-in dollar oracle | Order waits; `guard.prices()` refuses with `#19 DollarOffPeg` | [settle](https://stellar.expert/explorer/testnet/tx/27738b755310e52a3c112f32bfaf74ff31581fd18a5426159c4b027c208d39d7) | `held` #19, USDC off peg |
| 11 | USDC back at $1 | Filled | [settle](https://stellar.expert/explorer/testnet/tx/c9d3bf9371d001ce91ad8c8ac9a4aca0e487d6fef0261ecef037a31ee3cb273d) | `fill` |
| 12 | The Arbitrum relay's admin rotates its relayer | Filled: that relay lost its vote, two remain | [settle](https://stellar.expert/explorer/testnet/tx/5675643562d04b6a110bc0041d89989003688ba557c5f8e2073eb46a72e71d16) | `fill` |
| 13 | The Binance relay is rotated too | Order waits | [settle](https://stellar.expert/explorer/testnet/tx/ddbd5a06c5ab4f4e55a61232742cb340eb192b012f4df11f9bd9102731bbe192) | `held` #20, relay changed |
| 14 | Both relayers put back | Filled | [settle](https://stellar.expert/explorer/testnet/tx/b98fa5bbf72120051e474bf26e8625aeef14ea035bc1fa55b2892c0870571118) | `fill` |

Outside regular hours, steps 3 and 7 wait instead (`held`), because only Coinbase and Binance vote then. The `ci` workflow runs the script every weekday during US hours; on Fridays, when the session is over four days old, step 1 is skipped, and on a closed day the script exits without sending anything.

The scripted relays are posted by keys the script holds; on the live deployment each relay has its own relayer key, pinned by the guard (README → What you trust).

## A fill after the regular close, on the 18 Dec vault

By a scripted `npm run demo` account on 18 Dec 2026 at 16:42 New York, after the 16:00 close, when the Arbitrum feed does not vote, so only Coinbase and Binance could price it: [buy order](https://stellar.expert/explorer/testnet/tx/d61f354d7c555da2597ccca83568e6417aff65d70730195d2380bbaf85e6983e), [fill](https://stellar.expert/explorer/testnet/tx/15d7c03d4931311bf9150229c8fe34f8efc4eaffa26ee513784b53a4cd92b018) (vault `CCQOOWDV…NV2Z` emits `fill` and `mint` 0.9940063 sMAG7 for $100), [sell order](https://stellar.expert/explorer/testnet/tx/c2a0e499b017520745124d54c9556a65916050b132f84cbf5db0ec330793d37b), [fill](https://stellar.expert/explorer/testnet/tx/c58106d33df4e701212d8360e8c6c6492440ba7d808bd7520e6ad0a2713859b2). The `fill` event does not name the sources that priced it; that the pair was Coinbase and Binance follows from the time and the guard's rules, not from the event.

## Lending on Blend

A recorded loan on the Blend pool: [docs/blend.md](blend.md): 1.99 sMAG7 posted as collateral and 79.52 USDC borrowed in [one call](https://stellar.expert/explorer/testnet/tx/1e4025a660dcd41e131859e9c1545d012def8a98802470e736798c2385329bd5), then part repaid. The pool lends Blend's own testnet USDC (from Blend's faucet), not the Circle testnet USDC the vault takes, so a loan cannot be put straight back into sMAG7.

## Load test (scripted)

100 scripted wallets sent 20,075 transactions to an earlier vault on 17 Dec 2026: [docs/stress.md](stress.md). These wallets are not users.

## Market closures, measured (no key)

Not transactions, but the evidence behind withholding the price over closures. `npm run closures` reads every Chainlink round of the seven Coinbase NAV feeds on Base since 5 Aug 2026, Binance bStocks one-minute klines through each closure, and Yahoo daily bars since 2012, and writes [`tools/data/closure-history.json`](../tools/data/closure-history.json). Every closure row names the Chainlink round ids it used, so each reopen gap can be checked against Base with `getRoundData`. Results and caveats: [market.md](market.md#withhold-the-price-or-price-it-247).

## Checking every hash

`npm run verify` compares every deployed contract's wasm with this repo's build (`npm run build:deployed` first), checks that every Stellar Registry name still resolves to its 18 Dec contract and code, and compares every stored price with its Chainlink round on Base or Arbitrum or its Binance one-minute candle. In the browser, [Proof center](https://mycyi1994-hash.github.io/STELLAR/#studio/proof) → **Check source rounds** does the price part.
