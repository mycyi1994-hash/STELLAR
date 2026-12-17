# LP hedge worker on Stellar testnet

A weighted Orbit7 index makes its LPs short the basket that holders own. The worker reads an LP address, calculates that LP’s share of the outstanding basket, then trades the difference between the desired long position and the operator’s mock inventory. **A real Soroban transaction executes the exchange on testnet. The stock tokens and cash are mock assets with no value.** No broker, redeemable securities or mainnet assets are connected.

The exposure is held outside the pool. It never adds backing to holder claims and cannot recapitalize the pool. An external hedge can fail to track an index through market closures, execution costs, rebalance delays or an insolvent pool. This example demonstrates position adjustment, not economic protection.

## Recorded run

Two disposable accounts funded a separate [weighted vault](https://stellar.expert/explorer/testnet/contract/CBSU7V5F5XZVLL7DP6XKEXCB557ERGH74MSCX76VOSSJWTHT6L3J2UR2) using the same guarded code as Studio. The target basket was 60% NVIDIA and 40% Microsoft. The LP being tracked owned 150 of 200 LP units. A 40 test USDC buy settled into 0.3988 index units. We chose 75% coverage of the tracked LP’s 75% share. The resulting exposure before per-stock rounding was 0.224325 index units.

| Testnet step | Observable result |
| --- | --- |
| [Buy settled](https://stellar.expert/explorer/testnet/tx/9f7fcee3ca486d990dc547ab5d0ca45d45f33525eda241dcdb21dbd2852f9185) | The index had outstanding supply |
| [Worker opened the hedge](https://stellar.expert/explorer/testnet/tx/1550b29bcaff954521edc3b9340e971b53c6bbba87dc3b9a641676c6eabafe03) | One basket swap spent 22.4549308 H7USD for 0.1067676 H7NVDA and 0.0210305 H7MSFT |
| Worker ran again with identical exposure | No order was needed. The nonce did not advance |
| [Sale settled](https://stellar.expert/explorer/testnet/tx/03dbd36e1cfd0cd7fdc309b4f93068a7934f8bec916827fb360846e861258917) | Outstanding supply returned to zero |
| [Worker sold both legs](https://stellar.expert/explorer/testnet/tx/7d641319d0af74a8372574357e8b4b1f6299229013e914229f8646b6beb216f4) | 22.4100656 H7USD returned. Both balances are zero. Total round-trip cost was 0.0448652 H7USD |
| [Operator halted the venue](https://stellar.expert/explorer/testnet/tx/793ad9ddd7b3a615cf9a5f11fbe40b3af079f149d2fd9efc5f10c651e851feb4) | The final worker cycle abstained |

All participants were scripted. The [proof](../deployments/hedge-testnet.json) includes the operator, LP, mock issuer, venue, token addresses, eight-decimal prices, twelve-decimal quantities per index token and seven-decimal balances. No keys were saved. The demonstration venue stays halted.

## Reproduce and verify

Use Node 22.12+, the pinned Rust toolchain and Stellar CLI 30.0.1 with its optimizer. Run commands at the repository root.

```sh
npm ci
stellar contract build --package orbit7-hedge --locked --optimize=true
cargo test -p orbit7-hedge
node --test tools/hedge.test.mjs
node tools/hedge-check.mjs
node tools/hedge-check.mjs --rpc
node tools/hedge.mjs demo
node tools/hedge.mjs demo --send --file my-hedge-run.json
```

The offline checker recomputes each position and signed cash flow. The read-only RPC check verifies code hashes, owner, mock asset IDs, Ed25519 signatures, transaction arguments, executed plans, halted state and zero stock balances. A testnet reset or expired RPC history can prevent this check.

The first demo command is offline. Adding `--send` creates fresh testnet keys, obtains Friendbot funds, and buys test USDC on the Stellar testnet DEX. It deploys a new weighted vault from the registered template hash and reads the existing guard. The worker’s test exchange trades mock assets only. No previous LP’s balance, vault or price config is changed. Allow several minutes and use a live session with qualifying prices. The run discards temporary keys when it exits.

## Run an operator

Use a separate funded testnet key as `HEDGE_TESTNET_SECRET` in a secret manager. The worker needs this test signer only for `--send`. The LP address can be a wallet or contract. It never has to sign a hedge. If the operator tracks another LP, the operator’s mock wallet receives the inventory. The position does not belong to that other address.

Choose a deployed Studio weighted vault matching the approved WASM hash, market guard and test USDC in [the factory record](../deployments/factory-testnet.json). Provide its address and the LP’s public address in the two variables used below.

```sh
node tools/hedge.mjs setup --file operator.json --vault "$VAULT" --lp "$LP" --coverage-bps 7500 --max-order 100 --max-day 500
node tools/hedge.mjs setup --file operator.json --vault "$VAULT" --lp "$LP" --coverage-bps 7500 --max-order 100 --max-day 500 --send
node tools/hedge.mjs status --file operator.json
node tools/hedge.mjs resume --file operator.json --send
node tools/hedge.mjs once --file operator.json
node tools/hedge.mjs run --file operator.json --interval 30 --journal operator.jsonl --send
```

Setup creates an isolated mock issuer, stock and cash trustlines, an immutable exchange contract and a funded inventory. It writes a public operator manifest. Keep it separate from keys. Setup refuses to replace an existing manifest and starts halted. The operator initially has 10,000 mock dollars and no stocks. The venue has 10,000 mock dollars and 1,000 of each mock stock.

The worker processes one complete cycle before waiting for the next interval. The minimum interval is 15 seconds. `once` and `run` preview without signing unless enabled. `once --send` executes one adjustment. The optional journal records amounts, resulting balances and transaction hashes. Use one process per signer. SIGINT or SIGTERM stops local polling without reversing transactions already submitted. In a separate terminal, use the same dedicated operator and manifest to disable execution on the ledger.

```sh
node tools/hedge.mjs halt --file operator.json --send
node tools/hedge.mjs status --file operator.json
```

Verify `state.halted` after the halt. A transaction submitted before the halt may settle first. Halting does not unwind the existing position. To restart, run `resume --send`, then start the worker again. Unexpected preflight errors and uncertain transaction outcomes stop the loop. Check the ledger before restarting. Every cycle recomputes current balances and never blindly replays an old order.

## Execution rules

- Each component’s target is the LP fraction of total supply multiplied by coverage and the vault’s units per index token. Integer divisions round down at the LP share, coverage and token-unit stages. Changes in supply, LP ownership and target units all affect the next cycle.
- A new quote is checked against the vault during execution. The guard must be live, entries enabled, the feed session open, maximum price disagreement at most 3%, and the oldest **confirmation** at most 180 seconds old. An unchanged source round can predate its most recent confirmation.
- Signed quotes expire after 90 seconds. A trade must keep the same targets, assets and initial inventory. The maximum price drift is 50 bps per stock. A 10 bps spread applies on each side. A move of less than one positive cash unit on a sale can leave untradeable dust.
- One transaction exchanges every leg or rolls back. Both a daily gross-turnover budget (UTC) and per-basket budget count both buys and sells, including offsetting legs. A limit can block a closing order. The venue never substitutes a partial fill.
- An owner signature, a strictly checked nonce and a 15-second cooldown prevent duplicate execution. Every halt or resume also advances the nonce. Zero delta creates no transaction. The operator does not control withdrawals from the tracked vault.
- The asset issuer is disposable. If the worker exceeds available mock inventory, the transaction fails. The mock venue has no operator reserve-withdrawal function. Recreate it to change policy or replenish the test environment. This is a test-only demonstration.

## Continuous deployment

[The service unit](../ops/hedge/orbit7-hedge.service) runs the testnet worker under a dynamic identity. It assumes the built repository is in `/opt/orbit7`, Node 22.12+ is on the system PATH, and the dedicated operator created the manifest at `/etc/orbit7/hedge.json`. The service reads the public manifest and uses a systemd credential from the root-only file `/etc/orbit7/hedge.secret`. The CLI also accepts `HEDGE_TESTNET_SECRET_FILE` directly. Choose only one key source.

Start with the venue halted. Check `status`, inspect the LP and both limits, then use the explicit resume action with the dedicated operator. The service takes an exclusive lock and journals signed actions under `/var/lib/orbit7-hedge`. If the last submission becomes uncertain, the service exits and stays stopped. Inspect the journal, contract nonce and actual balances before restarting. To pause, first stop the service and confirm its process exited. Then submit the on-chain halt with the same operator and verify it. The service cannot sign for the LP or change the underlying vault.
