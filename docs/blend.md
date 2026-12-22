# Borrow against a stock token on Blend

[Blend](https://blend.capital) is Stellar's lending protocol. A Blend pool asks its oracle for each price through SEP-40 and fails the call when there is none. That makes [NavFeed](contracts.md#navfeed) enough to stop lending when a stock price cannot be trusted: Blend needs no change.

While there is no price, nobody can borrow, take collateral out or start a liquidation. Paying back always works. An auction that is already open goes on, and its terms keep improving for the bidder, so a lender should start none shortly before Friday 20:00.

## The pool

Pool [`CBUT…MANW`](https://stellar.expert/explorer/testnet/contract/CBUTOK363FA4DMALWIM2JRNM6OOTOGZI4VPBHBH7JLGNMIWWJRGUMANW), oracle NavFeed [`CB5A…KYQZ`](https://stellar.expert/explorer/testnet/contract/CB5ATE2AZLW2BUBDKSPV7ILRGOWIUZI3IZ2QSQX765Q6UPDDJR6EKYQZ). `npm run blend` built it with Blend's own testnet contracts:

| Step | |
| --- | --- |
| BLND and USDC from Blend's faucet, joined into its BLND:USDC pool | [link](https://stellar.expert/explorer/testnet/tx/d802e4a930bdddfe91ddacc87d55a8d7e1777e65830dd7d854866814a92bab62) |
| Pool deployed by Blend's factory | [link](https://stellar.expert/explorer/testnet/tx/6db0d361640bccc9300246e95740c18ff42d8dae018fa06408a6ac65aedb53c8) |
| LP tokens put in Blend's backstop | [link](https://stellar.expert/explorer/testnet/tx/a06fe2c37a406eb8e7cf8a6a9c98c22164e83ce2d3903ed3403acd6cc920d3e0) |
| Switched on | [link](https://stellar.expert/explorer/testnet/tx/d62c06899a537202f5a9f8cc53beb5015d2ef79928bc6ec91dd9c7f4c86dda6d) |
| 20,000 test USDC supplied for borrowers | [link](https://stellar.expert/explorer/testnet/tx/c32c1f06060204280df3ff1516369449e7d991d2474c546806c7c05c00c2ef25) |

- **Collateral:** sMAG7 and a test AAPL token, each counted at 50%. A test AAPL is worth what the guard says AAPL is worth. We issued it ourselves, and nothing backs it.
- **To borrow:** Blend's own testnet USDC, debt counted at 1/0.95. So a loan can reach 47.5% of its collateral.
- **Backstop:** 162% of what Blend requires.

## A borrower who brings the price

On Stellar the feed is only as new as the last post. With [Bundle](contracts.md#bundle) a borrower brings Chainlink's newest signed report in the same transaction as the loan: the report is checked and stored, then Blend asks NavFeed. If the signatures do not fit, there is no loan.

`npm run blend -- --demo`, 2026-12-22 06:09 UTC, one account of ours:

| Step | |
| --- | --- |
| Buy USDC on the DEX | [link](https://stellar.expert/explorer/testnet/tx/cbf501652309683d72745f3706a6d5b6826c3c542be2c2ef978686812b9ee71c) |
| Order $200 of sMAG7 | [link](https://stellar.expert/explorer/testnet/tx/db51a41f32dd97fd5122ec9cf21fb26234e559b98a1a0ab1c33ba6155bde28ba) |
| Fill | [link](https://stellar.expert/explorer/testnet/tx/7766cb5dc05c7118c8f6dea9e2e3dd67a37b5e08c7802e06e5782ffbe30d05d8) |
| Post 1.99 sMAG7 ($198.8) and borrow 79.52 USDC, with Chainlink's newest signed price of TSLA in the same transaction | [link](https://stellar.expert/explorer/testnet/tx/9626cbe71a642071c968f02a4ad56e963041e4d331f51652549937f82ca17787) |
| Ask for another 20%: Blend refuses (`1205`, health factor) | — |
| Repay 39.76 USDC | [link](https://stellar.expert/explorer/testnet/tx/b2ad58662f06d5097daccd719bf58e98acaba17bbee818e3380539dde9d8afd9) |
| Receive 2 AAPLtest from the test issuer | [link](https://stellar.expert/explorer/testnet/tx/3f3c611a0a5dcb0b8271d861945e061a78ba1eec7da8fd69ca6e5919083bc3a9) |
| Post 2 AAPLtest ($688.01 at the guard's AAPL price) and borrow 275.2 USDC | [link](https://stellar.expert/explorer/testnet/tx/2721373ef95ccb7cd8589bd1371458ad77464fc0915df35b14fbe414b9beeb5c) |

In the app, Portfolio and Pool do the same with one tap.

## What you trust

The pool is ours, on Blend's code. Its admin can freeze it, and change its reserves after Blend's one-week wait. The admin cannot touch NavFeed. [How much margin a closure needs](market.md#how-much-margin-a-closure-needs) is the lender's decision; 50% is ours, for a test.
