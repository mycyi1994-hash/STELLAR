# Guard lab

Open **Studio → Guard lab** or append `#studio/lab` to the app URL. Play the 77-second tour, pick a scene, or move the slider. The colored strip samples the outcome at 60 inputs. The result below it uses the exact selected value. A comparison button crosses the decision boundary and a second click restores the preset.

The local simulation runs without a wallet, a market session or an RPC response. Each case varies one input. The recorded testnet links are separate historical transactions and stay fixed as you adjust the inputs.

| Scene | What changes | What determines the outcome |
| --- | --- | --- |
| Buy sMAG7 | USDC committed | In a fresh $300 LP pool at $100 NAV, a 30 bps fee stays with LPs. A fill above 80% of post-trade LP equity gets a full refund. |
| Weekend | Sunday 20 Dec 2026, New York time | The continuous feed session starts at 20:00. |
| One source wrong | Coinbase NVDA price in cents, at Monday 21 Dec 2026 10:30 New York | Three sources vote. Binance and Arbitrum stay at $100. Within 3% Coinbase and Binance agree and Coinbase's price is used; beyond 3% Binance and Arbitrum outvote it at $100.00. **Binance wrong too** moves Binance the other way: beyond 3% no two sources agree and NVDA is held (reason 9). |
| Price mismatch | NVDA check price in cents | The primary price is $100. The guard truncates the absolute difference divided by the check price to whole basis points, and holds above 300 bps. |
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

The `outvoted` scene creates a third fixture as the guard's `check` input (Arbitrum), so all three sources vote. The fixtures replay Monday 21 Dec 2026 at 10:30 New York, which sets the market state and session start. The check source's vote, however, is gated by the guard on the **testnet ledger's own time** (`orbit7_session::is_regular(now)` in `fresh()`, in both the deployed guard and this repo's newer one), which no fixture can change. So:

- In regular NYSE hours (09:30–16:00 New York on trading days) the chain matches the Lab: a wrong Coinbase price beyond 3% is outvoted and NVDA is priced at $100.00.
- Off-hours, weekends and holidays, Arbitrum sits out. Only Coinbase and Binance vote, so a wrong Coinbase price beyond 3% is held (reason 9), never used. The Lab says so before the run and on the receipt.

`labModel.evaluate` mirrors `judge()` (pair order, truncated gap, first source of the agreeing pair prices) and also returns the off-hours answer; the probe reads the verdict's ledger close time, applies `isRegular` (a port of `is_regular`, checked against the Rust function on 58,400 timestamps) and compares the receipt with the matching prediction. When the verdict prices NVDA, the probe also records a `prices` call, whose return value is the agreed price list. The guard copy's config uses `Unpinned` and `Unchecked`, which the deployed guard (no `verdict_and_sources`, single-relayer pins) and this repo's guard both accept.

```sh
node --experimental-strip-types tools/lab.mjs outvoted 10200 --submit
node --experimental-strip-types tools/lab.mjs outvoted 11000 --submit
node --experimental-strip-types tools/lab.mjs outvoted 11000 --both --submit
```

Recorded on Sunday 20 Dec 2026 around 13:07 UTC (08:07 New York, off-hours), all matching the prediction:

| Run | Result | Transactions |
| --- | --- | --- |
| Coinbase $102.00 (within 3%) | NVDA priced at $102.00 by Coinbase + Binance | [verdict](https://stellar.expert/explorer/testnet/tx/d6f12b03ce58d0e30e849cd0aef8070b58457685529c3e20000c3d1a4db75e05), [prices](https://stellar.expert/explorer/testnet/tx/169bd76cf4dce2f4fa16a9a4bbc4ccc325e2f905bf0b57bb63f66a4c5b3dd275) |
| Coinbase $110.00 (beyond 3%) | Held, reason 9: off-hours, Arbitrum sat out | [verdict](https://stellar.expert/explorer/testnet/tx/1b95dac063b49198e8bb76305105c9fc7b5cefd9688277361d1c4615908840cf) |
| Coinbase $110.00, Binance $90.00 | Held, reason 9 | [verdict](https://stellar.expert/explorer/testnet/tx/4fcff1a3f39b0f4079a021d4fefe8bd65b69f44e4a37cf2072daa8431ff2bf14) |

Recorded in regular hours on Monday 21 Dec 2026 at 10:40 New York ([`deployments/lab-outvoted-testnet.json`](../deployments/lab-outvoted-testnet.json)):

| Run | Result | Transactions |
| --- | --- | --- |
| Coinbase $110.00 (beyond 3%), regular hours | NVDA priced at $100.00 by Binance + Arbitrum: Coinbase outvoted | [verdict](https://stellar.expert/explorer/testnet/tx/7ff65efc9437990ca0f96ab0c205da7bceff1ef383f14a5cadc679e389b9f29d), [prices](https://stellar.expert/explorer/testnet/tx/dfd2d2b6b529b90c33defc444b32ad7bc297f47d7a8d65c36c12f3c4f11735c4) |

The same rule on the live market setup is [scenario step 3, Coinbase outvoted](https://stellar.expert/explorer/testnet/tx/2a8ae0bf17fa7a313133f3df1a635563f60ec13f3a212e020e6202d12ebd3c46), and `cargo test -p orbit7-lab-fixture` runs the three fixtures against the guard at a Monday and a Saturday ledger.

## Recorded early close

[This transaction](https://stellar.expert/explorer/testnet/tx/7de8befaa3f397dd0f33a465dccba7d661711ea6ea29a87afae27995cbd11850) replays the start of the 13:00 New York early close on Dec 24, 2026. Both inputs agree. The fixture clock reports state 3, so PriceGuard returns reason 4 (closed). The guard and fixture addresses are recorded in [lab-testnet.json](../deployments/lab-testnet.json).

Run `node tools/lab-verify.mjs` to compare the deployed code against the local fixture and the app’s guard, inspect the isolated configuration (fixture pair, idle third source, no pin, no dollar check) and repeat the verdict through read-only calls. The script also checks the original transaction while available in the RPC history.

## Tests

```sh
node --experimental-strip-types --test web/tests/lab.test.mjs
cargo test -p orbit7-lab-fixture
npm run e2e -w web -- -g "lab stays usable"
```

The Rust harness calls the actual PriceGuard contract against fixtures at a Saturday ledger timestamp. It checks both sides of confirmation expiry, Sunday reopening, early close, mismatched feeds and a stale quote. For One source wrong it runs three fixtures at a Monday 10:30 ledger (outvoted, and two wrong sources held) and at a Saturday ledger (the check sits out).
