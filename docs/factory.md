# Launch a custom Orbit7 index

The factory creates a separate Soroban vault and SEP-41 token for each creator and ticker. Each vault has its own inventory, LP shares, order queue and exposure limits. The original sMAG7 vault continues to use its original code. A custom ticker cannot be posted to the existing sMAG7 Blend pool.

## Try it

Use the Index Factory in Studio to choose a basket, set the base fee, choose the minimum number of days between rebalances and seed the pool. Review the plan and approve the transaction using a testnet account with enough Circle testnet USDC. Anyone can find the vault again with the **creator address and ticker**. Two creators can choose the same ticker. Check the contract ID before interacting.

To run from a terminal, use Node 22.12+ and run `npm ci` in the repository root. Use the supplied [example plan](factory-example.json) or export a plan from Studio. The first command validates locally. The second spends the specified test USDC from a funded Stellar CLI identity.

```sh
npm run factory -- create --plan docs/factory-example.json
npm run factory -- create --plan docs/factory-example.json --source my-testnet-id --send
```

To exercise the workflow without keeping a key, replace `--source my-testnet-id` with `--ephemeral`. The script uses Friendbot test XLM to buy the seed on the testnet DEX. This demo mode supports up to 1,000 test USDC. The disposable creator loses access to the initial LP shares and pause switch when the process exits. A later launch with another disposable key has a different creator and vault address.

## Rules

| Input | Enforced by the contracts |
| --- | --- |
| Ticker | Lowercase s followed by 2–9 uppercase ASCII letters or digits. sMAG7 is reserved. |
| Stocks | 2–7 distinct entries from AAPL, MSFT, NVDA, AMZN, META, TSLA and GOOGL |
| Target weights | Positive whole basis points, in component order, totaling 10,000 |
| Initial liquidity | 25–1,000,000 whole test USDC. The plan expresses whole dollars. The contract receives base units with seven decimals. |
| Base trading fee | 0–100 basis points per fill. Buy surcharge varies from 0 to 100 additional basis points. |
| Minimum interval | 1–365 whole days. The plan expresses seconds. Rebalance is permissionless and must be invoked. |
| Launch NAV | 100 dollars, rounded down per component at 12 decimals of units |
| Per-order limit | 1,000 dollars |
| Issuance limit | Up to 80% of LP equity, reduced with increasing feed disagreement |
| Settlement | A live primary confirmation at least 20 seconds after placement, with PriceGuard passing on the basket |

`create(creator, spec, seed)` requires creator authorization. The factory pins the vault WASM hash, guard and dollar token at deployment. It uses the hash of the XDR pair (creator, ticker) as the salt. In one transaction it deploys the vault, calls `start_weighted`, deposits the seed from the creator and registers the contract address. Failure at any step reverts the entire launch. The creator can pause buys and deposits. The vault exposes the original order and LP methods plus `target_weights()` and `risk_info()`. The factory emits a `created` event and provides `lookup(creator, symbol)`.

A launch needs a live price verdict for every chosen asset. A guard hold or insufficient balance prevents launch. The CLI can still validate a plan offline. Error codes 201–204 respectively indicate an invalid specification, invalid seed, duplicate ticker for that creator or invalid factory template.

## Reproduce the deployment

Build with the pinned Rust toolchain and Stellar CLI 30.0.1. The host integration test uses both release WASMs with a controlled price source. It verifies rejection and rollback when a transfer fails, a successful retry, registration, token metadata, the risk policy and LP balances.

```sh
cargo test -p orbit7-weighted -p orbit7-factory
stellar contract build --package orbit7-weighted
stellar contract build --package orbit7-factory
cargo test -p orbit7-factory -- --ignored
npm run factory -- deploy
npm run factory -- deploy --out /tmp/new-factory.json --ephemeral --send
npm run factory -- create --out /tmp/new-factory.json --plan docs/factory-example.json --ephemeral --send
```

The default record is `deployments/factory-testnet.json`. Supply `--out` for an independent deployment. `deploy --reuse-code` keeps the factory and vault code of the current record (read from testnet by hash, so `npm run build:deployed` still reproduces it) and pins the current guard and dollar from `deployments/testnet.json`. `create` refuses a record whose guard or dollar differs from the market deployment, reads the guard verdict for the plan's stocks before any key or funds move, and stops while the market is closed. `create --record <file>` writes the launch receipt. The CLI refuses a non-testnet passphrase. Check the recorded hashes against a local build before using a deployment from an untrusted source.

This is synthetic testnet exposure. Rising prices reduce LP equity. A fee reserve and tighter issuance limits cannot guarantee redemptions at NAV. No stock purchases or external hedges occur during launch.

## Inspect the deployed example

The [testnet sAI vault](https://stellar.expert/explorer/testnet/contract/CCNVLC2ALVCKLU3BVBMQS5XB2PU54RU2A7EQNVU2MPI7L34FD3TOYOKG) launched with 50% NVDA, 30% MSFT and 20% GOOGL. A disposable development account deposited 100 test USDC (0.1 LP share of it stays locked). These transactions are scripted test evidence and carry no user adoption claim.

- [Factory deployment](https://stellar.expert/explorer/testnet/tx/cce10e8d49d603b5b901cb7658500471d9af7fb76403077f5fc40244d0c59d2e)
- [USDC purchase with test XLM](https://stellar.expert/explorer/testnet/tx/be3691899edf2fd60fa24bb1b68949d763ff4f530450709f49c174b96c575a28)
- [Create, launch and seed](https://stellar.expert/explorer/testnet/tx/d1822ec0c284f5f8b577b1bbf13013190778cb0a279ec1b2073caf9e63fb1ffc)

Run `node tools/factory-verify.mjs` to compare this example to the registry, factory configuration, plan and on-chain WASM. If local release artifacts exist the command compares those too. Testnet resets can erase the live example. The local host test remains usable offline after dependencies have been installed.

## Live testnet round trip

A second disposable account bought sAI and sold the full balance. [Machine-readable receipt](../deployments/factory-roundtrip-testnet.json) amounts for cash, shares and reserve use seven decimal places. This is a scripted test. The test account held 25 test USDC before trading, 0.2492500 sAI after the buy and 24.8502250 test USDC after the sale.

| State | Next buy fee | Sell fee | Locked fee reserve |
| --- | ---: | ---: | ---: |
| Before trade | 30 bps | 30 bps | 0 USDC |
| [Buy order](https://stellar.expert/explorer/testnet/tx/e31650b13fff2eb2ae4fd8f3c62108545d1199411c3a8fa1d001e5d7a6b365aa) [settled](https://stellar.expert/explorer/testnet/tx/8a4e190d301b2c1501f362520f6209eb2587afc8c08f6143f4f3c2d7b229b415) | 40 bps | 30 bps | 0.015 USDC |
| [Sell order](https://stellar.expert/explorer/testnet/tx/aefeea436afa41dab9af4c28aba3696c79409c1426730bc349a33264a6260cac) [settled](https://stellar.expert/explorer/testnet/tx/766518636d3ff9796cffc93c4e8d95842db19060cdf965b6e1a73e5ab51edffc) | 30 bps | 30 bps | 0 USDC |

`node tools/factory-smoke.mjs --send` repeats the round trip with a new temporary account. It needs the market open, passing prices and enough unused capacity. Later results depend on prices and pool activity.
