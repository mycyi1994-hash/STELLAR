# What existed before the submission window

The [window](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail) opened on 14 Dec 2026 at 16:00 UTC. A first version existed before it: a market calendar, one price relay, a vault that traded at the stored price, a test dollar and a web app. Its history was squashed into the first commit, [`de11a0a`](https://github.com/mycyi1994-hash/STELLAR/commit/de11a0a) (16:33 UTC). Only `git diff de11a0a` is work from the window.

**The calendar rules ([`contracts/session`](../contracts/session/src/lib.rs)) predate it.** The signature check, PriceGuard, the closure detection, NavFeed, Bundle, the replay, the example lender, the SDK, the Blend pool, the tools and the app's present form were made in the window.

What is left of `de11a0a`, by `git blame` on 22 Dec 2026:

| File | Lines from `de11a0a` / now |
| --- | --- |
| `contracts/session/src/lib.rs`, the calendar rules | 417 / 533 |
| `contracts/session/src/xnys.rs`, holidays 2026–2035 | 124 / 124 |
| `scripts/xnys_calendar.py`, which generates them | 28 / 28 |
| `contracts/sep41/src/lib.rs`, the token | 281 / 284 |
| `contracts/index/src/lib.rs`, the vault | 438 / 1,637 |
| `contracts/index/src/test.rs` | 144 / 2,220 |

Reproduce: `git blame --line-porcelain HEAD -- <file> | grep -c '^de11a0a'`.

**Testnet transactions before 16:00 UTC.** The first deployer [`GAUVNQ…X2RQ`](https://stellar.expert/explorer/testnet/account/GAUVNQXUE4XHVBEVMVMM4PKS7IFPWJOIV6PCTAQ3GDOKVHHVIDZSX2RQ) sent 17 transactions from 15:05 to 15:14, and the first relayer [`GB67EW3Y…FXDG`](https://stellar.expert/explorer/testnet/account/GB67EW3YONVEMQXG27AJH76KME7FQVNLLKLEEHMFSOYWU6YTLTQFFXDG) 47 from 15:05 to 15:59. None of those contracts is in use now. The [first sMAG7 purchase](https://stellar.expert/explorer/testnet/tx/b42434649c41b57aa332c5006cb715a938364d031e869409a0662e265951f9c6) was at 16:31, in the window.

**In the window.** Until 22 December the guard compared three prices that we posted ourselves, and the project also had Studio, a set of side tools. On 22 December the prices became Chainlink's signed reports and Studio was taken out. The code before that is at [`592bed5`](https://github.com/mycyi1994-hash/STELLAR/tree/592bed5).
