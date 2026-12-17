# Two-of-three price confirmations

Each of two Soroban relays tracks one feed family. One follows the tokenized-stock NAV feeds on Base. The other follows US stock feeds on Arbitrum. Each requires two authenticated confirmations of the same seven-stock snapshot. A new PriceGuard consumes their `quotes` and `assets` methods. Its clock, 3% cross-source limit, 300-second confirmation age and two-day check round limit still apply.

The existing public vault and Blend pool continue to use their original guard. A vault must explicitly select the new guard at deployment to use quorum prices.

## What a confirmation means

- `post(signer, observed_at, posts)` requires Stellar authorization for that signer. This binds the account to the invoked contract and arguments. Each of the three distinct addresses has one replaceable vote per relay.
- A worker reads the closed ledger timestamp **before** querying the source. The contract takes only observations since deployment, no more than 45 seconds old and strictly newer than that signer's previous observation.
- Two reports must agree exactly on every ticker, price, round ID and source timestamp, in order. Two identical prices determine the median of three even if the third operator disagrees. Three different prices produce no consensus. A change of round requires advancing both the ID and the source timestamp. A step that moves any price more than 30% needs all three operators.
- `checked_at` is the older observation in the newest matching pair. Echoing one peer's old report cannot extend freshness. On a split the last confirmed prices retain their timestamp. PriceGuard will refuse them after 300 seconds. Before the first confirmation the relay raises `NotReady`.
- `post` returns false when a vote is recorded without advancing the confirmation. A true result emits a `quorum` event with all confirmed quotes, their confirmation timestamp and a bit mask of agreeing operators. Bits 1, 2 and 4 correspond to the three addresses in configuration order.

Two colluding operators can fabricate both feeds. The source rounds are operator attestations, with no cryptographic proof from Chainlink. Independent control of keys, infrastructure and RPC endpoints remains an operational requirement. Changing signers requires redeployment. There is no admin bypass. A snapshot that moves any price more than 30% from the confirmed one is recorded but needs all three signers to confirm, so a real gap (an outage, an earnings move, a split) does not stop the feed for good, and two signers alone cannot push one.

## Live feed failover on Stellar testnet

[Public deployment](../deployments/quorum-live-manifest.json) · [observations and transaction IDs](../deployments/quorum-live.json) · [systemd operator guide](../ops/quorum/README.md)

On 17 December 2026 UTC, three disposable signer processes on a single host separately queried Chainlink on Base and Arbitrum. Each generated a key locally in memory and independently verified chain IDs, feed descriptions and decimals. A fourth disposable account deployed two relay instances, a clock and a guard, and recorded both guard decisions. The observations used real Chainlink prices. These processes shared a machine and public RPC endpoints, so this test demonstrates a process outage only. It does not establish independent ownership of operators or network infrastructure.

| Phase | Index feed | Check feed | Largest gap | On-chain result |
| --- | --- | --- | ---: | --- |
| All online | A, B, C | A, B, C | 2.32% | [Accepted at ledger 6292225](https://stellar.expert/explorer/testnet/tx/42d0e0d8be8c6d2c937f66968954a6527818ebe43e122993cc1d2e5db11258c0) |
| C stopped | A, B | A, B | 2.32% | [Accepted at ledger 6292240](https://stellar.expert/explorer/testnet/tx/70e73ef72ea36a952777f3c092fb5a18ec1e13e7a6e6d0ae34039652781bb28a) |

After the first result the coordinator stopped C and waited for its votes to fall outside the 45-second window. Index confirmation advanced 80 seconds and check confirmation advanced 75 seconds. Both participant masks changed from 7 to 3. C's last-seen timestamps stayed fixed. The [index vote](https://stellar.expert/explorer/testnet/tx/47dce68ff4084e9e844d93720ffa50292bea763e04cd64a2265c7ef7743ef584) and [check vote](https://stellar.expert/explorer/testnet/tx/03fe88e5a810a27aac3e2b02c61fcd3b9ab5965b2c0f9dc0c78469af86972471) confirmed the second set of prices. The on-chain counters include deployment and waiting time. The two phases are a bounded exercise and do not measure steady-state uptime.

A [separate factory](../deployments/threshold-factory.json) used the guard during its fresh interval. A [new sAI vault](https://stellar.expert/explorer/testnet/tx/801a34f5580238a3292d572561635c393f19bede72c97a029a7a73fb0c6a0beb) was created with that factory. All three processes have stopped and their keys were discarded. The last confirmation is valid only through 05:25:19 UTC on 17 December 2026. This makes the opt-in vault a historical example with no subsequent price updates. The original sMAG7 vault and regular Studio factory remain on their previous guard.

The health check returned exit 0 for signer A while recent and exit 2 for signer C after its silence exceeded 120 seconds, even with the two feeds still accepted. The included operator service checks its configured identity, so two healthy peers cannot mask a local outage.

### Verification

```sh
node tools/quorum-live-check.mjs
node tools/quorum-live-check.mjs --offline
QUORUM_FILE=deployments/quorum-live-manifest.json node tools/quorum.mjs status
```

The first command reads the ten signed submissions, two verdict receipts, WASM hashes, contract configuration and final signer timestamps. It checks the confirmed values and source times against 28 historical Chainlink observations covering seven assets, two chains and two phases. This check requires receipts to remain in the Stellar testnet RPC history. The offline command checks the recorded data's internal consistency only. The status command reports present-time freshness and returns 2 once the temporary relays are stale.

To repeat the live exercise in a separate checkout, run `npm run build:deployed` and then `node tools/quorum-live.mjs --send`. It spends test XLM from Friendbot accounts, starts and stops three workers, and replaces both local live-record files. For other runs the guard may refuse prices due to trading hours or source disagreement. The script never writes to the original vault, public relays, or the earlier synthetic test.

## Reproduce the checks

From the repository root, with the pinned toolchain, Stellar CLI 30.0.1 and npm dependencies installed, run

```sh
cargo test -p orbit7-quorum
stellar contract build --package orbit7-quorum
node --test tools/quorum.test.mjs
node tools/quorum-replay.mjs
```

The replay uses both checked-in feed archives from November 30 through December 12, 2026. It models one read per operator every 30 seconds, staggered by 10 seconds, with zero RPC or transaction delay. It counts **confirmation freshness only** during the archive's feed hours, excluding the initial minute. It does not apply the price-gap rule or simulate order fills.

| Scenario | Stale samples out of 86,394 | Longest stale stretch |
| --- | ---: | ---: |
| Three operators | 0 | 0 s |
| One operator offline throughout | 0 | 0 s |
| Two offline for one hour on Dec 2 at 15:00 UTC | 331 | 3,310 s |

These are model outputs. Actual service availability depends on operator uptime and finality.

## Isolated testnet exercise

```sh
stellar contract build
node tools/quorum-proof.mjs --send
```

This exercise writes `deployments/quorum-proof.json` using two throwaway Friendbot accounts and an offline third signer. It deploys fresh copies of the clock, price guard and both relays. Each relay receives two votes for scripted prices. The first must report no confirmation, the second must confirm, and the third member's last observation must remain zero. Both keys are generated in a single process and discarded. This exercises the protocol with synthetic data and provides no evidence of independent operation. Re-running replaces the local proof. A closed market yields guard reason 4.

Run `node tools/quorum-check.mjs` to check the saved proof against Stellar RPC while the four vote transactions remain in its retention window. This reads both deployed binaries and verifies the target contract, signer set, matching snapshots and false-then-true return values independently of the submission script.

The [saved exercise](../deployments/quorum-proof.json) completed on December 17 at 05:11 UTC. With signer C offline, the isolated [guard](https://stellar.expert/explorer/testnet/contract/CB2IX6CBBCTNGCOKJNUAIBCMW22MSH3LEGITVNAMNP3D46ZULSCOZSE5) accepted both seven-stock snapshots with a maximum gap of 49 basis points. The signers stopped after the exercise, so those confirmations are now historical.

| Scripted feed | Vote A | Vote B |
| --- | --- | --- |
| Index | [Waiting](https://stellar.expert/explorer/testnet/tx/423dd351fe76fb7a392a95ff82bf67836ecc623c743f44f745a22043abdbabdd) | [Confirmed](https://stellar.expert/explorer/testnet/tx/87b820634390c96ba43b5e9134a90293a6128ee5fd2e2f238e65a0c11712fea5) |
| Check | [Confirmed](https://stellar.expert/explorer/testnet/tx/9170f907d0acaebf0b1841a6346b192305fb5ef2bd33a68816d85eadefe9b089) | [Waiting](https://stellar.expert/explorer/testnet/tx/194bd9636c4dfa4072e946b52be51fbba766f18da9b7b461f5d12295f2ab8e4a) |

## Run separate operators on testnet

Have each operator generate and fund their own testnet key, then collect only the three public addresses. The deployer needs a funded Stellar CLI identity. Replace the example variables with the operators' public addresses and the deployer's local alias.

```sh
QUORUM_SIGNERS="$PUBLIC_A,$PUBLIC_B,$PUBLIC_C" QUORUM_DEPLOYER=orbit7-admin node tools/quorum.mjs deploy
```

The deployer writes `deployments/quorum-testnet.json`. Use `QUORUM_FILE` to choose another path. Deployment refuses to overwrite an existing manifest. Distribute the verified public manifest to the operators. Each should compare its quorum SHA-256 against a local build and independently check the listed keys and contract addresses. Each process checks on-chain relay code, configuration, feed descriptions and decimals.

On each operator host configure `QUORUM_SECRET_FILE` to point to a read-only credential. A direct `QUORUM_SECRET` from a secret manager is also supported. Use one key source per process. Set `QUORUM_OPERATOR_PUBLIC` to check against the expected account. Follow the [systemd guide](../ops/quorum/README.md) for startup, health checks and maintenance. Set independent `BASE_RPC_URL`, `ARBITRUM_RPC_URL` and `STELLAR_RPC_URL` where available. Then run one of

```sh
node tools/quorum.mjs once
node tools/quorum.mjs run
```

The worker serializes its two sends to avoid account sequence conflicts and discards failed observations. Loop mode takes a new snapshot on the next cycle. A worker does not settle orders. The vault or an external caller must still trigger settlement.

Anyone with the public manifest can query

```sh
node tools/quorum.mjs status
```

The output reports the last agreeing operators, confirmation age, guard verdict once initialized, and participation per signer. Participation measures UTC minutes containing at least one accepted observation divided by minutes since deployment, including partial minutes. It counts dissenting votes. Confirmation coverage counts minutes when the agreement timestamp advanced. Neither metric represents trading uptime. Exit status 2 means a relay has no confirmation or the confirmation is stale. Status 1 means a configuration, RPC or processing error.

## Point a separate factory at the new guard

Inspect the deployment manifest, compare the WASM hashes, and run the public status check above. Use the guard ID from the deployment with operating signers. The one-shot proof has expired snapshots. Its keys were discarded.

```sh
export GUARD_ID="$(node -p 'require("./deployments/quorum-testnet.json").contracts.guard')"
npm run factory -- deploy --out deployments/factory-quorum.json --source orbit7-admin
npm run factory -- deploy --out deployments/factory-quorum.json --source orbit7-admin --send
npm run factory -- create --out deployments/factory-quorum.json --plan docs/factory-example.json --source orbit7-admin --send
```

The first command after the export shows the deployment plan. The two `--send` commands deploy a new factory and spend 100 test USDC on the new seed. The default Studio UI remains pinned to its original factory. Keep the separate manifest and use the CLI for this deployment.

## Separate sMAG7 candidate

The index guard is a constructor argument. A new deployment has its own supply, balances and liquidity. The original public sMAG7 and Blend reserve keep their original addresses and trust model. Never send the candidate to that reserve.

Use `node tools/quorum-index.mjs plan <manifest> <public-admin-address>` for a local configuration preview. This checks key and contract separation and pins the public sMAG7 risk limits. It does not establish signer ownership. For a read-only preflight, build the contracts and use `check` in place of `plan`. It compares local WASM digests, on-chain configuration, vote masks, confirmation ages and the seven-price verdict. The historical exercise above is stale by design and cannot pass the freshness gate.

Only after independent operators control the keys and run the workers, an authorized deployer can run `node tools/quorum-index.mjs deploy <manifest> <CLI-alias>` on testnet. This spends test XLM, records the candidate in `deployments/quorum-index-testnet.json`, checks its bytecode, repeats the price checks and calls start. A deployment can exist even if a later check fails. Inspect the saved address and transaction history before retrying. The command makes no deposits and does not change the web app, original contracts or lending pool. Independently confirm the signer identities, fund separate liquidity and review any proposed lending integration before promotion.
