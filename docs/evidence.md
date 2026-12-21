# On-chain evidence

Every transaction below is on Stellar testnet. A refusal shows on stellar.expert only as `settle(10u32) → 0u32`: the reason is in the vault's `held` event. `npm run refusal -- <hash>` prints it as a sentence, with no key, from the transaction's result meta:

```console
$ npm run -s refusal -- 1ccb94447b4fefff6f770d20654c1b9268ffc3042968c88cf19b34f043f37b82
1ccb9444…  held, reason #9: No two price sources agree within 3%, so orders wait.
```

`VERBOSE=1` also prints every raw event (the `held` event above is `[9, 1, 476]`: the reason code first).

## The guard refusing, on-chain (scripted)

`npm run scenarios` deploys a private copy of the guard and the vault from the same wasm as the live ones (no Rust needed), on three price relays the script controls (standing in for Coinbase, Binance and Arbitrum), and plays scripted prices through it: real Chainlink prices copied from the live relay, then changed on purpose. The live deployment is never touched. The last run, on 2026-12-21 at 10:10 New York (regular hours), against the guard and vault code live since the 21 Dec redeploy ([`deployments/scenarios-testnet.json`](../deployments/scenarios-testnet.json), guard [`CB3XVYEV…LR46`](https://stellar.expert/explorer/testnet/contract/CB3XVYEVLUQNQPG4OQL6WDEU5JFVXY4NSLJMQOPCJABQZF2PRRMXLR46), vault [`CBSJKME5…ABI2`](https://stellar.expert/explorer/testnet/contract/CBSJKME5VI4KB75HTJRSON453CFLSJEAJQOW5ID4JAB3REQXWQROABI2)). The last column is what `npm run refusal` printed for each transaction on 20 Dec 2026.

| | Scripted | What the contracts did | Transaction | Decoded event |
| --- | --- | --- | --- | --- |
| 1 | Prices from before the 09:30 open | Order waits: a price must be from today's session | [settle](https://stellar.expert/explorer/testnet/tx/ce68e4d4e9808e0e51fd6a6c1cdd79588dcfe45ba92f7634d59d34a92d39a0d2) | `held` #5, stale_price |
| 2 | Fresh prices, all three sources agree | Filled | [settle](https://stellar.expert/explorer/testnet/tx/91a09d3c017a4823367ce0f3e010a2d431c25fd266720cada7b16c8bb224f13e) | `fill` |
| 3 | Coinbase puts NVDA 10% higher; Binance and Arbitrum do not | Filled at Binance's price: Coinbase is outvoted | [settle](https://stellar.expert/explorer/testnet/tx/2a8ae0bf17fa7a313133f3df1a635563f60ec13f3a212e020e6202d12ebd3c46) | `fill` |
| 4 | All three apart on NVDA (+10%, +5%, −5%) | Order waits; `guard.prices()` refuses with `#9 PriceMismatch` | [settle](https://stellar.expert/explorer/testnet/tx/1ccb94447b4fefff6f770d20654c1b9268ffc3042968c88cf19b34f043f37b82) | `held` #9, price_mismatch |
| 5 | Back within 3% | Filled | [settle](https://stellar.expert/explorer/testnet/tx/5c9d69acdc47ca8b238208fa14e7952774b32b4529e39a05fe5eb144465d2b12) | `fill` |
| 6 | No relayer confirmation for 65 s (limit 60 s here) | Order waits | [settle](https://stellar.expert/explorer/testnet/tx/38b1cef3243ecea5d71b8f42680d3a4349c5ce29c1668ea568029d19d3ae34b3) | `held` #5, stale_price |
| 7 | Coinbase silent; Binance and Arbitrum confirmed (regular hours) | Filled on Binance and Arbitrum | [settle](https://stellar.expert/explorer/testnet/tx/62c6eea36e5934b42dbd438ac669152baa2aa0ad9237b541c0a1efc5079764a3) | `fill` |
| 8 | A buy that would push holders' claims past 80% of LP equity | Refunded | [settle](https://stellar.expert/explorer/testnet/tx/ea9bb38ac21996edf3fc95506951630185c5af5045bc68e8333f82fae17ebcce) | `refund`, exposure cap |
| 9 | A $250 order above this copy's $200 limit (the live vault's is $1,000); a 50-cent order | Refused before sending: `#8 TradeTooLarge`; `#21 TooSmall` below the $1 minimum | — | — |
| 10 | USDC at $0.96 on a stand-in dollar oracle | Order waits; `guard.prices()` refuses with `#19 DollarOffPeg` | [settle](https://stellar.expert/explorer/testnet/tx/f66f088478632b707570fdfb11a02675db9297266c3e4a7f0cae41560d10b5b2) | `held` #19, dollar_off_peg |
| 11 | USDC back at $1 | Filled | [settle](https://stellar.expert/explorer/testnet/tx/62d48f2a30b36ec05cf875874d0a32e1239158a7ce89ceccf8065db34e9794f6) | `fill` |
| 12 | The Arbitrum relay's admin rotates its relayer | Filled: that relay lost its vote, two remain | [settle](https://stellar.expert/explorer/testnet/tx/101d2af922b4f648bcb38423a6935698c4f471bc000b496dd9d364764977f6e0) | `fill` |
| 13 | The Binance relay is rotated too | Order waits | [settle](https://stellar.expert/explorer/testnet/tx/bf0b5827686a236b05b06b40bf54468f79745aa1f710f82e663abe532d0f1744) | `held` #20, relay_changed |
| 14 | Both relayers put back | Filled | [settle](https://stellar.expert/explorer/testnet/tx/ca9a6d9195eb246669e7860dd8c459301257974b69d5e6b50f550d408b663d57) | `fill` |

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
