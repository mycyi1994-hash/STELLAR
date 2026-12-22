# Orbit7: stock prices even we can't fake

US stock prices for lenders and vaults on Stellar. The contract takes a price only with the signatures of Chainlink's own nodes, checks it against a second source, and gives none while the market is shut.

- **SignedFeed** recovers the node signatures of a Chainlink report on Soroban: at least 4 of the feed's 10 nodes must have signed it. Anyone can post one. Nobody can make one up, whoever deployed the contract included.
- **PriceGuard** gives the price only if the market is open and trading, the price is current, a second source is within 1%, and USDC is worth a dollar. Otherwise it gives the reason.
- **NavFeed** gives the same answer as a SEP-40 oracle, so a Blend pool stops lending when there is no price to lend at.

[**Live app**](https://mycyi1994-hash.github.io/STELLAR/) · [Use it](https://mycyi1994-hash.github.io/STELLAR/#build) · [Contracts](docs/contracts.md) · [Evidence](docs/evidence.md) · [Security](SECURITY.md)

> **Testnet only, unaudited, and nobody outside the team uses it yet.** Built for Stellar Hacks: Full Orbit. The market calendar and a first version of the index predate the window ([what existed before](docs/timeline.md)).

## Try it

| | Do this | What you see |
| --- | --- | --- |
| 30 s | Open the [app](https://mycyi1994-hash.github.io/STELLAR/) | 20 Oct 2026, 20:05 New York: Chainlink's nodes signed Tesla 3% too low. The contract checks their signatures, asks Binance's price, and refuses |
| 30 s | On the same page, **Fake a price** | The same report with one cent added: the nodes did not sign that |
| 1 min | [Guard → Compare with Chainlink](https://mycyi1994-hash.github.io/STELLAR/#guard/proof) | Your browser compares every price on Stellar with Chainlink's contracts on Base and Arbitrum |
| 1 min | `npm ci && npm run moments` (Node 22.12+, no key) | Nine real moments, each judged by the contract with the signatures of that day |
| 2 min | `npm run demo`, while the market is open | A new testnet account buys and sells $100 of the demo index, with a link for every transaction |

All but the last work at any hour. The market is open from Sunday 20:00 to Friday 20:00 New York, NYSE holidays excepted (25 Dec, 1 Jan).

## In your contract

```rust
#[contractclient(name = "GuardClient")]
pub trait Guard {
    fn checked_prices(env: Env, assets: Vec<Symbol>) -> Vec<i128>;
}

// No price, no loan: the call fails with the reason.
let price = GuardClient::new(&env, &guard)
    .checked_prices(&vec![&env, symbol_short!("NVDA")])
    .get_unchecked(0); // 8 decimals
```

[`examples/lender`](examples/lender/src/lib.rs) is a whole lender in 129 lines. The [TypeScript SDK](sdk/README.md) reads the same answer, and puts Chainlink's newest report and your user's call into one transaction. It is not on npm yet; the [release file](https://mycyi1994-hash.github.io/STELLAR/orbit7-sdk-0.5.0.tgz) installs the same way.

## Does it work?

- **On real incidents.** With loans open [on testnet](docs/evidence.md#real-incidents-with-loans-open), nobody could liquidate at the false Tesla price of 20 October. At Amazon's real 7% fall of 29 October the liquidation went through.
- **Without getting in the way.** Replayed over every open minute from 10 Aug to 22 Dec 2026, it has a price in 99.7% of regular-hours minutes and 99.9% of the others ([limits, measured](docs/contracts.md#the-limits-measured)).
- **On broken input.** 14 scripted checks on testnet, from a feed 10% off to USDC at $0.96, [all as expected](docs/evidence.md#broken-on-purpose).

## What is new, and what is not

Not new: stock prices on Stellar (Pyth, since September 2026), contracts that compare oracles ([Parallax](https://parallax-2neb.vercel.app) and [CrossCheck](https://crosscheck-five-flame.vercel.app) in this hackathon), and prices signed by a data provider (Guarded Feed, Weekend Bell).

Not found elsewhere on Stellar (searched 22 Dec 2026, by project descriptions, not code):

1. **Chainlink's own node signatures checked in Soroban**, on the report the nodes sent to another chain. No bridge.
2. **A market that is shut without notice.** The contract knows the NYSE calendar to 2035, and also notices when no price moves on a day that should be open.
3. **Past incidents replayed on-chain** with the signatures of that day.

## What you still trust

- **Chainlink.** Both signed feeds are its (Coinbase's tokenized stocks on Base, the exchange price on Arbitrum). Four dishonest nodes of ten could sign a false price; then the second source has to stop it.
- **Our copy of Binance's price.** Nobody signs that one. It is never the price used, but outside regular hours it is the only second source: its key could hold a price back, or let through a signed one that the real Binance price would have stopped.
- **Us, to keep it running.** Three keys of ours confirm that prices are still the newest. If they stop, there is no price.

Every key and every known limit: [SECURITY.md](SECURITY.md).

## Who it is for

Builders who lend against tokenized stocks on Soroban, or price them. DTCC expects its tokenized assets on Stellar in the first half of 2027. No lender has said it will use this. [Market, and why the price stops at weekends](docs/market.md).

Two demos use it: a [Blend v2 pool](docs/blend.md) that lends against a stock token, and [sMAG7](docs/smag7.md), a synthetic index of seven stocks. sMAG7 is not shares and its liquidity providers are not hedged.

## Check it yourself

`npm run build:deployed && npm run verify` rebuilds every [contract on testnet](docs/contracts.md#on-testnet) and compares it with the chain, and every stored price with its source. CI does it again on weekdays.

[Every command](docs/commands.md) · [Timeline](docs/timeline.md) · [Freeze plan](docs/freeze.md) · MIT licensed
