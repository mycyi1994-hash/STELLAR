# Orbit7: the Magnificent Seven in one token, on Stellar

**sMAG7 follows Apple, Microsoft, NVIDIA, Amazon, Meta, Tesla and Alphabet in equal parts. An order fills only when two Chainlink feeds agree within 3% on every stock and the US market session is open.**

Stellar has tokenized funds that track US stocks (JQQQ follows the Nasdaq-100), but they sit behind whitelists and $100,000 minimums, and no contract on Stellar can ask whether the US market is open. Orbit7 adds the pieces any stock product on Soroban needs, as contracts other apps can call, and shows them working on a small index anyone can try with USDC:

- **MarketClock**: the NYSE calendar as a contract. 24/5 sessions, holidays and early closes for 2026–2035, computed from the exchange rules and checked day by day against `exchange_calendars`.
- **PriceGuard**: a stock price only when it can be trusted. Each price comes from Chainlink's tokenized-stock NAV on Base and is checked against Chainlink's US stock price on Arbitrum; the guard refuses it if the market is closed, the price is from before the session opened or has gone unconfirmed, or the two sources are more than 3% apart. Apps call `prices()` (or read SEP-40 `lastprice()`, which returns nothing while a stock fails). The vault takes every price through it.
- **NavFeed**: sMAG7's price for lending protocols (SEP-40), only while PriceGuard accepts the prices. A pool on **[Blend](https://blend.capital)**, Stellar's lending protocol, deployed through Blend's own pool factory and backstop on testnet, takes sMAG7 as collateral through it: borrow USDC against seven stocks without selling them, and when the market closes or the sources disagree, Blend gets no price and lends nothing more against sMAG7.
- **Studio** (optional): the same parts as a kit. Launch your own weighted index from a factory, check its LP risk, opt into a two-of-three price quorum, and play eight guard scenarios even while the market is closed. The sMAG7 vault does not depend on it. [Below](#studio-build-your-own-index).

**Built from the 2026 mixtape.** *Real assets*: the US stock exposure that JQQQ keeps behind a whitelist, as a token anyone can try with testnet USDC. *Better data*: Chainlink feeds from Base and Arbitrum, relayed to Stellar and checked against each other on-chain. *More to plug into*: a Blend pool lends USDC against sMAG7. *Smoother building* and *wider reach*: Smart Account Kit passkeys, and Stellar Wallets Kit for Varial (formerly Freighter), LOBSTR, MetaMask and other wallets.

Built for Stellar Hacks: Full Orbit (14–29 Dec 2026). **Testnet only.** sMAG7 is a synthetic price exposure, not shares. Dollars are Circle's testnet USDC, which the app buys for you on the Stellar DEX with test XLM from Friendbot; it has no value.

## How to run

One command. Node 22.12+, no environment variables, no keys:

```bash
npm ci && npm run demo
```

It makes a brand-new testnet account, buys $1,000 of testnet USDC on the Stellar DEX with its Friendbot XLM, buys $100 of sMAG7, waits for the fill at the next confirmed price, sells it back, and prints a link for every transaction, in about two minutes. When the market is closed or the guard holds the price, it says why, cancels the order and gets the dollars back.

Nothing to install: open **https://mycyi1994-hash.github.io/STELLAR/** (passkey or your Stellar wallet, $1,000 of testnet USDC). The same app runs locally with `npm run web`; add `#demo` to its URL for a simulation that needs no wallet and works at any hour. `npm run build` creates the static site and SDK tarball in `web/dist`; run `npm run chart` first for fresh price history. **[Demo video, 113 s](https://mycyi1994-hash.github.io/STELLAR/demo.mp4)**: recorded in one take on 17 Dec 2026 (15:09 UTC) from the app on the live testnet contracts by `web/scripts/video.mjs` (sign up, buy, fill, borrow on Blend, repay, guard, pool, Studio, the Proof center cross-check, then the no-wallet simulation; waits sped up).

<details><summary>More commands</summary>

| Command | What it does |
| --- | --- |
| `npm run web` | The app at http://localhost:5173: market, portfolio, guard, pool and Studio tabs |
| `npm run scenarios` | The guard refusing on-chain: a private copy of the guard and vault with scripted prices (below) |
| `npm run e2e` | The app in a browser on the live contracts: every tab; a new passkey account gets USDC, buys, borrows on Blend and repays (or cancels while the market is closed); a Varial (formerly Freighter) wallet connects through Stellar Wallets Kit and trades (a stand-in answers the extension's page messages, the `@stellar/freighter-api` protocol the kit's Varial module uses, and signs; the kit and the app are real). CI places these orders on the weekday schedule and by hand only; on push, `E2E_TRADE=0` checks the pages without trading |
| `npm run blend -- --demo` | A new account buys sMAG7, posts it on the Blend pool, borrows USDC, is refused more, and repays part |
| `npm run verify` | Checks the live deployment without trusting us: each contract's wasm equals this repo's build (`npm run build:deployed` first, Stellar CLI 30.0.1), and every stored price equals its Chainlink round on Base or Arbitrum |
| `cargo test` | 128 native contract tests, including a 10-year day-by-day calendar check, a 300-step random money-conservation test and every checked-arithmetic overflow path; 94.54% of contract lines (`cargo llvm-cov`, checked in CI) |
| `cd fuzz && cargo +nightly fuzz run vault` | Fuzzing (`cargo-fuzz`, also in CI): the vault's books under any sequence of orders, transfers, price moves, source splits and closures; the guard's gap arithmetic; the market calendar at any time |
| `cargo scout-audit` | CoinFabrik's Scout static analysis, also in CI; every finding class, Studio crates included, explained in [`audits/SCOUT.md`](audits/SCOUT.md) |
| `npm run stress` | Scripted load test: 100 testnet wallets, 20,000 transactions on the live vault (below) |
| `npm run deploy` | Your own full deployment on testnet (needs the `stellar` CLI 30.0.1); writes `deployments/testnet.json` |
| `RELAYER_SECRET=S… npm run relay` | The relayer for your deployment |
| `npm run gap` | Recomputes the price guard's limits from two weeks of Chainlink history |
| `npm run chart` | Writes the app's 30-day history: both Chainlink sources and the MarketClock's open hours |

</details>

## Three minutes: try it and verify it

1. **Trade.** [Open the app](https://mycyi1994-hash.github.io/STELLAR/), tap **Create test account** (a passkey: no seed phrase, no XLM) and buy $100. Portfolio links the fill's transaction. Fills need the market open (Sunday 20:00 to Friday 20:00 New York, NYSE holidays off) and a price both sources confirm.
2. **Watch the guard refuse.** [The scripted on-chain run](#the-guard-refusing-on-chain) links every step to its transaction: a stale price held, a 4.76% gap held, a silent relayer held, an over-cap buy refunded.
3. **Check the prices yourself.** [Open Proof center](https://mycyi1994-hash.github.io/STELLAR/#studio/proof) and click **Check source rounds**. The browser reads both Stellar relays and compares all 14 recorded prices with the exact Base and Arbitrum rounds through public RPCs. A match checks the stored rounds only. `npm run verify` does the same from the command line.
4. **No wallet, any hour.** [Practice a round trip](https://mycyi1994-hash.github.io/STELLAR/#demo): place a $200 buy, select **Price gap** to hold it, restore **Normal**, advance to the next quote, then borrow, repay and sell. The $998.80 ending balance reflects two fees at a flat $100 NAV. [Watch the 40-second simulation](https://mycyi1994-hash.github.io/STELLAR/practice.mp4) or read the [usability trial guide](docs/trials.md).

More in Studio: [stress the LP pool](https://mycyi1994-hash.github.io/STELLAR/#studio/risk) with a weekend drop, an individual stock shock, a large withdrawal or lost feeds, or [run the SDK](https://mycyi1994-hash.github.io/STELLAR/#studio/sdk) to check whether PriceGuard, sMAG7 NAV and the SEP-40 quote agree. The playground labels recorded examples until you run a request. If the vault cannot be reached, the landing page switches to a dated, read-only chart. The bundled hourly archive was sampled from Orbit7’s public chart on 16 December 2026. Before launch, the chart reconstructs the index using launch weights.

The public vault still trusts one relayer. The simulated majority in practice and the [separate quorum deployment path](docs/quorum.md#separate-smag7-candidate) do not change its authority. Historical testnet activity and scripted wallets are technical evidence only.

## Who it is for

- **People who hold dollars on Stellar and want the biggest US companies.** USDC is the dollar Stellar's anchors and MoneyGram cash in and out; a US brokerage account is what many of their users cannot open. sMAG7 is seven stocks in one token from $25, bought with the USDC already in the wallet, with a passkey instead of a seed phrase and no XLM to manage.
- **Builders of anything priced in stocks on Soroban.** A lending market that takes tokenized stocks as collateral should not liquidate at Friday's frozen price on a Saturday, or at one bad feed. It can call PriceGuard and MarketClock instead of rebuilding them, or read NavFeed, as the Blend pool below does.

What stands between this and real money: a licensed operator (a synthetic stock exposure is a regulated product in most countries), signed price reports instead of our relayer, and LPs who hedge with real tokenized shares. The contracts already take any SEP-41 dollar; on mainnet that is USDC's Stellar Asset Contract, as here.


## The guard refusing, on-chain

`npm run scenarios` deploys a private copy of the guard and the vault from the same wasm as the live ones (no Rust needed), on two price relays the script controls, and plays scripted prices through it: real Chainlink prices copied from the live relay, then changed on purpose. The live deployment is never touched. Every `settle` that finds orders waiting records why in a `held` event. The run of 2026-12-17 ([`deployments/scenarios-testnet.json`](deployments/scenarios-testnet.json), guard [`CBNAR7PU…6QMT`](https://stellar.expert/explorer/testnet/contract/CBNAR7PUDEWCU7BRCVCWO26F2FCKJVD6U2WI7ZE2XF2QCAVBIIS66QMT), vault [`CDUL4IJ6…AARE`](https://stellar.expert/explorer/testnet/contract/CDUL4IJ653Z63EZ65JFTAT2VFDNOF3EJLVEEB7IVUEOUS7CAW3HLAARE)):

| | Scripted | What the contracts did | Transaction |
| --- | --- | --- | --- |
| 1 | Prices from before this session opened (Friday's), confirmed now | Order waits: `held`, stale | [settle](https://stellar.expert/explorer/testnet/tx/8d61bca3c1a7e4592549be08320e729411e06d31f9ec53fc4fc7b35b1130f2d4) |
| 2 | Fresh prices, both sources agree | Filled | [settle](https://stellar.expert/explorer/testnet/tx/cec56cb74d508eaac1228e6a057c14ce14d05fc4fe2f7cd9e433493b8e3d126a) |
| 3 | The second source puts NVDA 5% higher (gap 4.76%) | Order waits: `held`, sources disagree; `guard.prices()` refuses with `#9 PriceMismatch` | [settle](https://stellar.expert/explorer/testnet/tx/225926b0dbeb367a8f1a7539a95096b5001e2fcffa34abd70a8898deda5d1f7a) |
| 4 | Back within 2% | Filled | [settle](https://stellar.expert/explorer/testnet/tx/5ab2c3867ad03633908e75975c3262d6b14025d00eee777e06c62f2a35ad3ed6) |
| 5 | No relayer confirmation for 65 s (limit 60 s here) | Order waits: `held`, stale | [settle](https://stellar.expert/explorer/testnet/tx/6213262e2b16d420d870179b5df99f62066b52c892a44753349c287130e3facb) |
| 6 | Confirmed again | Filled | [settle](https://stellar.expert/explorer/testnet/tx/bd49a8f953f160f3d482a905a5212dcf1d1e4a85c523b10134df79de220764fa) |
| 7 | A buy that would push holders' claims past 80% of LP equity | Refunded: `refund`, exposure cap | [settle](https://stellar.expert/explorer/testnet/tx/8d880f7d304ffae1d43c315331a252e470fb3eb5dcbfd5a4d6bd293e60d66cac) |
| 8 | A $250 order above the $200 limit | Refused before sending: `#8 TradeTooLarge` | — |

CI runs it every weekday during US hours. It needs the market in session: when the market is closed it says so and stops.

## Borrow against it on Blend

[Blend](https://blend.capital) is Stellar's lending protocol: anyone can deploy a lending pool through its factory, and a pool lends once enough BLND:USDC is deposited behind it in Blend's backstop. Blend asks the pool's oracle for each reserve's price with SEP-40 `lastprice`, and aborts when there is none. That makes NavFeed a safe oracle for sMAG7: it answers the vault's NAV only while PriceGuard accepts every price, and nothing otherwise, so Blend refuses new borrowing and collateral withdrawals rather than lend against a closed market or a disputed price.

`npm run blend` built the pool on 17 Dec 2026, for the redeployed vault, with Blend's testnet contracts (from Blend's [`testnet.contracts.json`](https://github.com/blend-capital/blend-utils/blob/main/testnet.contracts.json)); everything is in [`deployments/blend-testnet.json`](deployments/blend-testnet.json):

| Step | Transaction |
| --- | --- |
| BLND and USDC from Blend's testnet faucet, joined into Blend's BLND:USDC pool for 23,000 LP tokens | [join](https://stellar.expert/explorer/testnet/tx/dc3d2c8dfc445befeef8d19c0f2a646d1f243d15a3c366b947ed48974d527622) |
| Pool "Orbit7 sMAG7" deployed by Blend's pool factory, oracle NavFeed | [deploy](https://stellar.expert/explorer/testnet/tx/5686ff1e247764cd6870ff2469e081ab70a574d9bb50cdd8f65567e6766cffaa) |
| Reserves: sMAG7 as collateral only (counts at 50%), Blend's testnet USDC to borrow (debt counts at 1/0.95) | in the JSON |
| LP tokens deposited in Blend's backstop for this pool: 162% of Blend's threshold | [deposit](https://stellar.expert/explorer/testnet/tx/e7a30e36d7378274de8f143a64c194d78cdec7efe6324ff0294f3432d15e4b5b) |
| Pool switched on; $20,000 USDC supplied for borrowers | [on](https://stellar.expert/explorer/testnet/tx/be1cafa780966a486b822b788c8f38154032bca7ee597891781a13e943cea62d), [supply](https://stellar.expert/explorer/testnet/tx/2c8d65784466a2fab098bbc32de94c26aebcde3e93ab1eee9a79dd5dddde21cf) |
| A new account posts 1.99 sMAG7 ($199.40) and borrows 79.76 USDC in one call | [borrow](https://stellar.expert/explorer/testnet/tx/f806b2348657db0483f983ad76a73b3d919c01022be81ca163055fff199dd283) |
| It asks for 20% more: Blend refuses (`#1205`, health factor) | — |
| It repays 39.88 USDC | [repay](https://stellar.expert/explorer/testnet/tx/b3591e3165e388a5fe882426f012f12bc01515303b637c58835965a6eee02a3f) |

In the app, the Portfolio tab has a Borrow card: one tap posts your sMAG7 and borrows 40% of its value (Blend allows 47.5%), one tap repays and takes the sMAG7 back. The end-to-end test does both on every scheduled CI run while the market is open.

## Studio: build your own index

Studio is the same parts as a kit: launch your own weighted index (two to seven of the seven stocks) from an immutable factory, see what it means for the pool before you seed it, and check every recorded run against testnet. Open it on the [live site](https://mycyi1994-hash.github.io/STELLAR/#studio/factory) or run `npm run web` (Node 22.12+) for a local copy.

| Screen | What to try | What you can verify |
| --- | --- | --- |
| [Factory](https://mycyi1994-hash.github.io/STELLAR/#studio/factory) | Open the sAI demo vault, or choose two to seven stocks, set weights, fee, interval and liquidity. | [Registry and contracts](docs/factory.md). A single transaction launches and funds a separate SEP-41 vault. |
| [Directory](https://mycyi1994-hash.github.io/STELLAR/#studio/factory/explore) | Check the creator and contract before opening a shared ticker. Save a vault or import a draft. | [Discovery and verification](docs/directory.md) |
| [Ops](https://mycyi1994-hash.github.io/STELLAR/#studio/ops/basket) | Issue a backed test basket, check the two feeds after a worker stopped, and inspect settlement and hedge trades. | [Runbook and receipts](docs/operations.md) |
| [LP risk](https://mycyi1994-hash.github.io/STELLAR/#studio/risk) | Pick a basket in Factory first. Compare the draft with the sMAG7 pool and change hedge coverage. | [Historical replay and policy](docs/risk.md). The hedge is hypothetical. CSV exports include trading and financing assumptions. |
| [Demo lab](https://mycyi1994-hash.github.io/STELLAR/#studio/lab) | Play eight interactive scenarios. Move a price across the guard threshold. | [Isolated guard runs](docs/lab.md). Six scenes support a fresh on-chain verdict. The loan and crash scenes run locally. |
| [API](https://mycyi1994-hash.github.io/STELLAR/#studio/sdk) | Switch between a recorded response and a testnet query. Copy the consumer code. | [SDK and examples](sdk/README.md). `npm run build` creates the downloadable SDK tarball in `web/dist`. |
| [Proof](https://mycyi1994-hash.github.io/STELLAR/#studio/proof) | Check deployed code hashes, compare signer votes and replay issuance and redemption. | [Quorum](docs/quorum.md) and [asset backing](docs/backing.md) run in separate testnet deployments. |

**One recorded round trip.** A disposable account seeded [sAI](https://stellar.expert/explorer/testnet/tx/0f40376d5993a4644737159d51f2e847a714bad440207ace1e05689f4b96a96c) with 100 test USDC. A second account [bought 0.24925 sAI](https://stellar.expert/explorer/testnet/tx/0c01dc1d0313440f3aaeaf185008791a9bf89e4a5893ad86ca6522309438a370) for 25 test USDC, then [sold the position](https://stellar.expert/explorer/testnet/tx/b14a3c03583ab8b717b08c1f30051d6e825056d180088b987c633da3c2479098) for 24.850225 test USDC. While claims were outstanding, the next buy fee rose from 30 to 55 bps and the vault locked 0.015 USDC. [Raw amounts](deployments/factory-roundtrip-testnet.json) use seven decimal places. Scripted accounts and test activity are excluded from adoption claims.

**Testnet scope.** The original sMAG7 vault and the public Studio factory use the original relayer. A [second factory](deployments/threshold-factory.json) launched its own [weighted vault](deployments/threshold-vault.json) with a two-of-three guard. Three workers ran on one host, consumed actual Chainlink feeds and stopped after the experiment. The recorded [guard decision](https://stellar.expert/explorer/testnet/tx/70e73ef72ea36a952777f3c092fb5a18ec1e13e7a6e6d0ae34039652781bb28a) passed after worker C went offline. The current read should be stale. Neither factory has independent production operators.

The in-kind [issuer pilot](docs/issuer.md) uses test USDC and XLM. The [hedge worker](docs/hedge.md) executes atomic trades in mock tokens. No broker or stock issuer is connected. The [keeper](docs/keeper.md) is opt-in. The recorded workers no longer send transactions. The Blend pool accepts only the original sMAG7. For the SDK installation test and reproducible npm package see [release checks](docs/sdk-release.md).

### Reproduce the Studio checks

```sh
npm ci
npm run test:studio
npm run build
cargo fmt --all --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
npm run build:deployed
cargo test -p orbit7-factory -- --ignored
cmp web/public/lab-fixture.wasm target/wasm32v1-none/release/orbit7_lab_fixture.wasm
npx playwright install chromium
npm run e2e -w web -- studio.spec.ts lab.spec.ts directory.spec.ts operations.spec.ts
```

Use the [pinned Rust toolchain](rust-toolchain.toml) and the Stellar CLI 30.0.1 release with the optimizer (`additional-libs`). The original market used `--optimize=false`. Studio used `--optimize=true`. A uniform build gives different hashes for one of the two groups. `npm run build:deployed` recreates both profiles, checks SHA-256, and keeps the quorum demonstration’s clock and guard under `target/wasm32v1-none/release/quorum/`. It does not deploy anything. Run `npm run verify` to compare the market binaries and read both sets of Chainlink rounds. Use `npm run verify:studio` and `npm run verify:ops` for read-only testnet comparisons. Some receipt checks need recent RPC history. A testnet reset or expired history can prevent verification. No existing admin or wallet key is required for the read-only checks.

## Stress test (scripted, not users)

`npm run stress` ran on 17 Dec 2026, 05:20–06:31 UTC, against the redeployed vault: 100 new testnet wallets (Friendbot XLM, $300 of USDC each from the DEX) placed and cancelled orders, settled, sent sMAG7 and USDC to each other, and moved LP dollars in and out at 5 transactions a second, keeping at most 30 of the 50 order slots busy so people could still trade. **These wallets are not users.** Every wallet and the per-call results are in [`deployments/stress-testnet.json`](deployments/stress-testnet.json); samples: [place buy](https://stellar.expert/explorer/testnet/tx/7d18049c522abecfb6b962cef6e175cf0de8669d7d88877ce3c40a18ed0ff42f), [place sell](https://stellar.expert/explorer/testnet/tx/247489371925cd9104c9ac05f845c3375f9e577d9d24d842e64dcda8a56365e5), [cancel](https://stellar.expert/explorer/testnet/tx/ad97963b97a63fec6b3555f4c0cf937893ef609926629300aa329e70458e71b7), [settle](https://stellar.expert/explorer/testnet/tx/754c846e5b66e4fd77e394ec69fa42325503d8594a6c21690b6deb7f31637b2f), [share transfer](https://stellar.expert/explorer/testnet/tx/423eca5b3a75e2ddc9f8b3cd4fb92c421e573b275c5250e25a68bfb0c93c37d4), [USDC transfer](https://stellar.expert/explorer/testnet/tx/38a668b66bd0272e1914f8a76eeb273a340c94d3b68e092df3531eab9eda7673), [LP deposit](https://stellar.expert/explorer/testnet/tx/621536fbcaafbe7ec27bf911c1cc3499220f2fe42ab131cdcf4dcad2bf6777fa), [LP withdraw](https://stellar.expert/explorer/testnet/tx/333ebec4b52af6c325f642b045f4bc959bf371a5ad1a22e60116642b58a717bb).

| | 17 Dec 2026, one run |
| --- | --- |
| Confirmed | 20,075 of 21,074 attempts |
| Refused by the contract on purpose | 952 (950 LP moves while the sources disagreed, below) |
| Failed on chain | 23 (all `settle`, below) |
| Sent to confirmed, median / 95th percentile | 4.2 s / 6.4 s |
| Rate | 4.76 a second for 70 minutes, up to 29 in one ledger |

In all, 20,204 transactions confirmed, including the 100 USDC purchases and the 29 cancels at the end. What it found:

- **The guard held everything when the sources split, and the queue stayed usable.** From 06:14 UTC the Base NAV feeds moved before the US open while the Arbitrum price feeds still showed the previous close; the largest gap passed 3% and the guard refused. The vault then refused 950 LP deposits and withdrawals (`PriceMismatch`, #9), because LP shares are priced at a NAV it will not accept, and orders waited instead of filling. When the run ended, `npm run stress -- --cancel` cancelled the 29 orders still waiting, leaving the queue empty for people; once the sources agreed again (17 Dec, 14:51–15:03 UTC, largest gap 0.32%), `npm run stress -- --unwind` sold every wallet's sMAG7 in 100 sells ([sample](https://stellar.expert/explorer/testnet/tx/c55d36c03360e3eb5c3c8fb1f2bf6c9d28fcd5bdaafa4af662a9a7fb43080c62)) and took the LP money out in 64 withdrawals ([sample](https://stellar.expert/explorer/testnet/tx/e3fda35f5803e45671f09dc958313f24c1de4b7f81a2fe12c956230c1a9bc180)). The vault is back to its pre-run 1.994 sMAG7 and 15,000 LP shares; LP equity is $14,949 against $15,001 before, because the pool is the other side of every trade and sMAG7 rose 2.6% while the wallets held it.
- **`settle` can miss an order that became ready after its simulation.** It then reads storage outside the transaction's footprint and the host traps: 23 of 97 settles. Nothing changes, the fee is spent, and the next settle fills the order. The relayer and the app simulate again each time, so this costs one ledger.
- **No resource failures.** Every call adds a margin to the simulated resources (instructions ×1.3, reads and writes ×1.2 plus 1 KB, resource fee ×1.5; the app and relayer use ×1.25 for instructions); none of the 21,074 calls ran out of budget. The first run, on the previous vault on 15 Dec (20,371 confirmed), used exact simulated resources and lost 921 calls this way before the margin was added.
- **A script bug, not a contract one.** 12 sends the RPC rejected were logged as a script error instead of their code: Stellar SDK 17 decodes XDR results to plain fields where earlier versions had accessor methods. The logging is fixed.

## On testnet

| Contract | ID |
| --- | --- |
| Vault and sMAG7 token (SEP-41) | [`CDF7JZ4W…SOYZ`](https://stellar.expert/explorer/testnet/contract/CDF7JZ4WUGCWDERBSWPYC6HY7IRB4DHBO7IOHZ7TD7MBAVROEO2LSOYZ) |
| PriceGuard | [`CCMCGKCG…MJ2C`](https://stellar.expert/explorer/testnet/contract/CCMCGKCG2TJ27XZM7PQXMWKANVMJHB2TZRUEEVCLM2QB2QMZQZVOMJ2C) |
| MarketClock | [`CDURDFNF…Y2Y7`](https://stellar.expert/explorer/testnet/contract/CDURDFNF2JJZ7JOZ4UXKVZWSZA4IIYVLKZYUEAVIJG3GYFP7BHGKY2Y7) |
| Index price relay, Chainlink NAV on Base (SEP-40) | [`CANBACWN…SVSL`](https://stellar.expert/explorer/testnet/contract/CANBACWNDI3GIWZ6BGT7RO6S55HWBYZURVG34NTHCC7TOBEO3VS3SVSL) |
| Check price relay, Chainlink price on Arbitrum (SEP-40) | [`CCEGMZ5F…WCDE`](https://stellar.expert/explorer/testnet/contract/CCEGMZ5FDSKCNWMFTEZVN6W6ZKK2XMDO6DE4YY54NFCOWSFC3UWUWCDE) |
| NavFeed, sMAG7's price for lenders (SEP-40) | [`CBBGDASF…BMNP`](https://stellar.expert/explorer/testnet/contract/CBBGDASFZPPJLDXBB3KZZZXXSDKUFSXBT63MODJMPXVAXE3PBLEXBMNP) |
| Blend pool "Orbit7 sMAG7" (Blend's code, our pool) | [`CCQPMX7K…655K`](https://stellar.expert/explorer/testnet/contract/CCQPMX7KNYEBHH5AYPT3A2BY5WROLYXCPQVCHQ53RZ4WFMIWH4GK655K) |
| USDC, Circle's testnet issuer (Stellar Asset Contract) | [`CBIELTK6…DAMA`](https://stellar.expert/explorer/testnet/contract/CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA) |

All IDs, the admin and relayer addresses and both configurations are in [`deployments/testnet.json`](deployments/testnet.json). This is the third vault. The first (`CB4573JA…4T7Y`, test dollars, guard built in, now paused) was replaced on 15 Dec 2026 when the guard became its own contract and the dollars became USDC. The second (`CBM2AETW…T5EP`) was replaced on 17 Dec 2026, when every contract was redeployed with checked arithmetic and the events Scout asked for ([audits/SCOUT.md](audits/SCOUT.md)); it no longer receives prices.

A round trip by `npm run demo` on 17 Dec 2026 with the market open: [$1,000 USDC bought on the DEX](https://stellar.expert/explorer/testnet/tx/17e09e3520e8244bb1da7d1b7df80f803249a9236c6a3ff364b960a9adf0baa2), a [buy order](https://stellar.expert/explorer/testnet/tx/cf92bff2bee6e7253a03da8098b266d86f4b30af884764b2dfc709e5edddf00e) filled at NAV 100.0000, then a [sell order](https://stellar.expert/explorer/testnet/tx/3e1f3179e942b7cdd3057ce7ee53a8472cf0814011b0276b4f4b8c4eeed50f8c) at the same NAV; $1,000.00 became $999.40 (0.30% fee each way). Every account that has traded so far is ours, made while testing.

## How an order fills

```
Chainlink NAV, Base                         Chainlink US stock price, Arbitrum
(Coinbase AAPL … GOOGL)                     (AAPL / USD … GOOGL / USD)
          │                                             │
          └── relayer: reads both every 30 s, posts each round with its id and time ──┘
                                     ▼
      Index relay  +  Check relay   (a source time only moves forward; one post moves a price ≤ 30%)
                                     ▼
  PriceGuard passes the prices only if            (any app can call it; MarketClock inside)
    · the market is open, and every price is from after the last reopening
    · both relays confirmed their prices in the last 5 minutes; the check price is under 2 days old
    · every stock's two prices are within 3%
                                     ▼
  Vault.settle (anyone may call) fills an order with the guard's prices, if the index price was
  confirmed at least 20 s after the order was placed; otherwise the order waits (`held` says why)
                                     ▼
                        sMAG7 (buy) or USDC (sell)
```

**Why orders, not instant trades.** A relayed price is always a little old. If buys filled at the stored price, anyone watching Base could buy just before a rise reaches Stellar. Here an order fills only at a price confirmed 20 seconds or more after it was placed, and the relayer re-reads any price more than 15 seconds old before posting it. An order can be cancelled until its price has arrived, not after.

**Why market hours.** Tokenized-stock feeds freeze from Friday's close to Sunday evening, then reprice. An order placed on Saturday waits, and fills only at a price set after the reopening, never at Friday's.

**Why 3%.** `npm run gap` replays every Chainlink round from 30 Nov to 12 Dec 2026, minute by minute ([`tools/data/gap-history.json`](tools/data/gap-history.json)). In regular hours the two sources were within 0.59% in 99% of minutes. Overnight the Arbitrum price stays at the last close while the NAV keeps moving, and the gap passed 3% in 10.5% of overnight minutes. So a 3% limit stops 0.05% of regular-hours minutes and pauses fills through large overnight moves until the open confirms them. The oldest check price during feed hours was 23 hours, so the 2-day limit only fires if that feed stops.

**The pool.** The vault holds no shares. Liquidity providers fund a dollar pool and take the other side of every trade: they gain when the index falls, pay when it rises, and keep the 0.30% fees. A buy is refunded if holders' claims would pass 80% of LP equity. If the pool is ever short, buys stop and sellers get a pro-rata share. The admin can pause new buys and LP deposits; sells, cancels and withdrawals cannot be paused.

## The app

The four original market tabs share an account with Studio. Create an account with a passkey (Face ID, Touch ID, Windows Hello) through Stellar's [Smart Account Kit](https://github.com/stellar/smart-account-kit): no seed phrase, no XLM. A throwaway fee account in the browser, funded by Friendbot, pays testnet fees and buys your testnet USDC on the Stellar DEX (`pathPaymentStrictReceive` against the XLM/USDC pool, about 20 refills of $1,000 per Friendbot grant); it cannot move your money. When your order's price has arrived, the app calls `settle` itself rather than wait for the relayer. Or connect your own Stellar wallet (Varial, formerly Freighter; LOBSTR, xBull, Albedo, Hana, MetaMask and others) through [Stellar Wallets Kit](https://stellarwalletskit.dev): it signs every transaction and pays its own testnet fees, the app adds the USDC trustline in one signature, and Friendbot funds a new testnet address. Devices without passkeys can also use a test key kept in the browser. Each tab has its own link (`#portfolio`, `#guard`, `#pool`).

- **Market.** sMAG7's price over a day, a week or a month, from every Chainlink round of the seven NAV feeds on Base, priced with the vault's units. The last point is the vault's live NAV; green and red dots are real fills, a yellow ring marks yours, a dashed line marks the launch. The seven stocks show as a list (sparkline, price, a ring that fills as the stock's two sources drift apart against the 3% limit) or a heatmap. Tap a stock to chart both of its prices, Base solid and Arbitrum dashed, with its weight, gap, value per sMAG7 and round age. Pick $25–$250 and press Buy: three dots follow the order from placed, to price confirmed (a 20-second ring), to filled, and a browser notification arrives if the tab is in the background.
- **Portfolio.** Your total, split into sMAG7, cash, pool and open order; profit and loss on sMAG7 (fees included) worked out from your own fills; the dollars you hold in each of the seven stocks through your sMAG7; a Borrow card for the Blend pool (a ring for how much of your limit you use, one tap to borrow, one to repay); every action you took, read back from the contracts' events with a link to each transaction; sending and receiving sMAG7 (SEP-41 `transfer`, with a QR code of your address); and another $1,000 of testnet USDC, with a ring for how many refills the fee account's XLM still pays for.
- **Guard.** The vault's checks now (market open, largest gap, age of the last confirmed price, the 20-second fill delay); the next two weeks of market hours read live from the MarketClock contract (`status_at`), with the Christmas holiday and the 24 December early close; each stock's gap between Base and Arbitrum against the limit; the largest gap over the last day, week or month with the closed hours shaded and the share of open hours it stayed under 3%; the scripted on-chain run above, each step linked to its transaction; and a diagram of the pipeline with links to every contract.
- **Pool.** How much of the pool holders can claim against the 80% cap, what backs it, LP equity and the price of a pool share, open orders, the next rebalance, and adding or withdrawing your own dollars.

The charts come from `web/public/history.json`, which `npm run chart` builds from Chainlink on Base and Arbitrum and the MarketClock contract; the Pages workflow rebuilds it on every push and on an hourly schedule (GitHub starts scheduled runs late or skips them under load, so it can be a few hours old). Activity is read with the RPC's `getEvents`, which keeps about seven days on testnet: profit and loss shows only while every fill since launch is still there, and only for sMAG7 that was not sent or received.

## What you trust, and what is not done

- **Our relayer** (`GAEE…XR6U`) copies prices and must stay online. The contracts stop it from back-dating a price or moving one more than 30% in a post, and a price more than 3% off would have to be faked on both relays to pass the guard. It posts both, so it could. `npm run verify` lets anyone audit every stored price against Chainlink. Removing this trust needs signed reports verified on-chain (Chainlink Data Streams or Pyth Pro on Stellar); both need paid access, so they are not here.
- **Both sources are Chainlink.** They are different feeds on different chains with different inputs (tokenized-stock NAV vs. exchange price), not different oracle networks. We found no third source of these seven prices that is free to read without a key.
- **If the relayer stops, orders wait.** It runs in this repository's GitHub Actions (`.github/workflows/relayer.yml`): each 55-minute run queues the next (retrying), with a five-minute schedule as a fallback that GitHub often starts late, so it is down for about a minute at each hand-over and longer if GitHub is slow to start a run. A push that changes the deployment replaces the running relayer at once. Orders placed while it is down fill when it is back (the app and `npm run demo` call `settle` themselves once a price has arrived), or can be cancelled.
- **Testnet only.** The contracts and the Smart Account Kit are unaudited. The admin key can pause buys, rotate the relayer and change a relay's per-post move limit. PriceGuard has no admin: its limits are fixed when it is deployed.
- **The Blend pool is ours, on Blend's code.** Its admin (`GCR3…7EHQ`) can freeze it and, after Blend's one-week timelock, change its reserves. What it lends is Blend's own testnet USDC (from Blend's faucet), not Circle's. sMAG7 gets no price while the market is closed, so a loan cannot be liquidated over a weekend either: the 50% collateral factor is what absorbs a Monday gap.
- **Studio is a testnet experiment.** Its factory, weighted vaults, quorum relays, basket receipts and hedge venue are unaudited, their recorded runs used disposable keys that were discarded, and no worker keeps them running. The sMAG7 vault, its guard and the Blend pool do not depend on any of them.
- **Testnet USDC comes from the testnet DEX.** The app buys it from the XLM/USDC liquidity pool on testnet, which we do not control. If that pool is drained or testnet is reset, getting dollars fails until it is back.

[SECURITY.md](SECURITY.md) has the threat model and the known edges.

## Timeline

Times are in Korea (KST, UTC+9). The [submission window](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail) opened at 01:00 KST on 15 December (14 December, 16:00 UTC).

A first version existed before the window opened: a session calendar library, one NAV relay, a vault that traded instantly at the stored price, and a Freighter web app. Its first testnet transaction was at 00:05 KST (15:05 UTC on 14 December). Its history was squashed into the first commit, `de11a0a`.

| 15 December (KST) | Milestone |
| --- | --- |
| 00:14 | [Testnet price relay](https://stellar.expert/explorer/testnet/tx/7ebc569e19e72148c209d03b9a3435ce2bb588ee9bb0d7a9847a7cc9422b7b57) before submissions opened |
| 01:31 | [First testnet purchase of sMAG7](https://stellar.expert/explorer/testnet/tx/b42434649c41b57aa332c5006cb715a938364d031e869409a0662e265951f9c6) |
| 01:33 | [First Git commit, `de11a0a`](https://github.com/mycyi1994-hash/STELLAR/commit/de11a0a) |

Everything after `de11a0a` was written during the submission window: MarketClock, the second price source and PriceGuard, next-price orders, the relayer and verifier, the deployment above (redeployed on 17 December with the Scout fixes), and the passkey app. Run `git diff de11a0a` to see it. Studio followed after `80b6ebb`. Its weighted vault reuses the sMAG7 vault's source, so the two share some code.

## Repository

| Path | |
| --- | --- |
| `contracts/factory`, `contracts/weighted` | Immutable factory, per-creator registry, custom weights and LP policy |
| `contracts/quorum` | Optional threshold-based relays |
| `contracts/backing` | In-kind basket receipts with mock assets |
| `contracts/lab-fixture` | Test-only clock and price inputs for isolated checks |
| `sdk` | Read-only TypeScript client and example consumer |
| `contracts/session` | NYSE calendar rules (library), tested against `exchange_calendars` for every day of 2026–2035 |
| `contracts/clock` | MarketClock contract |
| `contracts/oracle` | PriceRelay contract (two instances) |
| `contracts/guard` | PriceGuard contract |
| `contracts/index` | Vault and sMAG7 token (tested against a Stellar Asset Contract, as USDC is) |
| `contracts/navfeed` | NavFeed contract (SEP-40 price of sMAG7 for Blend) |
| `fuzz` | `cargo-fuzz` targets: vault books, guard gap, market calendar |
| `audits` | Scout report and its triage |
| `contracts/sep41` | The SEP-41 token code of sMAG7 |
| `tools` | Relayer, verify, demo, scenarios, Blend pool, deploy, history and gap calibration |
| `web` | The app (React, Vite) and its end-to-end tests (`web/e2e`, Playwright) |
| `deployments/testnet.json` | What is deployed; `blend-testnet.json` is the Blend pool, `scenarios-testnet.json` the last scripted run, `stress-testnet.json` the stress test |

Toolchain: Rust 1.97 with `wasm32v1-none`, soroban-sdk 30.0.0, stellar CLI 30.0.1, Node 22.12+, @stellar/stellar-sdk 17.5.0. MIT licensed.
