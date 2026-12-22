# Borrow against sMAG7 on Blend

[Blend](https://blend.capital) is Stellar's lending protocol. Anyone can deploy a lending pool through its factory, and a pool lends once enough BLND:USDC is deposited behind it in Blend's backstop. Blend asks the pool's oracle for each reserve's price with SEP-40 `lastprice`, and aborts when there is none.

That makes NavFeed a safe oracle for sMAG7 and for a stock token. For sMAG7 it answers with what the vault pays for one now (NAV less the 0.30% fee, or the pro-rata amount if the pool is ever short); for a stock token, with PriceGuard's price of that stock. It answers only while PriceGuard accepts the prices, and with nothing otherwise. A lender should not value collateral above what it can be sold for. So Blend refuses new borrowing and collateral withdrawals instead of lending against a closed market, a disputed price or a dollar off its peg.

## The pool

`npm run blend` built the current pool on 22 Dec 2026 for the current vault (earlier pools, one per vault, are under `previous`), with Blend's testnet contracts (from Blend's [`testnet.contracts.json`](https://github.com/blend-capital/blend-utils/blob/main/testnet.contracts.json)). Everything is in [`deployments/blend-testnet.json`](../deployments/blend-testnet.json), including the pools of the retired vaults.

| Step | Transaction |
| --- | --- |
| BLND and USDC from Blend's testnet faucet, joined into Blend's BLND:USDC pool for 23,000 LP tokens | [join](https://stellar.expert/explorer/testnet/tx/01a450a9504cb3490991bb62449d4032e4368f50a960fe67bbabed256fca0ae4) |
| Pool "Orbit7 sMAG7" deployed by Blend's pool factory, oracle NavFeed | [deploy](https://stellar.expert/explorer/testnet/tx/c573cac8d78087428b79e97331b0949e1c655dc5732c1a2ba273aeefe31ac40e) |
| Reserves: sMAG7 and a test AAPL token as collateral only (each counts at 50%), Blend's testnet USDC to borrow (debt counts at 1/0.95) | in the JSON |
| LP tokens deposited in Blend's backstop for this pool: 162% of Blend's threshold | [deposit](https://stellar.expert/explorer/testnet/tx/abef883013cda74216fff56849c695d8a93d6f9d304cdfcd7c62453bfadf0ab0) |
| Pool switched on; $20,000 USDC supplied for borrowers | [supply](https://stellar.expert/explorer/testnet/tx/d2e43b640ccdcc860b33ac5070dd1ac718d3435f60574bb1067709ae157a6920) |

The test AAPL token ([`CARTMPTE…ZV2N`](https://stellar.expert/explorer/testnet/contract/CARTMPTEYQPFRLK5EZG3YHSE44ZJ2S2DZLYNJKYNGSHMABLM26L3ZV2N)) is one this project issued itself. It is not a security and nothing backs it. It is there to show that NavFeed and Blend take a stock token by its ticker, as they would an issuer's.

## Two recorded loans

`npm run blend -- --demo` on 22 Dec 2026 (19:35 New York on the 21st, after hours: Coinbase and Binance agreed), by one scripted account:

| Step | Transaction |
| --- | --- |
| Buys $200 of sMAG7, filled at the next confirmed price | [order](https://stellar.expert/explorer/testnet/tx/85eee831912b3c43ad5a1e60b4463716fa918f9f8c5138a5b20bbadb1871ebe4), [fill](https://stellar.expert/explorer/testnet/tx/d6de3a52aaf20c67a7454222799c58cccf086c9fb58c132c7660002c5c865dd0) |
| Posts 1.99 sMAG7 ($198.80: NAV less the 0.30% fee) and borrows 79.52 USDC in one call | [borrow](https://stellar.expert/explorer/testnet/tx/eb9f731c6141609787fc6298d13305adc473be54d17234dcbbb593e418b3f55b) |
| Asks for 20% more: Blend refuses (`#1205`, health factor) | — |
| Repays 39.76 USDC | [repay](https://stellar.expert/explorer/testnet/tx/42dfb7942a026bc530c18a09692db1174224841508c0812a038844fc9a969d58) |
| Receives 2 test AAPL from their issuer (us) | [transfer](https://stellar.expert/explorer/testnet/tx/71e6f77c12f928c2f4f81ab6a96b450f135f596e667e8daf98c95290a553a1d4) |
| Posts them ($684.57 at PriceGuard's AAPL price) and borrows 273.83 USDC in one call | [borrow](https://stellar.expert/explorer/testnet/tx/51328f5779be0b1132e22e7d4a0bea53f156f1c5847afa335ddbd7205295e706) |

In the app, the Portfolio tab has a Borrow card. One tap posts your sMAG7 and borrows 40% of its value (Blend allows 47.5%). One tap repays and takes the sMAG7 back. The end-to-end test does both on every scheduled CI run while the market is open.

## What you trust

The pool is ours, on Blend's code. Its admin (`GCR3…7EHQ`) can freeze it and, after Blend's one-week timelock, change its reserves. It lends Blend's own testnet USDC (from Blend's faucet), not Circle's. sMAG7 gets no price while the market is closed, so no liquidation can start over a weekend: the 50% collateral factor is what absorbs a Monday gap. An auction opened before the close stays open and its terms keep improving ([why, and what a lender should do](market.md#withhold-the-price-or-price-it-247)).
