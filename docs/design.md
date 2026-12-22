# How an order fills, and why each rule is there

Moved here from the README on 20 Dec 2026. The contract-by-contract reference is [contracts.md](contracts.md); the measured economics are [economics.md](economics.md).

```
Chainlink NAV, Base          Binance bStocks spot           Chainlink US price, Arbitrum
(Coinbase AAPL … GOOGL)      (AAPLB/USDT … GOOGLB/USDT)     (AAPL / USD … GOOGL / USD)
   24/5                         24/7, traded 1m closes         regular NYSE hours only
          └──────── relayer: reads all three every 30 s, posts each round with its id and time ───┘
                                     ▼
  Coinbase relay + Binance relay + Arbitrum relay   (a source time only moves forward; ≤ 30% a post)
                                     ▼
  PriceGuard passes a stock's price only if       (any app can call it; MarketClock inside)
    · the market is open, and the price is from after the last reopening
    · three sources vote: the middle price, if another source is within 1% of it
      two sources vote: they must agree within 1%, and the first one prices (Coinbase, then Binance)
    · a source votes if its relay confirmed it in the last 5 minutes and it is current: Binance
      traded in the last hour; Coinbase's round under 26 hours old; Arbitrum only in regular
      hours, round under 26 hours old and from today's session
    · its relay still has the relayer and move limit the guard pinned
  and USDC is within 2% of $1 on Reflector, quoted in the last hour
                                     ▼
  Vault.settle (anyone may call) fills an order with the guard's prices, if the index price was
  confirmed at least 20 s after the order was placed; otherwise the order waits (`held` says why)
                                     ▼
                        sMAG7 (buy) or USDC (sell)
```

**Who votes when.** In regular hours (09:30–16:00 New York) all three sources vote and the middle one prices a stock, so one source that is down or wrong cannot stop the price, or push it outside the other two. Outside regular hours the Arbitrum feed is closed, so **only Coinbase and Binance vote, and both must be live and agree within 1%**: one of them down, or Binance's median more than 1% from Coinbase, holds every order and the NavFeed price until they agree again. Every stock must pass: one disputed stock holds the whole index.

**Why orders, not instant trades.** A relayed price is always a little old. If buys filled at the stored price, anyone watching Base could buy just before a rise reaches Stellar. Here an order fills only at a price confirmed 20 seconds or more after it was placed, and the relayer re-reads any price more than 15 seconds old before posting it. While the guard passes, an order is seconds from filling and cannot be cancelled: its owner could otherwise watch the market during the wait and take back only the losing orders. It can be cancelled whenever the guard holds prices, and once it has waited 15 minutes.

**Why market hours.** Tokenized-stock feeds freeze from Friday's close to Sunday evening, then reprice. An order placed on Saturday waits, and fills only at a price set after the reopening, never at Friday's.

**Why two of three.** The Arbitrum feed moves only in regular hours; overnight it holds the last close while the Coinbase NAV keeps trading, so against it alone a 3% rule stopped 10.5% of off-hours minutes, and any wider band would let a real 20% pre-market move through only by accident. Binance's tokenized stocks trade around the clock. `npm run backup-history` replays 30 Nov to 12 Dec 2026 minute by minute ([`tools/data/backup-history.json`](../tools/data/backup-history.json)): Coinbase and Binance were within 0.66% in 99% of regular-hours minutes and 0.64% outside them, and the oldest last Binance trade across the seven stocks was 40 minutes. A real 20% move passes when two markets show it.

**Why 1%.** The band is also how far one wrong source can move a price when only two vote, so it should be as narrow as the sources allow. Replayed minute by minute over 10 Aug to 18 Dec 2026, the rule above would have held this share of the time:

| Limit | Regular hours | Other feed hours |
| --- | --- | --- |
| 0.75% | 0.067% | 0.434% |
| **1%** | **0.022%** | **0.336%** |
| 1.5% | 0% | 0.243% |
| 3% (until 21 Dec) | 0% | 0.087% |

**Whose price is used.** Binance's tokenized MSFT and AMZN trade about $0.2M a day, so a small trade moves that market. With three votes Binance's price is used only when it lies between the other two. With two votes Coinbase prices and Binance can only refuse, unless Coinbase is out. One source therefore moves a price by less than 1% off-hours, and in regular hours only within the range of the other two ([economics.md](economics.md#1-the-fill-price-against-a-second-market)). Coinbase's feed on Base and the Arbitrum feed are both run by Chainlink: they are two feeds with different inputs, not two independent oracle networks. Binance is the only source outside Chainlink.

**The pool.** The vault holds no shares. Liquidity providers fund a dollar pool and take the other side of every trade: they gain when the index falls, pay when it rises, and keep the 0.30% fees. A buy is refunded if holders' claims would pass 80% of LP equity. If the pool is ever short, buys stop and sellers get a pro-rata share. The admin can pause new buys and LP deposits; sells, cancels and withdrawals cannot be paused.

**Why an LP move has a fee.** An LP who deposits takes over a share of what holders are owed, and one who withdraws hands it back, so each pays the 0.30% trade fee on that share to the other LPs; a pool that owes holders nothing charges nothing. Without it an LP could step out just before the NAV is marked up and back in after, at the others' expense: replayed on 12 days of recorded prices that took 31.8% of the mover's stake when LP moves were free, and 1.9% with the fee ([economics.md](economics.md)).

**NavFeed.** What the vault pays for one sMAG7 now (NAV less the 0.30% fee, or the pro-rata amount if the pool is short), as a SEP-40 price, and nothing at all while the guard refuses. Blend aborts any borrow or collateral withdrawal that needs a price it cannot get, so nobody borrows against a frozen weekend price or a disputed one; liquidations wait too ([market.md](market.md#withhold-the-price-or-price-it-247)).
