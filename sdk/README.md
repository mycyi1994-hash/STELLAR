# @orbit7/sdk

Use Stellar testnet to read US equity feed hours, stock quotes that two of three sources agree on, and the
sMAG7 index from a Node.js or browser app. The SDK simulates Soroban reads and verifies deployed WASM.
It requires no signing key or wallet. Its TypeScript declarations ship in the tarball.

## Try it

Use Node 22.12+ with ESM. Download the SDK tarball from **Studio → API** on a
build of Orbit7 that includes this release. In your own project, run

```sh
npm install ./orbit7-sdk-0.4.0.tgz
```

To build the tarball from this repository, run `npm ci` and
`npm pack ./sdk` from the repository root. The package does not require a
registry release. For browser bundlers, use the same Stellar SDK setup as
`web/src/main.tsx` and `web/vite.config.ts` (the app provides Buffer and global).

```js
import { Orbit7, formatPrice } from "@orbit7/sdk";

const orbit = new Orbit7({ network: "testnet" });
const quote = await orbit.guard.price("AAPL");
console.log(quote ? formatPrice(quote.price) : "Wait for a confirmed price");
```

A transport failure rejects the promise. A successful SEP-40 read can return
`null` when Orbit7 withholds the price. In either case, pause any decision
that needs this quote. The SDK caches contract clients and reads fresh results
for every call.

## Choose a read

| Method | Use |
| --- | --- |
| `market.status()` | Read the feed session at ledger time. State codes 0 through 4 mean open, weekend, holiday, early close and outside the calendar. |
| `market.statusAt(1797692400n)` | Check an instant in Unix seconds against the deployed clock. |
| `guard.price("MSFT")` | Read a stock's SEP-40 quote. Returns its price and source timestamp, or null. |
| `guard.prices(["AAPL", "MSFT"])` | Request the basket in a single call (`checked_prices` on the contract). This rejects when any component fails. |
| `guard.config()` | Inspect the clock, relay addresses and gap and freshness limits. |
| `guard.verdict()` | Inspect diagnostics for all seven stocks. Pass a ticker list to limit the check. Order matches the request. |
| `index.nav("sMAG7")` | Read the configured vault's live NAV or null. The optional symbol selects only the default product. |
| `index.info()` | Read raw NAV, liveness, refusal code and buy availability. |
| `index.components()` | Read per-share amounts, paired prices, weights and feed gap diagnostics. |
| `index.pool()` | Read total assets, outstanding liability, LP equity and open orders. |
| `navfeed.price()` | Request the SEP-40 quote used for sMAG7 collateral: what the vault pays for one sMAG7 now (NAV less its fee, or less if the pool is short). The timestamp represents the oldest confirmation. Pass a token ID for another supported reserve. |

`index.info`, `index.components` and `index.pool` also accept a vault contract
ID for another Orbit7-compatible index. The default NavFeed is tied to the
original sMAG7 vault. A different index needs its own feed for collateral use.
Use `new Orbit7({ rpcUrl, timeoutMs: 12000, contracts: { vault, navfeed } })`
for an alternate testnet deployment. Pin the expected deployment IDs independently.
The default IDs and passphrase are exported as `TESTNET`.

Prices and NAV use 8 decimals. Token, USDC and LP balances use 7, component
units use 12, and 100 basis points equal 1%. Integer amounts and epoch times
are BigInts. To format without losing precision, call `formatPrice(raw)`
or `JSON.stringify(result, jsonReplacer, 2)` with exports from this package.

## Weighted vaults and backing

To open a weighted product, pin its creator as well as the ticker. Different creators can use the same ticker. This example checks the deployed sAI vault. The weights correspond to the ordered symbols in `config.components`.

```js
import { Orbit7 } from "@orbit7/sdk";

const sdk = new Orbit7();
const product = await sdk.factory.verify(
  "GACSSVLAYVNA3ZSZNYA3IQP7X53ENK5OVYXIQYW7SVJWQWY6SK2SVLWC",
  "sAI",
  "CCNVLC2ALVCKLU3BVBMQS5XB2PU54RU2A7EQNVU2MPI7L34FD3TOYOKG",
);
console.log(product.config.components, product.weights_bps, product.risk);
```

| Method | What is checked |
| --- | --- |
| `factory.verifyTemplate()` | Compares factory WASM, configured guard, USDC contract and vault code hash against the deployment pins. |
| `factory.lookup(creator, symbol)` | Returns the address or null. This is a registry query only. |
| `factory.verify(creator, symbol, expectedVault?)` | Verifies the template, registry entry, optional expected address, child WASM, ownership, symbol, fee policy, launch settings and target weights. Rejects a missing entry or mismatch. |
| `index.risk(vault)` | Checks fee, issuance cap and reserve ranges on a weighted vault. Use the verified vault address. The original sMAG7 contract has no dynamic fee method. |
| `quorum.health(relay, maxAge = 300n)` | Pins the quorum WASM and reads signer participation and confirmation age. States are waiting, fresh or stale at the reported ledger time. |
| `backing.reserves(basket)` | Pins receipt code, derives outstanding lots from the atomic reserve read and checks each leg. States are empty, covered or shortfall. |

`FACTORY` contains the immutable testnet factory pins. Supply a complete `factory` object to the constructor to use another compatible version of this template. Override `contracts.guard` separately if you want guard queries to use its different guard. For any user-selected product, also check the vault's actual components and target weights against the recipe you expected.

Quorum participation uses basis points of UTC minutes in which each signer submitted an observation. The `signed_latest` field is historical and can remain true through an outage. A confirmation's age is relative to `health.as_of`. Compare that timestamp with your own clock before relying on the observation. Confirm the expected signer list and addresses independently. The original public sMAG7 vault does not use the separate scripted quorum.

Reserves are integer token base units per indivisible lot. The SDK refuses duplicate legs, fractional lots or inconsistent supply across legs. A covered report only describes reported balances, even if an issuer can freeze the assets. Check token IDs and eligibility separately. The hybrid flag reflects a deployment declaration.

The verified deployment hashes for quorum and basket code are exported as `QUORUM_HASH` and `BACKING_HASH`. Their code hashes identify a specific build. These checks depend on the responses supplied by your RPC. They do not establish the independence of operators or authenticate the underlying price providers.

## Verify and monitor

```js
import { Orbit7, verifyVerdict } from "@orbit7/sdk";

const orbit = new Orbit7();
const symbols = ["NVDA", "META"];
const verdict = await orbit.guard.verdict(symbols);
const policy = { max_gap_bps: 50, max_age: 120n, check_max_age: 86400n };
const decision = verifyVerdict(verdict, policy);
if (decision.accepted) {
  console.log(symbols, verdict.prices);
} else {
  console.warn("Hold the basket", decision.reason);
}
```

A guard verdict can contain diagnostic prices even while blocked. Code 4 means
closed, 5 stale, 9 mismatch. Only code 0 can pass verification. The helper
recomputes gaps with Soroban integer rounding, checks session boundaries
and ages against the caller's clock, and enforces the stricter consumer limits.
Keep the device clock synchronized. Read results can span different ledgers.
For operations that move assets, repeat validation inside the contract in the
same transaction. RPC simulations trust the server and relayer. Independent
source authentication needs additional verification.

The examples in the tarball can be copied to any ESM application with this
package installed. In the repository, run the following after `npm ci`.

```sh
npm --prefix sdk test
npm --prefix sdk run verify
node sdk/examples/monitor.mjs --once
```

The first command builds the SDK and runs deterministic checks. The other
two query testnet. Remove `--once` to log changes and outages every 30 seconds.
Use `STELLAR_RPC_URL` to select another testnet RPC in these examples.

`test/recording.json` contains testnet reads captured on 17 December 2026
at 06:02 UTC from the deployment above (`npm run record` captures it again). The playground labels these as recorded examples and only shows
a fresh response after a successful call. The recording is for interface
examples and repeatable tests. It has no authority as a current quote.

### Collateral check

`await new Orbit7().collateral()` reads all seven pairs, sMAG7 NAV and the NavFeed quote.
`price` is the NavFeed quote, the dollars the vault pays for one sMAG7, which is never above NAV.
Use the bigint `price` (eight decimal places) only when `accepted` is true. Otherwise inspect
`reason`. Catch RPC failures separately. The reads may straddle updates and disagree,
in which case refresh all three. The check applies the public deployment's time and gap
limits. It does not establish pool liquidity, borrower eligibility or independent operator control.
