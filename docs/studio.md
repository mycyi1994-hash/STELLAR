# Studio: build your own index

**Studio is a builder playground, deployed separately from the sMAG7 market, and secondary to the submission.** None of the README's claims about MarketClock, PriceGuard, NavFeed, the sMAG7 vault or the Blend pool rest on it, and those do not depend on Studio.

**Which guard it uses.** Studio's contracts were deployed from commit `d31a8bc` and read an **older** guard ([`CCMCGKCG…MJ2C`](https://stellar.expert/explorer/testnet/contract/CCMCGKCG2TJ27XZM7PQXMWKANVMJHB2TZRUEEVCLM2QB2QMZQZVOMJ2C), deployed 17 Dec 2026), which compares two Chainlink sources and has no Binance source, USDC check or relayer pin; it is not the live PriceGuard. Its relays have not been posted since the market moved to new relays on 21 Dec 2026, so it now refuses every price as stale (`#5`) and Studio vaults fill no orders. `npm run build:deployed` rebuilds them from that commit. The app says so under the Studio tabs and on every Studio vault page (`web/src/studioGuard.ts`); those notes disappear by themselves once `deployments/factory-testnet.json` names the live guard.

Studio is the same parts as the sMAG7 market, as a kit.

What it offers: launch your own weighted index (two to seven of the seven stocks) from an immutable factory, see what it means for the pool before you seed it, and check every recorded run against testnet. Open it on the [live site](https://mycyi1994-hash.github.io/STELLAR/#studio/factory) or run `npm run web` (Node 22.12+) for a local copy.

Studio has four tabs. Old `#studio/ops/…` links open the matching Proof record.

| Tab | What to try | What you can verify |
| --- | --- | --- |
| [Build](https://mycyi1994-hash.github.io/STELLAR/#studio/factory) | Open the sAI demo vault, or choose two to seven stocks, set weights, fee, interval and liquidity. The [vault directory](https://mycyi1994-hash.github.io/STELLAR/#studio/factory/explore) checks the creator and contract before you open a shared ticker. | [Registry and contracts](factory.md), [discovery and verification](directory.md). A single transaction launches and funds a separate SEP-41 vault. |
| [API](https://mycyi1994-hash.github.io/STELLAR/#studio/sdk) | Switch between a recorded response and a testnet query. Copy the consumer code. | [SDK and examples](../sdk/README.md). Every web build (`npm run build` or `npx vite build`) packs the downloadable SDK tarball into `web/dist`. |
| Simulate: [Guard lab](https://mycyi1994-hash.github.io/STELLAR/#studio/lab) and [LP risk](https://mycyi1994-hash.github.io/STELLAR/#studio/risk) | Play nine guard scenarios and move a price across the threshold. Compare a draft basket with the sMAG7 pool and change hedge coverage. | [Isolated guard runs](lab.md): seven scenes support a fresh on-chain verdict, One source wrong with three voting inputs; the loan and crash scenes run locally. [Historical replay and policy](risk.md): the hedge is hypothetical. |
| [Proof](https://mycyi1994-hash.github.io/STELLAR/#studio/proof) | Check deployed code hashes and open the recorded runs: backed basket, keeper, signer votes, hedge. | [Runbook and receipts](operations.md), [quorum](quorum.md) and [asset backing](backing.md), each in a separate testnet deployment. |

**One recorded round trip.** A disposable account seeded [sAI](https://stellar.expert/explorer/testnet/tx/0f40376d5993a4644737159d51f2e847a714bad440207ace1e05689f4b96a96c) with 100 test USDC. A second account [bought 0.24925 sAI](https://stellar.expert/explorer/testnet/tx/0c01dc1d0313440f3aaeaf185008791a9bf89e4a5893ad86ca6522309438a370) for 25 test USDC, then [sold the position](https://stellar.expert/explorer/testnet/tx/b14a3c03583ab8b717b08c1f30051d6e825056d180088b987c633da3c2479098) for 24.850225 test USDC. While claims were outstanding, the next buy fee rose from 30 to 55 bps and the vault locked 0.015 USDC. [Raw amounts](../deployments/factory-roundtrip-testnet.json) use seven decimal places. Scripted accounts and test activity are excluded from adoption claims.

**Testnet scope.** The public Studio factory uses the 17 Dec guard and its relays. A [second factory](../deployments/threshold-factory.json) launched its own [weighted vault](../deployments/threshold-vault.json) with a two-of-three guard. Three workers ran on one host, consumed actual Chainlink feeds and stopped after the experiment. The recorded [guard decision](https://stellar.expert/explorer/testnet/tx/70e73ef72ea36a952777f3c092fb5a18ec1e13e7a6e6d0ae34039652781bb28a) passed after worker C went offline. The current read should be stale. Neither factory has independent production operators.

The in-kind [issuer pilot](issuer.md) uses test USDC and XLM. The [hedge worker](hedge.md) executes atomic trades in mock tokens. No broker or stock issuer is connected. The [keeper](keeper.md) is opt-in. The recorded workers no longer send transactions. The Blend pool accepts only the original sMAG7. For the SDK installation test and reproducible npm package see [release checks](sdk-release.md).

## Reproduce the Studio checks

```sh
npm ci
npm run test:studio
npm run build
cargo fmt --all --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
npm run build:deployed
cargo test -p orbit7-factory -- --ignored
npx playwright install chromium
npm run e2e -w web -- studio.spec.ts lab.spec.ts directory.spec.ts operations.spec.ts
```

Use the [pinned Rust toolchain](../rust-toolchain.toml) and the Stellar CLI 30.0.1 release with the optimizer (`additional-libs`). The original market used `--optimize=false`. Studio used `--optimize=true`. A uniform build gives different hashes for one of the two groups. `npm run build:deployed` recreates both profiles, checks SHA-256, and keeps the quorum demonstration’s clock and guard under `target/wasm32v1-none/release/quorum/`. It does not deploy anything. Run `npm run verify` to compare the market binaries and read both sets of Chainlink rounds. Use `npm run verify:studio` and `npm run verify:ops` for read-only testnet comparisons. Some receipt checks need recent RPC history. A testnet reset or expired history can prevent verification. No existing admin or wallet key is required for the read-only checks.
