# Borrow against a stock token on Blend

[Blend](https://blend.capital) is Stellar's lending protocol. A Blend pool asks its oracle for each price through SEP-40 and fails the call when there is none. That makes [NavFeed](contracts.md#navfeed) enough to stop lending when a stock price cannot be trusted: Blend needs no change.

While there is no price, nobody can borrow, take collateral out or start a liquidation. Paying back always works. An auction that is already open goes on, and its terms keep improving for the bidder, so a lender should start none shortly before Friday 20:00.

## The pool

Pool [`CCOP…VA53`](https://stellar.expert/explorer/testnet/contract/CCOP52GQHW7E5XZIWRFDXW5EEEDVKPUUWSPJKI5S3YZXZUIDIYZ2VA53), oracle NavFeed [`CBPY…WCXP`](https://stellar.expert/explorer/testnet/contract/CBPYRY5CLRS4I5D2SPN5P6KQ7RSVS7QJF5G56YM546GFTWVW2263WCXP). `npm run blend` built it with Blend's own testnet contracts:

| Step | |
| --- | --- |
| BLND and USDC from Blend's faucet, joined into its BLND:USDC pool | [link](https://stellar.expert/explorer/testnet/tx/7cd6f05471fd629c98bf831897c7c26c54df1bd537ab195bd2c95089d26cce16) |
| Pool deployed by Blend's factory | [link](https://stellar.expert/explorer/testnet/tx/b8b3288e002e0129d26aaccd11be1a856f0326202a042996b8980e4defae2b17) |
| LP tokens put in Blend's backstop | [link](https://stellar.expert/explorer/testnet/tx/94fbc5fa8a8e68cd02ed80b8d5eeb8a9d2a39757c5228e5ccfe9b1f4be0b6945) |
| Switched on | [link](https://stellar.expert/explorer/testnet/tx/5bb9f28eca2b68f6added2907f7751ecdda3c1ca1d0a249dfca661638c4a7b3b) |
| 20,000 test USDC supplied for borrowers | [link](https://stellar.expert/explorer/testnet/tx/d0753113e5f6f8496404292872a870a294e2748ffdfeebb95e661a5887839d58) |

- **Collateral:** sMAG7 and a test AAPL token, each counted at 50%. A test AAPL is worth what the guard says AAPL is worth. We issued it ourselves, and nothing backs it.
- **To borrow:** Blend's own testnet USDC, debt counted at 1/0.95. So a loan can reach 47.5% of its collateral.
- **Backstop:** 162% of what Blend requires.

## A borrower who brings the price

On Stellar the feed is only as new as the last post. With [Bundle](contracts.md#bundle) a borrower brings Chainlink's newest signed report in the same transaction as the loan: the report is checked and stored, then Blend asks NavFeed. If the signatures do not fit, there is no loan.

`npm run blend -- --demo`, 2026-12-22 04:28 UTC, one account of ours:

| Step | |
| --- | --- |
| Buy USDC on the DEX | [link](https://stellar.expert/explorer/testnet/tx/b7b6d7c52e971462ebb2780fc5de556a8622cc6adcc9b4406ab52a746020ea39) |
| Order $200 of sMAG7 | [link](https://stellar.expert/explorer/testnet/tx/7778c72c02310a00814ab1b30a2fc4360af028f5c34d57352ab3311858395304) |
| Post 2 sMAG7 ($198.8) and borrow 79.52 USDC | [link](https://stellar.expert/explorer/testnet/tx/b41482807b1d6da94667afd89e5cf6155d2a4f1bcd2d1e7595d84ec3d53b10ab) |
| Ask for another 20%: Blend refuses (`1205`, health factor) | — |
| Repay 39.76 USDC | [link](https://stellar.expert/explorer/testnet/tx/26a6a86edef5db059804b2e26a7404dbed1a2ff4f2d18ba83af0e537260abac4) |
| Receive 2 AAPLtest from the test issuer | [link](https://stellar.expert/explorer/testnet/tx/cba9ca3cdbf9595025cd1e0561f199152ff1135e45b21edebe57b09e714c72ad) |
| Post 2 AAPLtest ($684.57 at the guard's AAPL price) and borrow 273.83 USDC | [link](https://stellar.expert/explorer/testnet/tx/ef594437700087d23f5dbd8595bd42b6b4d268169b5fc14adef6a3db387d0a7a) |

In the app, Portfolio and Pool do the same with one tap.

## What you trust

The pool is ours, on Blend's code. Its admin can freeze it, and change its reserves after Blend's one-week wait. The admin cannot touch NavFeed. [How much margin a closure needs](market.md#how-much-margin-a-closure-needs) is the lender's decision; 50% is ours, for a test.
