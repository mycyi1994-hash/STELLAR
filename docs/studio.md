# Studio: build your own index

Studio is the same parts as the sMAG7 market, as a kit. It is optional: the sMAG7 vault, its guard and the Blend pool do not depend on it. Studio contracts were deployed from commit `d31a8bc` and still read the previous guard (`CCMCGKCG…MJ2C`, deployed 17 Dec 2026), which compares two Chainlink sources and has no Binance source, USDC check or relayer pin; `npm run build:deployed` rebuilds them from that commit.

What it offers: launch your own weighted index (two to seven of the seven stocks) from an immutable factory, see what it means for the pool before you seed it, and check every recorded run against testnet. Open it on the [live site](https://mycyi1994-hash.github.io/STELLAR/#studio/factory) or run `npm run web` (Node 22.12+) for a local copy.

| Screen | What to try | What you can verify |
| --- | --- | --- |
| [Factory](https://mycyi1994-hash.github.io/STELLAR/#studio/factory) | Open the sAI demo vault, or choose two to seven stocks, set weights, fee, interval and liquidity. | [Registry and contracts](factory.md). A single transaction launches and funds a separate SEP-41 vault. |
| [Directory](https://mycyi1994-hash.github.io/STELLAR/#studio/factory/explore) | Check the creator and contract before opening a shared ticker. Save a vault or import a draft. | [Discovery and verification](directory.md) |
| [Ops](https://mycyi1994-hash.github.io/STELLAR/#studio/ops/basket) | Issue a backed test basket, check the two feeds after a worker stopped, and inspect settlement and hedge trades. | [Runbook and receipts](operations.md) |
| [LP risk](https://mycyi1994-hash.github.io/STELLAR/#studio/risk) | Pick a basket in Factory first. Compare the draft with the sMAG7 pool and change hedge coverage. | [Historical replay and policy](risk.md). The hedge is hypothetical. CSV exports include trading and financing assumptions. |
| [Guard lab](https://mycyi1994-hash.github.io/STELLAR/#studio/lab) | Play eight interactive scenarios. Move a price across the guard threshold. | [Isolated guard runs](lab.md). Six scenes support a fresh on-chain verdict. The loan and crash scenes run locally. |
| [API](https://mycyi1994-hash.github.io/STELLAR/#studio/sdk) | Switch between a recorded response and a testnet query. Copy the consumer code. | [SDK and examples](../sdk/README.md). `npm run build` creates the downloadable SDK tarball in `web/dist`. |
| [Proof](https://mycyi1994-hash.github.io/STELLAR/#studio/proof) | Check deployed code hashes, compare signer votes and replay issuance and redemption. | [Quorum](quorum.md) and [asset backing](backing.md) run in separate testnet deployments. |

**One recorded round trip.** A disposable account seeded [sAI](https://stellar.expert/explorer/testnet/tx/0f40376d5993a4644737159d51f2e847a714bad440207ace1e05689f4b96a96c) with 100 test USDC. A second account [bought 0.24925 sAI](https://stellar.expert/explorer/testnet/tx/0c01dc1d0313440f3aaeaf185008791a9bf89e4a5893ad86ca6522309438a370) for 25 test USDC, then [sold the position](https://stellar.expert/explorer/testnet/tx/b14a3c03583ab8b717b08c1f30051d6e825056d180088b987c633da3c2479098) for 24.850225 test USDC. While claims were outstanding, the next buy fee rose from 30 to 55 bps and the vault locked 0.015 USDC. [Raw amounts](../deployments/factory-roundtrip-testnet.json) use seven decimal places. Scripted accounts and test activity are excluded from adoption claims.

**Testnet scope.** The original sMAG7 vault and the public Studio factory use the original relayer. A [second factory](../deployments/threshold-factory.json) launched its own [weighted vault](../deployments/threshold-vault.json) with a two-of-three guard. Three workers ran on one host, consumed actual Chainlink feeds and stopped after the experiment. The recorded [guard decision](https://stellar.expert/explorer/testnet/tx/70e73ef72ea36a952777f3c092fb5a18ec1e13e7a6e6d0ae34039652781bb28a) passed after worker C went offline. The current read should be stale. Neither factory has independent production operators.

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
