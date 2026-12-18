# Borrow against sMAG7 on Blend

[Blend](https://blend.capital) is Stellar's lending protocol. Anyone can deploy a lending pool through its factory, and a pool lends once enough BLND:USDC is deposited behind it in Blend's backstop. Blend asks the pool's oracle for each reserve's price with SEP-40 `lastprice`, and aborts when there is none.

That makes NavFeed a safe oracle for sMAG7. It answers with the vault's NAV only while PriceGuard accepts every price, and with nothing otherwise. So Blend refuses new borrowing and collateral withdrawals instead of lending against a closed market, a disputed price or a dollar off its peg.

## The pool

`npm run blend` built the pool on 18 Dec 2026 for the current vault, with Blend's testnet contracts (from Blend's [`testnet.contracts.json`](https://github.com/blend-capital/blend-utils/blob/main/testnet.contracts.json)). Everything is in [`deployments/blend-testnet.json`](../deployments/blend-testnet.json), including the pools of the two retired vaults.

| Step | Transaction |
| --- | --- |
| BLND and USDC from Blend's testnet faucet, joined into Blend's BLND:USDC pool for 23,000 LP tokens | [join](https://stellar.expert/explorer/testnet/tx/8c54d902c06d068919c05a0f748f243fe85438c16c0df8df80c059b2d8256bd4) |
| Pool "Orbit7 sMAG7" deployed by Blend's pool factory, oracle NavFeed | [deploy](https://stellar.expert/explorer/testnet/tx/614b57af7e9a873e3006eea85126da89a0b5d4adff7a365df9e7e539ac8d64b7) |
| Reserves: sMAG7 as collateral only (counts at 50%), Blend's testnet USDC to borrow (debt counts at 1/0.95) | in the JSON |
| LP tokens deposited in Blend's backstop for this pool: 162% of Blend's threshold | [deposit](https://stellar.expert/explorer/testnet/tx/a1e248db10bf0c86d68064e36bb12dc5b8f81bee0c7ab3142f5707acfd9b65b7) |
| Pool switched on; $20,000 USDC supplied for borrowers | [supply](https://stellar.expert/explorer/testnet/tx/95b30bfc0e66df2b3d2dd099350a96b327737b0060847ede8602ce80c9f372aa) |

## A recorded loan

`npm run blend -- --demo` on 18 Dec 2026, a new account:

| Step | Transaction |
| --- | --- |
| Buys $200 of sMAG7, filled at the next confirmed price (05:54 New York, pre-market, under the 8% off-hours limit) | [order](https://stellar.expert/explorer/testnet/tx/c9b8bc4033bd17667810ffa1381a1c71b922225a813ff60cb1357cdf66866a35), [fill](https://stellar.expert/explorer/testnet/tx/b82fad2a317c55a2514309947d08a5450ec9de6d4fdb7302e9304d9e84f91e37) |
| Posts 1.99 sMAG7 ($199.40) and borrows 79.76 USDC in one call | [borrow](https://stellar.expert/explorer/testnet/tx/b3219542efadfd06b257a6625458360899bccadba6123148da237eb8eff5c8a2) |
| Asks for 20% more: Blend refuses (`#1205`, health factor) | — |
| Repays 39.88 USDC | [repay](https://stellar.expert/explorer/testnet/tx/0e97190a6cb85fc3ad12eaaac1c0aecbd2327462bc9ca438eac9380853797d87) |

In the app, the Portfolio tab has a Borrow card. One tap posts your sMAG7 and borrows 40% of its value (Blend allows 47.5%). One tap repays and takes the sMAG7 back. The end-to-end test does both on every scheduled CI run while the market is open.

## What you trust

The pool is ours, on Blend's code. Its admin (`GCR3…7EHQ`) can freeze it and, after Blend's one-week timelock, change its reserves. It lends Blend's own testnet USDC (from Blend's faucet), not Circle's. sMAG7 gets no price while the market is closed, so a loan cannot be liquidated over a weekend either: the 50% collateral factor is what absorbs a Monday gap.
