# Guard lab

Open **Studio → Guard lab** or append `#studio/lab` to the app URL. Play the 77-second tour, pick a scene, or move the slider. The colored strip samples the outcome at 60 inputs. The result below it uses the exact selected value. A comparison button crosses the decision boundary and a second click restores the preset.

The local simulation runs without a wallet, a market session or an RPC response. Each case varies one input. The recorded testnet links are separate historical transactions and stay fixed as you adjust the inputs.

| Scene | What changes | What determines the outcome |
| --- | --- | --- |
| Buy sMAG7 | USDC committed | In a fresh $300 LP pool at $100 NAV, a 30 bps fee stays with LPs. A fill above 80% of post-trade LP equity gets a full refund. |
| Weekend | Sunday 20 Dec 2026, New York time | The continuous feed session starts at 20:00. |
| One source wrong | Coinbase NVDA price in cents, at Monday 21 Dec 2026 10:30 New York | Three sources vote. Binance and Arbitrum stay at $100. The middle price is used, so NVDA stays at $100.00 wherever Coinbase goes. **Binance wrong too** moves Binance the other way: the middle price is still $100.00 while one of them is within 1% of it, and beyond that no source confirms it and NVDA is held (reason 9). |
| Price mismatch | NVDA check price in cents | The primary price is $100. The guard truncates the absolute difference divided by the check price to whole basis points, and holds above 100 bps. |
| Stale price | Minutes from reopening | A confirmation now cannot make a pre-open price usable. |
| Early close | Thursday 24 Dec 2026, New York time | The session ends at 13:00. |
| Relayer offline | Seconds since last confirmation | Both feeds must be confirmed within 300 seconds. The older archived test used 60 seconds. |
| Borrow on Blend | Loan request in cents | The model uses $199.40 collateral and the recorded 50% collateral and 95% liability factors. |
| Market crash | Cumulative loss since origination | The loan starts at $79.76. A separate unhedged pool illustrates the LP side of $80,000 in claims. |

The order examples assume no pause, sufficient liquidity, a $100 NAV and confirmation after the fill delay. The loan and crash models ignore interest, reserve constraints, rounding on individual token units, and any actual liquidation. The app never submits a loan or order from this tab.

## Submit an isolated guard check

The browser loads the fixture from `web/public/lab-fixture.wasm`. Rebuild it from source with the pinned Rust toolchain and Stellar CLI 30.0.1.

```sh
npm ci
npm run build:lab
npm run web
```

**Run on testnet** is available for the first seven scenes. This uses a disposable Friendbot-funded testnet account. It uploads the fixture code if missing, creates two immutable synthetic inputs, deploys a separate copy of the deployed PriceGuard by WASM hash, and submits `verdict` over the seven symbols. The first fixture also answers `status` using the same calendar library as MarketClock. Relative quote ages and the session boundary are mapped to the current ledger, so a weekend ledger can test an open session or an early close.

The copy's config is built field by field (`isolatedConfig` in `web/src/labProbe.ts`); nothing of the live guard's sources, relayer pin or USDC oracle carries over. The two fixtures are the voting pair (primary and backup, the backup with the check age limit the model uses). The third, NYSE-hours source is the native XLM token contract, which has no quotes, so it never votes and the result does not depend on the hour. Pins are `Unpinned` and the dollar rule is `Unchecked`. Three Friendbot accounts (four in One source wrong) create the fixtures and the guard copy in one ledger (Stellar admits one Soroban transaction per account per ledger); a run takes about 15–25 seconds. Until 19 Dec 2026 the copy spread the live guard config, whose `{ "Pinned": … }` JSON shape the SDK encoder refuses, so every run stopped after about 17 seconds.

The receipt verifies **the price check alone**. The guard can approve prices even if the local pool model refunds a large order. Neither the live vault nor its feeds receive writes. Never use lab fixtures as real price feeds. The temporary account is kept in memory only. A run may take several ledgers and needs Friendbot, the deployed testnet guard and a working testnet RPC. For full order and loan transactions on testnet, see `npm run scenarios` and `npm run blend -- --demo` during an open session.

Use the same check from the command line. No arguments lists the allowed cases and units. Only the last command signs and submits transactions.

```sh
node --experimental-strip-types tools/lab.mjs
node --experimental-strip-types tools/lab.mjs gap 10500
node --experimental-strip-types tools/lab.mjs early 780 --submit
```

## One source wrong: three fixtures, and the hour of the ledger

The `outvoted` scene creates a third fixture as the guard's `check` input (Arbitrum), so all three sources vote. The fixtures replay Monday 21 Dec 2026 at 10:30 New York, which sets the market state and session start. The check source's vote, however, is gated by the guard on the **testnet ledger's own time** (`orbit7_session::is_regular(now)` in `fresh()`), which no fixture can change. So:

- In regular NYSE hours (09:30–16:00 New York on trading days) the chain matches the Lab: a wrong Coinbase price is outvoted and NVDA is priced at $100.00.
- Off-hours, weekends and holidays, Arbitrum sits out. Only Coinbase and Binance vote, so a wrong Coinbase price beyond 1% is held (reason 9). Within 1% it is used. The Lab says so before the run and on the receipt.

`labModel.evaluate` mirrors the guard's `vote()` (the middle of three, the first of two, truncated gap; `web/src/vote.ts`) and also returns the off-hours answer; the probe reads the verdict's ledger close time, applies `isRegular` (a port of `is_regular`, checked against the Rust function on 58,400 timestamps) and compares the receipt with the matching prediction. When the verdict prices NVDA, the probe also records a `checked_prices` call, whose return value is the agreed price list. The guard copy's config uses `Unpinned` and `Unchecked`.

```sh
node --experimental-strip-types tools/lab.mjs outvoted 10200 --submit
node --experimental-strip-types tools/lab.mjs outvoted 11000 --submit
node --experimental-strip-types tools/lab.mjs outvoted 11000 --both --submit
```

Recorded on 22 Dec 2026 around 00:35 UTC (19:35 New York on the 21st, off-hours), on a copy of the live guard, all matching the prediction:

| Run | Result | Transactions |
| --- | --- | --- |
| Coinbase $101.00 (within 1%) | NVDA priced at $101.00: Arbitrum sat out, so the first of two sources prices | [verdict](https://stellar.expert/explorer/testnet/tx/75488c4721ad68e4289950aa80bb45b565e476608eaa5d982523b4da2998b63b), [prices](https://stellar.expert/explorer/testnet/tx/060761a51de1e4f17c2bb567444fb268838756236853437c550f5a9dd9d0e285) |
| Coinbase $110.00 (beyond 1%) | Held, reason 9: off-hours, Arbitrum sat out | [verdict](https://stellar.expert/explorer/testnet/tx/20e76f0d619f3c44831802fc638095b59949617839b26b0ef6339f1df79a32ac) |
| Coinbase $110.00, Binance $90.00 | Held, reason 9 | [verdict](https://stellar.expert/explorer/testnet/tx/6bc5ace7ccfa24cfd9fc846ad2fbd05eb718e82869ff9683c81974329e7f5881) |

Recorded in regular hours on Monday 21 Dec 2026 at 10:40 New York, on the guard before the current one (3% limit) ([`deployments/lab-outvoted-testnet.json`](../deployments/lab-outvoted-testnet.json)):

| Run | Result | Transactions |
| --- | --- | --- |
| Coinbase $110.00, regular hours | NVDA priced at $100.00 by Binance + Arbitrum: Coinbase outvoted | [verdict](https://stellar.expert/explorer/testnet/tx/7ff65efc9437990ca0f96ab0c205da7bceff1ef383f14a5cadc679e389b9f29d), [prices](https://stellar.expert/explorer/testnet/tx/dfd2d2b6b529b90c33defc444b32ad7bc297f47d7a8d65c36c12f3c4f11735c4) |

The same rule on a copy of the whole market is [scenario step 3](evidence.md#the-guard-refusing-on-chain-scripted), and `cargo test -p orbit7-lab-fixture` runs the three fixtures against the guard at a Monday and a Saturday ledger.

## Recorded early close

[This transaction](https://stellar.expert/explorer/testnet/tx/b885976206190a4a6816c6c80849c5d06f42f0c7be0f74620e34710d56df7bae) replays the start of the 13:00 New York early close on Dec 24, 2026. Both inputs agree. The fixture clock reports state 3, so PriceGuard returns reason 4 (closed). The guard and fixture addresses are recorded in [lab-testnet.json](../deployments/lab-testnet.json).

Run `node tools/lab-verify.mjs` to compare the deployed code against the local fixture and the app’s guard, inspect the isolated configuration (fixture pair, idle third source, no pin, no dollar check) and repeat the verdict through read-only calls. The script also checks the original transaction while available in the RPC history.

## Tests

```sh
node --experimental-strip-types --test web/tests/lab.test.mjs
cargo test -p orbit7-lab-fixture
npm run e2e -w web -- -g "lab stays usable"
```

The Rust harness calls the actual PriceGuard contract against fixtures at a Saturday ledger timestamp. It checks both sides of confirmation expiry, Sunday reopening, early close, mismatched feeds and a stale quote. For One source wrong it runs three fixtures at a Monday 10:30 ledger (outvoted, and two wrong sources held) and at a Saturday ledger (the check sits out).
