# Orbit7

**A stock price a lender on Stellar can trust, or the reason there is none.**

A loan against a stock token is only as safe as the stock's price. Orbit7 is that price as a Soroban contract any lender can call. It takes a price only with the signatures of Chainlink's own nodes: anyone can post one and nobody can make one up ([one cent more is refused](https://mycyi1994-hash.github.io/STELLAR/#guard/proof)). It checks that price against a second source, and refuses when the two disagree, when the stock is halted and while the market is shut. It also refuses when the price is right and the collateral is not: after a ten for one split that only the token has counted, the same shares would back ten times the loan. The app is the example that runs on it: baskets of stocks and coins to buy, make and borrow against.

[**Live app**](https://mycyi1994-hash.github.io/STELLAR/) · [Use it in a lending app](docs/lenders.md) · [Contracts](docs/contracts.md) · [Evidence](docs/evidence.md) · [Security](SECURITY.md)

| A false price, refused | The app that runs on it |
| --- | --- |
| ![The replay: Chainlink's nodes signed Tesla at $367.63, Binance said $380.35, and the contract refuses the price](docs/replay.png) | ![The app: sMAG7, its week, and an order that divides into the seven stocks](docs/app.png) |

> **Testnet only and unaudited.** Built for Stellar Hacks: Full Orbit, from 14 December 2026, the day submissions opened ([timeline](docs/timeline.md)).

## How to run

Nothing to install for the [live app](https://mycyi1994-hash.github.io/STELLAR/). From a clone: Node 22.12 or later, no key, no environment variables.

```bash
npm ci
npm run web
```

The app opens at http://localhost:5173, on the same testnet contracts. An account is a passkey or a Stellar wallet, and starts with 1,000 test USDC. `npm ci` ends with an audit count (39 on 29 Dec): 37 are in the newest Stellar SDK's and wallet kits' own dependencies and two in the development server; none is in a contract ([known limits](SECURITY.md#known-limits)).

| Time | Do this | What you see |
| --- | --- | --- |
| 30 s | `npm run moments` | Nine real moments, each judged by the contract with the signatures of that day: Tesla signed 3% too low is refused, Amazon's real 7% fall is not |
| 30 s | [Prices → Check it yourself](https://mycyi1994-hash.github.io/STELLAR/#guard/proof), **Fake a price** | The same Tesla report with one cent added: the nodes did not sign that |
| 1 min | [Developers → Try the loan](https://mycyi1994-hash.github.io/STELLAR/#build/loan) | A throwaway account asks a Blend pool for a loan against a stock token. In regular New York hours it lends. Outside them it refuses, with the guard's reason, and the account borrows from the next pool whose guard has a price. Then it pays back |
| 1 min | [Prices → Check it yourself](https://mycyi1994-hash.github.io/STELLAR/#guard/proof), **Compare with Chainlink** | Your browser compares every price on Stellar with Chainlink's contracts on Base and Arbitrum |
| 30 s | [The same loan, three ledgers in a row](docs/blend.md#a-token-that-counts-in-shares) | Asked of a Blend pool before, during and after a ten for one split that only the token had counted, at the same price, by simulation: would lend, refused, would lend |
| 2 min | [Trade → Make a basket](https://mycyi1994-hash.github.io/STELLAR/#market/PICK): pick Bitcoin, Ethereum and any stocks, sign in, create and buy | One signature saves the mix, one buys all of it. Coins fill at any hour, the seven stocks while their market is open |
| 2 min | [Practice](https://mycyi1994-hash.github.io/STELLAR/#demo) | Buy, borrow, repay and sell with pretend money. Nothing is sent |

The stock market here is open from Sunday 20:00 to Friday 20:00 New York, NYSE holidays excepted (1 Jan). `npm run demo` then buys and sells $100 of sMAG7 and prints a link for every transaction; while it is shut, it shows the refusal and trades Bitcoin, whose price comes from a second guard. Without a network `npm run moments` says so, and names the tests that judge the same recorded reports offline. If testnet ever asks more for new storage than a transaction can pay, the app says so and sends nothing ([what happened on 22 Dec](docs/commands.md#testnets-storage-price)).

## Where to look

The hackathon scores four questions. The shortest way to each answer:

| | |
| --- | --- |
| **Working product** | [How to run](#how-to-run) above, then [Does it work?](#does-it-work): real incidents, a split, load, broken input, and the code on chain compared with this repository |
| **Innovation** | [What is new, and what is not](#what-is-new-and-what-is-not), set against the six nearest projects, source by source |
| **Market fit** | [Who it is for](#who-it-is-for), and [for a lending app](docs/lenders.md): the steps, the cost and the margin. [The market, and why the price stops](docs/market.md) |
| **Code quality** | [In your contract](#in-your-contract) · [every rule of the guard and the test that proves it](docs/guard-map.md) · [What you still trust](#what-you-still-trust) · [SECURITY.md](SECURITY.md) |

## Who it is for

- **Builders who lend against tokenized stocks on Soroban, or price them.** One call gives a checked price or the reason there is none. DTCC expects its tokenized assets on Stellar in the first half of 2027, and a lender will need to know when a stock price may not be used ([market, and why the price stops at weekends](docs/market.md)). How to add it to a Blend pool, what a call costs, how much to lend and what stops when: [for a lending app](docs/lenders.md). `npm run pool-check` says whether an oracle, ours or another, is fit for a pool before the pool is made.
- **The people who use what they build.** The example app is for whoever wants the big stocks, coins, or both, without choosing one at a time: buy a ready basket or make one, buy a little every week, borrow cash against it, or earn from trades and loans.

The hackathon's [Ideas](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/ideas) tab asks for four things that run here:

| It asks for | Here | See it |
| --- | --- | --- |
| **Price guard.** Read Reflector, RedStone and Chainlink, refuse stale or wildly different prices: "Every lending app needs one" | A PriceGuard over those three, for XLM, BTC, ETH and USDC. Not a median: the price is Chainlink's or RedStone's, only if another of the three is within 1% and none is over 2% away, and each oracle's price has an age limit of its own. No key of ours posts anything for it. A Blend pool lends against XLM at its price | [Contract](https://stellar.expert/explorer/testnet/contract/CCGQKRHWRRWWTCLU3FHRNUBY7SP4HLQXY7AX7GGN6NMPOKBHPTSZTCM2) · [the pool and a loan](docs/blend.md#against-xlm) · [how it reads each oracle](docs/contracts.md#the-guard-over-stellars-own-oracles) |
| **Put tokenized assets to work.** Borrow against one, on Blend | The same guard with what a stock adds: a market that shuts, a halt, a split. Blend pools lend against stock tokens at its price, and stop when it has none. The tokens are test tokens | [Try the loan](https://mycyi1994-hash.github.io/STELLAR/#build/loan) · [on Blend](docs/blend.md) |
| **No seed phrase, no fees.** | A passkey account through Smart Account Kit. A throwaway account in the browser pays the testnet fees | [Live app](https://mycyi1994-hash.github.io/STELLAR/), Sign in |
| **Name it and prove it.** A contract in Stellar Registry, a reproducible build, a "verified source" badge | Every contract of ours is in the Registry by name. `npm run build:deployed && npm run verify` rebuilds each from its commit and compares, without a key. The app says "Source verified" beside the two guards | [Developers](https://mycyi1994-hash.github.io/STELLAR/#build) · [the names](docs/contracts.md#on-testnet) |

It is built with what the hackathon's page lists as new in 2026: Chainlink and RedStone beside Reflector as oracles, Smart Account Kit and Stellar Registry. The lending is Blend v2.

## What runs

```text
 Chainlink's nodes sign a report       Binance's price          the NYSE calendar
 on Base and on Arbitrum               (our copy, unsigned)     to 2035
          │ anyone posts it                     │                       │
          v                                     v                       v
    SignedFeed, twice  ──────────────>     PriceGuard     <────────  MarketClock
    recovers the signatures           a price, or the reason
                                                │
              ┌─────────────────────────────────┼─────────────────────────────┐
              v                                 v                             v
      your own contract              NavFeed, FeedRouter (SEP-40)       the app's vaults
      checked_prices                 read by a Blend pool               sMAG7 and the rest
```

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

**What is a demo.** Fifty-six of the app's seventy-three tokens (thirty stocks, nine coins and the baskets with one of them, or with a stock and a coin together) follow a price our own key copies from Binance. The guard does not check them, nothing lends against them, and each says "Demo" on its own page and in the list of all tokens ([which, and why](docs/products.md#the-testnet-demos-tokens)). The first page, Trade's line of baskets and the ready mixes to start from offer only what a guard prices; the demo's tokens are under All tokens, and can go into a basket of your own. No token here is a share or a coin, or is backed by one: each is a claim on its vault's USDC, and the vaults' liquidity providers are not hedged.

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

The steps, the cost and the margin: [for a lending app](docs/lenders.md). [`examples/lender`](examples/lender/src/lib.rs) is a whole lender in 178 lines. The [TypeScript SDK](sdk/README.md) reads the same answer, and puts Chainlink's newest report and your user's call into one transaction, so that a loan does not wait for our posters. A call for one stock costs about 0.001 XLM, for seven about 0.002 ([measured](docs/lenders.md#what-it-costs), 28 Dec). It is not on npm yet: `npm install https://mycyi1994-hash.github.io/STELLAR/orbit7-sdk-0.7.2.tgz`.

## Does it work?

- **On real incidents.** Replayed [on testnet](docs/evidence.md#real-incidents-with-loans-open) with loans of our own open: at the false Tesla price of 20 October nobody could liquidate. At Amazon's real 7% fall of 29 October the liquidation went through. Both were after hours, when the strict guard has no price at all.
- **On a stock split.** A [Blend pool](docs/blend.md#a-token-that-counts-in-shares) was asked by simulation for the same dollar in three ledgers in a row, with the same price, collateral and debt, and a test token whose share count we change on chain. It would lend, refused while the token had counted a ten for one split alone, and would lend again.
- **Without getting in the way.** Replayed over every open minute from 10 Aug to 22 Dec 2026, it has a price for a stock in 99.1% of them. All seven at once, which sMAG7 needs: 99.7% of regular hours and 93.2% of the other open hours, when one stock too quiet on Binance stops it ([limits, measured](docs/contracts.md#the-limits-measured)). Live, from 22 December to 08:22 UTC on 29 December, it was 100% and 87.9%, counted from Stellar's own history by `npm run uptime`. [The record](https://mycyi1994-hash.github.io/STELLAR/#guard/record) is refreshed every hour, so the second number moves, down in a quiet night and up in a busy one.
- **Under load.** 500 accounts of ours, run by a script, sent 53,575 transactions to the live guards and to copies of the lender and the pool, 105 or more each. Every loan and trade that had to be refused was refused, and every token adds up at the end. It found two faults in the app, both fixed ([the run](docs/stress.md), and `npm run stress` counts it from the chain).
- **On broken input.** 18 scripted checks on testnet, from a halted stock to USDC at $0.96, [all as expected](docs/evidence.md#broken-on-purpose).
- **The code on chain is the code here.** `npm run build:deployed && npm run verify` rebuilds every contract and compares it, its name in Stellar Registry and every stored price with the source. CI does it on weekdays, with over 500 unit tests ([the guard's rules, and the test that proves each](docs/guard-map.md)), fuzzing, and the app driven in a browser with real testnet orders. [Every command](docs/commands.md).

## What is new, and what is not

We read the source of the six nearest projects on 28 Dec 2026 ([file by file](docs/market.md#what-their-code-does)) and did not find these in any of them:

1. **The reports Chainlink's nodes publish on other chains, checked in Soroban.** No account, no bridge, and anyone can compare the result with the chain it came from. The contract follows a change of nodes by the nodes' own signatures ([June's change, replayed](docs/evidence.md#a-change-of-nodes)).
2. **A market that stops without notice.** The contract carries the NYSE calendar to 2035, with its holidays, half days and clock changes. It also notices when nothing moves on a day that should be open, and when one stock is halted.
3. **Real past prices judged on-chain** with the signatures of that day.

Not new:

- Stock prices on Stellar: Pyth has them since September 2026. Two more entries of this hackathon check a signed stock price in a contract: [Guarded Feed](https://github.com/jf-cmyk/stellar-guarded-feed) one signed by the company that makes it, which can also mark the market closed or halted, and [Weekend Bell](https://github.com/LeonardoRyuta/weekend-bell) Pyth's, to grade a weekend forecast.
- Market hours in a contract: Weekend Bell knows the weekend and a list of holidays its admin keeps, and [Moku](https://github.com/0xsawit/moku) a daily window.
- Chainlink reports checked on Stellar: Chainlink's [own verifier](https://docs.chain.link/data-streams/tutorials/stellar-onchain-report-verification) does it for its Data Streams, for accounts it admits. [Relink](https://github.com/RelinkServices/relink-contracts-rust-soroban) checked signatures of its own relay nodes on Chainlink's random numbers, in 2023.
- Guards that compare oracles, and a replay of the attack of February 2026 with prices made for it: this hackathon has several, such as [Parallax](https://parallax-2neb.vercel.app) and [CrossCheck](https://crosscheck-five-flame.vercel.app).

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

The guards and feeds were deployed on 22 Dec 2026 from commit `f7d79f0`; the strict pool's NavFeed from `e8bd980`. Each of them is in [Stellar Registry](https://testnet.rgstry.xyz/contracts) under a name, such as `unverified/orbit7-strict-guard` (`unverified/` is the Registry's open namespace on testnet, which needs no vote). [All of them](docs/contracts.md#on-testnet). Two transactions to start from: the false Tesla price [refused](https://stellar.expert/explorer/testnet/tx/39c3057f36e07057f37c769cd8c787b1f2136af8a9b5c697c756225ac21fc94f), and a [loan](https://stellar.expert/explorer/testnet/tx/d8b15dd7dd2f553e871746ba7e924a71da9ff9694324d0b2de4ca8ffc6f7ce3b) against the right one. [All the evidence](docs/evidence.md).

[Timeline](docs/timeline.md) · [Freeze plan](docs/freeze.md) · MIT licensed
