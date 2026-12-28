# Orbit7: stock prices even we can't fake

US stock prices for lenders and vaults on Stellar. The contract takes a price only with the signatures of Chainlink's own nodes, checks it against a second source, and gives none while the market is shut.

The app on top of it is **sMAG7**: the Magnificent 7 in one token, to buy, to borrow against on Blend, and to provide liquidity for. Beside it, two smaller baskets and each of the seven stocks as a token of its own, bought, sold and borrowed against the same way.

![The replay: Chainlink's nodes signed Tesla at $367.63, Binance said $380.35, and the contract refuses the price](docs/replay.png)

- **SignedFeed** recovers the node signatures of a Chainlink report on Soroban: at least 4 of the feed's 10 nodes must have signed it. Anyone can post one. Nobody can make one up. When Chainlink replaces its nodes, the old ones' signatures prove the new list ([the one exception](SECURITY.md#who-can-do-what)).
- **PriceGuard** gives the price only if the market is open and trading, the price is current, a second source is within 1%, none is over 2% away, and USDC is worth a dollar. Otherwise it gives the reason.
- **NavFeed** gives the same answer as a SEP-40 oracle, so a Blend pool stops lending when there is no price to lend at.
- **More than sMAG7.** The vault names its own token, so each basket and each single stock is a vault of its own, and **FeedRouter** gives a lending pool one address over their feeds ([docs/products.md](docs/products.md)).
- **Coins beside stocks.** Bitcoin, Ethereum and Stellar are tokens priced by the same guard over the oracles Stellar already has, with no poster of ours, and a basket can hold both kinds ([docs/products.md](docs/products.md#coins-and-baskets-that-mix-them-with-stocks)).
- **A testnet demo of fifty-six more tokens**, stocks, coins and baskets of them: the same vault over a price our own key copies from Binance. The guard does not check them, nothing lends against them, and every one says "Demo" ([docs/products.md](docs/products.md#the-testnet-demos-tokens)).
- **MyBasket** keeps an account's own mix of up to twelve stocks and coins and buys it with one signature: an order on each one's vault, all placed or none ([docs/basket.md](docs/basket.md)).
- **AutoBuy** is a standing order to buy a basket a little at a time, started with one signature. Anyone makes the buys; each waits for an open market, the owner's price ceiling and room in the vault's pool ([docs/auto.md](docs/auto.md)).
- **BinPool** is liquidity for sMAG7 in price bins. It reads NavFeed: no trade far from the guard's price, and most of a gap stays with the providers ([docs/pool.md](docs/pool.md)).

[**Live app**](https://mycyi1994-hash.github.io/STELLAR/) · [Use it](https://mycyi1994-hash.github.io/STELLAR/#build) · [Contracts](docs/contracts.md) · [Evidence](docs/evidence.md) · [Security](SECURITY.md)

> **Testnet only and unaudited.** Built for Stellar Hacks: Full Orbit, from 14 December 2026, the day submissions opened ([timeline](docs/timeline.md)).

## How to run

Nothing to install for the [live app](https://mycyi1994-hash.github.io/STELLAR/). From a clone: Node 22.12 or later, no key, no environment variables.

```bash
npm ci
npm run moments
```

| | Do this | What you see |
| --- | --- | --- |
| 30 s | Open the [front page](https://mycyi1994-hash.github.io/STELLAR/), at **Real incidents** | 20 Oct 2026, 20:05 New York: Chainlink's nodes signed Tesla 3% too low. The contract checks their signatures, asks Binance's price, and refuses |
| 30 s | [Prices → Check it yourself](https://mycyi1994-hash.github.io/STELLAR/#guard/proof), **Fake a price** | The same report with one cent added: the nodes did not sign that |
| 1 min | On the same page, **Compare with Chainlink** | Your browser compares every price on Stellar with Chainlink's contracts on Base and Arbitrum |
| 1 min | [Developers → Try the loan](https://mycyi1994-hash.github.io/STELLAR/#build/loan) | A throwaway test account asks the Blend pool on the strict guard for a loan. Outside regular New York hours Blend refuses, with the guard's reason; with a price it lends and the account pays back ([what has been seen](docs/blend.md#at-the-strict-guards-price)) |
| 2 min | [Practice](https://mycyi1994-hash.github.io/STELLAR/#demo) | Buy, borrow, repay and sell with pretend money. Nothing is sent, no wallet |
| 1 min | `npm ci && npm run moments` | Nine real moments, each judged by the contract with the signatures of that day |
| 2 min | `npm run demo`, while the market is open | A new testnet account buys and sells $100 of the demo index, with a link for every transaction |

All but the last work at any hour. The market is open from Sunday 20:00 to Friday 20:00 New York, NYSE holidays excepted (25 Dec, 1 Jan).

**Testnet's storage price.** Stellar prices new storage by how full the network's state is. Past the target that price has no ceiling, and a transaction's fee field ends at 429 XLM. On 22 Dec 2026 testnet was past its target: at 18:35 UTC one kB of new contract data cost 44 XLM for its first week, 443 times the price at the target, an order cost 124 XLM and a new loan on Blend 254. About 18:40 UTC the target went from 7 GB to 9 GB and the price fell back: the next order cost 0.13 XLM. The state stood at 7.24 GB and was growing 26 MB an hour, so it can happen again; `npm run rent` reads the price from the ledger now. Reading a price costs nothing and the relayers' posts cost what they always did, so the guard, the replay and every check above went on as before. If something that stores new data asks more than a transaction can pay, the app and `npm run demo` say "Testnet asks … XLM to store this" and send nothing, and Practice still shows the whole flow.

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

There are two guards, the same code. With real money a lender should ask the strict one, [`CCDR…XK5L`](https://stellar.expert/explorer/testnet/contract/CCDR6JUO2R3GJDEVOVO2Z3JBM5WMCMPBCZGU7YTCR43C2TWPTHPUXK5L): two signed prices must agree, so it answers in regular hours only and nothing unsigned can let a price through. The 24/5 one also answers in the evening and at night, when its second source is our copy of Binance's price. We run a Blend pool on each: one lends in regular hours only, the other can be tried at any hour.

The same call prices XLM, BTC, ETH and USDC from the oracles Stellar already has (Chainlink's price or RedStone's, if another of the three agrees), with [no poster of ours](docs/contracts.md#the-guard-over-stellars-own-oracles).

[`examples/lender`](examples/lender/src/lib.rs) is a whole lender in 178 lines. The [TypeScript SDK](sdk/README.md) reads the same answer, and puts Chainlink's newest report and your user's call into one transaction. It is not on npm yet: `npm install https://mycyi1994-hash.github.io/STELLAR/orbit7-sdk-0.7.2.tgz`. Earlier versions ask a [replaced guard](docs/contracts.md#the-guard-over-stellars-own-oracles) for XLM, BTC, ETH and USDC.

## Does it work?

- **On real incidents.** Replayed [on testnet](docs/evidence.md#real-incidents-with-loans-open) with loans of our own open: at the false Tesla price of 20 October nobody could liquidate. At Amazon's real 7% fall of 29 October the liquidation went through.
- **Without getting in the way.** Replayed over every open minute from 10 Aug to 22 Dec 2026, it has a price in 99.7% of regular-hours minutes and 99.7% of the others ([limits, measured](docs/contracts.md#the-limits-measured)). That replay assumes our posters never stop; what they did since this deployment is counted from Stellar's own history on the app's Guard tab (`npm run uptime`).
- **On broken input.** 18 scripted checks on testnet, from a halted stock to USDC at $0.96, [all as expected](docs/evidence.md#broken-on-purpose).

## What is new, and what is not

Not new: stock prices on Stellar (Pyth, since September 2026); signed stock prices that a Blend pool reads, in this hackathon too ([Guarded Feed](https://github.com/jf-cmyk/stellar-guarded-feed), by its description); Chainlink reports checked on Stellar (Chainlink's [own verifier](https://docs.chain.link/data-streams/tutorials/stellar-onchain-report-verification) does it for its Data Streams, for accounts it admits, and [Relink](https://github.com/RelinkServices/relink-contracts-rust-soroban) set out to bring Chainlink to Soroban in 2023; its repository last changed in February 2024); and guards that compare oracles, of which this hackathon has several, such as [Parallax](https://parallax-2neb.vercel.app) and [CrossCheck](https://crosscheck-five-flame.vercel.app).

Not found running elsewhere on Stellar (searched 22 Dec 2026, by project descriptions, not code):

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

Builders who lend against tokenized stocks on Soroban, or price them. DTCC expects its tokenized assets on Stellar in the first half of 2027. [Market, and why the price stops at weekends](docs/market.md).

The app's menu is **Trade**, **Portfolio**, **Earn** and **Prices**: buy and sell sMAG7, five more baskets and each of the seven stocks as a token of its own, make a basket of your own from them in the shares you choose, set a basket to be bought a little at a time, lend USDC to the pool the loans come from, see and borrow against what you hold, earn by lending that USDC or by stacking liquidity in the price bins of an sMAG7 / USDC pool ([docs/pool.md](docs/pool.md)), and read what the guard answers now. **Developers**, at the foot of every page, has the contracts, the SDK and a loan on the strict guard's pool that you can run. The app's own loans are on the 24/5 pool. An account is a passkey or a Stellar wallet; on testnet it starts with 1,000 test USDC.

Our examples: the lender above, a [Blend v2 pool](docs/blend.md) that lends against a stock token, and [sMAG7](docs/smag7.md), a synthetic index of seven stocks. sMAG7 is not shares and its liquidity providers are not hedged.

## On Stellar testnet

| Contract | |
| --- | --- |
| PriceGuard, strict: two signed prices, regular hours | [`CCDR6JUO2R3GJDEVOVO2Z3JBM5WMCMPBCZGU7YTCR43C2TWPTHPUXK5L`](https://stellar.expert/explorer/testnet/contract/CCDR6JUO2R3GJDEVOVO2Z3JBM5WMCMPBCZGU7YTCR43C2TWPTHPUXK5L) |
| PriceGuard, 24/5: what the sMAG7 pool and the app read | [`CA7B7QY6KFKA44TTPFBWGEJOSARZADS4CDVTRNIFN4BQC5BKTTFRWTSG`](https://stellar.expert/explorer/testnet/contract/CA7B7QY6KFKA44TTPFBWGEJOSARZADS4CDVTRNIFN4BQC5BKTTFRWTSG) |
| SignedFeed, Coinbase on Base | [`CC5AYBDR4CIMDV6RXNJ4EXWYOHC34KQ3MDXFKSZV4TOJP4DNZPXVB6QL`](https://stellar.expert/explorer/testnet/contract/CC5AYBDR4CIMDV6RXNJ4EXWYOHC34KQ3MDXFKSZV4TOJP4DNZPXVB6QL) |
| SignedFeed, exchange price on Arbitrum | [`CA6Q3L67AQIRDOSFO7JRCLZRINUCEDUDSDB5DK4F3JI63AJVJ45BZD3V`](https://stellar.expert/explorer/testnet/contract/CA6Q3L67AQIRDOSFO7JRCLZRINUCEDUDSDB5DK4F3JI63AJVJ45BZD3V) |
| MarketClock | [`CDAQG5BOPRYSFGCHVZUGUQHRWN54YRTZHDNF26GTQGGSP5I527OTCPR6`](https://stellar.expert/explorer/testnet/contract/CDAQG5BOPRYSFGCHVZUGUQHRWN54YRTZHDNF26GTQGGSP5I527OTCPR6) |
| NavFeed, read by the sMAG7 Blend pool | [`CAFHTZHRDVD5V77VYL65H4YUBOXMS7XLAZRPYFWO6RQWZIHJCSNK4WLD`](https://stellar.expert/explorer/testnet/contract/CAFHTZHRDVD5V77VYL65H4YUBOXMS7XLAZRPYFWO6RQWZIHJCSNK4WLD) |
| NavFeed over the strict guard, and the Blend pool that reads it | [`CA2NVSF7XYVKF7UN7QG5YNUCW5L25OPITRZWN7MQNTUDNFI27QWVHYFT`](https://stellar.expert/explorer/testnet/contract/CA2NVSF7XYVKF7UN7QG5YNUCW5L25OPITRZWN7MQNTUDNFI27QWVHYFT) · [pool](https://stellar.expert/explorer/testnet/contract/CARZ5Q2XUI42HEJ62VBQ6PZDZWIJPUJLAC64SZSZXDK4VP64OMTZ4HUS) |

Deployed 22 Dec 2026 from commit `f7d79f0`; the strict pool's NavFeed from `e8bd980`. Each of ours is in [Stellar Registry](https://testnet.rgstry.xyz/contracts) under a name, such as `unverified/orbit7-strict-guard`. [All of them](docs/contracts.md#on-testnet). Two transactions to start from: the false Tesla price [refused](https://stellar.expert/explorer/testnet/tx/d92c14edd63059a169e15d0ab9adf11df276bc7bf07b2453cc9fffdea17c085b), and a [loan](https://stellar.expert/explorer/testnet/tx/184d399869baec2c13f7cebabc915519dfe14a7de2117532e6424e92d49da159) against the right one. [All the evidence](docs/evidence.md).

## Check it yourself

`npm run build:deployed && npm run verify` rebuilds every [contract on testnet](docs/contracts.md#on-testnet) and compares it with the chain, every name in Stellar Registry with the code behind it, and every stored price with its source. The app's Build tab asks the chain whether each guard still runs the code its Registry name leads to, and shows "Source verified" with the commit. CI does it again on weekdays.

[Every command](docs/commands.md) · [Timeline](docs/timeline.md) · [Freeze plan](docs/freeze.md) · MIT licensed
