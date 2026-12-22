# Timeline: what existed before the submission window

The [submission window](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail) opened on 14 Dec 2026 at 16:00 UTC. A first version existed before it: a session calendar library, one NAV relay, a vault that traded instantly at the stored price, a test-dollar token and a Freighter web app. Its history was squashed into the first commit, [`de11a0a`](https://github.com/mycyi1994-hash/STELLAR/commit/de11a0a) (16:33 UTC, 22,642 lines in 39 files, including lockfiles and 13,200 lines of recorded price data). Only `git diff de11a0a` is work from the window.

**MarketClock's calendar rules (`contracts/session`, including `xnys.rs`) predate the window.** In the window we added the MarketClock contract around them (`contracts/clock`), PriceGuard, NavFeed, the second and third price sources, next-price orders and the LP rules in the vault, the Blend pool, the relayer, verifier and tools, the passkey app and Studio.

Lines of each `de11a0a` file that still come from `de11a0a`, by `git blame` at `9d7e1a1` (20 Dec 2026):

| Path in `de11a0a` | Lines from `de11a0a` / now | What it is |
| --- | --- | --- |
| `contracts/session/src/lib.rs` | 417 / 455 | NYSE session rules behind MarketClock |
| `contracts/session/src/xnys.rs` | 124 / 124 | Holiday and early-close table, 2026–2035 |
| `scripts/xnys_calendar.py` | 28 / 28 | Generates that table from `exchange_calendars` |
| `contracts/sep41/src/lib.rs` | 281 / 281 | The sMAG7 SEP-41 token |
| `contracts/oracle/src/lib.rs`, `test.rs` | 251 / 321, 125 / 233 | PriceRelay |
| `contracts/index/src/lib.rs`, `test.rs` | 448 / 1,078, 145 / 1,098 | The vault |
| `web/src/App.tsx`, `chain.ts`, `main.tsx`, `styles.css` | 14 / 488, 17 / 378, 9 / 46, 22 / 401 | The app |
| Build and config: `Cargo.toml`s, `Cargo.lock`, `.github/workflows/*`, `web/index.html`, `web/package.json`, `web/tsconfig.json`, `web/vite.config.ts`, `web/public/logo.svg`, `.gitignore`, `LICENSE`, `README.md` | 2,499 / 3,108 (`Cargo.lock` 2,272 of them) | |
| `contracts/test-usd`, `relayer/*`, `web/src/deploy.json`, two lockfiles | removed | Replaced by Circle testnet USDC and `tools/` |

Across all code files (`.rs .ts .tsx .mjs .js .css .py`, no lockfiles) 1,993 of 40,222 lines (5.0%) come from `de11a0a`. Reproduce: `git blame --line-porcelain <commit> -- <file> | grep -c '^de11a0a'` per file.

**Testnet transactions before 16:00 UTC.** The deployer [`GAUVNQ…X2RQ`](https://stellar.expert/explorer/testnet/account/GAUVNQXUE4XHVBEVMVMM4PKS7IFPWJOIV6PCTAQ3GDOKVHHVIDZSX2RQ) was created at 15:05:03 UTC and sent 17 transactions before 16:00 (15:05:03–15:14:33): its creation by Friendbot, 5 wasm uploads, 5 contract deployments (among them the test-dollar token `CA5FN6GL…DOQ4` and the price relay `CDCTH2UQ…AQIL` named in `de11a0a`) and 6 contract calls. A second account, [`GB67EW3Y…FXDG`](https://stellar.expert/explorer/testnet/account/GB67EW3YONVEMQXG27AJH76KME7FQVNLLKLEEHMFSOYWU6YTLTQFFXDG), the relayer of that first version, sent 47 more (15:05:08–15:59:28): its creation and 46 contract calls, among them the [first price post](https://stellar.expert/explorer/testnet/tx/7ebc569e19e72148c209d03b9a3435ce2bb588ee9bb0d7a9847a7cc9422b7b57) at 15:14:03. The [first sMAG7 purchase](https://stellar.expert/explorer/testnet/tx/b42434649c41b57aa332c5006cb715a938364d031e869409a0662e265951f9c6) was at 16:31 UTC, in the window. None of those contracts is in the deployment above.
