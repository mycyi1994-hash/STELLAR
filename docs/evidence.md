# Evidence

Every link is a Stellar testnet transaction. All of it was run by our own scripts, from accounts made for the run; none of it is a user. On an explorer a refusal looks like an ordinary call: `npm run refusal -- <hash>` prints its reason.

## Real incidents, with loans open

`npm run moments -- --loan`, 2026-12-22 09:38 UTC. The prices are Chainlink's own signed reports of those minutes and Binance's candles. The example lender lends test dollars against ten test shares at 78% of their value, and lets anyone liquidate above 80%. This run used the lender [as it was that morning](https://github.com/mycyi1994-hash/STELLAR/blob/f7d79f0/examples/lender/src/lib.rs), in which whoever pays a loan back takes all its shares. [Today's](../examples/lender/src/lib.rs) gives them shares worth what they paid and 5% more, and leaves the rest to the borrower; its tests show that, and no run of it is recorded here yet.

| Step | Result | |
| --- | --- | --- |
| 2026-10-20 23:55 UTC: Chainlink signed $379.10 for TSLA | Priced at $379.10 | [link](https://stellar.expert/explorer/testnet/tx/a1fa70755c3f50eaa3a1423cdbc32ad5114230beb7e8fccf9ea7e84e80387705) |
| Borrow $2956.98 against 10 shares worth $3791.00 | Lent | [link](https://stellar.expert/explorer/testnet/tx/184d399869baec2c13f7cebabc915519dfe14a7de2117532e6424e92d49da159) |
| 2026-10-21 00:05 UTC: Chainlink signed $367.63 for TSLA | Refused, #9: The price sources disagree, so orders wait. | [link](https://stellar.expert/explorer/testnet/tx/d92c14edd63059a169e15d0ab9adf11df276bc7bf07b2453cc9fffdea17c085b) |
| A liquidator tries to take the shares | Refused, #9: The price sources disagree, so orders wait. | — |
| 2026-10-21 00:45 UTC: Chainlink signed $381.90 for TSLA | Priced at $381.90 | [link](https://stellar.expert/explorer/testnet/tx/db30da71e79613d80b2c5b5a6ce1059c6c8456b4a08b87556dbaeef859bdad11) |
| A liquidator tries to take the shares | Refused, #103: the loan is covered | — |
| 2026-10-29 18:30 UTC: Chainlink signed $244.58 for AMZN | Priced at $244.58 | [link](https://stellar.expert/explorer/testnet/tx/da6aba1c71a76ecad05275cf0e5f91e30a6e0ed629732441776fcaafb2864e2e) |
| Borrow $1907.70 against 10 shares worth $2445.77 | Lent | [link](https://stellar.expert/explorer/testnet/tx/13eab9705763ddc42175fff1fcf92cff881e070e70bff7b0f7653663f76652f4) |
| 2026-10-29 20:20 UTC: Chainlink signed $228.26 for AMZN | Priced at $228.26 | [link](https://stellar.expert/explorer/testnet/tx/c7465d666a2209a7501082e23f83166a83dff028c827042f06b93d626ea44009) |
| A liquidator tries to take the shares | Liquidated | [link](https://stellar.expert/explorer/testnet/tx/16c68d6dcd5355e53bc7bad3382f672ef05e2997f4b21ec50cf827b203734466) |

On 20 October at 20:05 New York the signed price said Tesla had lost 3%. Binance and, 40 minutes later, Chainlink itself said it had not. Without the second source the loan would have been over its limit. On 29 October Amazon really fell after its results, and there the guard did not stand in the way.

`npm run moments` judges all nine recorded moments ([`replays/moments.json`](../replays/moments.json)) without a key or a transaction. The app's first page plays them.

## A change of nodes

`npm run rotation -- --show`, 2026-12-22 09:38 UTC. On 18 June 2026 Chainlink replaced one of the ten nodes of its Arbitrum stock feeds. We deployed a [feed contract](https://stellar.expert/explorer/testnet/contract/CBKPATDTTQQ4O5VIWGZC5DAWZI3Z2KFE5LDVS26YMXUEU7GBNPKCUNNG) with the lists of the day before, and gave it the new configuration and the first report under it for each stock. It took the new nodes from the old ones' signatures. Nobody's key was involved:

| Stock | Signed by old nodes | Took over | |
| --- | --- | --- | --- |
| AAPL | 4 of 4 needed | yes | [link](https://stellar.expert/explorer/testnet/tx/b1a20fbf7324ca5922a7c009b052fb07b689883b8b39c757effa890f12475bbe) |
| MSFT | 4 of 4 needed | yes | [link](https://stellar.expert/explorer/testnet/tx/fbc91aff033c67553e677cb21ee72a68bfbe8eae2009666c303da375efd2881d) |
| NVDA | 4 of 4 needed | yes | [link](https://stellar.expert/explorer/testnet/tx/08f21906115bb97ad78101bd90547ae91f74e1e56c6ac93d7ccbd44a878e9ab4) |
| AMZN | 4 of 4 needed | yes | [link](https://stellar.expert/explorer/testnet/tx/c4e4c43fc330853a48a904c515ce4efe2ed169640d7cd978f811d4742b26b5fc) |
| META | 4 of 4 needed | yes | [link](https://stellar.expert/explorer/testnet/tx/ad3055d6f8c75113d96204885da2d944abdd47785f229acb94f5cf1446f0528e) |
| TSLA | 4 of 4 needed | yes | [link](https://stellar.expert/explorer/testnet/tx/eb4fb1505a24581341bab17f4c84f7cf818517505be7deb8de1f119439c82953) |
| GOOGL | 4 of 4 needed | yes | [link](https://stellar.expert/explorer/testnet/tx/7288bcd350af5ddc813afb5a3b55b401343ef3bf99b6470d373e14ae1f6e28a3) |

## Broken on purpose

`npm run scenarios`, 2026-12-22 16:10 UTC, on a private copy of the guard and the vault (the same code as the live ones) whose sources, clock and dollar oracle the script controls. The prices here are invented.

| What was broken | What happened | |
| --- | --- | --- |
| The three sources agree | Fills | [link](https://stellar.expert/explorer/testnet/tx/3b4861f16524ef1d4eb7a97b54fce5d2f8a2f1cd59ec08c157ccd1802bc23345) |
| Regular hours: one signed feed is 1.5% off, the other two agree | Fills | [link](https://stellar.expert/explorer/testnet/tx/22ad21e502365eab4dde0e7f3a672a3e64e9f482cbe8fcd35531c295129bf2de) |
| … the price used | The other signed feed's | — |
| Evening: the second signed feed does not trade, the first is 10% off | Waits, #9: The price sources disagree, so orders wait. | [link](https://stellar.expert/explorer/testnet/tx/f217fc1ca041474bb02b25fb014e9716208c162a0f444786dcd77fe30636f232) |
| … any app that asks the guard | Refused, #9: The price sources disagree, so orders wait. | — |
| Regular hours: all three say something else | Waits, #9: The price sources disagree, so orders wait. | [link](https://stellar.expert/explorer/testnet/tx/2374f7d0f11ad8de6a561ed28a77c04c3c59cb5aab23bd9e5c647bb603ba5dfc) |
| One stock is halted: both signed prices stand still, Binance is 20% lower | Waits, #9: The price sources disagree, so orders wait. | [link](https://stellar.expert/explorer/testnet/tx/9fc670aecece0d379c76ad35e2594c668447260e3b6e468bcbdfd5415c58f201) |
| Evening after a 10-for-1 split that the first signed feed does not follow | Waits, #9: The price sources disagree, so orders wait. | [link](https://stellar.expert/explorer/testnet/tx/16e912c44c9e73c7cf83a96a9214e3968f6c7b4ef4fbb2f812df47d681a6b526) |
| The morning of that split: the first has not moved yet, the other two agree on a tenth | Waits, #9: The price sources disagree, so orders wait. | [link](https://stellar.expert/explorer/testnet/tx/d3306aff1521361704665d10f32939713b4e7448b7c94584f1ee882375aa8c38) |
| The calendar says open, but no price has moved since 09:30 | Waits, #24: The calendar says the market is open, but no price has moved since it should have opened. | [link](https://stellar.expert/explorer/testnet/tx/62e7d5034be3d7daa17ab8d0ed70c48bf0708d583a8c1c079f3bbb9cb33e00f1) |
| The evening of such a day | Waits, #24: The calendar says the market is open, but no price has moved since it should have opened. | [link](https://stellar.expert/explorer/testnet/tx/7049ddf5a7fc6dec0f1874170085b5ef98bb999ffd6d349971db749bf4f4569d) |
| Weekend | Waits, #4: The US market is closed, so no price may be used. | [link](https://stellar.expert/explorer/testnet/tx/27d8a1aab84b4665fab43630d33aa07955f235f7b3388abf170492a2808aa231) |
| USDC trades at $0.96 | Waits, #19: USDC is more than 2% off $1 on Reflector, so every price is refused. | [link](https://stellar.expert/explorer/testnet/tx/401365e225798d8ce0e89c6654a03e6cc9c2deaf6789c165dd7f4b6b7ca85b94) |
| Nobody confirmed a price for 60 seconds | Waits, #5: A price is too old, or nobody has confirmed it in the last five minutes. | [link](https://stellar.expert/explorer/testnet/tx/87dbb976efc7677a53f099e99c5aadc0291a67cca8d149bc312289050b68d6c1) |
| All is well again | Fills | [link](https://stellar.expert/explorer/testnet/tx/2b3618b505eb6c856d49afd5092b218909d562e2bc278c79ef33bf59126fd2cb) |
| A buy that would take holders' claims past 80% of the pool | Refunded, #10: The pool cannot take that much: holders' claims would pass 80% of LP equity. | [link](https://stellar.expert/explorer/testnet/tx/25350b1494b9a342869216b3594bc962ae84442d61eec02c51d31cb6255f1648) |
| A $250 order where the limit is $200 | Refused, #8: The order is over the vault's per-order limit. | — |
| A 50-cent order | Refused, #21: Order below the $1 minimum. | — |

## Lending on Blend

One account of ours borrowed test USDC against sMAG7 ([link](https://stellar.expert/explorer/testnet/tx/7332bfa48ef0497b0e3b1c3a885571161026094ec9dcfe6771e599205cb3e7e5)) and against a test AAPL token ([link](https://stellar.expert/explorer/testnet/tx/eba84bda97c3260171f78f0a7644c2400c0de8aebe9ef0c12e6e47adf7851875)). See [blend.md](blend.md).

Another pool lends against the test AAPL token at the strict guard's price, in regular hours only: [the loan](https://stellar.expert/explorer/testnet/tx/fa9bd0d06a3344d1302043f85895c59b1a413a0d35ca3a653a39af8226963905), pool [`CARZ…4HUS`](https://stellar.expert/explorer/testnet/contract/CARZ5Q2XUI42HEJ62VBQ6PZDZWIJPUJLAC64SZSZXDK4VP64OMTZ4HUS).

Another lends against XLM at the price Chainlink, RedStone and Reflector agree on, on Stellar, with no poster of ours: [the loan](https://stellar.expert/explorer/testnet/tx/8cf873a32c1115a7c27f3b8f1405be932634d27727ec6f55d83bfec646254fe1), pool [`CALT…TCH4`](https://stellar.expert/explorer/testnet/contract/CALTW7EQL2C273S5LBNXAP2MLZIEAIOFGSKBQ34UHXR37SQGY2NATCH4).

## The posters, from the chain's own history

`npm run uptime` counts every confirmation our three keys sent to the live contracts, as Horizon lists them. On 2026-12-22 14:32 UTC, since the relayers' first confirmations on these contracts (2026-12-22 09:36): prices were fresh enough for the guard in 100.00% of 296 open minutes; the longest wait for a confirmation of the Coinbase feed was 48 seconds. The app's Guard tab shows the same count, refreshed every hour.

## The live contracts

`npm run build:deployed && npm run verify` needs no key. It rebuilds every contract from the commit it was deployed from (`f7d79f0`; the strict pool's NavFeed from `e8bd980`) and compares the hashes, compares each feed's node list and every stored price with Chainlink's own contracts on Base and Arbitrum, and Binance's with its candles. It also resolves every name in Stellar Registry and compares the code behind it. It does not check the signatures again: the contract stores nothing without them. The app does the price part in your browser: [Guard → Compare with Chainlink](https://mycyi1994-hash.github.io/STELLAR/#guard/proof).

CI runs `verify` on every push, and `scenarios`, `moments` and the app's test with real orders on every push to `main` and on weekdays. These contracts are from 22 December; look at the dates of the runs, and at the two scheduled ones that failed on 18 and 21 December, on the contracts before them ([runs](https://github.com/mycyi1994-hash/STELLAR/actions/workflows/ci.yml)).

## Earlier versions

Until 22 December the prices were posted by three keys of ours and compared two of three; nothing was signed. Those contracts still exist but get no prices. Studio, a set of side tools built during the window (a vault factory, an LP hedge, a basket issuer), is no longer part of the project; its code is at commit [`592bed5`](https://github.com/mycyi1994-hash/STELLAR/tree/592bed5).
