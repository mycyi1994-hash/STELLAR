# Borrow against sMAG7 on Blend

[Blend](https://blend.capital) is Stellar's lending protocol. Anyone can deploy a lending pool through its factory, and a pool lends once enough BLND:USDC is deposited behind it in Blend's backstop. Blend asks the pool's oracle for each reserve's price with SEP-40 `lastprice`, and aborts when there is none.

That makes NavFeed a safe oracle for sMAG7. It answers with the vault's NAV only while PriceGuard accepts every price, and with nothing otherwise. So Blend refuses new borrowing and collateral withdrawals instead of lending against a closed market, a disputed price or a dollar off its peg.

## The pool

`npm run blend` built the pool on 18 Dec 2026 for the current vault, with Blend's testnet contracts (from Blend's [`testnet.contracts.json`](https://github.com/blend-capital/blend-utils/blob/main/testnet.contracts.json)). Everything is in [`deployments/blend-testnet.json`](../deployments/blend-testnet.json), including the pools of the two retired vaults.

| Step | Transaction |
| --- | --- |
| BLND and USDC from Blend's testnet faucet, joined into Blend's BLND:USDC pool for 23,000 LP tokens | [join](https://stellar.expert/explorer/testnet/tx/da5d31cb6edc278ce07716ec386e7e5967250f963655cc9ca71fe84f393a4760) |
| Pool "Orbit7 sMAG7" deployed by Blend's pool factory, oracle NavFeed | [deploy](https://stellar.expert/explorer/testnet/tx/ce7c880808e6a77bb0ccbcbe6395eb0a420544b9a7513d31a7fa71b4af901a76) |
| Reserves: sMAG7 as collateral only (counts at 50%), Blend's testnet USDC to borrow (debt counts at 1/0.95) | in the JSON |
| LP tokens deposited in Blend's backstop for this pool: 162% of Blend's threshold | [deposit](https://stellar.expert/explorer/testnet/tx/97c8f3b0c48bf763d7feb56e2f312beca461cb3176bc532fc2b7bbc6f4bc80ff) |
| Pool switched on; $20,000 USDC supplied for borrowers | [supply](https://stellar.expert/explorer/testnet/tx/ec356ef1016401c13a765eca58e8171a481716f747e5faf7cc8c9ba6c1fca72d) |

## A recorded loan

`npm run blend -- --demo` on 18 Dec 2026, a new account:

| Step | Transaction |
| --- | --- |
| Buys $200 of sMAG7, filled at the next confirmed price | [order](https://stellar.expert/explorer/testnet/tx/fbf2ea1df01aa537f7238185f7cb038c797eaad46b9862a5bb597e238fedb097), [fill](https://stellar.expert/explorer/testnet/tx/7be3bf442307f5398f49276892eee808a958da68fb8431a7460a9a365e8b69b5) |
| Posts 1.99 sMAG7 ($199.40) and borrows 79.76 USDC in one call | [borrow](https://stellar.expert/explorer/testnet/tx/8a68d414579775815ebd60c875be21b616564227368ce56fd1edc00f3d05794f) |
| Asks for 20% more: Blend refuses (`#1205`, health factor) | — |
| Repays 39.88 USDC | [repay](https://stellar.expert/explorer/testnet/tx/2db05b352492afd63c600ccaebdda79f382eef8d7f4eb76638d5a9d463a9ac53) |

In the app, the Portfolio tab has a Borrow card. One tap posts your sMAG7 and borrows 40% of its value (Blend allows 47.5%). One tap repays and takes the sMAG7 back. The end-to-end test does both on every scheduled CI run while the market is open.

## What you trust

The pool is ours, on Blend's code. Its admin (`GCR3…7EHQ`) can freeze it and, after Blend's one-week timelock, change its reserves. It lends Blend's own testnet USDC (from Blend's faucet), not Circle's. sMAG7 gets no price while the market is closed, so a loan cannot be liquidated over a weekend either: the 50% collateral factor is what absorbs a Monday gap.
