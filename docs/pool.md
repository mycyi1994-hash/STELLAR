# BinPool: liquidity for sMAG7 in price bins

`contracts/pool` is a pool of one token and its dollar, with the liquidity laid out in price bins. It is the second way to trade sMAG7: the vault mints and redeems at the guard's price after a wait and only while the guard has one; the pool trades at once, at every hour.

> **Testnet only and unaudited.** No admin, no pause, no upgrade.

## Rules

- **Bins.** Bin `i` trades at one price, `base_price x (1 + bin_step)^i`. Inside a bin the two tokens exchange at that price. Bins above the active one hold only the token, bins below it only dollars.
- **Providing.** A provider picks the bins. An empty bin takes the side its place allows. A bin that already has liquidity takes more only in the mix it holds, so adding is never a swap without a fee. What a bin does not take is never moved.
- **Trading.** A buy takes the token from the active bin upward, a sell takes dollars from it downward. The fee is charged on what comes in and stays in the bin it was earned in: it belongs to that bin's providers.
- **The feed beside it.** The pool reads NavFeed, which answers only while the price guard has a price.
  - While it has one, no trade executes more than `band_bps` on the wrong side of it: nobody buys far above it or sells far below it.
  - A trade on the profitable side of it (buying under it, selling over it) pays `capture_bps` of the difference on top of the fee. After a gap the pool's price is stale; most of what an arbitrageur would take stays with the providers, and the rest is what brings the price back.
  - While it has none (the market is closed, or the sources disagree) the pool still trades, at `closed_fee_bps`.
- **Storage.** Bins are stored sixteen to an entry, and one provider's shares in every bin are one entry. A trade crosses at most 64 bins, and a position spreads over at most 256.

## In the app

- **Trade.** The ticket asks the vault and the pool for the same order. When the pool can fill it, the ticket offers the choice (Instant, or Index price) and starts on the pool whenever the vault cannot fill now or the pool gives at least as much (`web/src/route.ts`). A swap is refused if it would give half a percent less than quoted.
- **Earn.** The pool's page draws every bin as a block and lays a deposit out over them: evenly over 2% each side, or in Pro by shape (spot, curve, bid-ask) and reach, with single blocks turned on and off by a click or a drag on the chart (`web/src/bins.ts`).
- **Portfolio.** Liquidity in the bins is a row of the account's value, and swaps and liquidity moves are lines of its activity.

## What it does not do

- It does not protect a provider from the price moving: a provider sells the token as it rises and buys it as it falls, like any pool. The share of a gap it keeps is 80%, not all of it.
- A trade is all or nothing: more than the bins within reach can fill is refused, not filled in part.
- The feed's price for sMAG7 is the vault's price less its exit fee, so the band and the capture are measured from a point 0.30% under the vault's price.

## On testnet

| | |
| --- | --- |
| Pool | [`CCM5LC5UVFAAK34RIIOBNLKCUVAW4WGOD42WXOXQIFAIST3LFC73ZV2K`](https://stellar.expert/explorer/testnet/contract/CCM5LC5UVFAAK34RIIOBNLKCUVAW4WGOD42WXOXQIFAIST3LFC73ZV2K) |
| Token | sMAG7, the vault `CDPFONBO3VEU2LQ3HSPH66JV7HNMBFVSQWA7VULEJJL3PDFFQKJFGZBD` |
| Dollar | Circle's testnet USDC `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` |
| Feed | NavFeed `CAFHTZHRDVD5V77VYL65H4YUBOXMS7XLAZRPYFWO6RQWZIHJCSNK4WLD` |
| Bin step | 0.10% · bin 0 is $100.00 |
| Fee | 0.10% with a feed price, 0.30% without |
| Band | 2% · capture 80% |
| Wasm | `59e6823170228c968364433fef3a6e4468d600214eec41ad9d72e6296f1b8ae2` (sha256) |

Deployed 2026-12-23 13:36 UTC in bin 0, at the feed's $100.02.

**The liquidity in it is ours.** `node tools/pool.mjs --seed` made these accounts, bought their USDC on the testnet DEX and their sMAG7 from the vault, and laid both out over twenty bins each side of the price:

| Account | sMAG7 | USDC | Provided |
| --- | --- | --- | --- |
| [`GBXJ…7CM2`](https://stellar.expert/explorer/testnet/account/GBXJBAXVTEIHLNCLFFSPKROWV7BXN5WWANXYODUPQIPSAR3X5FGR7CM2) | 4.4721 | $495.00 | [1e90e9d0…](https://stellar.expert/explorer/testnet/tx/1e90e9d00ca95779f7e82caf2718df4a66f57c6ef2cc364ab2b80f20750d9c48) |
| [`GCO7…UAI6`](https://stellar.expert/explorer/testnet/account/GCO7JD6TZ5VEP3PZ56H5OVGMLD3WEJ4UU3NGYQWHKKOH2VDMXXVWUAI6) | 4.4721 | $495.00 | [b71db1d2…](https://stellar.expert/explorer/testnet/tx/b71db1d295d1da5f09aa898040f7eaaf3bee7f47f6f1556afdb828bad6f0761c) |
| [`GDYU…6HES`](https://stellar.expert/explorer/testnet/account/GDYUA4EVT256RFVIOCSMVCJ3BJ2ZWW7LZZVUPJ5JBL5VG2G7T5AI6HES) | 4.4721 | $495.00 | [63d8eba7…](https://stellar.expert/explorer/testnet/tx/63d8eba74468276ea6d2ece99c0169bef091a025ccf755caad6a82c63e01f3d8) |

One trade each way, by `node tools/pool.mjs --trade` (a new account, also ours): $50.00 bought 0.4990 sMAG7 ([ce40aa73…](https://stellar.expert/explorer/testnet/tx/ce40aa73c893430921855bbf0a047c7525a5a476170b6b6e37454d1d9b5a1e7b)), and selling them back returned $49.87 ([a94c8ef5…](https://stellar.expert/explorer/testnet/tx/a94c8ef5e740785cec6c5005a5e091edbdcd18cc32621b6b026f537e459d9da4)). The difference stayed in the bins as fees.

## Commands

```bash
cargo test -p orbit7-pool      # the rules above, and a random run that checks the books after every step
node tools/pool.mjs            # the pool now: price, feed, bins
node tools/pool.mjs --trade    # a new testnet account trades both ways
```
