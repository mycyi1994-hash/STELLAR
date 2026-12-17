# Redeem a basket in kind

The testnet experiment asks a concrete question. Can a holder redeem an exact set of tokens without waiting for stock quotes or asking a liquidity provider to pay out? [Basket](../contracts/backing/src/lib.rs) settles in units of each deposited token. All assets in the recorded runs are mock tokens with no monetary value. This experiment has its own contracts and has no effect on the live sMAG7 vault.

| Receipt | Holder deposits | Holder receives on redemption |
| --- | --- | --- |
| bTEST | 2–7 distinct SEP-41 tokens | The fixed quantity of each token per lot |
| hTEST | The same basket with one declared synthetic component | All components, including the synthetic token itself |

## Trace the testnet run

Each bTEST lot represents 0.25 O7MOCKA and 0.125 O7MOCKB. After each transaction the script reads supply, depositor balance and reserves from the contract. The [testnet record](../deployments/backing-testnet.json) includes the contract, issuer, WASM hash and transaction IDs. Stellar testnet can reset, so the commands below can create a fresh run.

| Transaction | Lots outstanding | O7MOCKA held | O7MOCKB held |
| --- | ---: | ---: | ---: |
| [Issue 8](https://stellar.expert/explorer/testnet/tx/8f79ce64507c0533380b5899fc48f4e065b00bef76a7ee318a97b9f0d7fe54ff) | 8 | 2 | 1 |
| [Redeem 3](https://stellar.expert/explorer/testnet/tx/41093ab44578878063f01aa99e667f919e5d49921d3250ed58997f487eb9eb8a) | 5 | 1.25 | 0.625 |
| [Redeem 5](https://stellar.expert/explorer/testnet/tx/1d4ea0d4d78ff5fe3911c769c15acc8c3a890d71b2e672f7b184fbde629c4735) | 0 | 0 | 0 |

A [second testnet run](../deployments/backing-hybrid-testnet.json) designated O7MOCKS as a simulated synthetic component. It followed the same sequence of [8 lots issued](https://stellar.expert/explorer/testnet/tx/13fabb8e20316d0af71823546d57bca01c26a8c57a20d7c6e4b486c53f155c5a), [3 redeemed](https://stellar.expert/explorer/testnet/tx/c5efe44bd773c3dfb25d5dee7e30add327329aebc773c92cb1a1fee16a164113) and [5 redeemed](https://stellar.expert/explorer/testnet/tx/4795f9ff286b7b1f629e1ae0dc676235947e49b691090c63b0dd1a1f1b394b55).

## Reproduce

Run at the repository root with the pinned Rust toolchain, Stellar CLI 30.0.1, Node 22.12+ and npm dependencies installed.

```sh
cargo test -p orbit7-backing
stellar contract build --package orbit7-backing
node tools/backing.mjs
node tools/backing.mjs --hybrid
node tools/backing-check.mjs
```

The [proof checker](../tools/backing-check.mjs) verifies the arithmetic, asset identities and, when built, the local WASM hash. Append `--rpc` to check both deployed code hashes and the six successful calls with their recipients and amounts against Stellar RPC while the transactions remain available. Historical reserve snapshots are local observations.

Both previews run offline and check the call arguments against the compiled WASM when present. To send transactions to Stellar testnet, append `--send` to either Node command. The [driver](../tools/backing.mjs) uses one Friendbot grant for a fresh depositor, creates an ephemeral issuer and wraps two new Stellar assets. It deploys the basket, issues eight receipts and redeems all of them. Only a successful run replaces the matching proof JSON in `deployments/`. The keys live in memory for that run only.

## Contract rules

- The constructor fixes each component address and quantity in atomic units. Each receipt has zero decimals, so even one lot redeems exactly. Holdings for a component must cover its quantity per lot multiplied by total supply.
- The holder authorizes `issue(holder, lots)` or `redeem(holder, lots)`. Transfers and mint or burn settle atomically. A shortfall on any leg stops both operations. A fee or changed transfer amount reverts the entire exchange.
- `legs()` returns the recipe. `reserves()` reports each token's actual balance and required units. Direct donations remain in the contract and do not change a lot's claim. SEP-41 `burn` relinquishes the claim. Use `redeem` to receive assets.
- There is no manager, asset substitution, rebalancing, emergency withdrawal or cash conversion. New compositions require a new basket. Relative weights drift with token prices.

## What the hybrid proves

A [local integration test](../contracts/backing/src/test.rs) funds an actual Orbit7 IndexVault with a scripted quote, buys one index token, locks it alongside a second asset in eight hybrid lots, then redeems those lots. The holder recovers the index token and the LP pool is unchanged. Converting that index token to cash is a separate operation subject to the vault's guard and liquidity rules.

The deployer declares the synthetic flag. The contract can check SEP-41 token balances, but cannot establish title to stock, verify the issuer's reserves or guarantee that a token will stay transferable. A frozen asset can block redemption of the whole basket. An issuer pilot would need vetted token contracts, transfer eligibility checks, a corporate-action policy, independent custody reconciliation and a recovery process for frozen or impaired assets.
