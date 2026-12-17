# Scout (CoinFabrik) on the contracts

`cargo scout-audit` 0.3.19, per crate, on 17 Dec 2026. The tool's own output is [`scout-report-2026-12-17.md`](scout-report-2026-12-17.md). CI runs Scout again on every push (`scout` job, report in the job summary).

**0 critical, 0 enhancement, 45 medium.** The 45 left are the four classes at the bottom, each bounded by design.

| Crate | Critical | Medium | Enhancement |
| --- | --- | --- | --- |
| clock | 0 | 0 | 0 |
| oracle (relays) | 0 | 6 | 0 |
| guard | 0 | 3 | 0 |
| index (sMAG7 vault) | 0 | 9 | 0 |
| navfeed | 0 | 2 | 0 |
| weighted (Studio vaults) | 0 | 12 | 0 |
| factory | 0 | 0 | 0 |
| hedge | 0 | 2 | 0 |
| quorum | 0 | 5 | 0 |
| backing | 0 | 4 | 0 |
| lab-fixture (test only) | 0 | 2 | 0 |

## What changed since the first run

The first runs on 15 Dec ([`scout-report-2026-12-15.md`](scout-report-2026-12-15.md), [`scout-report-2026-12-15-studio.md`](scout-report-2026-12-15-studio.md)) found 124 critical, 97 medium and 28 enhancement. Every contract was then changed and redeployed on testnet:

| Finding | Before | After | Fix |
| --- | --- | --- | --- |
| Integer overflow or underflow (critical) | 124 | 0 | Every flagged `+ - * /` goes through checked helpers (`add`, `sub`, `mul`, `div`, `mul_div`) that fail with a contract error, `Overflow = 90`, instead of a host panic. Results are unchanged for every input that does not overflow, truncation order included. The release profile keeps `overflow-checks = true`. |
| Unsafe `unwrap` (medium) | 47 | 0 | Each read fails with a named error: a missing config is `InvalidConfig` or `NotStarted`, a queued account without an order is `NoOrder`, a short price vector is `BadPrice`. |
| Storage change events (enhancement) | 26 | 0 | Most functions already emitted events through `#[contractevent]`'s generated `.publish(&env)`, which Scout does not recognise. They now call `env.events().publish_event(&event)`, which is what `.publish` calls, so on-chain topics and data are byte-identical. The three real gaps got new events: `MaxMoveSet` (relay `set_max_move_bps`), `Voted` (a quorum vote that does not confirm) and `HaltSet` (hedge `set_halted`). |
| Unbounded operations (medium) | 5 | 0 | Index loops became iterator loops over the same vector. |
| `assert!` instead of an error (enhancement) | 2 | 0 | The lab fixture fails with `InvalidScene`. |
| Front-running on a transfer (medium) | 1 | 1 | See below. Two new ones that checked arithmetic would have added in the vaults were avoided by computing the payout before the transfer. |

The fuzz targets changed with it: `vault` fails on `Overflow` as it did on an abort, and `gap` checks that a gap too large to compute saturates to `u32::MAX`, which every limit refuses. Line coverage is 94.5% (`cargo llvm-cov`; CI fails under 90%).

## What remains, and why

| Scout finding | Count | What it is here |
| --- | --- | --- |
| Storage vector operation without access control | 20 | `push_back` while building return values, and the permissionless paths by design: placing an order adds the caller to the queue, `settle` records fills, a signer records its own vote, an account issues or redeems its own basket lots. The queue cap (50) is the known griefing limit: SECURITY.md, "Filling the order queue". |
| Dynamic types in instance storage | 16 | The order queue (at most 50), the last fills (at most 10), the seven components' units and weights, the relays' seven assets, NavFeed's two dollar tokens, basket legs fixed at deployment, the quorum's three votes. All bounded. |
| Vec parameters without validation | 8 | The guard's `verdict` and `prices` and a relay's `quotes` are reads. A relay's and a quorum's `post` check every entry (known asset, positive price, newer round, not in the future, within the move limit). `start_weighted` checks its weights with `basket::valid`. Removing the Vec would change the public interface. |
| Front-running on a transfer | 1 | Basket issue and redeem move exact lot amounts in kind, with no price: nothing to front-run. |
