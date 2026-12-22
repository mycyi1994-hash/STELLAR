# Evidence

Every link is a Stellar testnet transaction. All of it was run by our own scripts, from accounts made for the run; none of it is a user. On an explorer a refusal looks like an ordinary call: `npm run refusal -- <hash>` prints its reason.

## Real incidents, with loans open

`npm run moments -- --loan`, 2026-12-22 04:08 UTC. The prices are Chainlink's own signed reports of those minutes and Binance's candles. The [example lender](../examples/lender/src/lib.rs) lends test dollars against ten test shares at 78% of their value, and lets anyone liquidate above 80%.

| Step | Result | |
| --- | --- | --- |
| 2026-10-20 23:55 UTC: Chainlink signed $379.10 for TSLA | Priced at $379.10 | [link](https://stellar.expert/explorer/testnet/tx/0ee4f8a5e8acd63e9f9f07eaa676d42750ad90053183cfb3c0cdbde6034e2577) |
| Borrow $2956.98 against 10 shares worth $3791.00 | Lent | [link](https://stellar.expert/explorer/testnet/tx/55329308c0ec41386871e5cdcb4377f0899023d4f852ac45fa84f3fc9c0dc448) |
| 2026-10-21 00:05 UTC: Chainlink signed $367.63 for TSLA | Refused, #9: No two price sources agree within 1%, so orders wait. | [link](https://stellar.expert/explorer/testnet/tx/0cf56ec107174734845e4a33a378e070a3d79a3447a5c081cada56939b5bdf48) |
| A liquidator tries to take the shares | Refused, #9: No two price sources agree within 1%, so orders wait. | — |
| 2026-10-21 00:45 UTC: Chainlink signed $381.90 for TSLA | Priced at $381.90 | [link](https://stellar.expert/explorer/testnet/tx/e713775169218c55ff53fa1504e925bd0ddc7a119410ae650367d3212b4c8193) |
| A liquidator tries to take the shares | Refused, #103: the loan is covered | — |
| 2026-10-29 18:30 UTC: Chainlink signed $244.58 for AMZN | Priced at $244.58 | [link](https://stellar.expert/explorer/testnet/tx/f057c053dd04b4620618a6ea8e8ce0744d2492a975d40ac9be44ce163da27db0) |
| Borrow $1907.70 against 10 shares worth $2445.77 | Lent | [link](https://stellar.expert/explorer/testnet/tx/49f2944b4843d9b711df9923f36a35863500bda30384e860eb9533c1723299e4) |
| 2026-10-29 20:20 UTC: Chainlink signed $228.26 for AMZN | Priced at $228.26 | [link](https://stellar.expert/explorer/testnet/tx/a3fd0538d5215d3bd07953af5d5ffcdfc209553f7b034799335d253ae3339b82) |
| A liquidator tries to take the shares | Liquidated | [link](https://stellar.expert/explorer/testnet/tx/a4c958daf8e09a324b4e6e0cb1da25e2003f930657ddc9c437920fa7c85d69d4) |

On 20 October at 20:05 New York the signed price said Tesla had lost 3%. Binance and, 40 minutes later, Chainlink itself said it had not. Without the second source the loan would have been over its limit. On 29 October Amazon really fell after its results, and there the guard did not stand in the way.

`npm run moments` judges all nine recorded moments ([`replays/moments.json`](../replays/moments.json)) without a key or a transaction. The app's first page plays them.

## Broken on purpose

`npm run scenarios`, 2026-12-22 04:12 UTC, on a private copy of the guard and the vault (the same code as the live ones) whose sources, clock and dollar oracle the script controls. The prices here are invented.

| What was broken | What happened | |
| --- | --- | --- |
| The three sources agree | Fills | [link](https://stellar.expert/explorer/testnet/tx/8cdf7b0e5fedc6fa921f98ac84c33885082bc3cb43ee9cec3e48dc3c0a47220e) |
| Regular hours: one signed feed is 10% off, the other two agree | Fills | [link](https://stellar.expert/explorer/testnet/tx/46ad6c802a3c2207ce2bdb3ccdacea1f2a74993f9c4462f4ce26d91c990a9fa3) |
| … the price used | The other signed feed's | — |
| Evening: the second signed feed does not trade, the first is 10% off | Waits, #9: No two price sources agree within 1%, so orders wait. | [link](https://stellar.expert/explorer/testnet/tx/830793d9b0ae420dc9e021d26e634d2d52d41e63dc4668e2543e9cc63d0ad3d8) |
| … any app that asks the guard | Refused, #9: No two price sources agree within 1%, so orders wait. | — |
| Regular hours: all three say something else | Waits, #9: No two price sources agree within 1%, so orders wait. | [link](https://stellar.expert/explorer/testnet/tx/6b969f051a9cbd053545fe157923ed26b52fdab2e2969053180267f0531bf541) |
| The calendar says open, but no price has moved since 09:30 | Waits, #24: The calendar says the market is open, but no price has moved since it should have opened. | [link](https://stellar.expert/explorer/testnet/tx/cf3d0b1d927d9f970c5071b260c678e530f130ce63b8f5e99703ba7383dbfad9) |
| Weekend | Waits, #4: The US market is closed, so no price may be used. | [link](https://stellar.expert/explorer/testnet/tx/bdada49469b55ff9809e9a56dee496da6f1555415d1a8d2903d0257f90eb2914) |
| USDC trades at $0.96 | Waits, #19: USDC is more than 2% off $1 on Reflector, so every price is refused. | [link](https://stellar.expert/explorer/testnet/tx/781d11ff4ba72175328ff4faf2df5ab88c8b05baba69628ed76a96de73e668d7) |
| Nobody confirmed a price for 60 seconds | Waits, #5: A price is too old, or nobody has confirmed it in the last five minutes. | [link](https://stellar.expert/explorer/testnet/tx/56f088c46feccb8eb0c97c395b6bba2b387215876ee1e6f3a09a4dede041a3ea) |
| All is well again | Fills | [link](https://stellar.expert/explorer/testnet/tx/636eacfa8ba59ee5d70088afb40ef5d72943493663c9d8ed56f2cbf6db3015bd) |
| A buy that would take holders' claims past 80% of the pool | Refunded, #10: The pool cannot take that much: holders' claims would pass 80% of LP equity. | [link](https://stellar.expert/explorer/testnet/tx/6b921f1dc5452ea3737fc50dfe1025e01baa8d4e90c70a6737f8c2509378d1be) |
| A $250 order where the limit is $200 | Refused, #8: The order is over the vault's per-order limit. | — |
| A 50-cent order | Refused, #21: Order below the $1 minimum. | — |

## Lending on Blend

One account of ours borrowed test USDC against sMAG7 ([link](https://stellar.expert/explorer/testnet/tx/b41482807b1d6da94667afd89e5cf6155d2a4f1bcd2d1e7595d84ec3d53b10ab)) and against a test AAPL token ([link](https://stellar.expert/explorer/testnet/tx/ef594437700087d23f5dbd8595bd42b6b4d268169b5fc14adef6a3db387d0a7a)). See [blend.md](blend.md).

## The live contracts

`npm run build:deployed && npm run verify` needs no key. It rebuilds every contract from commit `813c3c0` and compares the hashes, recovers the signers of every stored price again from Base's and Arbitrum's own data, and compares Binance's with its candles. The app does the price part in your browser: [Guard → Compare with Chainlink](https://mycyi1994-hash.github.io/STELLAR/#guard/proof).

CI runs `verify`, `scenarios`, `moments` and the app's test with real orders on weekdays ([runs](https://github.com/mycyi1994-hash/STELLAR/actions/workflows/ci.yml)).

## Earlier versions

Until 22 December the prices were posted by three keys of ours and compared two of three; nothing was signed. Those contracts still exist but get no prices. Studio, a set of side tools built during the window (a vault factory, an LP hedge, a basket issuer), is no longer part of the project; its code is at commit [`592bed5`](https://github.com/mycyi1994-hash/STELLAR/tree/592bed5).
