# Borrow against sMAG7 on Blend

[Blend](https://blend.capital) is Stellar's lending protocol. Anyone can deploy a lending pool through its factory, and a pool lends once enough BLND:USDC is deposited behind it in Blend's backstop. Blend asks the pool's oracle for each reserve's price with SEP-40 `lastprice`, and aborts when there is none.

That makes NavFeed a safe oracle for sMAG7. It answers with what the vault pays for one sMAG7 now (NAV less the 0.30% fee, or the pro-rata amount if the pool is ever short), only while PriceGuard accepts every price, and with nothing otherwise. A lender should not value collateral above what it can be sold for. So Blend refuses new borrowing and collateral withdrawals instead of lending against a closed market, a disputed price or a dollar off its peg.

## The pool

`npm run blend` built the current pool on 21 Dec 2026 for the current vault (earlier pools, one per vault, are under `previous`), with Blend's testnet contracts (from Blend's [`testnet.contracts.json`](https://github.com/blend-capital/blend-utils/blob/main/testnet.contracts.json)). Everything is in [`deployments/blend-testnet.json`](../deployments/blend-testnet.json), including the pools of the retired vaults.

| Step | Transaction |
| --- | --- |
| BLND and USDC from Blend's testnet faucet, joined into Blend's BLND:USDC pool for 23,000 LP tokens | [join](https://stellar.expert/explorer/testnet/tx/943ae4d5a7bd892d245dcce2840cd8c8d56deaa7db85bb7930997211c68e7d86) |
| Pool "Orbit7 sMAG7" deployed by Blend's pool factory, oracle NavFeed | [deploy](https://stellar.expert/explorer/testnet/tx/76fbad0baad2fa9c3fd779d1d200a729d79f0e0683738ede433eb7674aad6a79) |
| Reserves: sMAG7 as collateral only (counts at 50%), Blend's testnet USDC to borrow (debt counts at 1/0.95) | in the JSON |
| LP tokens deposited in Blend's backstop for this pool: 162% of Blend's threshold | [deposit](https://stellar.expert/explorer/testnet/tx/99cf7a664d5b11dbb42c4f9e33c0808d61236bcf348e06cd09020868771244f4) |
| Pool switched on; $20,000 USDC supplied for borrowers | [supply](https://stellar.expert/explorer/testnet/tx/bc5bc3e42243e2cf760fa6cc8f29e5d4a7300a70a9a8eb5660f28087656c11be) |

## A recorded loan

`npm run blend -- --demo` on 21 Dec 2026, a new account, on the 21 Dec vault and pool (the 18 Dec run is in git history):

| Step | Transaction |
| --- | --- |
| Buys $200 of sMAG7, filled at the next confirmed price (about 07:50 New York, before the open: Coinbase and Binance agreed) | [order](https://stellar.expert/explorer/testnet/tx/d05da57642ad68f7d5e56c7b8eef2fd8a580aa09a79ec8ad661eb3d5d9f16cde), [fill](https://stellar.expert/explorer/testnet/tx/217d19d7607d621f9a237ca3613d262fb3b44075dc847cd6d17c76b6a46f7e02) |
| Posts 1.99 sMAG7 ($198.80: NAV less the 0.30% fee) and borrows 79.52 USDC in one call | [borrow](https://stellar.expert/explorer/testnet/tx/fc1064874cbced7d70e8882f4126c109633178dda7a86bd39352eb22a08a8623) |
| Asks for 20% more: Blend refuses (`#1205`, health factor) | — |
| Repays 39.76 USDC | [repay](https://stellar.expert/explorer/testnet/tx/6081a3f22e3376943651f4ec9fdabf361c20724b55453e7da5b296e6074a855a) |

In the app, the Portfolio tab has a Borrow card. One tap posts your sMAG7 and borrows 40% of its value (Blend allows 47.5%). One tap repays and takes the sMAG7 back. The end-to-end test does both on every scheduled CI run while the market is open.

## What you trust

The pool is ours, on Blend's code. Its admin (`GCR3…7EHQ`) can freeze it and, after Blend's one-week timelock, change its reserves. It lends Blend's own testnet USDC (from Blend's faucet), not Circle's. sMAG7 gets no price while the market is closed, so a loan cannot be liquidated over a weekend either: the 50% collateral factor is what absorbs a Monday gap.
