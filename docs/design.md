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
    · two sources that vote now agree within 3%: Coinbase+Binance first, then Coinbase+Arbitrum,
      then Binance+Arbitrum; the price is the first of the pair (Coinbase unless it is out)
    · a source votes if its relay confirmed it in the last 5 minutes and it is current: Binance
      traded in the last hour; Arbitrum only in regular hours, round under 2 days old
    · its relay still has the relayer and move limit the guard pinned
  and USDC is within 2% of $1 on Reflector, quoted in the last hour
                                     ▼
  Vault.settle (anyone may call) fills an order with the guard's prices, if the index price was
  confirmed at least 20 s after the order was placed; otherwise the order waits (`held` says why)
                                     ▼
                        sMAG7 (buy) or USDC (sell)
```

**Who votes when.** In regular hours (09:30–16:00 New York) all three sources vote and any two that agree price a stock, so one source that is down or wrong cannot stop or move a price alone. Outside regular hours the Arbitrum feed is closed, so **only Coinbase and Binance vote, and both must be live and agree within 3%**: one of them down, or one Binance trade more than 3% from Coinbase, holds every order and the NavFeed price until they agree again. Every stock must pass: one disputed stock holds the whole index.

**Why orders, not instant trades.** A relayed price is always a little old. If buys filled at the stored price, anyone watching Base could buy just before a rise reaches Stellar. Here an order fills only at a price confirmed 20 seconds or more after it was placed, and the relayer re-reads any price more than 15 seconds old before posting it. An order can be cancelled until its price has arrived, not after.

**Why market hours.** Tokenized-stock feeds freeze from Friday's close to Sunday evening, then reprice. An order placed on Saturday waits, and fills only at a price set after the reopening, never at Friday's.

**Why two of three.** The Arbitrum feed moves only in regular hours; overnight it holds the last close while the Coinbase NAV keeps trading, so against it alone a 3% rule stopped 10.5% of off-hours minutes, and any wider band would let a real 20% pre-market move through only by accident. Binance's tokenized stocks trade around the clock. `npm run backup-history` replays 30 Nov to 12 Dec 2026 minute by minute ([`tools/data/backup-history.json`](../tools/data/backup-history.json)): Coinbase and Binance were within 0.66% in 99% of regular-hours minutes and 0.64% outside them, and the oldest last Binance trade across the seven stocks was 40 minutes. Under the rule above, with Binance counted for an hour after its last trade, 0% of regular-hours minutes and 0.01% (one minute) of the rest would have stopped. A real 20% move passes when two markets show it.

**Why Coinbase prices first.** Binance's tokenized MSFT and AMZN trade about $0.2M a day, so one small trade sets the last price. A market that cheap to move may veto a fill; if it set the price whenever it agreed, anyone could move what the next buyer pays by up to 3% for a few dollars. So the pair Coinbase+Binance prices with Coinbase, and Binance's price is used only when Coinbase is out or, in regular hours, outvoted by Binance and Arbitrum ([economics.md](economics.md#1-the-fill-price-against-a-second-market)).

**The pool.** The vault holds no shares. Liquidity providers fund a dollar pool and take the other side of every trade: they gain when the index falls, pay when it rises, and keep the 0.30% fees. A buy is refunded if holders' claims would pass 80% of LP equity. If the pool is ever short, buys stop and sellers get a pro-rata share. The admin can pause new buys and LP deposits; sells, cancels and withdrawals cannot be paused.

**Why an LP move has a fee.** An LP who deposits takes over a share of what holders are owed, and one who withdraws hands it back, so each pays the 0.30% trade fee on that share to the other LPs; a pool that owes holders nothing charges nothing. Without it an LP could step out just before the NAV is marked up and back in after, at the others' expense: replayed on 12 days of recorded prices that took 31.8% of the mover's stake when LP moves were free, and 1.9% with the fee ([economics.md](economics.md)).

**NavFeed.** What the vault pays for one sMAG7 now (NAV less the 0.30% fee, or the pro-rata amount if the pool is short), as a SEP-40 price, and nothing at all while the guard refuses. Blend aborts any borrow or collateral withdrawal that needs a price it cannot get, so nobody borrows against a frozen weekend price or a disputed one; liquidations wait too ([market.md](market.md#withhold-the-price-or-price-it-247)).
