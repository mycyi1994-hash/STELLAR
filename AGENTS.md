# Working on Orbit7

Stock prices for Soroban that need Chainlink's node signatures, and a guard that refuses wrong, stale and closed-market prices. Testnet only. Start with the [README](README.md); every command is in [docs/commands.md](docs/commands.md).

## How to run

Node 22.12 or later. No key and no environment variables.

```bash
npm ci
npm run moments              # nine past moments, judged on testnet; no key, sends nothing
npm run demo -- --dry-run    # the market and the guard now
```

## Where things are

| Path | What |
| --- | --- |
| `contracts/` | `signed` (the signature check), `guard`, `witness`, `clock` + `session`, `oracle` + `always` (Stellar's own oracles behind the same guard), `navfeed`, `bundle`, `index` + `sep41` (sMAG7), `replay` + `stage` |
| `docs/lenders.md`, `docs/guard-map.md` | How a lending app uses the price; the guard's rules and the test that proves each |
| `examples/lender` | The contract to copy. `examples/integrator`: an app that uses the SDK |
| `sdk/` | `@orbit7/sdk`: reads, reports from Base and Arbitrum, `withPrices` |
| `tools/` | The posters, deployment, verification, measurements |
| `web/` | The app |
| `replays/moments.json` | Past moments with their signed reports |
| `deployments/` | What is live, and the recorded runs |

## Before you commit

```bash
cargo fmt --all --check && cargo clippy --workspace --all-targets -- -D warnings && cargo test --workspace
npm run test:js && npm run build
E2E_TRADE=0 npm run e2e      # the app in Chromium, without orders
```

- After a contract changes: deploy, set `COMMIT` in `tools/build-deployed.mjs` to the commit it was built from, put the new ids in `sdk/src/index.ts`, run `node tools/specs.mjs`, then `npm run build:deployed && npm run verify`.
- The Rust and TypeScript shown in the app are checked against `examples/lender` and `sdk/README.md` by a test.
- The guard is deployed three times from one WASM: `guard` (24/5), `strictGuard` (two signed prices, regular hours) and `open.guard` (XLM, BTC, ETH, USDC from Chainlink, RedStone and Reflector). A change to the guard is a change to all three.
- Never commit a key. `npm run e2e` without `E2E_TRADE=0` places real testnet orders.
