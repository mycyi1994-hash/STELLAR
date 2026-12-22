# Scout on the contracts

[Scout](https://github.com/CoinFabrik/scout-audit) is a static analyser. CI runs it on every push and puts its report in the job summary (`scout` job). This is its report on commit `5bfbae6`, 22 Dec 2026, read by us.

| Crate | Critical | Medium | Enhancement |
| --- | --- | --- | --- |
| always | 0 | 0 | 1 |
| bundle | 0 | 2 | 1 |
| clock | 2 | 0 | 1 |
| guard | 5 | 9 | 1 |
| index (vault) | 0 | 11 | 1 |
| navfeed | 0 | 4 | 1 |
| oracle | 0 | 5 | 1 |
| replay | 0 | 6 | 1 |
| signed | 0 | 11 | 1 |
| stage | 0 | 5 | 2 |
| witness | 0 | 6 | 1 |
| examples/lender | 5 | 1 | 4 |

## Critical: "this operation could overflow"

All twelve. The release build keeps `overflow-checks = true`, so an overflow stops the call and changes nothing.

| Where | What it is |
| --- | --- |
| `guard` (5) | `DECIMALS - d` and `d - DECIMALS`, each inside the branch where it cannot be negative; twice `1 << s` for `s` under 3, and one test of those bits |
| `clock` (2) | `year + 1` and `month + 1` in `is_trading_day`, a read, of 32-bit inputs in 64 bits |
| `lender` (5) | Plain sums in the example, to keep it short. One too large stops the call |

## Medium

| Finding | Count | What it is here |
| --- | --- | --- |
| A list parameter that is not validated | 18 | Reports are checked one by one against the nodes' signatures. The others are lists of tickers in reads |
| Storage written without access control | 20 | Mostly lists built in memory for an answer. The rest is open on purpose: anyone may place an order or settle, and anyone may apply a split ratio that a watcher announced and the prices show |
| Growing data in storage | 16 | All bounded: seven stocks and a ratio for each, fifty orders, ten fills, the nodes, watchers and an adapter's feeds fixed at deployment |
| Other | 6 | A loop over the assets asked for; `unwrap` and map reads in the example, the replay stage and the guard's ratios (a missing entry is the ratio 1); one division in `navfeed`, of two constants, that is exact |

## Enhancement

One per crate for a newer Soroban SDK, and four for storage changes without an event, in the example and the replay stage.

An earlier run, on the contracts before 22 December, is [at commit `592bed5`](https://github.com/mycyi1994-hash/STELLAR/blob/592bed5/audits/scout-report-2026-12-17.md).
