# Running Orbit7

Requirements: Node 22.12+. For contracts: Rust (see `rust-toolchain.toml`) and the `stellar` CLI 30.0.1.

```bash
npm install          # tools and web
npm run demo         # new testnet account: faucet, buy $100, wait for the fill, sell; prints tx links
npm run verify       # deployed wasm = local build; every stored price = its Chainlink round
npm run chart        # 30-day history for the charts: both sources and the open hours (web/public/history.json)
npm run web          # app on http://localhost:5173
cargo test           # contract tests
npm run build        # production build of the app into web/dist
```

The live deployment is `deployments/testnet.json`. Fills need the market open (Sunday 20:00 to Friday 20:00 New York, NYSE holidays off) and the relayer running. Outside those hours `npm run demo` reports why it cannot fill and cancels its order.

Your own deployment:

```bash
npm run deploy                                   # stellar CLI identities orbit7-admin / orbit7-relayer, created if missing
RELAYER_SECRET="$(stellar keys secret orbit7-relayer)" npm run relay
```

Environment (all optional): `BASE_RPC_URL`, `ARBITRUM_RPC_URL`, `STELLAR_RPC_URL`, `INDEX_RELAY_ID`, `CHECK_RELAY_ID`, `VAULT_ID`, `CLOCK_ID`, `INTERVAL_SECONDS`.
