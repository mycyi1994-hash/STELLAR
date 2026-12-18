# Borrow against sMAG7 on Blend

[Blend](https://blend.capital) is Stellar's lending protocol. Anyone can deploy a lending pool through its factory, and a pool lends once enough BLND:USDC is deposited behind it in Blend's backstop. Blend asks the pool's oracle for each reserve's price with SEP-40 `lastprice`, and aborts when there is none.

That makes NavFeed a safe oracle for sMAG7. It answers with the vault's NAV only while PriceGuard accepts every price, and with nothing otherwise. So Blend refuses new borrowing and collateral withdrawals instead of lending against a closed market, a disputed price or a dollar off its peg.

## The pool

`npm run blend` built the pool on 18 Dec 2026 for the current vault, with Blend's testnet contracts (from Blend's [`testnet.contracts.json`](https://github.com/blend-capital/blend-utils/blob/main/testnet.contracts.json)). Everything is in [`deployments/blend-testnet.json`](../deployments/blend-testnet.json), including the pools of the retired vaults.

| Step | Transaction |
| --- | --- |
| BLND and USDC from Blend's testnet faucet, joined into Blend's BLND:USDC pool for 23,000 LP tokens | [join](https://stellar.expert/explorer/testnet/tx/7c4b34eddcc5906b2ffc638070b899e4e7e871f16cbf1dd94d3bf1de698038e1) |
| Pool "Orbit7 sMAG7" deployed by Blend's pool factory, oracle NavFeed | [deploy](https://stellar.expert/explorer/testnet/tx/cf1ba8276f8b1ccce57992112f760c883425939439ec8c8891fce45bb0bffb67) |
| Reserves: sMAG7 as collateral only (counts at 50%), Blend's testnet USDC to borrow (debt counts at 1/0.95) | in the JSON |
| LP tokens deposited in Blend's backstop for this pool: 162% of Blend's threshold | [deposit](https://stellar.expert/explorer/testnet/tx/ed0cdc4f691e661b7efd821ae297ddfc16e7fc4e7de57fcbebbcc53d49ae56bb) |
| Pool switched on; $20,000 USDC supplied for borrowers | [supply](https://stellar.expert/explorer/testnet/tx/b39195c0dc69283e32ac19282cd32b34fc574da18f0d395d1309447b2e1ab8ab) |

## A recorded loan

`npm run blend -- --demo` on 18 Dec 2026, a new account:

| Step | Transaction |
| --- | --- |
| Buys $200 of sMAG7, filled at the next confirmed price (12:12 New York, regular hours) | [order](https://stellar.expert/explorer/testnet/tx/a32e20f7d9aa2efff1582ca73a2ad30a74c723b99811a20478e3e0f1670833f0), [fill](https://stellar.expert/explorer/testnet/tx/cda6ad3cb0a36e2f8a2f857db847d1219b427b32a0201bcb5f4c5c922bf0067f) |
| Posts 1.99 sMAG7 ($199.40) and borrows 79.76 USDC in one call | [borrow](https://stellar.expert/explorer/testnet/tx/942fe6cf125c8c81c81534c562f0ab255b89d31e6f034947ff03eb22f8050a06) |
| Asks for 20% more: Blend refuses (`#1205`, health factor) | — |
| Repays 39.88 USDC | [repay](https://stellar.expert/explorer/testnet/tx/da50bbe124448ad80a61a974a08baeed1f64b38768bc1907fa252daabc4c9747) |

In the app, the Portfolio tab has a Borrow card. One tap posts your sMAG7 and borrows 40% of its value (Blend allows 47.5%). One tap repays and takes the sMAG7 back. The end-to-end test does both on every scheduled CI run while the market is open.

## What you trust

The pool is ours, on Blend's code. Its admin (`GCR3…7EHQ`) can freeze it and, after Blend's one-week timelock, change its reserves. It lends Blend's own testnet USDC (from Blend's faucet), not Circle's. sMAG7 gets no price while the market is closed, so a loan cannot be liquidated over a weekend either: the 50% collateral factor is what absorbs a Monday gap.
