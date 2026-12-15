# Weighted-vault keeper

The Studio factory can create multiple independent vaults. A keeper watches their queues, submits settlement once a newer price is eligible and rebalances to target weights when the minimum interval elapses. No open tab is required while the service runs. The original sMAG7 relayer continues to manage the original vault.

## Try it

Use Node 22.12+ with `npm ci` at the repository root.

```sh
node tools/keeper.mjs
node --test tools/keeper.test.mjs
node tools/keeper-check.mjs
```

A default run needs no keys. It reads the Stellar testnet factory’s creation events, verifies the contract code and registry mapping, then reports up to four vaults. It simulates settlement for any live queue. Use `--loop` to cycle through larger lists. Dry runs never sign or write checkpoints. `keeper-check.mjs` checks the saved [example](../deployments/keeper-testnet.json), its actual on-chain registry entry, balance, contract code, transaction signers, methods, amounts, return value and settlement delay. RPC receipt checks require recent history and can fail after a testnet reset or expiry.

The example uses a new, disposable testnet account to seed a separate 60% Apple, 40% Microsoft index with 100 test USDC. It submits a 25 test USDC buy. A second disposable account signs settlement and pays its own fee. The example checks a subsequent read-only cycle to confirm the queue is empty. It does not wait a day for rebalancing. Tests cover due and early decisions, a built rebalance transaction and the vault’s weighted rebalance logic.

### Recorded Stellar testnet cycle

| Operation | Observed result |
| --- | --- |
| [Registry entry](https://stellar.expert/explorer/testnet/tx/3497d98907ddc4f5d9b31a5f8e76963bb1fc6e6e2679e6647b3dc57f8e402bd8) | New sTICK index, one-day rebalance interval |
| [Buy order](https://stellar.expert/explorer/testnet/tx/b887fdfb653a6bc80ce4cc41f2de1cd25d3d9553bba15fc1d8feab54390ebe0f) | 25 test USDC committed. The first cycle waited for a fresh quote. |
| [Keeper settlement](https://stellar.expert/explorer/testnet/tx/999c2f628bf3386b03f66848bcf552e980ae68e28872c04c9c5a48c64580dfa1) | Ledger 6265940. One fill, 0.2495 sTICK credited and 0.05 test USDC in trading fees. |
| Follow-up | The keeper reconciled its pending hash and found no remaining orders. |

To create another isolated vault and replace the recording, use `node tools/keeper-proof.mjs --send` during a live market session. This uses new testnet accounts, discards the keys and cannot recover the test balances. It makes no changes to any other vault.

## Operating modes

| Setting | Effect |
| --- | --- |
| `KEEPER_VAULTS` | A comma-separated list of up to 100 registered vault addresses. Explicit addresses work even after the creation event expires. The special value `registered` permits all vaults discovered under the pinned factory, including future ones. Any creator can then trigger fee consumption. |
| `KEEPER_SECRET_FILE` | File containing the secret seed for a dedicated testnet fee account. Use a separate account from any trader, relayer or vault admin. |
| `KEEPER_STATE` or `--state FILE` | Default `~/.local/state/orbit7/keeper.json`. This private checkpoint contains public identifiers, ledger cursor, last 100 transaction results, fee budget, signer address and any pending transaction hash. |
| `--send` | Enable signing with an explicit scope and key file. All endpoints, code hashes, guard, dollar and factory IDs are pinned to the repository's testnet deployments. |
| `--loop` | Repeat 15 seconds after each completed cycle, increasing to two minutes on errors. The process uses ledger time for market and rebalancing decisions. Keep the host clock synchronized. |

Create `<state file>.stop` to prevent new submissions. An already broadcast transaction can still settle. Remove it to resume. Keep one writer per signing key and checkpoint. The supplied service uses `flock`. A single invocation can return a pending hash. Re-run with the same checkpoint to reconcile it. Never delete state to retry a transaction.

## Conditions for a write

1. Match the factory and vault SHA-256 hashes, factory template, dollar, guard, cap, fill delay, interval and the on-chain lookup for the vault's administrator and ticker.
2. Require a healthy testnet RPC and a live price guard. A closed session, stale confirmation or disagreement leaves the order in its queue. The contract checks prices again at execution.
3. With an open queue, simulate `settle(max=5)` and submit only when at least one order would be processed. A vault pause allows existing sells and refunds of pending buys. With an empty queue, call `rebalance()` only when unpaused and due. A busy queue can defer a rebalance. Rebalances occur on the first eligible successful cycle, without attempting to replay skipped periods.
4. Build only that single local contract call. Reject unexpected authorization requests, restoration requirements and fees above 0.2 test XLM. The cumulative signed maximum fee is capped at 10 test XLM per UTC day per persistent signer state. Fees are reserved conservatively even for unresolved or failed submissions.
5. Save the transaction hash and 60-second validity window before broadcast. The next cycle polls the existing hash before signing again. An unknown result blocks new signatures until ten seconds after expiry. A failed or expired call is never blindly replayed. A fresh read and simulation decide what remains due.

Discovery processes up to four 10,000-ledger windows per cycle. A `gapBefore` field means the RPC retention window omitted old events. Explicitly add older vaults to the address list. A network reset requires revalidating deployments and a fresh state file.

## Linux service

Use the [systemd unit](../ops/keeper/orbit7-keeper.service) with `LoadCredential` support, util-linux, and Node available on the system PATH. Install a reviewed checkout and its production dependencies at `/opt/orbit7`. Provision a dedicated funded testnet fee seed in `/etc/orbit7/keeper.secret` as a root-owned file readable only by root. Set `KEEPER_VAULTS` to the intended contract IDs in `/etc/orbit7/keeper.env`. Validate the list in read-only mode before enabling writes.

```sh
sudo install -m 0644 ops/keeper/orbit7-keeper.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now orbit7-keeper
sudo journalctl -u orbit7-keeper -f
```

The service checkpoint lives at `/var/lib/orbit7-keeper/state.json`. To pause new sends, run `sudo touch /var/lib/orbit7-keeper/state.json.stop`. To resume, delete only the stop marker. The repository includes this unit for installation. No permanent signer, auto-started service or user custody is included.
