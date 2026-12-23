# Auto-buy: a basket, a little at a time

`contracts/auto` (AutoBuy) is a standing order: this many dollars of this basket, this often, this many times. It is for sMAG7 and our baskets. A basket of one's own ([basket.md](basket.md)) has no vault to place such an order on.

> **Testnet only and unaudited.** The tokens follow prices. They are not shares and are not backed by shares.

## How it works

- **One signature.** `start(owner, vault, usd, every, runs, max_nav, until)` records the order and, in the same call, sets a token allowance: this contract may take from the owner exactly what the order can still spend, and no more, until the ledger `until`. Nobody signs after that.
- **Anyone makes the buys.** `run(vault)` takes the dollars of every order that is due, by the allowance, and places one order on the vault for their sum, in the contract's own name (a vault takes one open order an account). `settle(vault)` hands the tokens out once the vault has filled it, by what each account paid; what rounding leaves goes to the first.
- **Three conditions, or the buy waits.**
  - The market is open and the vault's price is confirmed by the guard, so the order fills at a known price.
  - The price is not over the ceiling the owner set (`max_nav`, optional).
  - The vault's pool is not too used: holders' claims are at most 70% of it, under the vault's own limit of 80%.

  A buy that waits is not lost: the first `run` that finds the conditions met makes it.
- **A buy that cannot be paid is passed over** and counted: the account no longer has the dollars, or took the allowance back. The next one comes a period later. The same if the vault gives the dollars back instead of filling: each account gets its dollars back.
- **`stop`** ends the order and shrinks the allowance to what the owner's other orders need. A buy already paid for is still handed out.
- **Limits.** $1 to $1,000 a time, every hour to every thirty days, up to 365 times; forty standing orders a vault and ten buys in one order, because `run` reads every standing order on the vault and a transaction's footprint is bounded. An allowance lasts as long as the network keeps one (the app asks for about four months); starting the order again renews it.
- **Nothing stays in the contract,** and it has no admin. Errors are numbered from 301.

## Who calls `run`

Nobody has to be trusted to: the calls move dollars only by an allowance the owner set, into an order for the owner.

- **A workflow** (`.github/workflows/auto.yml`) makes the pass four times an hour with `node tools/auto.mjs --run`. It holds no key: the script makes a testnet account and has Friendbot fund it.
- **The app** makes the same pass for its own account while a basket's page is open, paid by the browser's fee account.

## In the app

sMAG7's page and each basket's have an **Auto-buy** card under the ticket: the amount, how often, how many times, and optionally the highest price to buy at. Once started it shows when the next buy is, how many are left, and what it has bought and spent so far, with a button to stop.

## On testnet

Built from [`2b1cdbc`](https://github.com/mycyi1994-hash/STELLAR/commit/2b1cdbcecd108be029d153616eb5d2adc645c0e6): AutoBuy [`CA4S…UYHN`](https://stellar.expert/explorer/testnet/contract/CA4S4TQ44A7EWKRYCOHUVKZWYG6ZQ2EKW2E54TKWG6QY3OSU23OUUYHN), over sMAG7, sCLOUD3, sAI4. `npm run verify` compares it with the binary that commit builds.

A run of ours (`node tools/auto.mjs --demo`), by [`GA77…MWRJ`](https://stellar.expert/explorer/testnet/account/GA77DTSTOV7HP3IYQDCSDLNAPUQWDXB4WEQJO2XZJZ45MFJEZDO4MWRJ), a new account made for it:

| Step | What happened | Transaction |
| --- | --- | --- |
| Start | $10 of sCLOUD3 every hour, three times, at any price; the allowance became $30.00 | [`0525392b…`](https://stellar.expert/explorer/testnet/tx/0525392b85e724e818966743c955f40f65ee724d94cb471d918caa39292439bb) |
| Run | another account, [`GBJ4…MFEA`](https://stellar.expert/explorer/testnet/account/GBJ4GCHGQPW2TLHHVM64EQEX3TBIYCHALQ2JGOVIUMGQSA5EPKJGMFEA), made the buy that was due: 1 order on the vault | [`6bd38017…`](https://stellar.expert/explorer/testnet/tx/6bd380179a5d260465723baf12cf56e12f6d8ada58b2e280527df7b835714ba1) |
| Settle | the same account handed out 0.1004 sCLOUD3 once the vault had filled it | [`8dc37d17…`](https://stellar.expert/explorer/testnet/tx/8dc37d17034942227447630f11ba6b5f1d78229d28683281a6c57172c90ad8ad) |
| Stop | by the owner, with 2 buys left; the allowance became $0.00 | [`6460d13e…`](https://stellar.expert/explorer/testnet/tx/6460d13e73c8da3df7c7073acbfbbf233fd8fed66698563ef11f59aec7290f9a) |

### The first deployment

[`CAV6…NGYG`](https://stellar.expert/explorer/testnet/contract/CAV6QTXJMOC3ZGE476FSJAAFOMLBP23A7ZRPRY64RLK6HJQRXCDGNGYG), from [`d5e203f`](https://github.com/mycyi1994-hash/STELLAR/commit/d5e203fb64ba4d22ca665e901f5874fbcc2bd537), never placed an order: start worked out the ledger its allowance lasts until, which the signature could not name. What an owner signs names the allowance call with its arguments, and a ledger read when signing is another by the time the transaction is applied; its one `start` on testnet failed for that ([`d9b13a36…`](https://stellar.expert/explorer/testnet/tx/d9b13a36e98c1179903a2c26fdf22ea2301ca927bee1fd235f391e668d08b083)). The ledger is now the caller's to name.
