# Orbit7 testnet operations

## Explore the deployment

Start the app with `npm ci` and `npm run web`. On localhost use the Studio links below. The records are from automated test accounts. They demonstrate execution and do not establish independent user demand.

1. [Reserves](http://localhost:5173/#studio/ops/basket) lets a connected wallet exchange 0.25 test USDC and 0.125 test XLM for one receipt. Review the fixed amounts and confirm. A passkey account can request test XLM from its browser’s test fee account. Redeem the same amount and inspect both transfers. [Test key and virtual passkey receipts](../deployments/basket-browser-testnet.json) each cover four lots.
2. [Price relays](http://localhost:5173/#studio/ops/quorum) compares three workers with two. Each feed required two matching observations after worker C stopped. The [testnet factory launch](https://stellar.expert/explorer/testnet/tx/010f0a9f8783fe5e3faaed60ba4b626812e4d3fa5fc94994f14881bad350353c) followed the new [guard verdict](https://stellar.expert/explorer/testnet/tx/4048db7759c22cd78f874b5bc2a13d5c6e94209c80ed5c8292d512ceacf65b82) two ledgers later. Select **Check current feed age** to see what happened after all three workers stopped. Reason 5 means a confirmation is stale. Reason 4 can supersede it during a closure.
3. [LP hedge](http://localhost:5173/#studio/ops/hedge) shows the operator's [entry](https://stellar.expert/explorer/testnet/tx/2af0e6eb5fb3c633fde5e9e27e718307ec8244ab40ac4bdc42020afba48a6017) and [exit](https://stellar.expert/explorer/testnet/tx/1c03f05042690d947db36e7a13ceb859b7a30dcda376c9c6c848e8186edf94f9). Both legs closed. The operator's external position cannot pay claims inside the vault.
4. [Keeper](http://localhost:5173/#studio/ops/keeper) shows the [settlement](https://stellar.expert/explorer/testnet/tx/999c2f628bf3386b03f66848bcf552e980ae68e28872c04c9c5a48c64580dfa1) of a 25 test USDC purchase. The second pass was idle. Select **Read queue and schedule** for the current state. Eligibility does not imply that a worker is running. The earliest rebalance is one day after launch. Rebalance timing and transaction construction were exercised locally.

## Verification

`npm run test:studio` runs SDK, UI math, service unit tests and deterministic proof checks. `npm run verify:ops` reads public networks, checks identities, bytecode, the Chainlink rounds, signer transactions, receipts and inventory. It cannot recreate expired transaction history. An unavailable receipt is not a new transaction request. Never use demonstration keys as ongoing credentials.

| Service | Read before operating | Write controls |
| --- | --- | --- |
| [Price workers](quorum.md) | [Systemd guide](../ops/quorum/README.md) | Separate per-host credentials and independent RPCs. Use a new deployment and keep the public manifest. |
| [Settlement](keeper.md) | `npm run keeper` | Dedicated fee account, vault list, single process lock, persisted cursor, budget and stop file. |
| [Hedge](hedge.md) | `npm run hedge -- status` | A separate test-only operator, per-order and daily bounds, halt and signed nonce. |
| [Issuer transfers](issuer.md) | `npm run issuer` | Wallet approval, registered assets, matching contract, token administrator and transfer preflight. |

These services are separate. A one-shot proof does not put them into production. The testnet issuer can restrict its credit asset. The assets in the hedge venue are disposable test inventory. No module places real equity orders.
