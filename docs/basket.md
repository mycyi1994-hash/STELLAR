# A basket of one's own

sMAG7, sCLOUD3 and sAI4 are ours: a vault each, equal weights. `contracts/basket` (MyBasket) is for the mix an account chooses itself: which of the seven stocks, and what share of every dollar goes to each.

> **Testnet only and unaudited.** The tokens follow prices. They are not shares and are not backed by shares.

## What it is

- **A list, not a vault.** The contract keeps one mix per account: a name and two or more stocks with shares that add up to 100%. There is no token of the mix.
- **A buy is one order on each stock's vault.** `buy(owner, usd)` divides the dollars by the shares and calls each single-stock vault's own `place_buy` for the account. The owner signs once: the one authorization names the buy and the orders inside it. Each order then waits for the guard's next confirmed price and is filled like any order on that vault.
- **All or nothing.** If one vault refuses its order (one is already open there, the part is under its $1 minimum or over its limit, it is paused), the buy fails with that vault's own error and no order is placed anywhere.
- **A sale is the same fraction of each.** `sell(owner, bps)` puts that fraction of every token of the mix the account holds up for sale. A stock it holds none of, and a vault that refuses, are left out and answered as zero; it fails only if nothing could be sold.
- **What the account holds is the stocks' own tokens** (sAAPL, sNVDA, ...). They are the same tokens as bought one by one, so they can be posted on the products' Blend pool like any other.
- **No liquidity to supply.** With no token of the mix there is no pool of it and no price of it that could be wrong.
- **Nothing is held by the contract,** and it has no admin. The vaults a mix may name are fixed at deployment.

`cancel(owner)` takes back the open orders on the mix's vaults where the vault lets go of them, `rename` and `set` change the mix, `clear` forgets it. Errors are numbered from 201, so a vault's error (1 to 90) or its token's (101 to 104) passing through is told apart.

## In the app

- **From a basket to one's own.** "Customize" on the index's page or a basket's opens `#market/MY` with that basket's stocks in equal shares. Moving one stock's share moves the others in proportion, so the shares always add up to 100% (`web/src/mix.ts`).
- **The page of one's own basket** shows how today's mix did over the range, as a change in percent (there is no price of a mix), what is in it and by how much, what the account holds of each stock against its share, and a ticket. The ticket draws the buy as it divides, with the dollars for each stock as the contract places them.
- **While the orders wait** the ticket shows which stocks are still open; it offers to cancel them together.
- **Rename** is the pencil beside the name. The mix can be edited or deleted from the same page.

## On testnet

Built from [`3981c64`](https://github.com/mycyi1994-hash/STELLAR/commit/3981c648c7974a54f191b99cd68be6a94ab55bfc): MyBasket [`CBJS…HLD6`](https://stellar.expert/explorer/testnet/contract/CBJSKXX3L4EN7BJZPDV3LOBP3NQPRGIYLLH3ZWWVZGRAOQKULA75HLD6), over the seven single-stock vaults of [products.md](products.md). `npm run verify` compares it with the binary that commit builds.

A run of ours (`node tools/basket.mjs --demo`), by [`GAE6…GBAD`](https://stellar.expert/explorer/testnet/account/GAE6AH4MMGORGXIMPXF6F6IHKNSQJDECPX4IFL3GC6AWTMSFHFJWGBAD), a new account made for it:

| Step | What happened | Transaction |
| --- | --- | --- |
| Set | "Chips and cloud": sNVDA 40%, sMSFT 35%, sGOOGL 25% | [`38d86636…`](https://stellar.expert/explorer/testnet/tx/38d86636b102fd1bc05a448a6d81fbbb93a72175ebf31fe9e239f7ccbd86350b) |
| Buy $50.00 | one signature, three orders: sNVDA $20.00, sMSFT $17.50, sGOOGL $12.50 | [`b892e47e…`](https://stellar.expert/explorer/testnet/tx/b892e47ed94ed2f445d4dc8d00b7fbaee1cfa29a5d3174f819e70547c95a1616) |
| Filled | by the relayer after 57 s: 0.1439 sNVDA, 0.0381 sMSFT, 0.0432 sGOOGL | |
| Rename | to "My three" | [`7e93a2f6…`](https://stellar.expert/explorer/testnet/tx/7e93a2f6aae587c1a2e49a816d83c84d5a47bd3aa0cf493067035fda37e99554) |
| Sell half | one signature: 0.0719 sNVDA, 0.0191 sMSFT, 0.0216 sGOOGL | [`7a9a071e…`](https://stellar.expert/explorer/testnet/tx/7a9a071e8d0204899fcda4c40efbd06af2aa92a54b3b35aa28bfbd5e4e887ce4) |
| Filled | after 76 s | |

### All seven in one transaction

A mix of all seven stocks is the largest there can be. Measured on the first deployment (the same code but for the numbers of its errors), by [`GCYH…AEQC`](https://stellar.expert/explorer/testnet/account/GCYHX7EZH5XL4RS3SGYDQ3IRL7XRE2DBB5CMIXBKK3SWSCLHFOKOAEQC):

| | Instructions | Entries read | Entries written | Transaction |
| --- | --- | --- | --- | --- |
| Buy $70, seven orders | 10,816,158 | 5 | 22 | [`c40b373d…`](https://stellar.expert/explorer/testnet/tx/c40b373d98b49d0c112d324451e2ee5446ef522c9f6bbf32089b8918c3e9c0d6) |
| Sell all, seven orders | 61,914,749 | 36 | 28 | [`93f52fb3…`](https://stellar.expert/explorer/testnet/tx/93f52fb39353a13d5259296f0f52ef97cbf2d24b5737fd5f98af82fc28bdbe6d) |

A sale costs more because each vault prices the tokens at the guard before it takes the order.

### The first deployment

[`CBQ7…AMJP`](https://stellar.expert/explorer/testnet/contract/CBQ77X3Z45LV6NI5446KBEZEAYGBEVEA6IWM34UKF3DFNXR6EYXSAMJP), from [`69512d2`](https://github.com/mycyi1994-hash/STELLAR/commit/69512d2cd4190764f4c600791602f1857ea78c8c), was replaced the same day: its errors were numbered from 101, where the share token's own errors are. It holds nothing and nobody's mix but our two test accounts'.
