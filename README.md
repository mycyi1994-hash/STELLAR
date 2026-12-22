# Orbit7: stock prices even we can't fake

US stock prices for lenders and vaults on Stellar. The contract takes a price only with the signatures of Chainlink's own nodes, checks it against a second source, and gives none while the market is shut.

![The replay on the front page: Chainlink's nodes signed Tesla at $367.63, Binance said $380.35, and the contract refuses the price](docs/replay.png)

- **SignedFeed** recovers the node signatures of a Chainlink report on Soroban: at least 4 of the feed's 10 nodes must have signed it. Anyone can post one. Nobody can make one up. When Chainlink replaces its nodes, the old ones' signatures prove the new list ([the one exception](SECURITY.md#who-can-do-what)).
- **PriceGuard** gives the price only if the market is open and trading, the price is current, a second source is within 1%, none is over 2% away, and USDC is worth a dollar. Otherwise it gives the reason.
- **NavFeed** gives the same answer as a SEP-40 oracle, so a Blend pool stops lending when there is no price to lend at.

[**Live app**](https://mycyi1994-hash.github.io/STELLAR/) · [Use it](https://mycyi1994-hash.github.io/STELLAR/#build) · [Contracts](docs/contracts.md) · [Evidence](docs/evidence.md) · [Security](SECURITY.md)

> **Testnet only, unaudited, and nobody outside the team uses it yet.** Built for Stellar Hacks: Full Orbit. The market calendar and a first version of the index predate the window ([what existed before](docs/timeline.md)).

## How to run

Nothing to install for the [live app](https://mycyi1994-hash.github.io/STELLAR/). From a clone: Node 22.12 or later, no key, no environment variables.

```bash
npm ci
npm run moments
```

| | Do this | What you see |
| --- | --- | --- |
| 30 s | Open the [app](https://mycyi1994-hash.github.io/STELLAR/) | 20 Oct 2026, 20:05 New York: Chainlink's nodes signed Tesla 3% too low. The contract checks their signatures, asks Binance's price, and refuses |
| 30 s | On the same page, **Fake a price** | The same report with one cent added: the nodes did not sign that |
| 1 min | [Guard → Compare with Chainlink](https://mycyi1994-hash.github.io/STELLAR/#guard/proof) | Your browser compares every price on Stellar with Chainlink's contracts on Base and Arbitrum |
| 1 min | `npm ci && npm run moments` | Nine real moments, each judged by the contract with the signatures of that day |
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

A lender should ask the strict guard: there, two signed prices must agree, so it answers in regular hours only and nothing unsigned can let a price through. The same call prices XLM, BTC, ETH and USDC from the oracles Stellar already has (Chainlink's price, if RedStone or Reflector agrees), with [no poster of ours](docs/contracts.md#the-guard-over-stellars-own-oracles).

[`examples/lender`](examples/lender/src/lib.rs) is a whole lender in 134 lines. The [TypeScript SDK](sdk/README.md) reads the same answer, and puts Chainlink's newest report and your user's call into one transaction. It is not on npm yet: `npm install https://mycyi1994-hash.github.io/STELLAR/orbit7-sdk-0.6.0.tgz`.

## Does it work?

- **On real incidents.** With loans open [on testnet](docs/evidence.md#real-incidents-with-loans-open), nobody could liquidate at the false Tesla price of 20 October. At Amazon's real 7% fall of 29 October the liquidation went through.
- **Without getting in the way.** Replayed over every open minute from 10 Aug to 22 Dec 2026, it has a price in 99.7% of regular-hours minutes and 99.7% of the others ([limits, measured](docs/contracts.md#the-limits-measured)). That replay assumes our posters never stop; what they did since this deployment is counted from Stellar's own history on the app's Guard tab (`npm run uptime`).
- **On broken input.** 18 scripted checks on testnet, from a halted stock to USDC at $0.96, [all as expected](docs/evidence.md#broken-on-purpose).

## What is new, and what is not

Not new: stock prices on Stellar (Pyth, since September 2026); Chainlink reports checked on Stellar (Chainlink's [own verifier](https://docs.chain.link/data-streams/tutorials/stellar-onchain-report-verification) does it for its Data Streams, for accounts it admits); and guards that compare oracles, of which this hackathon has several, such as [Parallax](https://parallax-2neb.vercel.app) and [CrossCheck](https://crosscheck-five-flame.vercel.app).

Not found elsewhere on Stellar (searched 22 Dec 2026, by project descriptions, not code):

1. **The reports Chainlink's nodes publish on other chains, checked in Soroban.** No account, no bridge, and anyone can compare the result with the chain it came from. The contract follows a change of nodes by the nodes' own signatures.
2. **A market that stops without notice.** The contract knows the NYSE calendar to 2035. It also notices when nothing moves on a day that should be open, and when one stock is halted.
3. **Past incidents replayed on-chain** with the signatures of that day.

## What you still trust

- **Chainlink.** Both signed feeds are its (Coinbase's tokenized stocks on Base, the exchange price on Arbitrum). Four dishonest nodes of ten could sign a false price; then the second source has to stop it.
- **Our copy of Binance's price.** Nobody signs that one. It is never the price used, but outside regular hours it is the only second source: its key could hold a price back, or let through a signed one that the real Binance price would have stopped. It has no vote for a stock that traded under $250 in the hour. The strict guard does without it: two signed prices, regular hours only.
- **Us, to keep it running.** Three keys of ours confirm that prices are still the newest. If they stop, there is no price. [Run your own](docs/run-your-own.md) instead.
- **Our two watcher keys, for the node lists.** Either can announce new nodes for a feed. They count a week later, unless the other key calls it off or the present nodes sign one more report, which anyone can post. So the keys can name nodes only for a feed whose own nodes have signed nothing for a week. The same keys can announce a split ratio; it counts only once both signed prices show it.

Every key and every known limit: [SECURITY.md](SECURITY.md).

**Before real money:** an audit, a second operator, and Chainlink's agreement. Its [page on these feeds](https://docs.chain.link/data-feeds/tokenized-equity-feeds) says "all developers must reach out to Chainlink Labs prior to integrating these feeds", and we have not done so yet. [What mainnet takes](docs/mainnet.md).

## Who it is for

Builders who lend against tokenized stocks on Soroban, or price them. DTCC expects its tokenized assets on Stellar in the first half of 2027. No lender has said it will use this. [Market, and why the price stops at weekends](docs/market.md).

Our examples: the lender above, a [Blend v2 pool](docs/blend.md) that lends against a stock token, and [sMAG7](docs/smag7.md), a synthetic index of seven stocks. sMAG7 is not shares and its liquidity providers are not hedged.

## On Stellar testnet

| Contract | |
| --- | --- |
| PriceGuard | [`CDDJEAKHETIT7EN7WYRZ5UVDYJVKLWK4XDOZZLIU27DIUIK5LU3RRACL`](https://stellar.expert/explorer/testnet/contract/CDDJEAKHETIT7EN7WYRZ5UVDYJVKLWK4XDOZZLIU27DIUIK5LU3RRACL) |
| SignedFeed, Coinbase on Base | [`CAW7SQ6RKPPAGQIUWO5RJIANFVEEHE7J6DMAAB26FVMWDGR2EEX7VWUK`](https://stellar.expert/explorer/testnet/contract/CAW7SQ6RKPPAGQIUWO5RJIANFVEEHE7J6DMAAB26FVMWDGR2EEX7VWUK) |
| SignedFeed, exchange price on Arbitrum | [`CCYEMYV74OCEZUYHXTNLEHBFWAGK32KSG7MNUJ34HPFZBZVLJXTMW565`](https://stellar.expert/explorer/testnet/contract/CCYEMYV74OCEZUYHXTNLEHBFWAGK32KSG7MNUJ34HPFZBZVLJXTMW565) |
| MarketClock | [`CDRCWP7BEKIRKF4RG5SEZGPA2ABJCZTR2KTN2PGCNM26RD6ROZKYNN6J`](https://stellar.expert/explorer/testnet/contract/CDRCWP7BEKIRKF4RG5SEZGPA2ABJCZTR2KTN2PGCNM26RD6ROZKYNN6J) |
| NavFeed, read by the Blend pool | [`CB5ATE2AZLW2BUBDKSPV7ILRGOWIUZI3IZ2QSQX765Q6UPDDJR6EKYQZ`](https://stellar.expert/explorer/testnet/contract/CB5ATE2AZLW2BUBDKSPV7ILRGOWIUZI3IZ2QSQX765Q6UPDDJR6EKYQZ) |

Deployed 22 Dec 2026 from commit `a4b9a85`. [All of them](docs/contracts.md#on-testnet). Two transactions to start from: the false Tesla price [refused](https://stellar.expert/explorer/testnet/tx/ca24e17e87ea106f31b79f6976edb3029875d36d9e2f735c08d51d93bade9c44), and a [loan](https://stellar.expert/explorer/testnet/tx/631cd8fe7db645999a5271adcb10175912aa0a64dc10914e8eb65f989468ad44) against the right one. [All the evidence](docs/evidence.md).

## Check it yourself

`npm run build:deployed && npm run verify` rebuilds every [contract on testnet](docs/contracts.md#on-testnet) and compares it with the chain, and every stored price with its source. CI does it again on weekdays.

[Every command](docs/commands.md) · [Timeline](docs/timeline.md) · [Freeze plan](docs/freeze.md) · MIT licensed
