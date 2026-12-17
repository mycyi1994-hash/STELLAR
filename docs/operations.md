# Orbit7 testnet operations

## Explore the deployment

Start the app with `npm ci` and `npm run web`. On localhost use the Studio links below. The records are from automated test accounts. They demonstrate execution and do not establish independent user demand.

1. [Reserves](https://mycyi1994-hash.github.io/STELLAR/#studio/ops/basket) lets a connected wallet exchange 0.25 test USDC and 0.125 test XLM for one receipt. Review the fixed amounts and confirm. A passkey account can request test XLM from its browser’s test fee account. Redeem the same amount and inspect both transfers. [Test key and virtual passkey receipts](../deployments/basket-browser-testnet.json) each cover four lots.
2. [Price relays](https://mycyi1994-hash.github.io/STELLAR/#studio/ops/quorum) compares three workers with two. Each feed required two matching observations after worker C stopped. The [testnet factory launch](https://stellar.expert/explorer/testnet/tx/801a34f5580238a3292d572561635c393f19bede72c97a029a7a73fb0c6a0beb) followed the new [guard verdict](https://stellar.expert/explorer/testnet/tx/70e73ef72ea36a952777f3c092fb5a18ec1e13e7a6e6d0ae34039652781bb28a) five ledgers later. Select **Check current feed age** to see what happened after all three workers stopped. Reason 5 means a confirmation is stale. Reason 4 can supersede it during a closure.
3. [LP hedge](https://mycyi1994-hash.github.io/STELLAR/#studio/ops/hedge) shows the operator's [entry](https://stellar.expert/explorer/testnet/tx/1550b29bcaff954521edc3b9340e971b53c6bbba87dc3b9a641676c6eabafe03) and [exit](https://stellar.expert/explorer/testnet/tx/7d641319d0af74a8372574357e8b4b1f6299229013e914229f8646b6beb216f4). Both legs closed. The operator's external position cannot pay claims inside the vault.
4. [Keeper](https://mycyi1994-hash.github.io/STELLAR/#studio/ops/keeper) shows the [settlement](https://stellar.expert/explorer/testnet/tx/72939aeb54aa9bb12061c86a3821b9eccb330c7d3c974e3fd8de5e67bd1ab3a9) of a 25 test USDC purchase. The second pass was idle. Select **Read queue and schedule** for the current state. Eligibility does not imply that a worker is running. The earliest rebalance is one day after launch. Rebalance timing and transaction construction were exercised locally.

## Verification

`npm run test:studio` runs SDK, UI math, service unit tests and deterministic proof checks. `npm run verify:ops` reads public networks, checks identities, bytecode, the Chainlink rounds, signer transactions, receipts and inventory. It cannot recreate expired transaction history. An unavailable receipt is not a new transaction request. Never use demonstration keys as ongoing credentials.

| Service | Read before operating | Write controls |
| --- | --- | --- |
| [Price workers](quorum.md) | [Systemd guide](../ops/quorum/README.md) | Separate per-host credentials and independent RPCs. Use a new deployment and keep the public manifest. |
| [Settlement](keeper.md) | `npm run keeper` | Dedicated fee account, vault list, single process lock, persisted cursor, budget and stop file. |
| [Hedge](hedge.md) | `npm run hedge -- status` | A separate test-only operator, per-order and daily bounds, halt and signed nonce. |
| [Issuer transfers](issuer.md) | `npm run issuer` | Wallet approval, registered assets, matching contract, token administrator and transfer preflight. |

These services are separate. A one-shot proof does not put them into production. The testnet issuer can restrict its credit asset. The assets in the hedge venue are disposable test inventory. No module places real equity orders.
