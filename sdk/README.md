# @orbit7/sdk

A US stock price on Stellar testnet, or the reason there is none.

```js
import { Orbit7 } from "@orbit7/sdk";

const orbit7 = new Orbit7(); // the strict guard; { strict: false } asks the 24/5 one
const nvda = await orbit7.price("NVDA");

if (nvda.ok) console.log(nvda.price);
else console.log(nvda.reason); // "StalePrice" outside regular hours
```

No key and no wallet: every read is a simulation. Node 22.12 or newer, or a bundler set up for the
Stellar SDK (it needs `Buffer` and `global`; see `web/src/main.tsx`).

It is not on npm yet. Install the file from the site, or make it with `npm pack ./sdk`:

```sh
npm install https://mycyi1994-hash.github.io/STELLAR/orbit7-sdk-0.7.2.tgz
```

| Method | Gives |
| --- | --- |
| `price("NVDA")` | `{ ok: true, price, raw }` or `{ ok: false, reason, code }`. `raw` has 8 decimals, as contracts see it. |
| `prices(["NVDA", "TSLA"])` | All of them, or the reason one of them fails. |
| `price("XLM")` | The same for XLM, BTC, ETH and USDC (`OPEN_ASSETS`): Chainlink's price on Stellar or RedStone's, if another of the three oracles agrees. Nobody of ours posts these. Ask for them apart from stocks. |
| `new Orbit7()` | Stocks from the strict guard: two signed prices have to agree, so there is a price in regular hours only and nothing unsigned can let one through. What a lender with real money should ask, and the default since 0.7.0. |
| `new Orbit7({ strict: false })` | Stocks from the 24/5 guard. In the evening and at night its second source is our copy of Binance's price, which no signature covers. |
| `new Orbit7({ rpcUrl, networkPassphrase, contracts })` | Another deployment of the same contracts, on any network. With a `guard` of your own and no `strictGuard`, yours is asked. |
| `market()` | `{ open, regularHours, opensAt, closesAt }` from the on-chain calendar. Outside regular hours the strict guard answers `StalePrice`: `regularHours` tells that from a fault. |
| `newer(["NVDA"])` | Signed Chainlink reports that Stellar does not have yet, read from Base and Arbitrum. |
| `withPrices(["NVDA"], call)` | Your own contract call with those reports in the same transaction. |

A network failure rejects the promise. Treat it like a refusal.

## In the same transaction

A lending contract asks PriceGuard itself, so its answer does not depend on this package. What an app can
add is a newer price than the one on chain:

```js
// Your own contract client, not simulated yet.
const call = await lender.borrow(
  { user, shares, dollars },
  { simulate: false },
);
const tx = await orbit7.withPrices(["NVDA"], call);
await tx.signAndSend();
```

`Bundle` posts the reports, then makes the call as the user. Both happen or neither. Nobody has to trust
the app for the prices: the feed contract checks the signatures of Chainlink's nodes and refuses a report
that was changed by one cent.

## Reasons

| Code | Reason | Means |
| --- | --- | --- |
| 4 | `MarketClosed` | Weekend or holiday. Open from Sunday 20:00 to Friday 20:00 New York. |
| 5 | `StalePrice` | Nobody confirmed a price in the last five minutes, or it is too old. The strict guard's answer outside regular hours, when one of its two signed prices rests: `market().regularHours` tells that from a fault. |
| 9 | `PriceMismatch` | No second source is within 1%, or one that votes is more than 2% away. |
| 14 | `BadPrice` | A price that is not a price. |
| 19 | `DollarOffPeg` | USDC is more than 2% off $1. |
| 24 | `NotTrading` | The calendar says open, but no price has moved. |

What each number was measured from is in [docs/contracts.md](https://github.com/mycyi1994-hash/STELLAR/blob/main/docs/contracts.md#the-limits-measured).
