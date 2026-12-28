# For a lending app: how to use this price

Your pool lends against a stock token, so it needs that stock's price, and it needs to know when it must not have one. This page is everything between reading about Orbit7 and lending at its price on testnet: the steps, the cost, the margin, and what your users can and cannot do while there is no price.

**It is on testnet, unaudited, and our keys keep it running.** Before real money, read [what mainnet takes](mainnet.md) and [run your own](run-your-own.md).

## Which guard

| | Strict guard | 24/5 guard |
| --- | --- | --- |
| Address on testnet | `CCDR6JUO2R3GJDEVOVO2Z3JBM5WMCMPBCZGU7YTCR43C2TWPTHPUXK5L` | `CA7B7QY6KFKA44TTPFBWGEJOSARZADS4CDVTRNIFN4BQC5BKTTFRWTSG` |
| Has a price | 09:30 to 16:00 New York, on trading days | Sunday 20:00 to Friday 20:00 New York, holidays excepted |
| Two sources that agree | Both signed by Chainlink's nodes | One signed; at night the other is our copy of Binance's price, which nobody signs |
| For | Real money | Trying it at any hour |

They are the same code with one setting changed. Seven stocks: AAPL, MSFT, NVDA, AMZN, META, TSLA, GOOGL. Bitcoin, Ethereum and XLM have a [third guard](contracts.md#the-guard-over-stellars-own-oracles) over the oracles Stellar already has, at every hour, with no poster of ours.

## A Blend pool, in two steps

Blend needs no change. It asks one oracle, through SEP-40, and fails the call when that oracle has no price.

1. **Deploy a NavFeed for your token.** The code is already on testnet, so there is nothing to build:

   ```sh
   stellar contract deploy --wasm-hash 6f8d365af9ed29c29826b43fc2034d736b9b08fa68dc9e3222b8ec73968aac30 --source <you> --network testnet -- \
     --dollars '["<USDC contract>"]' --guard CCDR6JUO2R3GJDEVOVO2Z3JBM5WMCMPBCZGU7YTCR43C2TWPTHPUXK5L \
     --stocks '[{"token":"<your AAPL token>","ticker":"AAPL","shares":"One","unit":"Token"}]'
   ```

   Use `"unit":"Share"` if your token's own contract reports how many shares stand behind it ([what the two mean](contracts.md#navfeed)). With the wrong one a stock split counts your collateral ten times over while the stock's price is right ([shown on a pool](blend.md#a-token-that-counts-in-shares)).
2. **Deploy the pool through Blend's factory with that NavFeed as its oracle**, then list the token and USDC as reserves. A Blend pool's oracle cannot be changed later, so this choice is final. [`tools/blend.mjs`](../tools/blend.mjs) does the whole of it for our own pools, and [blend.md](blend.md) links every transaction it sent.

Between the two steps, ask whether that oracle is fit for that pool, because afterwards it is too late:

```bash
npm run pool-check -- --oracle <your NavFeed> --token <your AAPL token> --token <USDC contract>
npm run pool-check -- --pool <a Blend pool that exists>
```

It reads and sends nothing, and it works for any oracle Blend could be given, not only ours. It says whether every reserve has a price (Blend fails every loan and liquidation of an account that holds one without), whether somebody could change the oracle later, whether a token that counts in shares is listed as one, how far the stock may fall before bad debt, and what stops while the market is shut. It ends with "Ready to try on testnet" or with what has to be fixed. On [Blend's own testnet pool](https://stellar.expert/explorer/testnet/contract/CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF), for one, it points at `set_price`: that pool's oracle is a test one, with prices set by hand.

A pool made this way is running: [`CARZ…4HUS`](https://stellar.expert/explorer/testnet/contract/CARZ5Q2XUI42HEJ62VBQ6PZDZWIJPUJLAC64SZSZXDK4VP64OMTZ4HUS). [Try the loan](https://mycyi1994-hash.github.io/STELLAR/#build/loan) asks it for one from your browser.

## Your own contract, in one call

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

Call it where a wrong price costs somebody money: borrowing, taking collateral out, liquidating. Do **not** call it where none is needed: paying back and adding collateral, which should work at any hour. [`examples/lender`](../examples/lender/src/lib.rs) is a whole lender built this way, in 178 lines.

To show the state without failing, call `verdict(assets)`: it always answers, with the reason, the prices, the gap between the sources and the market's next opening.

## What it costs

`npm run cost` measures it by simulation, without a key. On 28 December 2026:

| Asked of the | Prices | Instructions | Of a transaction's limit | Entries read | Fee, XLM |
| --- | --- | --- | --- | --- | --- |
| strict guard | 1 | 6,760,713 | 1.7% | 14 | 0.0011 |
| strict guard | 3 | 7,595,280 | 1.9% | 20 | 0.0013 |
| strict guard | 7 | 9,392,295 | 2.3% | 32 | 0.0017 |
| 24/5 guard | 1 | 6,768,463 | 1.7% | 14 | 0.0011 |
| 24/5 guard | 7 | 9,483,087 | 2.4% | 32 | 0.0017 |
| guard over Stellar's oracles | 1 | 22,282,146 | 5.6% | 28 | 0.0028 |
| guard over Stellar's oracles | 3 | 29,013,814 | 7.3% | 28 | 0.0030 |

Ask for several stocks in one call: each further one adds about 0.4 million instructions. The guard itself charges nothing.

A borrower can also bring Chainlink's newest signed report in the same transaction, so that the loan does not wait for our posters. Checking a report costs about 10 million instructions more. The [SDK](../sdk/README.md)'s `withPrices` does it in one line.

## How much to lend

While there is no price nobody can be liquidated, so a loan has to survive the jump at the next opening. With the strict guard that is every night, not only the weekend.

| You lend at most | Bad debt starts after a fall of |
| --- | --- |
| 80% of the collateral | 20% |
| 70% | 30% |
| 60% | 40% |
| 47.5%, as our Blend pools do | 52.5% |

The largest falls of the seven from one close to the next opening since May 2012: META 24.5%, NVDA 19.3%, TSLA 14.9%, AAPL 13.0%, MSFT 11.9%, AMZN 11.8%, GOOGL 11.7% ([how measured](market.md#how-much-margin-a-closure-needs)). So for one stock:

- **70% is the most that history allows.** It leaves 5.5 points over the worst of those nights, for the liquidator's bonus and for the price to move while he acts.
- **A loan at 80%** would have ended in bad debt on META in October 2022.
- Our own pools take 47.5%, because fourteen years of seven large companies do not bound the next night.

## What stops, and when

| What happens | Borrow, or take collateral out | Liquidate | Pay back, add collateral |
| --- | --- | --- | --- |
| The market is shut (`4` MarketClosed) | No | No | Yes |
| The price is not confirmed as the newest for five minutes, or too few sources have one (`5` StalePrice) | No | No | Yes |
| The sources disagree by over 1%, or one is over 2% away (`9` PriceMismatch) | No | No | Yes |
| The exchange is shut without notice, or nothing has moved since it opened (`24` NotTrading) | No | No | Yes |
| This one stock is halted | No price for it; the others go on | No | Yes |
| USDC is over 2% off a dollar (`19` DollarOffPeg) | No | No | Yes |
| The stock splits, and the feeds do not count it alike yet | No price for it until the ratio is shown | No | Yes |

**The strict guard's nights.** The two incidents we replay with loans open, Tesla's false 3% fall of 20 October and Amazon's real 7% fall of 29 October, were at 20:05 and 16:20 New York: outside regular hours. The 24/5 guard told them apart. The strict guard would have had no price at either time, so neither fall liquidates anybody before 09:30 the next day. It is safe from the false one and late for the real one, and the margin above is what pays for being late.

An auction that Blend has already started goes on through a closure, and its terms keep improving for the bidder. Start none shortly before the close.

**How often that is, in open hours:** replayed over every open minute from 10 August to 22 December 2026, there was a price in 99.73% of the regular ones ([the limits, measured](contracts.md#the-limits-measured)). That assumes the posters never stop; what ours really did is counted by `npm run uptime`.

## Check it before you trust it

```bash
npm ci
npm run moments                            # nine real incidents, judged by the contract; no key
npm run build:deployed && npm run verify   # the code on chain is the code here
```

- `config()` on a guard returns everything it was set to. It has no admin and no upgrade function, so that answer does not change.
- The rules one by one, with the test that proves each: [the guard on one page](guard-map.md).
- Who holds which key, and what each could do: [SECURITY.md](../SECURITY.md#who-can-do-what).
