# Evidence

Every link is a Stellar testnet transaction. All of it was run by our own scripts, from accounts made for the run; none of it is a user. On an explorer a refusal looks like an ordinary call: `npm run refusal -- <hash>` prints its reason.

## Real incidents, with loans open

`npm run moments -- --loan`, 2026-12-22 05:49 UTC. The prices are Chainlink's own signed reports of those minutes and Binance's candles. The [example lender](../examples/lender/src/lib.rs) lends test dollars against ten test shares at 78% of their value, and lets anyone liquidate above 80%.

| Step | Result | |
| --- | --- | --- |
| 2026-10-20 23:55 UTC: Chainlink signed $379.10 for TSLA | Priced at $379.10 | [link](https://stellar.expert/explorer/testnet/tx/d610e2d8a4a83ab3b89b6fc251bea2d1054fc0199607b689ab41768af055fef3) |
| Borrow $2956.98 against 10 shares worth $3791.00 | Lent | [link](https://stellar.expert/explorer/testnet/tx/631cd8fe7db645999a5271adcb10175912aa0a64dc10914e8eb65f989468ad44) |
| 2026-10-21 00:05 UTC: Chainlink signed $367.63 for TSLA | Refused, #9: The price sources disagree, so orders wait. | [link](https://stellar.expert/explorer/testnet/tx/ca24e17e87ea106f31b79f6976edb3029875d36d9e2f735c08d51d93bade9c44) |
| A liquidator tries to take the shares | Refused, #9: The price sources disagree, so orders wait. | — |
| 2026-10-21 00:45 UTC: Chainlink signed $381.90 for TSLA | Priced at $381.90 | [link](https://stellar.expert/explorer/testnet/tx/7cb730c4460fa1491e667952e8134f91ec401cddfd238d188041fbd9e794b197) |
| A liquidator tries to take the shares | Refused, #103: the loan is covered | — |
| 2026-10-29 18:30 UTC: Chainlink signed $244.58 for AMZN | Priced at $244.58 | [link](https://stellar.expert/explorer/testnet/tx/feb26e589ab314b90f806b9975d66086820d77ddc3ed33935dbff6e89e3a9aa5) |
| Borrow $1907.70 against 10 shares worth $2445.77 | Lent | [link](https://stellar.expert/explorer/testnet/tx/46ae5cb8c1e59bf4ec9a0d0ae28a29a0b37d1f4037fef471ace2cd906193029c) |
| 2026-10-29 20:20 UTC: Chainlink signed $228.26 for AMZN | Priced at $228.26 | [link](https://stellar.expert/explorer/testnet/tx/d0f93c1fd985b771ed7a47eb2a821f90217a8c6e8d290b7d193cd595807dccbc) |
| A liquidator tries to take the shares | Liquidated | [link](https://stellar.expert/explorer/testnet/tx/5c14ac79f5dffb44373cd073faa2c1054785c0416f3c8eb4958725b410ceca69) |

On 20 October at 20:05 New York the signed price said Tesla had lost 3%. Binance and, 40 minutes later, Chainlink itself said it had not. Without the second source the loan would have been over its limit. On 29 October Amazon really fell after its results, and there the guard did not stand in the way.

`npm run moments` judges all nine recorded moments ([`replays/moments.json`](../replays/moments.json)) without a key or a transaction. The app's first page plays them.

## A change of nodes

`npm run rotation -- --show`, 2026-12-22 05:49 UTC. On 18 June 2026 Chainlink replaced one of the ten nodes of its Arbitrum stock feeds. We deployed a [feed contract](https://stellar.expert/explorer/testnet/contract/CDXEFPDCCGT2VX4WPBD5ZMLJ26A7GIH7M2YMDDJ62NLPMXIN6IFMGDZQ) with the lists of the day before, and gave it the new configuration and the first report under it for each stock. It took the new nodes from the old ones' signatures. Nobody's key was involved:

| Stock | Signed by old nodes | Took over | |
| --- | --- | --- | --- |
| AAPL | 4 of 4 needed | yes | [link](https://stellar.expert/explorer/testnet/tx/5c6520bf1ae9cfdbb31cc93cb729a0cb11aed13fc3c2535e39edb848bddbaf56) |
| MSFT | 4 of 4 needed | yes | [link](https://stellar.expert/explorer/testnet/tx/d5393b4f3321e7924670dff36561546a7a6fe92b7a3eb7972b58c33d8f322da9) |
| NVDA | 4 of 4 needed | yes | [link](https://stellar.expert/explorer/testnet/tx/9903dc3b0cec7987b9a99a8e041c77f2e05b6766dabce8206f1f2e3af9b7cc50) |
| AMZN | 4 of 4 needed | yes | [link](https://stellar.expert/explorer/testnet/tx/d46a320084c6699f4518b0e78af73b49856996577351cb52cfb2963d70eeca6b) |
| META | 4 of 4 needed | yes | [link](https://stellar.expert/explorer/testnet/tx/1bf9016dd9ab8836fb349599f001b891c05861e87cf31238051ac74e3d66678b) |
| TSLA | 4 of 4 needed | yes | [link](https://stellar.expert/explorer/testnet/tx/8f50447f9e46e88d7052aded5663de326de25772bd4d133ec2670209b5d6390c) |
| GOOGL | 4 of 4 needed | yes | [link](https://stellar.expert/explorer/testnet/tx/c006c744e96fd3e16e0aa26b4fd30feb0d8d9d60f4140b1c951924bab4dd742d) |

## Broken on purpose

`npm run scenarios`, 2026-12-22 06:03 UTC, on a private copy of the guard and the vault (the same code as the live ones) whose sources, clock and dollar oracle the script controls. The prices here are invented.

| What was broken | What happened | |
| --- | --- | --- |
| The three sources agree | Fills | [link](https://stellar.expert/explorer/testnet/tx/e6cca044c7b75b2355af102affe0f09a9b91174f2abfd81fd6b2163c6889eb6f) |
| Regular hours: one signed feed is 1.5% off, the other two agree | Fills | [link](https://stellar.expert/explorer/testnet/tx/5da89c8cfac9bb09d1f60feefd19cb3b05fb6f2086a4ed108202e79006d24d6c) |
| … the price used | The other signed feed's | — |
| Evening: the second signed feed does not trade, the first is 10% off | Waits, #9: The price sources disagree, so orders wait. | [link](https://stellar.expert/explorer/testnet/tx/b9c78df86ff75eee3ee622b3cccf6a992ca0f79aa923415b8233b947291781b0) |
| … any app that asks the guard | Refused, #9: The price sources disagree, so orders wait. | — |
| Regular hours: all three say something else | Waits, #9: The price sources disagree, so orders wait. | [link](https://stellar.expert/explorer/testnet/tx/04ea8e4442f64d5f47a58f93e649acb4ebab35c1a3446ef1696dfb4301ec586f) |
| One stock is halted: both signed prices stand still, Binance is 20% lower | Waits, #9: The price sources disagree, so orders wait. | [link](https://stellar.expert/explorer/testnet/tx/a118c9e2d7d910660d5eb603fa5f3a10f89a1b2a365d9ca93a7a1038e19b3fd2) |
| Evening after a 10-for-1 split that the first signed feed does not follow | Waits, #9: The price sources disagree, so orders wait. | [link](https://stellar.expert/explorer/testnet/tx/fd18ccbaa06110c635193373f7412fbf083ae6890660dcfaad541173ac2bb07d) |
| The morning of that split: the first has not moved yet, the other two agree on a tenth | Waits, #9: The price sources disagree, so orders wait. | [link](https://stellar.expert/explorer/testnet/tx/d24c8a1b22ad696e3f57e10b45d3122beae49f16a3099ee3c41f386003f0f132) |
| The calendar says open, but no price has moved since 09:30 | Waits, #24: The calendar says the market is open, but no price has moved since it should have opened. | [link](https://stellar.expert/explorer/testnet/tx/2dfbdef0c21f71394b5902281e257c154f5cff2b35c6a680eae8b1c8fe12d9e1) |
| The evening of such a day | Waits, #24: The calendar says the market is open, but no price has moved since it should have opened. | [link](https://stellar.expert/explorer/testnet/tx/4a71d2e3e8a396da9591c3802eb57bd1909b0326a14f15891f1d906eaac5037f) |
| Weekend | Waits, #4: The US market is closed, so no price may be used. | [link](https://stellar.expert/explorer/testnet/tx/159adf979c5a8fc9ebc22b4d7e066b20f31521b0d1cf81ef83c825a5bce71529) |
| USDC trades at $0.96 | Waits, #19: USDC is more than 2% off $1 on Reflector, so every price is refused. | [link](https://stellar.expert/explorer/testnet/tx/02c0c48336b1c4a8ec1503055d457318cacf378fcc8ff7229c82a4201e8730bd) |
| Nobody confirmed a price for 60 seconds | Waits, #5: A price is too old, or nobody has confirmed it in the last five minutes. | [link](https://stellar.expert/explorer/testnet/tx/dbe9be59f8fac3de67fc589fde24aa5363f808ac62b908cdbc8a206300f24a23) |
| All is well again | Fills | [link](https://stellar.expert/explorer/testnet/tx/ec5057f0544c69d56d2a70a5da09950e35419e355b146bc61dde5e5b903d380e) |
| A buy that would take holders' claims past 80% of the pool | Refunded, #10: The pool cannot take that much: holders' claims would pass 80% of LP equity. | [link](https://stellar.expert/explorer/testnet/tx/33326bb94b35c529f1cb9fc8d42309f5f9bd2b22520e0cc1153a8482d6c4e42f) |
| A $250 order where the limit is $200 | Refused, #8: The order is over the vault's per-order limit. | — |
| A 50-cent order | Refused, #21: Order below the $1 minimum. | — |

## Lending on Blend

One account of ours borrowed test USDC against sMAG7 ([link](https://stellar.expert/explorer/testnet/tx/9626cbe71a642071c968f02a4ad56e963041e4d331f51652549937f82ca17787)) and against a test AAPL token ([link](https://stellar.expert/explorer/testnet/tx/2721373ef95ccb7cd8589bd1371458ad77464fc0915df35b14fbe414b9beeb5c)), the first with Chainlink's newest signed report in the same transaction. See [blend.md](blend.md).

## The live contracts

`npm run build:deployed && npm run verify` needs no key. It rebuilds every contract from commit `a4b9a85` and compares the hashes, compares each feed's node list and every stored price with Chainlink's own contracts on Base and Arbitrum, and Binance's with its candles. It does not check the signatures again: the contract stores nothing without them. The app does the price part in your browser: [Guard → Compare with Chainlink](https://mycyi1994-hash.github.io/STELLAR/#guard/proof).

CI runs `verify` on every push, and `scenarios`, `moments` and the app's test with real orders on weekdays. These contracts are from 22 December; look at the dates of the scheduled runs, and at the two that failed on 18 and 21 December, on the contracts before them ([runs](https://github.com/mycyi1994-hash/STELLAR/actions/workflows/ci.yml)).

## Earlier versions

Until 22 December the prices were posted by three keys of ours and compared two of three; nothing was signed. Those contracts still exist but get no prices. Studio, a set of side tools built during the window (a vault factory, an LP hedge, a basket issuer), is no longer part of the project; its code is at commit [`592bed5`](https://github.com/mycyi1994-hash/STELLAR/tree/592bed5).
