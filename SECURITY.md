# Security

Orbit7 runs on Stellar **testnet** only. Nothing here is audited, and testnet USDC has no value. Please report problems by opening an issue.

## Who can do what

| Role | Can | Cannot |
| --- | --- | --- |
| Admin (`deployments/testnet.json` → `admin`) | Start the index once; pause and resume new buys and LP deposits; rotate a relay's relayer key or change its per-post move limit, which stops every price, because PriceGuard pins both (`#20 RelayChanged`) | Move anyone's dollars or sMAG7; pause sells, cancels or LP withdrawals; set a price; hand the relays to a new price source while the guard keeps using them |
| Relayer (`relayer`) | Post prices to the three relays | Back-date a price, post one dated in the future, or move a price more than the limit (30%) in one post |
| PriceGuard | Nothing: no admin, no upgrade; its limits, the pinned relayer and its dollar oracle (Reflector) are fixed at deployment (`deployments/testnet.json` → `guard`) | |
| NavFeed | Nothing: no admin, no upgrade; it reads the vault and PriceGuard | Give a price while PriceGuard refuses one |
| Blend pool admin (`deployments/blend-testnet.json` → `admin`) | Freeze the pool; change its reserves after Blend's one-week timelock | Move anyone's collateral; set a price |
| Studio factory (`deployments/factory-testnet.json`) | Nothing: no admin, no upgrade; it deploys one weighted vault per creator and ticker from the code hash fixed at deployment | Pick another guard, dollar or vault code for a launch |
| Weighted vault creator | Pause and resume new buys and LP deposits in their own vault | Change its guard, dollar, code, cap or fill delay; pause sells, cancels or withdrawals |
| Quorum signers (three per relay) | Vote for a complete snapshot; two identical fresh votes confirm it, and a move over 30% needs all three | Confirm alone; replace a signer (a new deployment is needed); confirm with a vote older than 45 seconds |
| Basket receipts (`contracts/backing`) | Nothing: no admin, no oracle; a holder issues or redeems whole lots in kind | Withdraw the reserve other than by redeeming receipts |
| Hedge venue owner (`deployments/hedge-testnet.json`) | Halt or resume the test venue; execute a quoted hedge within its per-order and daily limits | Replay a quote, use one older than 90 seconds, or touch the vault's pool (the hedge is held outside it) |
| Anyone | Place and cancel their own order; call `settle`; call `rebalance` once per 30 days; read the guard | Cancel someone else's order; fill an order early |

## Threats and what stops them

**Trading on a price before Stellar sees it.** A price on Stellar lags Base by the relayer's read-to-land time. An order fills only at an index price confirmed at least `fill_delay` (20 s) after the order was placed, and the relayer re-reads any price more than 15 s old before posting. *Residual:* if a post takes longer than about 5 s to land after its read, a watcher gains a few seconds of foresight. Test: `a_buy_fills_only_at_a_price_confirmed_after_the_fill_delay`.

**Cancelling once the fill price is known.** `cancel` fails with `OrderReady` once the order's price has arrived and the guard allows a fill. *Residual:* if the guard blocks fills after the price arrives (the sources split, or a price goes stale), cancelling is allowed again, so the owner can see a price before deciding. This needs the guard to trip at that moment. Test: `an_order_can_be_cancelled_until_its_price_arrives`.

**Feed lag inside its deviation threshold.** Chainlink feeds update on a deviation threshold or a heartbeat, so the stored price can trail the market by up to that threshold while still being the newest round. Someone watching the underlying stock can trade inside that band. The 0.30% fee covers part of it; LPs carry the rest.

**A wrong price from one source.** Three relays carry each stock: Coinbase's Chainlink NAV on Base, Binance's bStocks market, and Chainlink's US stock price on Arbitrum. A source votes when its relay confirmed it within 5 minutes and it is current (Binance traded within the hour; Arbitrum only in regular NYSE hours, round under 2 days old). A stock is priced only when two voting sources are within `max_gap_bps` (3%), so one wrong source can neither move a price nor stop it while the other two agree. *Residual:* outside regular hours only Coinbase and Binance vote, so both must be live, and if either is down orders wait; a 3% error on one source can pass if it stays inside the band. Binance quotes in USDT, not dollars. *Not fixed:* outside regular hours one Binance trade more than 3% from Coinbase, on any of the seven stocks, holds every fill and NavFeed's price (so every Blend borrow, withdrawal and liquidation) until the two agree again. Binance's MSFT and AMZN markets trade about $0.2M a day, so that is cheap, and an underwater borrower could do it to delay a liquidation. Tests: the guard's `a_wrong_primary_is_outvoted_and_the_backup_prices`, `refuses_when_no_two_sources_agree`, `outside_regular_hours_primary_and_backup_must_both_agree`, `the_primary_down_in_regular_hours_backup_and_check_price`, `refuses_a_backup_round_older_than_its_limit`, `a_relay_without_a_quote_is_a_missing_vote`, and the vault's `the_price_guard_stops_fills_when_the_feeds_disagree_or_go_quiet`. On-chain: `npm run scenarios`.

**A price frozen over a weekend or holiday.** MarketClock says when the market is open, and every index price must be dated after the current session stretch began. Orders wait and fill at the first new price. After 2035 the clock reports out of range, which counts as closed. Tests: `refuses_while_the_market_is_closed_and_prices_from_before_the_reopening`, `weekend_orders_wait_for_a_price_from_after_the_reopening`, the clock and session tests.

**A compromised relayer key.** It posts to all three relays, so it could move two prices together, up to 30% per post, and trade against the pool. `npm run verify` compares every stored price with its Chainlink round or Binance candle, so this is detectable. The admin can pause buys at once. A rotated relay loses its vote and two rotated stop every price, because the guard pins the relayer; replacing it takes a new guard and vault. Removing this trust needs signed price reports verified on-chain.

**USDC loses its peg.** Prices are in dollars and buyers pay in USDC. PriceGuard reads USDC/USD from Reflector's SEP-40 oracle and refuses every price when it is more than 2% from $1 (`#19 DollarOffPeg`) or older than an hour (`#5`). If Reflector's testnet oracle stops, orders wait. Tests: `refuses_when_usdc_leaves_its_peg`, `refuses_without_a_recent_dollar_price`.

**A real move larger than the per-post limit.** A relay refuses a round that moves more than 30%, and then the vault stops filling (stale prices). Raising the limit with `set_max_move_bps` would stop every price too (the guard pins the limit), so a real move above 30% in one post needs a new guard. Test: `rejects_bad_posts`.

**LPs acting on a move before it lands.** LP deposits and withdrawals are immediate at the stored prices, not orders. An LP who sees the index above the vault's NAV on a second market could withdraw before the NAV is marked up and return after, leaving the loss to the other LPs, or deposit just before a public fill and withdraw after it for the fee. An LP move therefore pays the 0.30% trade fee on the share of holders' claims it takes over or hands back, to the other LPs. Replayed on 12 days of recorded prices with claims at the cap (`npm run economics`, [method](docs/economics.md)), stepping out and in took 31.8% of the mover's stake when LP moves were free and 1.9% with the fee. *Residual:* the minutes when the gap is larger than two fees. Tests: `an_lp_move_pays_the_trade_fee_on_the_exposure_it_shifts`, `an_lp_cannot_step_in_for_one_fill_and_out_again_for_the_fee`, `an_lp_cannot_sidestep_a_known_price_change_for_free`.

**The pool running short.** A buy that would push holders' claims past 80% of LP equity is refunded at settlement, and LP withdrawals that would pass it fail. If the index still rises past what the pool holds, buys are refunded and every seller gets a pro-rata share instead of NAV. Tests: `a_buy_past_the_exposure_cap_is_refunded`, `a_short_pool_refunds_buys_and_pays_sellers_pro_rata`, `lp_withdrawal_respects_the_cap`.

**Money leaking in the accounting.** `random_sequences_never_lose_track_of_money` runs 300 random steps (orders, cancels, settles, price moves, LP moves) and checks after each that dollars are conserved, escrowed dollars equal open buys, escrowed sMAG7 equals open sells, and the supply and order counts match.

**Lending against a closed market or a bad price.** The Blend pool prices sMAG7 through NavFeed, which returns what the vault pays for one sMAG7 (NAV less the 0.30% fee, or the pro-rata amount if the pool is short) only while PriceGuard accepts every stock's price and nothing otherwise. Blend aborts any borrow or collateral withdrawal that needs a price it cannot get, so nobody borrows against a frozen weekend price or a price the two sources dispute. *Residual:* liquidations also need a price, so they wait for the market too; a Monday gap lands on a loan that was at most 47.5% of its collateral (collateral factor 50%, USDC liability factor 95%). Tests: navfeed's own, and the vault's `navfeed_gives_lenders_the_guarded_nav_and_nothing_while_the_guard_refuses`.

**What Scout found.** CoinFabrik's Scout first reported 124 critical, 97 medium and 28 enhancement findings across all crates, almost all integer arithmetic and `unwrap` on constructor-written storage. Every contract was changed and redeployed: checked arithmetic that fails with `Overflow` (error 90), named errors instead of `unwrap`, and events Scout can see, including the three real gaps (a relay's `set_max_move_bps`, a quorum vote that does not confirm, a hedge halt). It now reports 0 critical, 0 enhancement and 45 medium, all bounded storage and input patterns; [`audits/SCOUT.md`](audits/SCOUT.md) explains each.

**What fuzzing found.** `fuzz/` runs `cargo-fuzz` on every push. The vault target (any sequence of orders, cancels, transfers, settles, price moves, source splits, waits across closures, LP moves) has found no broken invariant and no call that aborts instead of failing with a contract error. Two edge cases came out of the others, both failing closed:
- A price gap above about 1.7e26 dollars made `gap_bps` panic on overflow. It now saturates to `u32::MAX`, which every limit refuses, and the guard fails such a price with `Overflow`. Test: `a_gap_too_large_to_compute_panics_and_refuses`.
- The calendar is slow for times millions of years out (it counts years up from a drifting estimate), so MarketClock's read `status_at` runs out of budget there. `status` uses the ledger's time.

**Filling the order queue.** At most 50 orders wait at once (`QueueFull`), one per account, and `settle` fills at most 10 per call. Someone with many funded accounts could hold the queue full until their orders fill or they cancel. Each order escrows real (test) funds.

## Studio contracts

Studio's contracts run only on testnet and are separate from the sMAG7 vault, its guard and the Blend pool. A review of them found two problems and one maintenance gap; all three were fixed before the current testnet deployment, and the recorded runs were repeated on the fixed code:

- **LP shares in weighted vaults were priced against equity net of the fee reserve.** A late LP bought shares below what the reserve made them worth, and a leaver forfeited their part of it to the LPs who stayed. Deposits and withdrawals now both use gross equity (assets less claims). A leaver takes their pro-rata part of the reserve; the cap check still leaves the remaining reserve out. `a_late_lp_pays_full_price_and_a_leaver_takes_only_their_part_of_the_reserve` pins it.
- **A real price gap over 30% stopped a quorum relay for good.** Every honest post reverted and nothing could recover the feed, so vaults on it froze. Such a snapshot is now recorded and confirms only when all three signers agree; two signers alone still cannot move a price more than 30%.
- **A held order could expire.** Orders live in persistent storage with a TTL; while the guard refused prices, nothing extended it. Every `settle` call, filled or held, now extends the queued orders.

Scout's findings for the Studio crates are in [`audits/SCOUT.md`](audits/SCOUT.md).

## In the browser

- **Passkey accounts** are Smart Account Kit wallets (OpenZeppelin `stellar-accounts` v0.8.0 build with the WebAuthn verifier). The kit is unaudited.
- **The fee account** is a random testnet key in `localStorage`, funded by Friendbot. It pays fees, buys testnet USDC on the DEX and sends it to the user, and is not a signer on the passkey wallet, so a page script that reads it can spend its test XLM and USDC but not move the user's money.
- **Wallet accounts** connect through Stellar Wallets Kit (Creit Tech, MIT). The wallet signs every transaction; the app never sees its key. Connecting adds a trustline for Circle's testnet USDC, and borrowing adds one for Blend's testnet USDC, each with the wallet's approval.
- **Test-key accounts** keep the account key itself in `localStorage`. Anything that can run script on the page can take it. They exist for devices without passkeys, on testnet only.
