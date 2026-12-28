# Load test: 500 accounts, 100 transactions and more each

**This is a script of ours, not use by anybody.** Five hundred accounts made from one seed sent 53,575 transactions on Stellar testnet on 28 December 2026, none of them fewer than 105. The question was whether the guard and what reads it keep answering rightly when many ask at once.

`npm run stress` reads the result from the chain, without a key: each account's count is its sequence number, and every token the issuer has paid out is looked for and counted.

## What ran

Every account went through a hundred actions, in ten rounds of ten, each round in an order of its own:

| Action | What must happen | Landed | One of them |
| --- | --- | --- | --- |
| Ask the 24/5 guard for one stock | A price | 5,000 | [link](https://stellar.expert/explorer/testnet/tx/19bf888744e4497be5d7c48908fac2b95f96b45e19e1865ef9445a2611e491c9) |
| … for three stocks | Prices | 5,000 | [link](https://stellar.expert/explorer/testnet/tx/20c55622618ee493ef440ea72836567b8750bc09926dc98ca1517ecde910d115) |
| … for all seven | Prices | 5,000 | [link](https://stellar.expert/explorer/testnet/tx/c5d14583c4292f68ae5ff4a2d4b03cd215e2b0fe72cbd3202a1af7659ae5d200) |
| Ask the guard over Stellar's own oracles for Bitcoin | A price | 5,000 | [link](https://stellar.expert/explorer/testnet/tx/35f7aaf8bf2d6c0578957f5488c3b3a27c396028afc4a5b53916d9cab7dd486c) |
| Post a share and borrow against it | Lent | 5,000 | [link](https://stellar.expert/explorer/testnet/tx/1d4009658092411f15afb0ece10c55ef3842f89f4a56608e909a70d0cb19b0a8) |
| Pay back and take the share home | Done | 5,000 | [link](https://stellar.expert/explorer/testnet/tx/5e7343eeda3a8072ab1b273a75a3eb4d191bdceab6377ae67d4a2a8bbae10bc5) |
| Ask for more than the terms allow | Refused, `102` TooMuch | 5,006 | [link](https://stellar.expert/explorer/testnet/tx/f5dd1d7769c10a8988abc21ee9b0579ab8f666af2868b24b9c8d70d471955e72) |
| Buy a stock token in a bin pool | Filled | 5,000 | [link](https://stellar.expert/explorer/testnet/tx/c28b957095f5d476df29b9f67185dfc8b10f757532ec659c11b07c3f033a8259) |
| Sell one | Filled | 5,000 | [link](https://stellar.expert/explorer/testnet/tx/c0b0cec6317be33c7eb6a5e10474dc26ca7c55348e6c432f4bb335ae0cefef6e) |
| Trade at a price nobody would give | Refused, `9` Slippage | 5,000 | [link](https://stellar.expert/explorer/testnet/tx/d01c890180d97f896df92d78d274e84b672540a23882ac043d3987cdcbb6b4f0) |

The guards were the live ones. The lender and the pool were copies: the same binaries as [`examples/lender`](../examples/lender/src/lib.rs) and the app's [BinPool](pool.md), three of each, over test tokens made for this, reading the live price through a NavFeed of their own ([`CCU7…SZQE`](https://stellar.expert/explorer/testnet/contract/CCU7AZC72RRPEC6K7MNRNK2XX4C6RVRXBVTQWQ5BBAHQUXSOW7GJSZQE)). So nothing was bought, lent or traded in the app's own pools. Lenders: NVDA [`CDJA…64W7`](https://stellar.expert/explorer/testnet/contract/CDJAUNKWIRPN7A3QS347HOQB274FDEIUSEB5V36BGEHAIBBUKXMA64W7), AAPL [`CBKM…33DW`](https://stellar.expert/explorer/testnet/contract/CBKMQP2IRXCEQLEJDFGZCGISKIWJFNRKOKRG7ZUFLLZUQV5SGQQN33DW), TSLA [`CAX6…7LTR`](https://stellar.expert/explorer/testnet/contract/CAX6IFDNNNMSSBJF7GA5ZU2CFAR4V3EY4YVJC4562MBJMM4UZ7E37LTR). Pools: NVDA [`CBLL…H4MQ`](https://stellar.expert/explorer/testnet/contract/CBLLAXQZQXOBUMMBPNXKMTWVLTBRNVNQJD4O3IKONOOJIGQSFOLOH4MQ), AAPL [`CB3V…V3LU`](https://stellar.expert/explorer/testnet/contract/CB3V3NQIXUM63OV7VSBWTVWOJ4F44463GYRSQ4UUCBSZGFPF5F25V3LU), TSLA [`CCDY…DCCD`](https://stellar.expert/explorer/testnet/contract/CCDYWEPIAPTIQ7Q2FRJO4YY65IM3L52QARELJ5M74E7I5LF3IKSPDCCD). All addresses are in [`stress-testnet.json`](../deployments/stress-testnet.json).

## What came out

Counted from the run's log, 2026-12-28 15:35 to 2026-12-28 16:51 UTC. It is the hundred actions of every account and one transaction that opens its trustlines; the other 3,069 of the 53,575 are a first trial of the script and trustlines that its setup opened more than once.

| | |
| --- | --- |
| Transactions of the run that reached a ledger | 50,506, in 801 ledgers |
| Did what they had to | 50,500: 40,500 went through, 10,000 were refused with the right reason |
| Most in one ledger | 128, in ledger 6489959 |
| From sending to the ledger | 3.3 s in the middle, 14.5 s for 95 of 100, 19.4 s for 99, 51.7 s at most |
| What they cost | 152 XLM for the 53,575, 0.0028 each |
| Never taken by a ledger, and sent again | 976 |
| The guard's answer, asked every 20 seconds beside it | A price in all 190 of them |
| Tokens at the end | Every one issued is accounted for; each pool holds what its books say; no loan of the 500 is open |

The transactions bid 0.0001 XLM to be included: under the relayers, the app and most others, so that a full ledger would leave ours out before them, and over the network's least, which the first finding is about. That is why some waited, and some were handed in again.

For the first forty minutes the script sent as fast as 180 on their way at once allowed, about 16 a second. Then the first finding below showed that it was in others' way, and the rest went at 8 a second at most, but for the two minutes in which the sign-ups were compared.

## What it found

1. **Signing up failed while the test ran. Fixed.** Everything the app sends bids 0.5 XLM to be included, except, as it turned out, the transaction that makes a passkey account. The passkey kit signs that one before our code raised its bid, so it went out at the least there is, 100 stroops. With the ledgers' room for contract calls full, it was never taken and ran out after 30 seconds. We saw it in CI's browser test, which signs up on the live app. In the same minute and under the same load, two sign-ups with the version of that hour both failed, and two with the bid raised before the signature were through in about 25 seconds ([one](https://stellar.expert/explorer/testnet/tx/803acb7e007ad9d19b57f761ec2f1431a38af7ce3d7c1c8694ac7aca777a6424), [two](https://stellar.expert/explorer/testnet/tx/9a2acf860815ead7ba9b2bd1e74ace3d2926aef26547702d98071f05b32c8ea6)). The browser tests now read the bid of every transaction the app sends.
2. **A trade could fail when another one landed just before it. Fixed.** A pool keeps sixteen price bins to a storage entry, and a Soroban transaction may touch only the entries its simulation named. In the first trial 97 of the trades stopped: others had carried the price over the edge of an entry between the simulation and the ledger. No money moved, but a user would have had to press again. The app now names the entries on both sides too ([`beside.ts`](../web/src/beside.ts), [its test](../web/tests/beside.test.mjs)), as this script does since.
3. **Nothing in the contracts.** 6 loans that were to be refused went through, and rightly: the script had worked out the limit from one share of collateral where the account had posted two or three. They were within 78% of what was posted, and they are counted above as not as planned.

## What it does not show

- **One lender or one pool at its limit.** The accounts were spread over three of each. Everything that writes to one contract runs one after another in a ledger.
- **The vaults' order queue under this load.** Their fifty slots are [a known limit](../SECURITY.md#known-limits), and filling them would have held up the live app.
- **Mainnet.** Its ledgers and its fees are others'.
- **Demand.** Five hundred accounts of ours are one user.

## Run it

```bash
npm run stress                        # reads and checks; no key
node tools/stress.mjs --setup         # your own accounts, tokens, lenders and pools
node tools/stress.mjs --run           # about two hours
node tools/stress.mjs --record        # deployments/stress-testnet.json
```

[`tools/stress.mjs`](../tools/stress.mjs) is the whole of it.
