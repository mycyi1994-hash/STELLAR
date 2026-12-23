# Timeline

Submissions for Stellar Hacks: Full Orbit [opened on 14 December 2026](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail). Orbit7 was started that day and all of it was made from that day on.

| When (UTC) | What |
| --- | --- |
| 14 Dec, 15:05 | First testnet transaction, by the first deployer [`GAUVNQ…X2RQ`](https://stellar.expert/explorer/testnet/account/GAUVNQXUE4XHVBEVMVMM4PKS7IFPWJOIV6PCTAQ3GDOKVHHVIDZSX2RQ) |
| 14 Dec, 16:31 | [First sMAG7 purchase](https://stellar.expert/explorer/testnet/tx/b42434649c41b57aa332c5006cb715a938364d031e869409a0662e265951f9c6) |
| 14 Dec, 16:33 | First commit, [`de11a0a`](https://github.com/mycyi1994-hash/STELLAR/commit/de11a0a): the first day's work in one commit. A market calendar, one price relay, a vault that traded at the stored price, a test dollar and a web app |
| 14 Dec, 17:22 to 17:55 | Ten commits in five batches, and the commits of one batch share a second: the calendar as a contract of its own, orders that fill at the next price, a second price source, passkey accounts |
| 14 to 21 Dec | The guard compared three prices that we posted ourselves. The project also had Studio, a set of side tools. The code as it was: [`592bed5`](https://github.com/mycyi1994-hash/STELLAR/tree/592bed5) |
| 22 Dec | The prices became Chainlink's signed reports, Studio was taken out, and the contracts in use now were deployed |

The hackathon's page gives the opening as a date. Sites that list the hackathon give 16:00 UTC as the hour. The first deployer's 17 transactions (15:05 to 15:14) and the first relayer [`GB67EW3Y…FXDG`](https://stellar.expert/explorer/testnet/account/GB67EW3YONVEMQXG27AJH76KME7FQVNLLKLEEHMFSOYWU6YTLTQFFXDG)'s first 47 (15:05 to 15:59) are from the hour before that. None of those contracts is in use now. Until 22 December this page counted from that hour, and so said the calendar and a first version "predate the window". That was a reading of the listing sites' hour, not of the hackathon's page, and it is corrected here.

## How much of the first day is left

By `git blame` on 22 Dec 2026. The holiday table, the script that makes it, the token and the downloader of price history are nearly as they were that day. Two thirds of the calendar rules are that day's. The vault, its tests and the app have been rewritten.

| File | Lines from `de11a0a` / now |
| --- | --- |
| `contracts/session/src/lib.rs`, the calendar rules | 405 / 613 |
| `contracts/session/src/xnys.rs`, holidays 2026–2035 | 124 / 124 |
| `scripts/xnys_calendar.py`, which generates them | 28 / 28 |
| `contracts/sep41/src/lib.rs`, the token | 281 / 284 |
| `contracts/index/src/lib.rs`, the vault | 438 / 1,644 |
| `contracts/index/src/test.rs` | 144 / 2,292 |
| `tools/history.mjs`, which downloads Chainlink's past prices | 104 / 107 |
| `tools/data/feed-history.json`, what it downloaded (data, not code) | all of it |
| `web/src/App.tsx` and `web/src/chain.ts`, the app | 31 / 886 |

Reproduce: `git blame --line-porcelain HEAD -- <file> | grep -c '^de11a0a'`.

The signature check, PriceGuard, the closure detection, NavFeed, Bundle, the replay, the example lender, the SDK, the Blend pools and every tool but the downloader are not in the first commit at all.
