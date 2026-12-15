# Two-of-three price confirmations

Each of two Soroban relays tracks one feed family. One follows the tokenized-stock NAV feeds on Base. The other follows US stock feeds on Arbitrum. Each requires two authenticated confirmations of the same seven-stock snapshot. A new PriceGuard consumes their `quotes` and `assets` methods. Its clock, 3% cross-source limit, 300-second confirmation age and two-day check round limit still apply.

The existing public vault and Blend pool continue to use their original guard. A vault must explicitly select the new guard at deployment to use quorum prices.

## What a confirmation means

- `post(signer, observed_at, posts)` requires Stellar authorization for that signer. This binds the account to the invoked contract and arguments. Each of the three distinct addresses has one replaceable vote per relay.
- A worker reads the closed ledger timestamp **before** querying the source. The contract takes only observations since deployment, no more than 45 seconds old and strictly newer than that signer's previous observation.
- Two reports must agree exactly on every ticker, price, round ID and source timestamp, in order. Two identical prices determine the median of three even if the third operator disagrees. Three different prices produce no consensus. A change of round requires advancing both the ID and the source timestamp. A single accepted step can move the price at most 30%.
- `checked_at` is the older observation in the newest matching pair. Echoing one peer's old report cannot extend freshness. On a split the last confirmed prices retain their timestamp. PriceGuard will refuse them after 300 seconds. Before the first confirmation the relay raises `NotReady`.
- `post` returns false when a vote is recorded without advancing the confirmation. A true result emits a `quorum` event with all confirmed quotes, their confirmation timestamp and a bit mask of agreeing operators. Bits 1, 2 and 4 correspond to the three addresses in configuration order.

Two colluding operators can fabricate both feeds. The source rounds are operator attestations, with no cryptographic proof from Chainlink. Independent control of keys, infrastructure and RPC endpoints remains an operational requirement. Changing signers or recovering from a legitimate jump beyond 30% requires redeployment. There is no admin bypass.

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

The [saved exercise](../deployments/quorum-proof.json) completed on December 15 at 16:15 UTC. With signer C offline, the isolated [guard](https://stellar.expert/explorer/testnet/contract/CAIC2OVVGMOTD26XG6KMCW5SREOV6ZINN2AE4JKO7CINMACC2LQWPVPX) accepted both seven-stock snapshots with a maximum gap of 49 basis points. The signers stopped after the exercise, so those confirmations are now historical.

| Scripted feed | Vote A | Vote B |
| --- | --- | --- |
| Index | [Waiting](https://stellar.expert/explorer/testnet/tx/816fadd39cdb7953f02ac856435577887a91c04a0253f2db710e9546a1ac2eea) | [Confirmed](https://stellar.expert/explorer/testnet/tx/640c42510b53b8ca7c5c3fc6c06a0ae2470642a2b0471ca7bca1ed5852305ea6) |
| Check | [Confirmed](https://stellar.expert/explorer/testnet/tx/4fae341b473605df42c5ff0727db1e2eb6a89fb3c5328b09689bf12f575af9e1) | [Waiting](https://stellar.expert/explorer/testnet/tx/29825bcf3c99f55be53d084b76b246c847638e9bd463eeb154fa44ea15d61c9c) |

## Run separate operators on testnet

Have each operator generate and fund their own testnet key, then collect only the three public addresses. The deployer needs a funded Stellar CLI identity. Replace the example variables with the operators' public addresses and the deployer's local alias.

```sh
QUORUM_SIGNERS="$PUBLIC_A,$PUBLIC_B,$PUBLIC_C" QUORUM_DEPLOYER=orbit7-admin node tools/quorum.mjs deploy
```

The deployer writes `deployments/quorum-testnet.json`. Use `QUORUM_FILE` to choose another path. Deployment refuses to overwrite an existing manifest. Distribute the verified public manifest to the operators. Each should compare its quorum SHA-256 against a local build and independently check the listed keys and contract addresses. Each process checks on-chain relay code, configuration, feed descriptions and decimals.

On each operator host configure `QUORUM_SECRET` in the environment from its secret manager. Set independent `BASE_RPC_URL`, `ARBITRUM_RPC_URL` and `STELLAR_RPC_URL` where available. Then run one of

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
