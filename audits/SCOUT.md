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
