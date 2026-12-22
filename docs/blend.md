# Borrow against a stock token on Blend

[Blend](https://blend.capital) is Stellar's lending protocol. A Blend pool asks its oracle for each price through SEP-40 and fails the call when there is none. That makes [NavFeed](contracts.md#navfeed) enough to stop lending when a stock price cannot be trusted: Blend needs no change.

While there is no price, nobody can borrow, take collateral out or start a liquidation. Paying back always works. An auction that is already open goes on, and its terms keep improving for the bidder, so a lender should start none shortly before Friday 20:00.

## The pool

Pool [`CCOY…AWL3`](https://stellar.expert/explorer/testnet/contract/CCOYHKY4DHQWIVQD4L3P5R7T3RAGA6WMY7QLWBESEAG4PMUODPXHAWL3), oracle NavFeed [`CAFH…4WLD`](https://stellar.expert/explorer/testnet/contract/CAFHTZHRDVD5V77VYL65H4YUBOXMS7XLAZRPYFWO6RQWZIHJCSNK4WLD). Its NavFeed asks the 24/5 guard, so that the pool can be tried at any hour; at night that guard's second source is our copy of Binance's price. With real money it would ask the strict guard, [`CCDR…XK5L`](https://stellar.expert/explorer/testnet/contract/CCDR6JUO2R3GJDEVOVO2Z3JBM5WMCMPBCZGU7YTCR43C2TWPTHPUXK5L), and lend in regular hours only. `npm run blend` built it with Blend's own testnet contracts:

| Step | |
| --- | --- |
| BLND and USDC from Blend's faucet, joined into its BLND:USDC pool | [link](https://stellar.expert/explorer/testnet/tx/e26a48ba70beffd46c284d94bf5f26145b5c2c196d61abeba2b05b11ac384496) |
| Pool deployed by Blend's factory | [link](https://stellar.expert/explorer/testnet/tx/a20ecac6de3af11008d3c0d7d60a901a4873ad5ed5f9cf9cfa1c899372c6ac3a) |
| LP tokens put in Blend's backstop | [link](https://stellar.expert/explorer/testnet/tx/c5a21ceb75f365c10f01239f7f95e2adb5f4de3b16a3a8962035933f74758cae) |
| Switched on | [link](https://stellar.expert/explorer/testnet/tx/c5d1dce69cefddb7c8f52e02c4642a7e00bad9fa61e8f2fd15c8c00252440cb3) |
| 20,000 test USDC supplied for borrowers | [link](https://stellar.expert/explorer/testnet/tx/d0d4c83e7f973b4d1b470b8599b8e850a9da115a8eb3001232165a70395ae5d3) |

- **Collateral:** sMAG7 and a test AAPL token, each counted at 50%. A test AAPL is worth what the guard says AAPL is worth. We issued it ourselves, and nothing backs it.
- **To borrow:** Blend's own testnet USDC, debt counted at 1/0.95. So a loan can reach 47.5% of its collateral.
- **Backstop:** 162% of what Blend requires.

## A borrower who brings the price

On Stellar the feed is only as new as the last post. With [Bundle](contracts.md#bundle) a borrower brings Chainlink's newest signed report in the same transaction as the loan: the report is checked and stored, then Blend asks NavFeed. If the signatures do not fit, there is no loan.

`npm run blend -- --demo`, 2026-12-22 10:28 UTC, one account of ours:

| Step | |
| --- | --- |
| Buy USDC on the DEX | [link](https://stellar.expert/explorer/testnet/tx/a18d3352e5fff9b6c774a5a40feeaec115683cc2ed9c8bdc9b5bd2b071960eca) |
| Order $200 of sMAG7 | [link](https://stellar.expert/explorer/testnet/tx/114314d8257c34dffc9bd7fb7dbf4dc21fd5c2df695a19a99aa736cd77a89c6a) |
| Fill | [link](https://stellar.expert/explorer/testnet/tx/6e88bf825c0b99505c6b5f008e4f630c2f1ed0813b6da5409ce61f19dc27a46a) |
| Post 2 sMAG7 ($198.8) and borrow 79.52 USDC | [link](https://stellar.expert/explorer/testnet/tx/7332bfa48ef0497b0e3b1c3a885571161026094ec9dcfe6771e599205cb3e7e5) |
| Ask for another 20%: Blend refuses (`1205`, health factor) | — |
| Repay 39.76 USDC | [link](https://stellar.expert/explorer/testnet/tx/07b138210039ca45e9b43dbc461457c9b2f19b9e6879a44887c3834f496aaa88) |
| Receive 2 AAPLtest from the test issuer | [link](https://stellar.expert/explorer/testnet/tx/02a8d363aaefa9997436ff0cd2fa456524d2a9ae3d9ad2baa52c41051172ed13) |
| Post 2 AAPLtest ($688.01 at the guard's AAPL price) and borrow 275.2 USDC | [link](https://stellar.expert/explorer/testnet/tx/eba84bda97c3260171f78f0a7644c2400c0de8aebe9ef0c12e6e47adf7851875) |

In the app, Portfolio and Pool do the same with one tap.

## Against XLM

A second pool, [`CALT…TCH4`](https://stellar.expert/explorer/testnet/contract/CALTW7EQL2C273S5LBNXAP2MLZIEAIOFGSKBQ34UHXR37SQGY2NATCH4), lends Blend's testnet USDC against XLM, counted at 75%. Its NavFeed [`CBMO…MORW`](https://stellar.expert/explorer/testnet/contract/CBMO6CMFNYDZBQYT5QNTLNGWVMNS3P6JJFSXXPJYZSC7DWEN5IQNMORW) asks [the guard over Stellar's own oracles](contracts.md#the-guard-over-stellars-own-oracles): Chainlink's price or RedStone's, if another of the three agrees. No key of ours posts anything for it. `npm run blend -- --open --demo`, 2026-12-22 10:29 UTC, one account of ours, at $0.1110 (RedStone's price, Reflector agreed):

| Step | |
| --- | --- |
| Post 2,000 XLM ($221.98) and borrow 133.19 USDC | [link](https://stellar.expert/explorer/testnet/tx/8cf873a32c1115a7c27f3b8f1405be932634d27727ec6f55d83bfec646254fe1) |
| Ask for another 20%: Blend refuses (`1205`, health factor) | — |
| Repay 66.59 USDC | [link](https://stellar.expert/explorer/testnet/tx/a598fb82937b130452062abf4e03d07aad0c364e4e6bf9084702221aff37574f) |

## What you trust

The pools are ours, on Blend's code. Their admin can freeze them, and change their reserves after Blend's one-week wait. The admin cannot touch NavFeed. [How much margin a closure needs](market.md#how-much-margin-a-closure-needs) is the lender's decision; 50% is ours, for a test.
