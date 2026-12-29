# Commands

Node 22.12+. Rust ([`rust-toolchain.toml`](../rust-toolchain.toml)) and the Stellar CLI 30.0.1 only for the contracts. Start with `npm ci`.

## No key, sends nothing

| Command | Does |
| --- | --- |
| `npm run moments` | Judges nine past moments with the signatures of that day |
| `npm run build:deployed && npm run verify` | Rebuilds the contracts and compares them, and every stored price, with their sources |
| `npm run watchdog` | How long ago each source was confirmed, and the guard's answer now |
| `npm run timer` | The same ages, read without the Stellar SDK as the [timer outside GitHub](run-your-own.md#a-timer-outside-github) reads them, and which jobs it would start. It starts nothing: that takes `--start` and a token |
| `npm run rent` | What testnet asks for new storage now, from the ledger's settings, beside what one transaction can pay. No key |
| `npm run refusal -- <hash>` | Why a transaction was held, refunded or refused |
| `npm run demo -- --dry-run` | The market, the guard's answer, and what $100 would buy |
| `npm run cost` | What one call to each guard costs now, by simulation |
| `npm run pool-check -- --pool <id>` | Whether a Blend pool's oracle is fit for it. Before the pool is made: `-- --oracle <id> --token <collateral> --token <dollar>` ([for a lending app](lenders.md#a-blend-pool-in-two-steps)) |
| `npm run stress` | Reads the [load test](stress.md)'s 500 accounts from the chain: how many transactions each has sent, and whether every token adds up |
| `npm run test:js`, `cargo test` | Unit tests. CI also measures coverage, fuzzes and runs Scout |
| `npm run rotation` | Fetches Chainlink's change of nodes of 18 June 2026 |
| `npm run limits` | Replays the guard over every open minute since August. Takes a few minutes |
| `npm run uptime` | Counts the posters' confirmations from Stellar's own history: the share of open minutes with fresh prices for all seven stocks |
| `npm run split` | The split ratios in force and announced, on both guards |
| `npm run closures`, `economics`, `median`, `chart` | Rebuild the other measurements and the chart |
| `npm run web` | The app at http://localhost:5173 |

## Sends testnet transactions, from new accounts it makes itself

| Command | Does |
| --- | --- |
| `npm run demo` | Buys and sells $100 of sMAG7. While the market is shut it shows the refusal, says when it opens, and trades Bitcoin instead; `-- --coin` trades Bitcoin at any time |
| `npm run scenarios` | Breaks a private copy of the guard and the vault on purpose |
| `npm run scenarios -- --check` | Sends nothing: reads the recorded run's transactions back from the chain and compares what each did with the record |
| `npm run moments -- --loan` | Takes loans and tries to liquidate them at past prices |
| `npm run rotation -- --show` | Gives a contract with the old nodes June's change. Needs the Stellar CLI |
| `npm run blend -- --demo` | Borrows on the Blend pool. Needs the test AAPL issuer's key (ours) |
| `npm run blend -- --open --demo` | Borrows against XLM on the second pool, priced by Stellar's own oracles |
| `npm run blend -- --strict --demo` | Borrows against the test AAPL token on the third pool, priced by the strict guard: regular hours only |
| `npm run blend -- --share --demo` | Borrows against a test token that counts in shares, then has its contract count a split the guard has not, and asks the same loan for the same dollar before, during and after: lent, refused, lent. Needs the issuer's key and the pool admin's (ours) |
| `npm run registry -- --check` | Resolves every name in Stellar Registry and compares the code behind it with the build here. No key. Part of `npm run verify` |
| `npm run e2e` | The app in Chromium, with real orders. `E2E_TRADE=0` for none |

## Your own copy

With your own keys as watchers: [run your own](run-your-own.md).

```bash
npm run deploy                       # clock, feeds, both guards, vault, replay, the guard over Stellar's oracles; writes deployments/testnet.json
npm run deploy -- --keep clock       # keep some of the current ones (a list, with commas)
npm run deploy -- --start --lp 1000  # start the vault and give it dollars
RELAYER_SECRET="$(stellar keys secret <name>)" RELAY_SOURCE=primary npm run relay -- --loop   # also: check, witness
npm run deploy -- --open             # only the guard over Stellar's own oracles: a new one, from the code already on chain
npm run blend                        # NavFeed and a Blend pool; with -- --open, the pool that lends against XLM; --strict, --share
```

The posters read public endpoints. Set `BASE_RPC_URL`, `ARBITRUM_RPC_URL`, `STELLAR_RPC_URL` or `BINANCE_API_URL` to use your own.

## The SDK

```bash
npm run release:sdk                  # builds the package twice, compares, installs it in an empty project and compiles against it
npm run release:sdk -- -- --live     # and reads testnet from there
```

The check ends with a tarball in `sdk/dist-release`; the site serves the same file. Nothing here publishes to npm.

## Testnet's storage price

Stellar prices new storage by how full the network's state is. Past the target that price has no ceiling, and a transaction's fee field ends at 429 XLM. On 22 Dec 2026 testnet was past its target: at 18:35 UTC one kB of new contract data cost 44 XLM for its first week, 443 times the price at the target, an order cost 124 XLM and a new loan on Blend 254. About 18:40 UTC the target went from 7 GB to 9 GB and the price fell back: the next order cost 0.13 XLM. The state stood at 7.24 GB and was growing 26 MB an hour, so it can happen again; `npm run rent` reads the price from the ledger now. Reading a price costs nothing and the relayers' posts cost what they always did, so the guard, the replay and every check above went on as before. If something that stores new data asks more than a transaction can pay, the app and `npm run demo` say "Testnet asks … XLM to store this" and send nothing, and Practice still shows the whole flow.
