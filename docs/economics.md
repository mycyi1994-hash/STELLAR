# The pool's economics, measured

Who pays whom in the sMAG7 vault, what a liquidity provider (LP) is exposed to, and how large each exposure is in basis points (1 bp = 0.01%). Every number comes from recorded prices, 30 Nov to 12 Dec 2026: every Chainlink round of the seven Coinbase NAV feeds (the prices the vault fills at) against Binance's tokenized-stock market, minute by minute, at the level the vault trades, the equal-weight index. `npm run economics` rebuilds them into [`tools/data/economics.json`](../tools/data/economics.json).

## Who is on each side

- **A holder** pays dollars and receives sMAG7, a claim on the index value. They pay 0.30% to buy and 0.30% to sell, and nothing for the time in between.
- **An LP** funds the dollar pool and owes holders the index. An LP's result is the fees, less the index's rise times what holders are owed (plus the same when it falls).
- **Holders are paid first.** A buy is refunded if holders' claims would pass 80% of LP equity, so at the moment of any buy the pool holds at least $2.25 for every $1 it owes. LP dollars are the first to be lost.

## What each rule is for

| What could go wrong | Rule | Why this rule |
| --- | --- | --- |
| Trading on a price everyone can see is old | An order fills only at a price confirmed at least 20 s after it was placed | The same idea as the forward pricing of mutual funds: you commit before the price you get |
| A run when the pool is short | Sellers are paid pro rata | Selling first gains nothing, so nobody has a reason to rush |
| LPs leaving holders unbacked | A withdrawal that would pass the 80% cap fails | LP money is the cushion; it cannot leave while it is needed |
| One wrong or thin price source | Three votes: the middle price. Two votes: both within 1%, and the first one's price | Below |
| An LP moving in and out at the others' expense | An LP move pays the trade fee on the exposure it shifts | Below; added by this review |
| A lender valuing sMAG7 above what it can be sold for | NavFeed reports what the vault pays for one sMAG7 | Below; added by this review |

## 1. The fill price against a second market

The Coinbase NAV feeds update when the price has moved enough, not on a clock. Over the window the newest round was typically 25 minutes old for NVDA and 206 minutes for AAPL. So the index the vault fills at can sit a little away from a market that trades every minute.

| Index gap, Coinbase NAV vs Binance | Regular hours | Other feed hours |
| --- | --- | --- |
| Median | 10.2 bp | 10.2 bp |
| 99% of minutes within | 32.2 bp | 32.7 bp |
| Minutes above the 30 bp fee | 1.77% | 2.03% |
| Minutes above both fees (60 bp) | 0.00% | 0.03% |
| What a trader keeps, per dollar, in a minute above the fee | 3.4 bp | 4.7 bp |

The fee covers the gap in 98 minutes of 100. A trader who waits for the other two keeps about 4 bp one way and cannot make a round trip pay.

**Why the vault does not fill at Binance's price, or at the worse of the two.** That would close the last 2%. But Binance's tokenized MSFT and AMZN trade about $0.2M a day, and one small trade sets the last price. A market that cheap to move may veto a fill. If it set the price whenever it agreed, anyone could move what the next buyer pays by up to the guard's 1% for little money. So Binance's price is used only when it lies between the other two, or when Coinbase is out and Arbitrum agrees with it.

## 2. LPs stepping out and back in: the gap this review found

LP deposits and withdrawals are instant and priced at the current NAV. Until 18 Dec 2026 they were also free. Two ways to use that:

- **Around a known price change.** When the second market shows the index above the vault's NAV, the NAV is about to be marked up and LP shares are about to lose value. An LP could leave before and return after, and the LPs who stayed carried its share of the loss.
- **Around a known fill.** Orders wait in public for 20 s. An LP could deposit just before a fill and withdraw just after, taking most of the 0.30% from the LPs who carry the risk the rest of the time.

Replayed on the window, with holders' claims at the 80% cap, the NAV moving to the Binance index, and the best trigger chosen in hindsight:

| | Round trips | Taken from the other LPs, 12 days |
| --- | --- | --- |
| LP moves free (vault 1.0.0) | 169 | 31.8% of the mover's stake |
| Fee on the exposure moved (vault 1.1.0, live) | 7 | 1.9% |

**The fix.** A deposit takes over a share of what holders are owed, and a withdrawal hands one back. The LP pays 0.30% of that share to the other LPs: the fee a trader pays to move the same exposure. A pool that owes holders nothing charges nothing, so funding an empty pool is still free. What remains (the 1.9%) is the same remainder as in section 1: minutes when the gap is larger than two fees.

Three contract tests hold this: `an_lp_move_pays_the_trade_fee_on_the_exposure_it_shifts`, `an_lp_cannot_step_in_for_one_fill_and_out_again_for_the_fee` and `an_lp_cannot_sidestep_a_known_price_change_for_free` ([`contracts/index/src/test.rs`](../contracts/index/src/test.rs)).

## 3. The free look of a cancellable order

If an order could be cancelled during its 20 s wait, its owner would hold a free option on the index. The index moved 6.2 bp in a typical regular-hours minute, which makes that option worth about 1.4 bp for 20 s and 2.3 bp for 50 s. Until 21 Dec 2026 the vault allowed it. Now `cancel` is refused while the guard passes. What is left: an order the guard is holding, or one that could have filled for 15 minutes and nobody settled, can be cancelled, and that wait is worth more (about 19 bp for an hour), still under the 30 bp fee.

## 4. What a lender should value sMAG7 at

If the index ever rose more than the pool can pay, sellers would be paid pro rata, below NAV. NavFeed 1.0.0 still reported NAV. NavFeed 1.1.0 reports what the vault pays for one sMAG7 now (`quote_sell`): NAV less the 0.30% fee, or the pro-rata amount when the pool is short. The Blend pool lends against that.

## What this does not solve

- **Fees are paid per trade; the risk is carried per day.** Over the window the index fell 5.21%, so LPs at the cap gained 4.17% of their equity; a rise of that size would have cost the same. To earn 5.21% of the claims in fees, holders would have to buy and sell everything they hold 8.7 times. If the index rises 10% a year, a holder who keeps sMAG7 longer than about 22 days costs an unhedged LP more than the 0.60% they pay (44 days at 5% a year, 11 days at 20%). An LP share is a short position in the index that collects fees. It suits someone who holds the stocks elsewhere, not someone looking for yield. Two things would change that, and neither is built for the live vault: LPs hedging with tokenized shares (Studio runs this with mock tokens, [LP hedge](hedge.md)), and the pool's idle dollars earning a Treasury yield.
- **The last 2%.** In about 2 minutes of 100 the gap is larger than the fee (section 1).
- **Order slots are free.** The vault holds 50 open orders, first come, first served. Every order is worth at least $1, so filling the queue locks at least $50 in 50 funded accounts, and all of it comes back. While the market is closed nothing clears it; any `settle` does once prices are live. A real deployment should price a slot, for example by order size.
- **The $1,000 order limit is not an economic protection.** It bounds the cost of one mistake in a small pool. A trader with several accounts is not bound by it; the fee, the guard and the cap are what protect the pool.
- **Studio's weighted vaults do not have the LP-move fee.** It is in the sMAG7 vault only; LP moves in a Studio vault are still free.
- **One price operator.** The model above trusts the prices on chain. Who posts them, and what is pinned, is in the README under [What you trust, and what is not done](../README.md#what-you-trust-and-what-is-not-done).
