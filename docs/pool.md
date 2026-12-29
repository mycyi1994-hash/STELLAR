# BinPool: liquidity for sMAG7 in price bins

`contracts/pool` is a pool of one token and its dollar, with the liquidity laid out in price bins. It is the second way to trade sMAG7: the vault mints and redeems at the guard's price after a wait and only while the guard has one; the pool trades at once.

> **Testnet only and unaudited.** No admin, no pause, no upgrade.

## Rules

- **Bins.** Bin `i` trades at one price, `base_price x (1 + bin_step)^i`. Inside a bin the two tokens exchange at that price. Bins above the active one hold only the token, bins below it only dollars.
- **Providing.** A provider picks the bins. An empty bin takes the side its place allows. A bin that already has liquidity takes more only in the mix it holds, so adding is never a swap without a fee. What a bin does not take is never moved, and an offer smaller than one share of its bin is left out without failing the others.
- **Trading.** A buy takes the token from the active bin upward, a sell takes dollars from it downward. The fee is charged on what comes in and stays in the bin it was earned in: it belongs to that bin's providers. A trade is all or nothing.
- **The feed beside it.** The pool reads NavFeed, which answers only while the price guard has a price.
  - While it has one, no trade executes more than `band_bps` on the wrong side of it: nobody buys far above it or sells far below it.
  - A trade on the profitable side of it (buying under it, selling over it) pays `capture_bps` of the difference on top of the fee. After a gap the pool's price is stale; most of what an arbitrageur would take stays with the providers, and the rest is what brings the price back.
- **The clock beside the feed.** A feed with no price is the ordinary state of a closed market, and then the pool trades at `closed_fee_bps` with no band. Whether the market is closed is asked of the guard's own MarketClock, directly, in a call whose failure fails the trade. While the clock says the market is open, no price is no trade (`NoPrice`).
- **Storage.** Bins are stored sixteen to an entry, and one provider's shares in every bin are one entry. A trade crosses at most 64 bins, and a position spreads over at most 256.
- **Decimals.** Both tokens have 7, as Stellar's assets and Orbit7's tokens do. The pool takes no others.

## What a review found, and what changed

An independent review of the first build (23 Dec 2026) found one serious defect and three smaller ones. All four are fixed in the build on testnet now, each with a test.

1. **A trader could switch the feed off.** Soroban's call stack has a limit. NavFeed never fails: when it cannot reach its vault it answers "no price". The first build took "no price" for a closed market and traded at the closed fee, with no band and no share of a gap. So a buy wrapped in about a hundred do-nothing contracts, which leaves the pool room to call the feed but not the feed room to call the vault, paid 0.30% where the same buy made directly paid the gap's share. The pool now asks the clock, and no price in an open market is no trade. `a_trade_cannot_be_wrapped_until_the_feed_goes_blind` runs the wrapped buy at eleven depths: it trades against the feed's price or is refused by name, never cheaply.
2. **Other decimals.** With tokens of other decimals the bins' prices could fall out of order and sums could overflow and lock a withdrawal. The pool takes 7 decimals only.
3. **A number that is no price.** A feed's number too large to be a price stopped trading with an overflow. It is no price now, like none at all.
4. **One dear share.** The only provider of a bin could leave one share in it and trade against it until that share was worth dollars; a small deposit into that bin was then less than a share, and failed the provider's whole call. That offer is now left out and the rest goes through.

Elsewhere in Orbit7 no price is the stricter answer: the vault fills no order and Blend lends nothing. The pool was the one place where it was the cheaper one.

## What it does not do

- It does not protect a provider from the price moving: a provider sells the token as it rises and buys it as it falls, like any pool. The share of a gap it keeps is 80%, not all of it.
- While the market is open and the guard refuses the prices (its sources disagree, or one is stale), the pool does not trade. Providers can still add and remove.
- While the market is closed the pool trades with nothing to measure against, at 0.30%: whoever provides then is quoting a price alone.
- A trade is all or nothing: more than the bins within reach can fill is refused, not filled in part.
- The feed's price for sMAG7 is the vault's price less its exit fee, so the band and the capture are measured from a point 0.30% under the vault's price.

## In the app

- **Trade.** The ticket asks the vault and the pool for the same order. When the pool can fill it, the ticket offers the choice (Now, or At the next price) and starts on the pool whenever the vault cannot fill now or the pool gives at least as much (`web/src/route.ts`). A swap is refused if it would give half a percent less than quoted.
- **A pool for every token.** Each basket and each single stock beside sMAG7 has a pool of its own: the same binary on that token, against that token's own NavFeed ([deployments/pools-testnet.json](../deployments/pools-testnet.json), `node tools/pools.mjs`). Bin 0 is the price the token started at. Their first liquidity is ours, and the file lists the accounts it came from. A basket of one's own has no token, so it has no pool.
- **Earn.** Earn lists every pool, the largest first. A pool's page has the token's price over time, with the range one has chosen as a band across it, and under it the grid a deposit is stacked on, as wide as the page: a column of ten blocks for every bin, dollars under the price and sMAG7 over it, with what the pool holds there already as the darker of the empty blocks. Press a block to fill its column to it, drag to draw across the columns, or start from a shape (spot, curve, bid-ask) and a reach (1, 2 or 3% each side). A column's height is its bin's part of what goes to its side (`web/src/bins.ts`, `web/src/BlockGrid.tsx`). Taking out shows one's own liquidity on the same grid. Pointing at a column says its bin's price, what is in it, and what is or would be one's own. Over the grid are the pool's figures: what is in it, the last day's volume and fees (from the pool's own `swapped` events), those fees against what is in it, and the fee now; under it, the last swaps, each lighting the block it traded in when pointed at.
- **Portfolio.** Liquidity in the bins is a layer of the account's glass, and swaps and liquidity moves are lines of its activity.

## On testnet

| | |
| --- | --- |
| Pool | [`CDWT6YRS7DY7EADV3FWKNQIB4SVQRHJ35EOGHCLIEOK7M7WFE6V7TLOQ`](https://stellar.expert/explorer/testnet/contract/CDWT6YRS7DY7EADV3FWKNQIB4SVQRHJ35EOGHCLIEOK7M7WFE6V7TLOQ) |
| Token | sMAG7, the vault `CDPFONBO3VEU2LQ3HSPH66JV7HNMBFVSQWA7VULEJJL3PDFFQKJFGZBD` |
| Dollar | Circle's testnet USDC `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` |
| Feed | NavFeed `CAFHTZHRDVD5V77VYL65H4YUBOXMS7XLAZRPYFWO6RQWZIHJCSNK4WLD` |
| Clock | MarketClock `CDAQG5BOPRYSFGCHVZUGUQHRWN54YRTZHDNF26GTQGGSP5I527OTCPR6`, the guard's own |
| Bin step | 0.10% · bin 0 is $100.00 |
| Fee | 0.10% with a feed price, 0.30% while the market is closed |
| Band | 2% · capture 80% |
| Built from | [`efcdbbf`](https://github.com/mycyi1994-hash/STELLAR/commit/efcdbbfb50db8fdd949e8e70cdb859a534bf1edd); `npm run verify` compares the pool with that build |

Deployed 2026-12-23 16:14 UTC in bin -5, at the feed's $99.60.

**The liquidity in it is ours.** `node tools/pool.mjs --seed` made these accounts, bought their USDC on the testnet DEX and their sMAG7 from the vault, and laid both out over twenty bins each side of the price:

| Account | sMAG7 | USDC | Provided |
| --- | --- | --- | --- |
| [`GAAW…D4MC`](https://stellar.expert/explorer/testnet/account/GAAWSYFXVEQUHC7MISCQTEDAOJQ7V2GPZP7IBSI7MIDH6TTYUYZ3D4MC) | 4.4910 | $495.00 | [84507901…](https://stellar.expert/explorer/testnet/tx/8450790194089e7dd3ee75b13b4ea312c96e03328257410c5a0f1641442c413a) |
| [`GAXZ…ZSLL`](https://stellar.expert/explorer/testnet/account/GAXZCZE7XOMHDZX6K5YL6UE4XAZNHTP3HO4CF6TFEJYDQCCB2RFQZSLL) | 4.4910 | $495.00 | [b31f1abc…](https://stellar.expert/explorer/testnet/tx/b31f1abc26b716287633a4028ae864b9b86bce5a84c1d7d3df49c32fc52c8ac6) |
| [`GAHC…A4OD`](https://stellar.expert/explorer/testnet/account/GAHCL6WX3ROU2XPJGF4ATL3BIOOBDOU2EL2RS6WPGUVUW66JYSQ2A4OD) | 4.4910 | $495.00 | [b7fad4d5…](https://stellar.expert/explorer/testnet/tx/b7fad4d5bd8414f4320ac75d3b294bd2cc2736f266e1dc69b26f9cadd8b075b7) |

One trade each way, by `node tools/pool.mjs --trade` (a new account, also ours): $50.00 bought 0.5015 sMAG7 ([af186793…](https://stellar.expert/explorer/testnet/tx/af186793a4d82ef944e3be8ae46421422ff05af33004dc8d77105b0f0adf053d)), and selling them back returned $49.90 ([e6810b74…](https://stellar.expert/explorer/testnet/tx/e6810b74b633de99a01be5494d352e959604e64261885e21cce211dd089924e8)). The difference stayed in the bins as fees.

The first build, [`CCM5LC5UVFAAK34RIIOBNLKCUVAW4WGOD42WXOXQIFAIST3LFC73ZV2K`](https://stellar.expert/explorer/testnet/contract/CCM5LC5UVFAAK34RIIOBNLKCUVAW4WGOD42WXOXQIFAIST3LFC73ZV2K), is still on chain and is no longer used. Its three seeding accounts took their liquidity out ([791669ca…](https://stellar.expert/explorer/testnet/tx/791669cace30abb060ae8924173f32406e83d88a961ce77539b1bdcc9ab935b6), [6c7787c8…](https://stellar.expert/explorer/testnet/tx/6c7787c8b685a943c06584875f94b8a628d644a7053481e65732c3fb8ad19689), [752a4b3b…](https://stellar.expert/explorer/testnet/tx/752a4b3b4f5eb3089a9ed883ec942f2fbe8fa9b7788fc3d01763d3b05c4555a0)).

## Commands

```bash
cargo test -p orbit7-pool      # the rules above, the review's four, and a random run that checks the books after every step
node tools/pool.mjs            # the pool now: price, feed, bins
node tools/pool.mjs --trade    # a new testnet account trades both ways
```
