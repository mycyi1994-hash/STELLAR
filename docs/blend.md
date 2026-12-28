# Borrow against a stock token on Blend

[Blend](https://blend.capital) is Stellar's lending protocol. A Blend pool asks its oracle for each price through SEP-40 and fails the call when there is none. That makes [NavFeed](contracts.md#navfeed) enough to stop lending when a stock price cannot be trusted: Blend needs no change.

While there is no price, nobody can borrow, take collateral out or start a liquidation. Paying back always works. An auction that is already open goes on, and its terms keep improving for the bidder, so a lender should start none shortly before Friday 20:00.

## The pool

Pool [`CCOY…AWL3`](https://stellar.expert/explorer/testnet/contract/CCOYHKY4DHQWIVQD4L3P5R7T3RAGA6WMY7QLWBESEAG4PMUODPXHAWL3), oracle NavFeed [`CAFH…4WLD`](https://stellar.expert/explorer/testnet/contract/CAFHTZHRDVD5V77VYL65H4YUBOXMS7XLAZRPYFWO6RQWZIHJCSNK4WLD). Its NavFeed asks the 24/5 guard, so that the pool can be tried at any hour; at night that guard's second source is our copy of Binance's price. [Another pool](#at-the-strict-guards-price) asks the strict guard, [`CCDR…XK5L`](https://stellar.expert/explorer/testnet/contract/CCDR6JUO2R3GJDEVOVO2Z3JBM5WMCMPBCZGU7YTCR43C2TWPTHPUXK5L), and lends in regular hours only, as a pool with real money would. `npm run blend` built this one with Blend's own testnet contracts:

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

## At the strict guard's price

Pool [`CARZ…4HUS`](https://stellar.expert/explorer/testnet/contract/CARZ5Q2XUI42HEJ62VBQ6PZDZWIJPUJLAC64SZSZXDK4VP64OMTZ4HUS) lends Blend's testnet USDC against the test AAPL token, counted at 50%. Its NavFeed [`CA2N…HYFT`](https://stellar.expert/explorer/testnet/contract/CA2NVSF7XYVKF7UN7QG5YNUCW5L25OPITRZWN7MQNTUDNFI27QWVHYFT) asks the strict guard: two of Chainlink's signed prices have to agree, and nothing unsigned can let a price through. So it lends, and lets collateral out, in regular New York hours only. Paying back and adding collateral work at any hour. `npm run blend -- --strict --demo`, 2026-12-22 14:32 UTC, one account of ours, at $344.01 for AAPL (Chainlink's 24/5 feed, and Chainlink's regular-hours feed agreed):

| Step | |
| --- | --- |
| Receive 2 AAPLtest from the test issuer | [link](https://stellar.expert/explorer/testnet/tx/6c8c863e6d3f4a963d9b2204985d177822d695abb00667122cbabbb80e50a034) |
| Post 2 AAPLtest ($688.01) and borrow 275.2 USDC, with Chainlink's newest signed price of MSFT in the same transaction | [link](https://stellar.expert/explorer/testnet/tx/fa9bd0d06a3344d1302043f85895c59b1a413a0d35ca3a653a39af8226963905) |
| Ask for another 20%: Blend refuses (`1205`, health factor) | — |
| Repay 137.6 USDC | [link](https://stellar.expert/explorer/testnet/tx/e17ff609085937e6ddaa0d560ab141aa923cdc38af5881c479a4945e7fca82c3) |

**Run it yourself.** [Build → Try the loan](https://mycyi1994-hash.github.io/STELLAR/#build/loan) does the same from your browser. An account made for the run buys 2 test AAPL from the test issuer's standing offer on the Stellar DEX (100 test XLM each, [the offer](https://stellar.expert/explorer/testnet/tx/2ab11a1284739fe0c3cef0723e6f8a495c30dcb2c00323992c4992db12d2db7e), `npm run blend -- --offer`), posts them and asks for 100 test USDC, with Chainlink's newest reports in the same transaction. With a price Blend lends, and the account pays the 100 back in its next transaction; the test AAPL stays posted, because the key is not kept. Outside regular hours the strict guard has no price, the simulation fails, nothing is sent for the loan, and the page shows the guard's reason. The account then asks the next pool whose guard may have one: the 24/5 pool, and at the weekend the XLM pool, where it posts 4,000 test XLM instead. The first run from the app in regular hours was at 23 Dec 2026, 14:31 UTC: [lent](https://stellar.expert/explorer/testnet/tx/d547f188a72ebd6d1d0f10ee92873282a7a57b26672d361ebd307541c5293b06), [paid back](https://stellar.expert/explorer/testnet/tx/beadaad6d28455d69a00e3ce651d2f9cf39ff96485ad2b45a961fc476fca08fa). CI presses that button on every push to `main` and in its weekday run, checks the account's position in the pool afterwards and prints which way it went (`e2e-live`, notice "Build's loan on the strict pool"). The weekday run is asked for at 15:17 UTC, inside regular hours; GitHub has started it four to seven hours late, at or after the close. Anyone can buy test AAPL from that offer and borrow this pool's test USDC, and the sMAG7 pool's, where the same token is collateral, all of it in one loan if they like: both are ours and worth nothing, and `npm run verify` fails when a loan of 100 no longer fits.

The sMAG7 pool keeps NavFeed 1.0.0. Version 2.0.0 differs from it only in the `unit` a stock token is listed with, and the test AAPL token is a `Token` in both, so the two versions give the same prices for everything those pools list. A Blend pool's oracle is fixed when the pool is made, so neither reads 3.0.0. The two pools made since do: the XLM pool and the share pool, below ([NavFeed](contracts.md#navfeed)).

This NavFeed is the one that lists what each token counts in ([NavFeed](contracts.md#navfeed)).

## Against XLM

Another pool, [`CB5O…MBQ5`](https://stellar.expert/explorer/testnet/contract/CB5OXAJUORAYFNHVH5T6HLJSSX4TMUV4CH2SHRTKNMWSJR6Y6T26MBQ5), lends Blend's testnet USDC against XLM, counted at 75%. Its NavFeed [`CCHH…UG7K`](https://stellar.expert/explorer/testnet/contract/CCHHBHTEWMVKJHYC2I7WSXWVMWYZEI5RV34K2PDEMWPLNKZ2U7CPUG7K) asks [the guard over Stellar's own oracles](contracts.md#the-guard-over-stellars-own-oracles): Chainlink's price or RedStone's, if another of the three agrees. No key of ours posts anything for it. `npm run blend -- --open --demo`, 2026-12-23 01:42 UTC, one account of ours, at $0.1136 (RedStone's price, Reflector agreed):

| Step | |
| --- | --- |
| Post 2,000 XLM ($227.18) and borrow 136.31 USDC | [link](https://stellar.expert/explorer/testnet/tx/81bf0a7bf50dabb4315b28be46527e8c4a2ce4b142c58d247f9e04c68c5c5c37) |
| Ask for another 20%: Blend refuses (`1205`, health factor) | — |
| Repay 68.15 USDC | [link](https://stellar.expert/explorer/testnet/tx/32d94b247706210159d504ddbc2c6b7f48f5982f23513d406ac4a92f57a0dbb6) |

This pool is of 23 Dec 2026. It replaced pool [`CALT…TCH4`](https://stellar.expert/explorer/testnet/contract/CALTW7EQL2C273S5LBNXAP2MLZIEAIOFGSKBQ34UHXR37SQGY2NATCH4), whose guard let each oracle's price be 26 hours old; this guard gives RedStone 7 hours and Reflector 1 ([why](contracts.md#the-guard-over-stellars-own-oracles)). A Blend pool cannot change its oracle, so a new guard took a new pool. The replaced pool is frozen since 2026-12-23 02:58 UTC ([transaction](https://stellar.expert/explorer/testnet/tx/8f5fe859d0a3e9a435fb7632f4d4b2e9a66310786375c87774ed96d2cb5f848a)): it takes repayments and withdrawals and lends nothing.

## A token that counts in shares

Pool [`CBFK…QNQV`](https://stellar.expert/explorer/testnet/contract/CBFKDYQEZFPBJGSKZAWWRR33E6NWE362DHVJWCALFRSMGLALWRZOQNQV) lends against `AAPLshare`, a test token that counts in today's shares: a contract of its own, [`CAS6…L4PZ`](https://stellar.expert/explorer/testnet/contract/CAS6BI3E77V6YTOZAETG6MPA3GZNLRKNMLT24GFGKL7NKCXMRBNWL4PZ), reports the shares behind one token, as a SEP-56 vault does, and that number jumps at a stock split. Its NavFeed [`CC3Z…KR3C`](https://stellar.expert/explorer/testnet/contract/CC3ZMWEZU3MZXKATWMC3K42L2MUK53CRI5TUMYAJHEF3WHVDHD5RKR3C), version 3.0.0, lists the token as a `Share` and believes a number from 0.9 to 1.2. It asks the 24/5 guard, so the run could be recorded at any hour of the week.

No such token is on testnet and a split cannot be ordered, so the reporting contract is a stand-in whose admin sets the number ([`testing/ratio`](../testing/ratio/src/lib.rs), 106 lines, in the Registry as `unverified/orbit7-test-ratio`).

**The same dollar, asked three times.** One account of ours posts 2 AAPLshare and owes 274.97 USDC. It asks for 1 USDC more in three ledgers in a row, by simulation, with nothing sent to the pool in between. The stock's price, the collateral and the debt are the same all three times. Only the number of shares the token's contract reports changes:

| Ledger | Shares a token | AAPL, by the guard | AAPLshare, by NavFeed | 1 USDC more |
| --- | --- | --- | --- | --- |
| 6489874 | 1.02 | $343.71 | $350.59 | Lent |
| 6489875 | 10.2, a ten for one split that only the token has counted | $343.71 | no price | Refused |
| 6489876 | 1.02 | $343.71 | $350.59 | Lent |

Both numbers in the second line are right, each on its own. Multiplied they make $3,505.89 a token, and the two tokens would have backed ten times the loan they can carry. A check of the price alone cannot see that.

The whole run: `npm run blend -- --share --demo`, 2026-12-28 15:51 UTC, account [`GDNH…QUUL`](https://stellar.expert/explorer/testnet/account/GDNHOBLPQMAFKPBAVPK6MTZZ4ZLUUAJRPYWP5QUVX7LXKHW6NRRQUUUL), recorded in [`blend-testnet.json`](../deployments/blend-testnet.json) under `share.demo`:

| Step | |
| --- | --- |
| Receive 2 AAPLshare from the test issuer | [link](https://stellar.expert/explorer/testnet/tx/721380cfea0d351898f1423644a8ca53b1dec59879f3da0ed95e16e4f9008be2) |
| Post 2 AAPLshare ($687.43) and borrow 274.97 USDC, at one share a token | [link](https://stellar.expert/explorer/testnet/tx/b00b00872d0e0bd087400d638331fdc9c41e920c123a98c78171fe4851ca3bef) |
| The token's contract reports 1.02 shares a token (a dividend paid in shares) | [link](https://stellar.expert/explorer/testnet/tx/e1b701fb9538653dc0aad2d9a280b8c51ab2510f1e923185d6022c64f2bf76ce) |
| … ask for 1 USDC more: Blend would lend it | — |
| The token's contract counts a ten for one split: 10.2 shares a token. The guard has not counted it | [link](https://stellar.expert/explorer/testnet/tx/2481f73f38dadc93ddd4feba72e71b458f2c997b0d4f62fd5b7853a31785db8b) |
| … ask for 1 USDC more: refused. Blend's pool stops where it needs the price (`Error(WasmVm, InvalidAction)`) | — |
| The token's contract reports 1.02 shares a token again | [link](https://stellar.expert/explorer/testnet/tx/0eac0f64cfebf37fdc06f4a8e56834c617e0bb8300bcc6d3aa60b06f8b4454ac) |
| … ask for 1 USDC more: Blend would lend it | — |
| 10.2 shares a token once more | [link](https://stellar.expert/explorer/testnet/tx/0e2572dcdf2cb43fa87a011d8952250beba1df78e8ef6d9b3dda4e50b2e3622f) |
| Repay 137.49 USDC while the token has no price | [link](https://stellar.expert/explorer/testnet/tx/76de6d45da2b51e5898bfc6f6ac199bbd396c962a9ce4b2fdd1349e9318b0730) |
| 1.02 shares a token | [link](https://stellar.expert/explorer/testnet/tx/2c6f6c14c5a148484079c44aad3e8b553a06725fcf59bef0a04d652f363b244f) |
| Borrow 34.37 USDC more, now that there is a price | [link](https://stellar.expert/explorer/testnet/tx/bc6f4c7240fb0f730f72be4b25ea897b798e7dabb97e1fadaf11923c9f11bf4b) |

It is the third run. The accounts of the two of 23 December still have their loans there.

So the token's contract had counted a ten for one split and the guard had not, and for that time there was no price: not ten times the right one. The other order, and the moment both have counted, need the guard's own ratio to change, which takes a week's notice by design; announced that day it could not be applied before this was handed in. Those two are in the tests, on the same NavFeed: [`testing/ratio`](../testing/ratio/src/test.rs), [`contracts/navfeed`](../contracts/navfeed/src/test.rs).

## Lending the app's own dollar

The pools above lend Blend's own test USDC, which an account only has once it has borrowed. A sixth pool, **Orbit7 Cash** [`CDAI…W3DD`](https://stellar.expert/explorer/testnet/contract/CDAINWY77LNZ4DKXTOM4A6P3Q62DB4ZSPJWCZGGUYILIPQYEOZDCW3DD), lends the dollar the app trades in (Circle's testnet USDC) against sMAG7 and each of the nine other tokens, priced by the same router ([products.md](products.md)).

- **To supply is to lend.** Earn → Lend USDC supplies that dollar to the pool and withdraws it, one asset in and the same asset out with interest. What a supplier earns is what borrowers pay, on the part that is lent out, less the 10% that goes to the pool's backstop. Withdrawals are open while the pool has dollars that are not lent out.
- **A loan is cash.** The app borrows from this pool, against sMAG7 as against a basket's or a stock's token, so what is borrowed arrives as the same dollars the account buys with.
- **One debt a pool.** Everything an account has posted on the pool backs one debt. Every loan card and the Portfolio show that debt once, against the limit all of it allows, at the prices Blend itself reads.
- **The first pool takes no new loans from the app.** An account that still owes on it, or left tokens posted there, sees its card until it has repaid and taken them back.
- **The first $10,000 is ours:** supplied by two accounts made for it, [`GAZF…AKZV`](https://stellar.expert/explorer/testnet/account/GAZFPIVEOPEURCE5KKNAWDSD5G3PVXJ4UBJE2UJSWVL6P37FSQ2VAKZV) and [`GCTM…EBFD`](https://stellar.expert/explorer/testnet/account/GCTM372LEAEBPQZYN7TP6QIE4KYG2EAHS2DB6DA3CXVIHYWSKDC6EBFD) ([`1f16c4b4…`](https://stellar.expert/explorer/testnet/tx/1f16c4b424791002ecfc9587ea7bf3544c36de7cd53f9a58276b5c8b1e140df8), [`4f93e0b7…`](https://stellar.expert/explorer/testnet/tx/4f93e0b75517a723ebf171f11d59f01dfdc6915c736e2ce4a00105889cfa5c34)). They are lenders like any other.
- **Reserves:** the ten tokens count at 50% of their value as collateral and cannot be borrowed; the dollar is the one thing lent, at 95%.

`node tools/blend.mjs --cash` deployed it. `npm run verify` checks its oracle, its status and its reserves.

## What you trust

The pools are ours, on Blend's code. Their admin can freeze them, and change their reserves after Blend's one-week wait. The admin cannot touch NavFeed. [How much margin a closure needs](market.md#how-much-margin-a-closure-needs) is the lender's decision; 50% is ours, for a test.
