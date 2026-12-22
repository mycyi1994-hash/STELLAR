# Run your own

The live contracts give prices only while our three keys confirm them. If you lend real value you should not depend on that. Everything here can be deployed again with your keys, and then nobody else can stop your prices or name your nodes.

## What you need

- Node 22.12+, Rust, the Stellar CLI 30.0.1, and three testnet accounts with some XLM.
- A machine that stays on. Each poster is one Node process that reads public endpoints and sends about 2,900 transactions a day.

## Deploy with your keys

```bash
git clone https://github.com/mycyi1994-hash/STELLAR && cd STELLAR && npm ci
stellar keys generate mine-a --network testnet --fund   # also mine-b and mine-c
npm run deploy -- --admin mine-a --primary "$(stellar keys address mine-a)" --check "$(stellar keys address mine-b)" --witness "$(stellar keys address mine-c)"
```

This writes your contracts to `deployments/testnet.json`. The node lists come from Chainlink's own contracts on Base and Arbitrum as you deploy; `npm run verify` compares them again.

## Keep it running

One process per key. Each starts again by itself if it stops or hangs:

```bash
RELAYER_SECRET="$(stellar keys secret mine-a)" RELAY_SOURCE=primary npm run relay
RELAYER_SECRET="$(stellar keys secret mine-b)" RELAY_SOURCE=check npm run relay
RELAYER_SECRET="$(stellar keys secret mine-c)" RELAY_SOURCE=witness npm run relay
```

| If this stops | Then |
| --- | --- |
| `primary` or `check` | The other confirms both signed feeds. Prices go on |
| both | No price after five minutes |
| `witness` | Prices in regular hours only, after five minutes |

Your two watcher keys are also the ones that can announce a split ratio (`npm run split -- announce AAPL 4/1`).

`npm run watchdog` says which of them went quiet and whether anybody announced a node list, and exits with an error if so. Set `BASE_RPC_URL`, `ARBITRUM_RPC_URL`, `STELLAR_RPC_URL` to endpoints of your own.

## Watch for

- The event `nodes_next`: somebody announced a node list. Your posters call it off by themselves unless Chainlink's contract uses it, and so does the next report the present nodes sign (`nodes_off`).
- The event `split_next` on a guard: a watcher announced a split ratio. It counts a week later, once both signed prices show it.
- The event `nodes`: a list changed. Compare it with `latestConfigDetails()` on Base or Arbitrum.
- Halts, splits and dividends: [what the guard does](../SECURITY.md#if-something-goes-wrong).
