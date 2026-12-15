# Scout (CoinFabrik) on the contracts

`cargo scout-audit` 0.3.19 on 2026-12-15, at the commit that added this file, over the whole workspace. The tool's own report is [`scout-report-2026-12-15.md`](scout-report-2026-12-15.md); CI runs Scout again on every push (`scout` job, report in the job summary).

| Crate | Critical | Medium | Enhancement |
| --- | --- | --- | --- |
| clock | 0 | 0 | 0 |
| guard | 1 | 9 | 0 |
| index (vault) | 40 | 19 | 9 |
| navfeed | 0 | 4 | 0 |
| oracle (relays) | 2 | 16 | 3 |

Nothing was changed in the contracts because of it: the deployed wasm must stay equal to this repo's build (`npm run verify`), and no finding below is a way to take funds or stop other people's orders. Each class, and why:

| Scout finding | Count | What it is here |
| --- | --- | --- |
| Integer overflow or underflow (critical) | 43 | Every `+ - * /` on `i128`. The contracts build with `overflow-checks = true` (root `Cargo.toml`), so an overflow panics and the whole transaction reverts; nothing wraps. The amounts that reach this arithmetic are bounded: orders by `max_trade` ($1,000), sells and LP moves by the caller's own balance, prices by the relays' 30% per-post limit, and the rest are read-only quotes. The vault fuzz target (`fuzz/fuzz_targets/vault.rs`) drives all of it with random sequences and checks no call aborts. One overflow is reachable only through absurd prices: `gap_bps` (guard, line 145), found by fuzzing too, fails closed (SECURITY.md). |
| Unsafe `unwrap` (medium) | 25 | 15 read instance-storage keys written in the constructor (config, relayer, admin, assets), which always exist. 9 index into vectors built in the same call with the same length (the vault's components, the guard's verdict). One reads the order of an account taken from the queue (vault, line 700); an account is in the queue exactly while it has an order, which the fuzz and random tests check after every step. A caller who asks the guard or a relay about a symbol it does not track gets a panic in their own read. |
| Dynamic types in instance storage (medium) | 8 | The order queue (at most 50), the last fills (at most 10), the seven components' units, the relays' seven assets and NavFeed's two dollar tokens: all bounded. |
| Storage vector operation without access control (medium) | 8 | Building return values, plus `place_buy` and `place_sell` adding the caller to the queue and `settle` recording fills, which anyone may do by design. The queue cap is the known griefing limit: SECURITY.md, "Filling the order queue". |
| Vec parameters without validation (medium) | 4 | The guard's `verdict` and `prices` and a relay's `quotes` are reads; a relay's `post` checks every entry (known asset, positive price, newer round, not in the future, within the move limit). |
| Unbounded operations (medium) | 3 | Loops over the seven components, or over the caller's own asset list in a read. |
| Storage change events (enhancement) | 12 | 11 of these functions do emit events (`OrderPlaced`, `Cancelled`, `Filled`, `Refunded`, `Held`, `LpAdded`, `LpRemoved`, `Rebalanced`, `PausedSet`, `PricePosted`, `RelayerSet`), from helpers Scout does not follow. The relays' `set_max_move_bps` emits none: the one real gap, admin-only. |

## Studio crates

Scout 0.3.19 again on 15 Dec 2026, after the Studio crates were added and after the review fixes (LP pricing, quorum moves, order TTL); the tool's report is [`scout-report-2026-12-15-studio.md`](scout-report-2026-12-15-studio.md). The sMAG7 crates above report the same counts as before.

| Crate | Critical | Medium | Enhancement |
| --- | --- | --- | --- |
| weighted (Studio vaults) | 59 | 23 | 10 |
| hedge | 16 | 6 | 2 |
| quorum | 4 | 11 | 1 |
| backing | 1 | 5 | 0 |
| factory | 1 | 1 | 1 |
| lab-fixture (test only) | 0 | 3 | 2 |

| Scout finding | Count | What it is here |
| --- | --- | --- |
| Integer overflow or underflow (critical) | 81 | The same class as above, in the same release profile (`overflow-checks = true`): an overflow reverts the transaction. The weighted vault reuses the sMAG7 vault's bounds (`max_trade`, the caller's own balances, at most seven components); the hedge works on quoted amounts capped per order and per day; quorum prices are capped at `i128::MAX / 10_000` before any multiplication. |
| Unsafe `unwrap` (medium) | 22 | Constructor-set instance keys (configs, health, legs), vectors indexed with the length they were built with, and in `settle` the order of an account read from the queue, which holds exactly the accounts with an order. |
| Storage operation without access control (medium) | 12 | Building return values, and the permissionless paths by design: placing an order, `settle`, issuing or redeeming one's own basket lots, a signer recording its own vote. |
| Dynamic types in storage (medium) | 8 | The queue (at most 50), the last fills (at most 10), components and units (at most seven), basket legs fixed at deployment, the quorum's three votes. |
| Vec parameters without validation (medium) | 4 | `post` checks every entry of a snapshot (count, order, known asset, price range, newer round); the others are reads or the test fixture. |
| Unbounded operations (medium) | 2 | `settle` walks the queue (at most 50) to extend and fill orders; the other loop is over the components. |
| Front-running on a transfer (medium) | 1 | Basket issue and redeem move exact lot amounts in kind, with no price; there is nothing to front-run. |
| Storage change events (enhancement) | 14 | The weighted vault's are emitted from helpers, as in the sMAG7 vault. Real gaps: `hedge.set_halted` and a quorum vote that does not confirm emit nothing; a confirmed snapshot emits `Confirmed`, and a hedge trade emits its event. |
| `assert!` instead of an error (enhancement) | 2 | In the test-only lab fixture. |
