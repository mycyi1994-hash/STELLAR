# What mainnet takes

Nothing is on mainnet, and nothing goes there before these three:

1. **Chainlink's agreement.** Its [page on these feeds](https://docs.chain.link/data-feeds/tokenized-equity-feeds) says "all developers must reach out to Chainlink Labs prior to integrating these feeds". Not done yet.
2. **An audit.** Two AI reviews are not one.
3. **A second operator** with a watcher key of its own, on another machine and another account than ours.

## What would go first

Regular New York hours only, for one lender, with `witness_alone: false`: Chainlink's two signed feeds must agree, and Binance's unsigned price can hold one back but never let one through. No sMAG7.

| | Contracts |
| --- | --- |
| Needed | MarketClock, two SignedFeeds, Witness, PriceGuard, NavFeed |
| Also useful | Bundle |
| Not deployed | The vault, the replay, the stages |

## What it costs

Estimated on 22 December 2026 without spending money: the uploads simulated on mainnet, the daily cost from what our testnet posters pay.

| | XLM |
| --- | --- |
| Clock, feeds, witness and guard, once | about 82 |
| NavFeed and Bundle, once | about 24 |
| Confirming prices, per trading day | 4 to 5 |

At $0.11 per XLM that is about $12 to deploy and $11 a month to run in regular hours.

## In this order

1. Deploy from the audited commit; `npm run verify` against it.
2. Run the posters for two weeks with nobody depending on them. Publish every minute without a price.
3. One pool with a small cap, a margin that survives a closure ([measured](market.md#how-much-margin-a-closure-needs)), and a contact who is awake at 09:30 New York.
4. Raise the cap only on that record.
