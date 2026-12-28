# Orbit7

**Stock prices on Stellar that even we can't fake, and an app to buy, make and borrow against baskets at them.**

An app that sells a stock token, or lends against one, is only as safe as its price. Orbit7 is that price as a Soroban contract, and an app built on it. The contract takes a stock price only with the signatures of Chainlink's own nodes, checks it against a second source, and gives none while the market is shut.

[**Live app**](https://mycyi1994-hash.github.io/STELLAR/) · [For developers](https://mycyi1994-hash.github.io/STELLAR/#build) · [Contracts](docs/contracts.md) · [Evidence](docs/evidence.md) · [Security](SECURITY.md)

| The Magnificent 7 in one token | A false price, refused |
| --- | --- |
| ![The app: sMAG7, its week, and an order that divides into the seven stocks](docs/app.png) | ![The replay: Chainlink's nodes signed Tesla at $367.63, Binance said $380.35, and the contract refuses the price](docs/replay.png) |

> **Testnet only and unaudited.** Built for Stellar Hacks: Full Orbit, from 14 December 2026, the day submissions opened ([timeline](docs/timeline.md)).

## How to run

Nothing to install for the [live app](https://mycyi1994-hash.github.io/STELLAR/). From a clone: Node 22.12 or later, no key, no environment variables.

```bash
npm ci
npm run web
```

The app opens at http://localhost:5173, on the same testnet contracts. An account is a passkey or a Stellar wallet, and starts with 1,000 test USDC.

| Time | Do this | What you see |
| --- | --- | --- |
| 30 s | `npm run moments` | Nine real moments, each judged by the contract with the signatures of that day: Tesla signed 3% too low is refused, Amazon's real 7% fall is not |
| 30 s | [Prices → Check it yourself](https://mycyi1994-hash.github.io/STELLAR/#guard/proof), **Fake a price** | The same Tesla report with one cent added: the nodes did not sign that |
| 1 min | On the same page, **Compare with Chainlink** | Your browser compares every price on Stellar with Chainlink's contracts on Base and Arbitrum |
| 2 min | [Trade → Make a basket](https://mycyi1994-hash.github.io/STELLAR/#market/PICK): pick Bitcoin, Ethereum and any stocks, sign in, create and buy | One signature saves the mix, one buys all of it. Coins fill at any hour, the seven stocks while their market is open |
| 1 min | [Developers → Try the loan](https://mycyi1994-hash.github.io/STELLAR/#build/loan) | A throwaway account asks a Blend pool for a loan. Outside regular New York hours Blend refuses, with the guard's reason; in them it lends and the account pays back |
| 2 min | [Practice](https://mycyi1994-hash.github.io/STELLAR/#demo) | Buy, borrow, repay and sell with pretend money. Nothing is sent |

The stock market here is open from Sunday 20:00 to Friday 20:00 New York, NYSE holidays excepted (1 Jan). `npm run demo` then buys and sells $100 of sMAG7 and prints a link for every transaction. If testnet ever asks more for new storage than a transaction can pay, the app says so and sends nothing ([what happened on 22 Dec](docs/commands.md#testnets-storage-price)).

## Who it is for

- **People who want the big stocks, coins, or both, without choosing one at a time.** Buy a ready basket or make one, buy a little every week, borrow cash against it, or earn from trades and loans. The menu is Trade, Portfolio, Earn and Prices.
- **Builders who lend against tokenized stocks on Soroban, or price them.** One call gives a checked price or the reason there is none. DTCC expects its tokenized assets on Stellar in the first half of 2027, and a lender will need to know when a stock price may not be used ([market, and why the price stops at weekends](docs/market.md)).

## What runs

| | |
| --- | --- |
| **SignedFeed** | Recovers the node signatures of a Chainlink report on Soroban: at least 4 of the feed's 10 nodes must have signed it. Anyone can post one, nobody can make one up. When Chainlink replaces its nodes, the old ones' signatures prove the new list ([the one exception](SECURITY.md#who-can-do-what)) |
| **PriceGuard** | Gives the price only if the market is open and trading, the price is current, a second source is within 1%, none is over 2% away, and USDC is worth a dollar. Otherwise it gives the reason |
| **NavFeed, FeedRouter** | The same answer as a SEP-40 oracle, so a [Blend pool](docs/blend.md) stops lending when there is no price to lend at |
| **Tokens** | [sMAG7](docs/smag7.md), the Magnificent 7 in one, five more baskets and the seven stocks one by one, each a vault of its own over the guard ([products](docs/products.md)) |
| **Coins** | Bitcoin, Ethereum, Stellar and a basket of the three, over a second guard on the oracles Stellar already has (Chainlink, RedStone, Reflector), with [no poster of ours](docs/contracts.md#the-guard-over-stellars-own-oracles) |
| **MyBasket** | An account's own mix of up to twelve stocks and coins: an order on each one's vault, all placed or none, each at its own guard's price ([basket](docs/basket.md)) |
| **AutoBuy** | A standing order to buy a basket a little at a time. Anyone makes the buys; each waits for an open market, the owner's price ceiling and room in the vault's pool ([auto-buy](docs/auto.md)) |
| **BinPool** | Liquidity in price bins, a pool for each of the thirteen stock tokens. It reads NavFeed: while the guard has a price no trade goes far past it, and most of a gap stays with the providers ([pools](docs/pool.md)) |

**What is a demo.** Fifty-six of the app's seventy-three tokens (thirty stocks, nine coins and the baskets with one of them, or with a stock and a coin together) follow a price our own key copies from Binance. The guard does not check them, nothing lends against them, and each says "Demo" on its own page and in the list of all tokens ([which, and why](docs/products.md#the-testnet-demos-tokens)). No token here is a share or a coin, or is backed by one: each is a claim on its vault's USDC, and the vaults' liquidity providers are not hedged.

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

There are two guards for stocks, the same code. With real money a lender should ask the strict one: two signed prices must agree, so it answers in regular hours only and nothing unsigned can let a price through. The 24/5 one, which the app uses, also answers in the evening and at night, when its second source is our copy of Binance's price.

[`examples/lender`](examples/lender/src/lib.rs) is a whole lender in 178 lines. The [TypeScript SDK](sdk/README.md) reads the same answer, and puts Chainlink's newest report and your user's call into one transaction. It is not on npm yet: `npm install https://mycyi1994-hash.github.io/STELLAR/orbit7-sdk-0.7.2.tgz`.

## Does it work?

- **On real incidents.** Replayed [on testnet](docs/evidence.md#real-incidents-with-loans-open) with loans of our own open: at the false Tesla price of 20 October nobody could liquidate. At Amazon's real 7% fall of 29 October the liquidation went through.
- **Without getting in the way.** Replayed over every open minute from 10 Aug to 22 Dec 2026, it has a price in 99.7% of them ([limits, measured](docs/contracts.md#the-limits-measured)). That assumes our posters never stop; what they really did is counted from Stellar's own history on the app's Developers page and by `npm run uptime`.
- **On broken input.** 18 scripted checks on testnet, from a halted stock to USDC at $0.96, [all as expected](docs/evidence.md#broken-on-purpose).
- **The code on chain is the code here.** `npm run build:deployed && npm run verify` rebuilds every contract and compares it, its name in Stellar Registry and every stored price with the source. CI does it on weekdays, with over 500 unit tests, fuzzing, and the app driven in a browser with real testnet orders. [Every command](docs/commands.md).

## What is new, and what is not

Not found running elsewhere on Stellar (searched 22 Dec 2026, by project descriptions, not code):

1. **The reports Chainlink's nodes publish on other chains, checked in Soroban.** No account, no bridge, and anyone can compare the result with the chain it came from. The contract follows a change of nodes by the nodes' own signatures.
2. **A market that stops without notice.** The contract knows the NYSE calendar to 2035. It also notices when nothing moves on a day that should be open, and when one stock is halted.
3. **Past incidents replayed on-chain** with the signatures of that day.

Not new:

- Stock prices on Stellar: Pyth has them since September 2026. A Blend pool that reads signed stock prices is in this hackathon too ([Guarded Feed](https://github.com/jf-cmyk/stellar-guarded-feed), by its description).
- Chainlink reports checked on Stellar: Chainlink's [own verifier](https://docs.chain.link/data-streams/tutorials/stellar-onchain-report-verification) does it for its Data Streams, for accounts it admits, and [Relink](https://github.com/RelinkServices/relink-contracts-rust-soroban) set out to in 2023.
- Guards that compare oracles, of which this hackathon has several, such as [Parallax](https://parallax-2neb.vercel.app) and [CrossCheck](https://crosscheck-five-flame.vercel.app).

## What you still trust

- **Chainlink.** Both signed feeds are its (Coinbase's tokenized stocks on Base, the exchange price on Arbitrum). Four dishonest nodes of ten could sign a false price; then the second source has to stop it.
- **Our copy of Binance's price.** Nobody signs that one. It is never the price used, but outside regular hours it is the only second source: its key could hold a price back, or let through a signed one that the real Binance price would have stopped. It has no vote for a stock that traded under $250 in the hour. The strict guard does without it: two signed prices, regular hours only.
- **Us, to keep it running.** Three keys of ours confirm that prices are still the newest. If they stop, there is no price. [Run your own](docs/run-your-own.md) instead.
- **Our two watcher keys, for the node lists.** Either can announce new nodes for a feed. They count a week later, unless the other key calls it off or the present nodes sign one more report, which anyone can post. So the keys can name nodes only for a feed whose own nodes have signed nothing for a week. The same keys can announce a split ratio; it counts only once both signed prices show it.

Every key and every known limit: [SECURITY.md](SECURITY.md).

**Before real money:** an audit, a second operator, and Chainlink's agreement. Its [page on these feeds](https://docs.chain.link/data-feeds/tokenized-equity-feeds) says "all developers must reach out to Chainlink Labs prior to integrating these feeds", and we have not done so yet. [What mainnet takes](docs/mainnet.md).

## On Stellar testnet

| Contract | |
| --- | --- |
| PriceGuard, strict: two signed prices, regular hours | [`CCDR6JUO2R3GJDEVOVO2Z3JBM5WMCMPBCZGU7YTCR43C2TWPTHPUXK5L`](https://stellar.expert/explorer/testnet/contract/CCDR6JUO2R3GJDEVOVO2Z3JBM5WMCMPBCZGU7YTCR43C2TWPTHPUXK5L) |
| PriceGuard, 24/5: what the sMAG7 pool and the app read | [`CA7B7QY6KFKA44TTPFBWGEJOSARZADS4CDVTRNIFN4BQC5BKTTFRWTSG`](https://stellar.expert/explorer/testnet/contract/CA7B7QY6KFKA44TTPFBWGEJOSARZADS4CDVTRNIFN4BQC5BKTTFRWTSG) |
| PriceGuard over Stellar's own oracles: BTC, ETH, XLM, USDC | [`CCGQKRHWRRWWTCLU3FHRNUBY7SP4HLQXY7AX7GGN6NMPOKBHPTSZTCM2`](https://stellar.expert/explorer/testnet/contract/CCGQKRHWRRWWTCLU3FHRNUBY7SP4HLQXY7AX7GGN6NMPOKBHPTSZTCM2) |
| SignedFeed, Coinbase on Base | [`CC5AYBDR4CIMDV6RXNJ4EXWYOHC34KQ3MDXFKSZV4TOJP4DNZPXVB6QL`](https://stellar.expert/explorer/testnet/contract/CC5AYBDR4CIMDV6RXNJ4EXWYOHC34KQ3MDXFKSZV4TOJP4DNZPXVB6QL) |
| SignedFeed, exchange price on Arbitrum | [`CA6Q3L67AQIRDOSFO7JRCLZRINUCEDUDSDB5DK4F3JI63AJVJ45BZD3V`](https://stellar.expert/explorer/testnet/contract/CA6Q3L67AQIRDOSFO7JRCLZRINUCEDUDSDB5DK4F3JI63AJVJ45BZD3V) |
| MarketClock | [`CDAQG5BOPRYSFGCHVZUGUQHRWN54YRTZHDNF26GTQGGSP5I527OTCPR6`](https://stellar.expert/explorer/testnet/contract/CDAQG5BOPRYSFGCHVZUGUQHRWN54YRTZHDNF26GTQGGSP5I527OTCPR6) |
| NavFeed, read by the sMAG7 Blend pool | [`CAFHTZHRDVD5V77VYL65H4YUBOXMS7XLAZRPYFWO6RQWZIHJCSNK4WLD`](https://stellar.expert/explorer/testnet/contract/CAFHTZHRDVD5V77VYL65H4YUBOXMS7XLAZRPYFWO6RQWZIHJCSNK4WLD) |
| NavFeed over the strict guard, and the Blend pool that reads it | [`CA2NVSF7XYVKF7UN7QG5YNUCW5L25OPITRZWN7MQNTUDNFI27QWVHYFT`](https://stellar.expert/explorer/testnet/contract/CA2NVSF7XYVKF7UN7QG5YNUCW5L25OPITRZWN7MQNTUDNFI27QWVHYFT) · [pool](https://stellar.expert/explorer/testnet/contract/CARZ5Q2XUI42HEJ62VBQ6PZDZWIJPUJLAC64SZSZXDK4VP64OMTZ4HUS) |
| MyBasket | [`CC24NPF45KMTSL4MODEV4FPMDTRYPR4PSM6YWXGNGEDFTMYTPPSJQMSZ`](https://stellar.expert/explorer/testnet/contract/CC24NPF45KMTSL4MODEV4FPMDTRYPR4PSM6YWXGNGEDFTMYTPPSJQMSZ) |

The guards and feeds were deployed on 22 Dec 2026 from commit `f7d79f0`; the strict pool's NavFeed from `e8bd980`. Each of them is in [Stellar Registry](https://testnet.rgstry.xyz/contracts) under a name, such as `unverified/orbit7-strict-guard`. [All of them](docs/contracts.md#on-testnet). Two transactions to start from: the false Tesla price [refused](https://stellar.expert/explorer/testnet/tx/d92c14edd63059a169e15d0ab9adf11df276bc7bf07b2453cc9fffdea17c085b), and a [loan](https://stellar.expert/explorer/testnet/tx/184d399869baec2c13f7cebabc915519dfe14a7de2117532e6424e92d49da159) against the right one. [All the evidence](docs/evidence.md).

[Timeline](docs/timeline.md) · [Freeze plan](docs/freeze.md) · MIT licensed
