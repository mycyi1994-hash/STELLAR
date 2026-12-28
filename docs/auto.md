# Auto-buy: a basket, a little at a time

`contracts/auto` (AutoBuy) is a standing order: this many dollars of this basket, this often, this many times. It is for sMAG7 and our baskets, one AutoBuy each. A basket of one's own ([basket.md](basket.md)) has no vault to place such an order on.

> **Testnet only and unaudited.** The tokens follow prices. They are not shares and are not backed by shares.

## How it works

- **One signature.** `start(owner, usd, every, runs, max_nav, until)` records the order and, in the same call, sets a token allowance: this contract may take from the owner exactly what the order can spend, and no more, until the ledger `until`. Nobody signs after that.
- **Anyone makes the buys.** `run(owners)` names up to ten accounts. From each whose buy is due it takes the dollars, by the allowance, and it places one order on the vault for their sum, in the contract's own name (a vault takes one open order an account). `settle()` hands the tokens out once the vault has filled it, by what each account paid; what rounding leaves goes to the first.
- **Conditions, or the buy waits.**
  - The market is open, the vault's price is confirmed by the guard, and the close is at least ten minutes off, so the order fills at a known price.
  - The price is not over the ceiling the owner set (`max_nav`, optional).
  - The vault's pool is not too used: holders' claims are at most 70% of it, under the vault's own limit of 80%. A pool with nothing of its own left is not bought on.
  - The dollars can be taken: the account has them and has not taken the allowance back.

  A buy that waits is not lost and uses up no turn: the first `run` that names it with the conditions met makes it.
- **If the vault gives the dollars back** instead of filling (it does when its pool cannot take the order), each account gets its dollars back and that turn counts as passed over. Whether it did is read from the contract's dollars, not its tokens: the contract records what it holds besides the order when it places it, so a token or a dollar that anyone sends it changes nothing about who is paid what.
- **One account never holds up the others.** Dollars that cannot be delivered (a trustline dropped, a freeze) are kept under that account's name. `claim(owner)` sends them once the account can take them; anyone may call it.
- **An order stuck on the vault** for an hour can be taken back by anyone with `cancel()`, where the vault lets go of it (it does not while the order is about to fill). The dollars go back the same way.
- **`stop`** ends the order and sets the allowance to nothing. A buy already paid for is still handed out.
- **Limits.** $1 to $1,000 a time, every hour to every thirty days, up to 365 times and 24 weeks from the first buy to the last: the allowance that pays for an order lasts at most as long as the network keeps an entry, about 180 days. Ten buys in one order. There is no most to how many standing orders a basket has: they are kept in numbered places, read a page at a time by `owners(from, n)` and `due(from, n)`.
- **Nothing stays in the contract** but dollars waiting for `claim`, and it has no admin. Errors are numbered from 301.

## Who calls `run`

Nobody has to be trusted to: the calls move dollars only by an allowance the owner set, into an order for the owner.

- **A workflow** (`.github/workflows/auto.yml`) makes the pass four times an hour with `node tools/auto.mjs --run`: it hands out what has filled, takes back an order stuck over an hour, and names the due accounts that can pay, the longest-waiting first. It holds no key: the script makes a testnet account and has Friendbot fund it.
- **The app** makes the same pass for its own account while a basket's page is open, paid by the browser's fee account.

## In the app

sMAG7's page and each basket's have an **Auto-buy** line under the ticket, which opens when pressed: the amount, how often, how many times, and optionally the highest price to buy at. How many times follows how often (a day: 7, 30 or 90; a week: 4, 12 or 24; a month: 3 or 6), so no order outlasts its allowance. Once started it shows when the next buy is, how many are left, and what it has bought and spent so far, with a button to stop.

## Reviewed

An independent review of this contract and MyBasket (24 Dec 2026) found the faults below. They are fixed in [`a90c371`](https://github.com/mycyi1994-hash/STELLAR/commit/a90c371858b51652a8cbee871312b0a10218de8f), each with a test.

| Found | Now |
| --- | --- |
| `settle` told a filled order from a returned one by whether any token had arrived. One unit of the vault's token sent to the contract after `run` made it hand that unit out and leave the order's dollars in the contract for good | Told by the dollars the vault sent back. One vault a deployment, so the dollars passing through are that basket's alone |
| One account that could not take its dollars back stopped the whole refund and every later `run` | Its dollars are kept for `claim`; the others are paid |
| Forty standing orders that could never buy filled a vault's list, and nobody could clear it | No list to fill: numbered places, and `run` names its accounts |
| An order the vault had not filled could not be taken back, and could fill later above an owner's ceiling | `cancel` after an hour; no buy in the last ten minutes before the close |
| A pool with nothing of its own left read as "not busy" | Not bought on |
| A buy that could not be paid used up its turn | It waits for the dollars |
| A monthly order's entries could expire between two buys | Kept sixty days from each use |

Left as it is, and why:

- **The $1,000 order limit is written into the contract.** It is the deployed vaults' own limit; a vault deployed with another would need an AutoBuy built for it.
- **A `run` skips what does not fit.** Buys that would take the order over $1,000 wait for the next one. Whoever calls chooses the accounts, so nobody's place in a list decides.

Two fuzz targets run both contracts on real vaults in CI (`fuzz/fuzz_targets/auto.rs`, `basket.rs`): no dollar is created or lost, AutoBuy holds exactly what it keeps for `claim` and what strangers sent it, dollars the vault gave back always go back to who paid them, and an order that is off the vault can always be closed.

## On testnet

Built from [`a90c371`](https://github.com/mycyi1994-hash/STELLAR/commit/a90c371858b51652a8cbee871312b0a10218de8f). `npm run verify` compares each with the binary that commit builds.

| Basket | AutoBuy |
| --- | --- |
| sMAG7 | [`CCZA…3DGK`](https://stellar.expert/explorer/testnet/contract/CCZAWOXX5K5RXJJDPBUZLBLE5M6YDRPZCXTC4NHI4JCS3OIEIJDW3DGK) |
| sCLOUD3 | [`CBBH…WPAO`](https://stellar.expert/explorer/testnet/contract/CBBHTW2FPXOWXLPAKXZ645A42KUHELXCNE5S4IPEPMMYTXSZJFZAWPAO) |
| sAI4 | [`CAVL…A5GO`](https://stellar.expert/explorer/testnet/contract/CAVLS2437TYNO6JV7BLHQIOXEFKYFJSO3RK7MQ6U6CCIQYZMIPV4A5GO) |
| sBIG4 | [`CANO…IMN5`](https://stellar.expert/explorer/testnet/contract/CANOPKQMNVVEVCY4SLZ2HA6RJEBFDNJYMTVYSAZWOURRMFRV4KUVIMN5) |
| sSHOP3 | [`CAA3…OSTN`](https://stellar.expert/explorer/testnet/contract/CAA3FCL667GKUNA5IPISNKLBFPPBAYPUFAQHYOKBUJNVIFBHQA3JOSTN) |
| sADS3 | [`CAWM…6NKA`](https://stellar.expert/explorer/testnet/contract/CAWMAR62UO3HTOXRWYNLLUTE7W3IXMSLPFKDP3FATZP4TA6S44K36NKA) |

A run of ours (`node tools/auto.mjs --demo`), by [`GD3H…HCHI`](https://stellar.expert/explorer/testnet/account/GD3HMMGBLCONQCV4654YUNH2L7XXT7D4MNSKB4YBHCIPP4HFZY2DHCHI), a new account made for it:

| Step | What happened | Transaction |
| --- | --- | --- |
| Start | $10 of sCLOUD3 every hour, three times, at any price; the allowance became $30.00 | [`b2dbf092…`](https://stellar.expert/explorer/testnet/tx/b2dbf09281e7a6d520ac3cc71e0913d979ecee58ffcefa4afc61d6267924be0f) |
| Run | another account, [`GCUM…RSUO`](https://stellar.expert/explorer/testnet/account/GCUMIJQ3OIFLMNLJXGGPDD74PR72O4GT7AY23IBM67H5HF5O6RVIRSUO), named it and made the buy that was due: 1 order on the vault | [`c5199b91…`](https://stellar.expert/explorer/testnet/tx/c5199b91ea1a7ec43e840f5d9c0a962dd55a2accd10d973c435dc89fadd83af9) |
| Settle | the same account handed out 0.0997 sCLOUD3 once the vault had filled it | [`efdb6bd4…`](https://stellar.expert/explorer/testnet/tx/efdb6bd4a0ed3313c8ca3e0e5a7626855cd0d73dde7888f7a217be52b0b93806) |
| Stop | by the owner, with 2 buys left; the allowance became $0.00 | [`329ac4b0…`](https://stellar.expert/explorer/testnet/tx/329ac4b0d95b4c806566e11da9d322c2d3f9ee5b4d5fc35f3d1c89b53d586a1d) |

### Earlier deployments

- [`CA4S…UYHN`](https://stellar.expert/explorer/testnet/contract/CA4S4TQ44A7EWKRYCOHUVKZWYG6ZQ2EKW2E54TKWG6QY3OSU23OUUYHN), from [`2b1cdbc`](https://github.com/mycyi1994-hash/STELLAR/commit/2b1cdbcecd108be029d153616eb5d2adc645c0e6), was one contract for all three baskets. It was replaced after the review above; it holds nothing.
- [`CAV6…NGYG`](https://stellar.expert/explorer/testnet/contract/CAV6QTXJMOC3ZGE476FSJAAFOMLBP23A7ZRPRY64RLK6HJQRXCDGNGYG), from [`d5e203f`](https://github.com/mycyi1994-hash/STELLAR/commit/d5e203fb64ba4d22ca665e901f5874fbcc2bd537), never placed an order: start worked out the ledger its allowance lasts until, which the signature could not name. What an owner signs names the allowance call with its arguments, and a ledger read when signing is another by the time the transaction is applied; its one `start` on testnet failed for that ([`d9b13a36…`](https://stellar.expert/explorer/testnet/tx/d9b13a36e98c1179903a2c26fdf22ea2301ca927bee1fd235f391e668d08b083)). The ledger is now the caller's to name.
