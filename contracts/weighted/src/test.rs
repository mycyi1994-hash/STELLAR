extern crate std;
use super::*;
use orbit7_clock::MarketClock;
use orbit7_guard::{DollarRule, GuardConfig, PriceGuard, RelayPins};
use orbit7_oracle::{Post, PriceRelay, PriceRelayClient};
use soroban_sdk::{
    symbol_short,
    testutils::{Address as _, Events, IssuerFlags, Ledger},
    vec, Env, Event,
};

// Tuesday 15 Dec 2026 15:00 UTC = 10:00 New York: open.
const OPEN_TS: u64 = 1_797_346_800;
// Saturday 19 Dec 2026 15:00 UTC: weekend.
const SAT_TS: u64 = 1_797_692_400;
// Sunday 20 Dec 2026 20:00 New York: the feeds reopen.
const REOPEN_TS: u64 = 1_797_814_800;
const D: i128 = 10_000_000; // one dollar / one share, 7 decimals
const P: i128 = PRICE_SCALE;

/// The dollar token: transfers and balances, plus minting by the issuer for the tests.
struct Usd {
    token: token::TokenClient<'static>,
    sac: token::StellarAssetClient<'static>,
}

impl Usd {
    fn mint(&self, to: &Address, amount: &i128) {
        self.sac.mint(to, amount);
    }

    fn balance(&self, id: &Address) -> i128 {
        self.token.balance(id)
    }
}

struct T {
    env: Env,
    usd: Usd,
    relay: PriceRelayClient<'static>,
    check: PriceRelayClient<'static>,
    vault: IndexVaultClient<'static>,
    admin: Address,
    syms: Vec<Symbol>,
    prices: std::vec::Vec<i128>,
    checks: std::vec::Vec<i128>,
    round: u64,
    check_round: u64,
}

fn relay(env: &Env, admin: &Address, name: &str, syms: &Vec<Symbol>) -> Address {
    env.register(
        PriceRelay,
        (
            admin.clone(),
            admin.clone(),
            String::from_str(env, name),
            syms.clone(),
            2_000u32,
        ),
    )
}

fn guard_config(env: &Env, relay: &Address, backup: &Address, check: &Address) -> GuardConfig {
    GuardConfig {
        clock: env.register(MarketClock, ()),
        primary: relay.clone(),
        backup: backup.clone(),
        check: check.clone(),
        max_gap_bps: 300,
        max_age: 300,
        primary_max_age: 93_600,
        backup_max_age: 3_600,
        check_max_age: 2 * 86_400,
        pins: RelayPins::Unpinned,
        dollar: DollarRule::Unchecked,
    }
}

fn base_config(admin: &Address, usd: &Address, guard: &Address, syms: &Vec<Symbol>) -> Config {
    Config {
        admin: admin.clone(),
        usd: usd.clone(),
        guard: guard.clone(),
        components: syms.clone(),
        launch_nav: 100 * P,
        fee_bps: 30,
        fill_delay: 20,
        max_trade: 1_000 * D,
        cap_bps: 8_000,
        rebalance_interval: 30 * 86_400,
    }
}

impl T {
    fn new() -> T {
        T::with(|_| {})
    }

    fn with(tweak: impl FnOnce(&mut GuardConfig)) -> T {
        let env = Env::default();
        env.mock_all_auths();
        env.cost_estimate().budget().reset_unlimited();
        env.ledger().set_timestamp(OPEN_TS);
        let admin = Address::generate(&env);
        let syms = vec![
            &env,
            symbol_short!("AAPL"),
            symbol_short!("MSFT"),
            symbol_short!("NVDA"),
            symbol_short!("AMZN"),
            symbol_short!("META"),
            symbol_short!("TSLA"),
            symbol_short!("GOOGL"),
        ];
        // Dollars are a Stellar Asset Contract, as USDC is on Stellar.
        let usd = env.register_stellar_asset_contract_v2(admin.clone());
        usd.issuer().set_flag(IssuerFlags::RevocableFlag);
        let usd_id = usd.address();
        let relay_id = relay(&env, &admin, "index feeds", &syms);
        let check_id = relay(&env, &admin, "check feeds", &syms);
        // A backup relay that never posts: these tests vote with primary and check only.
        let backup_id = relay(&env, &admin, "backup feeds", &syms);
        let mut g = guard_config(&env, &relay_id, &backup_id, &check_id);
        tweak(&mut g);
        let guard_id = env.register(PriceGuard, (g,));
        let cfg = base_config(&admin, &usd_id, &guard_id, &syms);
        let vault_id = env.register(IndexVault, (cfg,));
        let prices = std::vec![
            358 * P,
            495 * P,
            150 * P,
            254 * P,
            629 * P,
            399 * P,
            276 * P
        ];
        let mut t = T {
            usd: Usd {
                token: token::TokenClient::new(&env, &usd_id),
                sac: token::StellarAssetClient::new(&env, &usd_id),
            },
            relay: PriceRelayClient::new(&env, &relay_id),
            check: PriceRelayClient::new(&env, &check_id),
            vault: IndexVaultClient::new(&env, &vault_id),
            env,
            admin,
            syms,
            checks: prices.clone(),
            prices,
            round: 0,
            check_round: 0,
        };
        t.push();
        t.push_check();
        t.vault.start();
        t
    }

    fn now(&self) -> u64 {
        self.env.ledger().timestamp()
    }

    fn at(&self, ts: u64) {
        self.env.ledger().set_timestamp(ts);
    }

    fn wait(&self, secs: u64) {
        self.at(self.now() + secs);
    }

    fn posts(&self, prices: &[i128], source_time: u64, round: u64) -> Vec<Post> {
        let mut posts = Vec::new(&self.env);
        for (i, s) in self.syms.iter().enumerate() {
            posts.push_back(Post {
                asset: s,
                price: prices[i],
                source_time,
                round: round as u128,
            });
        }
        posts
    }

    /// Post a new round of index prices, set one second ago.
    fn push(&mut self) {
        self.round = self.round.max(self.now() - 1) + 1;
        let posts = self.posts(&self.prices, self.round - 1, self.round);
        self.relay.post(&posts);
    }

    fn push_check(&mut self) {
        self.check_round = self.check_round.max(self.now() - 1) + 1;
        let posts = self.posts(&self.checks, self.check_round - 1, self.check_round);
        self.check.post(&posts);
    }

    /// The backup relay posts the primary's current round.
    fn push_backup(&self) {
        let guard = self.vault.config().guard;
        let backup = orbit7_guard::PriceGuardClient::new(&self.env, &guard)
            .config()
            .backup;
        PriceRelayClient::new(&self.env, &backup).post(&self.posts(
            &self.prices,
            self.round - 1,
            self.round,
        ));
    }

    /// The relayer's heartbeat on both relays: same rounds, confirmed now.
    fn heartbeat(&self) {
        self.relay
            .post(&self.posts(&self.prices, self.round - 1, self.round));
        self.check
            .post(&self.posts(&self.checks, self.check_round - 1, self.check_round));
    }

    /// Thirty seconds pass and the relayer confirms both feeds.
    fn tick(&self) {
        self.wait(30);
        self.heartbeat();
    }

    /// Move every price on both feeds by `pct` percent (at most 20 per step) and post.
    fn move_all(&mut self, pct: i128) {
        for p in self.prices.iter_mut() {
            *p = *p * (100 + pct) / 100;
        }
        self.checks = self.prices.clone();
        self.wait(1);
        self.push();
        self.push_check();
    }

    fn user(&self, usd: i128) -> Address {
        let u = Address::generate(&self.env);
        if usd > 0 {
            self.usd.mint(&u, &usd);
        }
        u
    }

    fn lp(&self, usd: i128) -> Address {
        let u = self.user(usd);
        self.vault.lp_deposit(&u, &usd);
        u
    }

    /// Place a buy and fill it at the next confirmed price; returns the sMAG7 received.
    fn buy(&self, u: &Address, usd: i128) -> i128 {
        let before = self.vault.balance(u);
        self.vault.place_buy(u, &usd);
        self.wait(25);
        self.heartbeat();
        assert_eq!(self.vault.settle(&10), 1);
        self.vault.balance(u) - before
    }

    /// Place a sell and fill it; returns the dollars received.
    fn sell(&self, u: &Address, shares: i128) -> i128 {
        let before = self.usd.balance(u);
        self.vault.place_sell(u, &shares);
        self.wait(25);
        self.heartbeat();
        assert_eq!(self.vault.settle(&10), 1);
        self.usd.balance(u) - before
    }
}

fn err(e: Error) -> Result<soroban_sdk::Error, soroban_sdk::InvokeError> {
    Ok(e.into())
}

#[test]
fn launches_equal_weight_at_100() {
    let t = T::new();
    let n = t.vault.nav_info();
    assert!((n.nav - 100 * P).abs() < 10);
    assert!(n.live && n.tradable);
    assert_eq!((n.state, n.blocked_by, n.max_gap_bps), (0, 0, 0));
    for c in t.vault.components().iter() {
        assert!((c.weight_bps as i128 - 1_428).abs() <= 1);
        assert_eq!(c.gap_bps, 0);
    }
    assert_eq!(t.vault.try_start().unwrap_err(), err(Error::AlreadyStarted));
}

#[test]
fn a_buy_fills_only_at_a_price_confirmed_after_the_fill_delay() {
    let mut t = T::new();
    t.lp(10_000 * D);
    let u = t.user(100 * D);
    t.vault.place_buy(&u, &(100 * D));
    assert_eq!(t.usd.balance(&u), 0);
    assert_eq!(t.vault.pool().pending_usd, 100 * D);
    // The price on the relay is older than the order: nothing fills.
    assert_eq!(t.vault.settle(&10), 0);
    assert!(!t.vault.order_ready(&u));
    // A confirmation that lands within the fill delay may have been read before the order.
    t.wait(10);
    t.heartbeat();
    assert_eq!(t.vault.settle(&10), 0);
    // The index rises 10% on the source, and the relayer posts it after the delay.
    t.wait(15);
    t.move_all(10);
    assert!(t.vault.order_ready(&u));
    assert_eq!(t.vault.settle(&10), 1);
    let shares = t.vault.balance(&u);
    let want = (100 * D - 100 * D * 30 / 10_000) * P / t.vault.nav_info().nav;
    assert_eq!(shares, want);
    assert!(shares < 91 * D / 100); // about 0.906 at NAV 110
    assert_eq!(t.vault.order(&u), None);
    assert_eq!(t.vault.pool().pending_usd, 0);
    let f = t.vault.recent_fills().get(0).unwrap();
    assert_eq!((f.user, f.buy, f.usd, f.shares), (u, true, 100 * D, shares));
}

#[test]
fn an_order_about_to_fill_cannot_be_cancelled_and_a_waiting_one_can() {
    let t = T::new();
    t.lp(10_000 * D);
    let u = t.user(100 * D);
    t.vault.place_buy(&u, &(100 * D));
    assert_eq!(t.vault.try_cancel(&u).unwrap_err(), err(Error::OrderReady));
    t.wait(25);
    t.heartbeat();
    assert_eq!(t.vault.try_cancel(&u).unwrap_err(), err(Error::OrderReady));
    assert_eq!(t.vault.settle(&10), 1);
    assert_eq!(t.vault.try_cancel(&u).unwrap_err(), err(Error::NoOrder));
    // Prices go quiet: the order goes back.
    let w = t.user(100 * D);
    t.vault.place_buy(&w, &(100 * D));
    t.wait(301);
    t.vault.cancel(&w);
    assert_eq!(t.usd.balance(&w), 100 * D);
    // Live for the whole wait and nobody settled: past the limit it can be taken back.
    t.heartbeat();
    t.vault.place_buy(&w, &(100 * D));
    t.wait(20 + CANCEL_ANY_TIME_AFTER - 1);
    t.heartbeat();
    assert_eq!(t.vault.try_cancel(&w).unwrap_err(), err(Error::OrderReady));
    t.wait(1);
    t.heartbeat();
    t.vault.cancel(&w);
    assert_eq!((t.vault.queue().len(), t.vault.pool().pending_usd), (0, 0));
}

#[test]
fn a_seller_who_cannot_be_paid_does_not_block_the_others() {
    let t = T::new();
    t.lp(100_000 * D);
    let (buyer, holder) = (t.user(200 * D), t.user(500 * D));
    let got = t.buy(&buyer, 10 * D);
    let shares = t.buy(&holder, 500 * D);
    // A classic account that never opened a trustline to the dollar.
    let g = Address::from_str(
        &t.env,
        "GADQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQOZPI",
    );
    t.vault.transfer(&buyer, &g, &got);
    t.vault.place_sell(&g, &got);
    t.vault.place_sell(&holder, &shares);
    t.wait(25);
    t.heartbeat();
    assert_eq!(t.vault.settle(&10), 2);
    // Sold, and its dollars wait for it.
    let owed = t.vault.order(&g).unwrap();
    assert_eq!((t.vault.balance(&g), owed.buy), (0, true));
    assert_eq!(t.vault.pool().pending_usd, owed.amount);
    assert!(t.usd.balance(&holder) > 496 * D);
}

#[test]
fn a_refund_that_cannot_be_paid_waits_for_its_owner() {
    let t = T::new();
    t.lp(10_000 * D);
    let u = t.user(100 * D);
    t.vault.place_buy(&u, &(100 * D));
    t.usd.sac.set_authorized(&u, &false);
    t.vault.set_paused(&true);
    t.wait(25);
    t.heartbeat();
    assert_eq!(t.vault.settle(&10), 1);
    assert_eq!(t.vault.queue().len(), 0);
    let pool = t.vault.pool();
    assert_eq!((pool.pending_usd, pool.assets), (100 * D, 10_000 * D));
    assert!(t.vault.try_cancel(&u).is_err());
    t.usd.sac.set_authorized(&u, &true);
    t.vault.cancel(&u);
    assert_eq!(t.usd.balance(&u), 100 * D);
    assert_eq!(t.vault.pool().pending_usd, 0);
}

#[test]
fn dust_orders_and_a_dust_first_deposit_are_refused() {
    let t = T::new();
    let u = t.user(100 * D);
    let small = MIN_ORDER - 1;
    assert_eq!(
        t.vault.try_lp_deposit(&u, &small).unwrap_err(),
        err(Error::TooSmall)
    );
    assert_eq!(t.vault.lp_deposit(&u, &MIN_ORDER), MIN_ORDER - LP_LOCKED);
    assert_eq!(t.vault.pool().lp_supply, MIN_ORDER);
    t.lp(1_000 * D);
    assert_eq!(
        t.vault.try_place_buy(&u, &small).unwrap_err(),
        err(Error::TooSmall)
    );
    t.buy(&u, 10 * D);
    assert_eq!(
        t.vault.try_place_sell(&u, &(small / 100)).unwrap_err(),
        err(Error::TooSmall)
    );
}

#[test]
fn one_open_order_per_account_and_a_bounded_queue() {
    let t = T::new();
    t.lp(100_000 * D);
    let u = t.user(200 * D);
    t.vault.place_buy(&u, &(100 * D));
    assert_eq!(
        t.vault.try_place_buy(&u, &(100 * D)).unwrap_err(),
        err(Error::OrderOpen)
    );
    assert_eq!(
        t.vault.try_place_sell(&u, &D).unwrap_err(),
        err(Error::OrderOpen)
    );
    for _ in 1..MAX_OPEN_ORDERS {
        let o = t.user(D);
        t.vault.place_buy(&o, &D);
    }
    let late = t.user(D);
    assert_eq!(
        t.vault.try_place_buy(&late, &D).unwrap_err(),
        err(Error::QueueFull)
    );
    // One settle call closes at most MAX_FILLS_PER_CALL orders, oldest first.
    t.wait(25);
    t.heartbeat();
    assert_eq!(t.vault.settle(&100), MAX_FILLS_PER_CALL);
    assert!(t.vault.balance(&u) > 0);
    assert_eq!(t.vault.queue().len(), MAX_OPEN_ORDERS - MAX_FILLS_PER_CALL);
}

#[test]
fn weekend_orders_wait_for_a_price_from_after_the_reopening() {
    let mut t = T::new();
    t.lp(10_000 * D);
    let u = t.user(100 * D);
    t.at(SAT_TS);
    t.vault.place_buy(&u, &(100 * D));
    let n = t.vault.nav_info();
    assert_eq!((n.state, n.live, n.blocked_by), (1, false, 4));
    assert_eq!(n.next_open, REOPEN_TS);
    t.heartbeat();
    assert_eq!(t.vault.settle(&10), 0);
    let late_lp = t.user(10 * D);
    assert_eq!(
        t.vault.try_lp_deposit(&late_lp, &D).unwrap_err(),
        err(Error::MarketClosed)
    );
    // Reopened, but the relay still holds Friday's prices: refused as stale.
    t.at(REOPEN_TS + 60);
    t.heartbeat();
    assert_eq!(t.vault.nav_info().blocked_by, 5);
    assert_eq!(t.vault.settle(&10), 0);
    // The first new round after the reopening fills the order at that price. Sunday evening is
    // outside regular hours, so the backup market must confirm it.
    t.move_all(-5);
    t.push_backup();
    assert_eq!(t.vault.settle(&10), 1);
    let f = t.vault.recent_fills().get(0).unwrap();
    assert!((f.nav - 95 * P).abs() < 100);
}

#[test]
fn the_price_guard_stops_fills_when_the_feeds_disagree_or_go_quiet() {
    let mut t = T::new();
    t.lp(10_000 * D);
    let u = t.user(100 * D);
    t.vault.place_buy(&u, &(100 * D));
    // The check feed puts NVDA 5% above the index feed.
    t.checks[2] = t.prices[2] * 105 / 100;
    t.wait(25);
    t.push_check();
    t.heartbeat();
    let n = t.vault.nav_info();
    assert_eq!((n.live, n.blocked_by), (false, 9));
    assert!(n.max_gap_bps >= 476);
    assert_eq!(t.vault.settle(&10), 0);
    // The settle that found the order waiting says why, on-chain.
    let held = Held {
        reason: 9,
        waiting: 1,
        max_gap_bps: n.max_gap_bps,
    };
    assert_eq!(
        t.env.events().all().filter_by_contract(&t.vault.address),
        [held.to_xdr(&t.env, &t.vault.address)]
    );
    let late_lp = t.user(10 * D);
    assert_eq!(
        t.vault.try_lp_deposit(&late_lp, &D).unwrap_err(),
        err(Error::PriceMismatch)
    );
    // Within the allowed gap (3%) it fills again.
    t.checks[2] = t.prices[2] * 102 / 100;
    t.wait(1);
    t.push_check();
    assert!(t.vault.nav_info().live);
    assert_eq!(t.vault.settle(&10), 1);
    // The relayer stops confirming the check feed: five minutes later nothing is live.
    t.wait(301);
    t.relay.post(&t.posts(&t.prices, t.round - 1, t.round));
    assert_eq!(t.vault.nav_info().blocked_by, 5);
}

#[test]
fn an_old_check_round_blocks_fills() {
    let mut t = T::with(|c| c.check_max_age = 3_600);
    t.lp(10_000 * D);
    // Two hours later the check feed is still on its old round (only heartbeats).
    t.wait(7_200);
    t.push();
    t.heartbeat();
    assert_eq!(t.vault.nav_info().blocked_by, 5);
    // A new round in the next ledger: a relay changes a price at most once per ledger.
    t.wait(1);
    t.push_check();
    assert_eq!(t.vault.nav_info().blocked_by, 0);
}

#[test]
fn selling_after_a_rise_pays_more_and_a_flat_round_trip_only_costs_fees() {
    let mut t = T::new();
    t.lp(10_000 * D);
    let u = t.user(200 * D);
    let s = t.buy(&u, 100 * D);
    // Flat prices: buying and selling back loses the two fees, never gains.
    let back = t.sell(&u, s);
    assert!(back < 100 * D);
    assert!(back > 99 * D);
    let s = t.buy(&u, 100 * D);
    t.move_all(10);
    let nav = t.vault.nav_info().nav;
    let out = t.sell(&u, s);
    let gross = s * nav / P;
    assert_eq!(out, gross - gross * 30 / 10_000);
    assert!(out > 109 * D);
}

#[test]
fn a_buy_past_the_exposure_cap_is_refunded() {
    let t = T::new();
    t.lp(1_000 * D);
    let u = t.user(1_000 * D);
    t.vault.place_buy(&u, &(1_000 * D));
    t.wait(25);
    t.heartbeat();
    assert_eq!(t.vault.settle(&10), 1);
    assert_eq!(t.vault.balance(&u), 0);
    assert_eq!(t.usd.balance(&u), 1_000 * D);
    assert_eq!(t.vault.recent_fills().len(), 0);
    assert_eq!(
        t.vault.try_place_buy(&u, &(1_001 * D)).unwrap_err(),
        err(Error::TradeTooLarge)
    );
}

#[test]
fn a_short_pool_refunds_buys_and_pays_sellers_pro_rata() {
    let mut t = T::new();
    let lp = t.lp(1_000 * D);
    let u = t.user(700 * D);
    let s = t.buy(&u, 700 * D);
    for _ in 0..5 {
        t.move_all(20);
    }
    assert!(t.vault.pool().lp_equity < 0);
    assert_eq!(t.vault.lp_value(&lp), 0);
    // New buys are refunded.
    let b = t.user(10 * D);
    t.vault.place_buy(&b, &(10 * D));
    t.wait(25);
    t.heartbeat();
    assert_eq!(t.vault.settle(&10), 1);
    assert_eq!(t.usd.balance(&b), 10 * D);
    // A seller gets their share of the pool, not NAV.
    let half = s / 2;
    let assets = t.vault.pool().assets;
    let supply = t.vault.total_supply();
    let nav = t.vault.nav_info().nav;
    let quoted = t.vault.quote_sell(&half);
    let out = t.sell(&u, half);
    let gross = half * assets / supply;
    assert_eq!(out, gross - gross * 30 / 10_000);
    assert_eq!(out, quoted);
    assert!(out < half * nav / P);
    // A first LP cannot walk into the deficit.
    let late_lp = t.user(10 * D);
    assert_eq!(
        t.vault.try_lp_deposit(&late_lp, &D).unwrap_err(),
        err(Error::Insolvent)
    );
}

#[test]
fn pause_refunds_buys_but_never_traps_sellers() {
    let t = T::new();
    t.lp(10_000 * D);
    let seller = t.user(100 * D);
    let s = t.buy(&seller, 100 * D);
    let u = t.user(100 * D);
    t.vault.place_buy(&u, &(100 * D));
    t.vault.set_paused(&true);
    assert_eq!(t.env.auths()[0].0, t.admin);
    let late = t.user(D);
    assert_eq!(
        t.vault.try_place_buy(&late, &D).unwrap_err(),
        err(Error::Paused)
    );
    t.wait(25);
    t.heartbeat();
    assert_eq!(t.vault.settle(&10), 1);
    assert_eq!(t.usd.balance(&u), 100 * D);
    assert!(t.sell(&seller, s) > 0);
}

#[test]
fn lps_cannot_take_dollars_held_for_open_orders() {
    let t = T::new();
    let lp = t.lp(100 * D);
    let u = t.user(50 * D);
    t.vault.place_buy(&u, &(50 * D));
    assert_eq!(t.vault.pool().assets, 100 * D);
    let all = 100 * D - LP_LOCKED;
    assert_eq!(t.vault.lp_withdraw(&lp, &all), all);
    t.wait(25);
    t.heartbeat();
    // The pool is empty now but for the locked ten cents, so the buy is refunded in full.
    assert_eq!(t.vault.settle(&10), 1);
    assert_eq!(t.usd.balance(&u), 50 * D);
    assert_eq!(t.usd.balance(&t.vault.address), LP_LOCKED);
}

#[test]
fn lp_withdrawal_respects_the_cap() {
    let t = T::new();
    let lp = t.lp(1_000 * D);
    let u = t.user(300 * D);
    t.buy(&u, 300 * D);
    assert_eq!(
        t.vault.try_lp_withdraw(&lp, &(800 * D)).unwrap_err(),
        err(Error::ExposureCap)
    );
    assert!(t.vault.lp_withdraw(&lp, &(100 * D)) > 0);
}

#[test]
fn rebalance_keeps_nav_and_equalizes() {
    let mut t = T::new();
    t.prices[2] = t.prices[2] * 120 / 100;
    t.checks = t.prices.clone();
    t.wait(1);
    t.push();
    t.push_check();
    assert_eq!(
        t.vault.try_rebalance().unwrap_err(),
        err(Error::RebalanceTooSoon)
    );
    // 30 days later is a Thursday; new rounds in that day's stretch.
    t.wait(30 * 86_400);
    t.push();
    t.push_check();
    let before = t.vault.nav_info().nav;
    let after = t.vault.rebalance();
    assert!((before - after).abs() < 100);
    for c in t.vault.components().iter() {
        assert!((c.weight_bps as i128 - 1_428).abs() <= 1);
    }
}

#[test]
fn recent_fills_keep_the_last_ten() {
    let t = T::new();
    t.lp(100_000 * D);
    let users: std::vec::Vec<Address> = (0..12).map(|_| t.user(10 * D)).collect();
    for u in users.iter() {
        t.vault.place_buy(u, &D);
    }
    t.wait(25);
    t.heartbeat();
    assert_eq!(t.vault.settle(&10), 10);
    assert_eq!(t.vault.settle(&10), 2);
    let fills = t.vault.recent_fills();
    assert_eq!(fills.len(), RECENT_FILLS);
    assert_eq!(fills.get(0).unwrap().user, users[11]);
}

/// Random orders, cancels, fills, LP moves and price moves; after every step the books balance.
#[test]
fn random_sequences_never_lose_track_of_money() {
    let mut t = T::new();
    let mut seed: u64 = 0x5eed_0b17;
    let mut rnd = move |n: u64| {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        seed % n
    };
    let lp = t.lp(5_000 * D);
    t.usd.mint(&lp, &(5_000 * D));
    let users: std::vec::Vec<Address> = (0..5).map(|_| t.user(2_000 * D)).collect();
    let minted = 5_000 * D + 5_000 * D + 5 * 2_000 * D;
    for _ in 0..300 {
        let u = &users[rnd(5) as usize];
        match rnd(7) {
            0 => {
                let _ = t.vault.try_place_buy(u, &((rnd(300) as i128 + 1) * D));
            }
            1 => {
                let b = t.vault.balance(u);
                if b > 0 {
                    let _ = t
                        .vault
                        .try_place_sell(u, &(b * (rnd(100) as i128 + 1) / 100));
                }
            }
            2 => {
                let _ = t.vault.try_cancel(u);
            }
            3 => {
                let pct = rnd(7) as i128 - 3;
                t.move_all(pct);
            }
            4 => {
                let _ = t.vault.try_lp_deposit(&lp, &((rnd(500) as i128 + 1) * D));
            }
            5 => {
                let b = t.vault.lp_balance(&lp);
                if b > 0 {
                    let _ = t.vault.try_lp_withdraw(&lp, &(b / 10 + 1));
                }
            }
            _ => {
                t.tick();
                t.vault.settle(&10);
            }
        }
        // Dollars are conserved.
        let mut total = t.usd.balance(&t.vault.address) + t.usd.balance(&lp);
        let mut pending = 0;
        let mut held = 0;
        let mut supply = t.vault.balance(&t.vault.address);
        for x in users.iter() {
            total += t.usd.balance(x);
            supply += t.vault.balance(x);
            if let Some(o) = t.vault.order(x) {
                if o.buy {
                    pending += o.amount;
                } else {
                    held += o.amount;
                }
            }
        }
        assert_eq!(total, minted);
        let pool = t.vault.pool();
        // Dollars held for open buys and sMAG7 held for open sells match the orders exactly.
        assert_eq!(pool.pending_usd, pending);
        assert_eq!(t.vault.balance(&t.vault.address), held);
        assert_eq!(pool.supply, supply);
        let open = users.iter().filter(|x| t.vault.order(x).is_some()).count();
        assert_eq!(pool.open_orders as usize, open);
        // The vault always holds at least the dollars it owes to open orders.
        assert!(t.usd.balance(&t.vault.address) >= pending);
    }
    // The sequence actually exercised fills.
    assert!(t.vault.recent_fills().len() > 3);
}

#[test]
fn navfeed_gives_lenders_the_guarded_nav_and_nothing_while_the_guard_refuses() {
    use orbit7_navfeed::{Asset as FeedAsset, NavFeed, NavFeedClient, Stock};
    let mut t = T::new();
    let feed_id = t.env.register(
        NavFeed,
        (
            Some(t.vault.address.clone()),
            vec![&t.env, t.usd.token.address.clone()],
            t.vault.config().guard,
            Vec::<Stock>::new(&t.env),
        ),
    );
    let feed = NavFeedClient::new(&t.env, &feed_id);
    let smag7 = FeedAsset::Stellar(t.vault.address.clone());
    // A lender's price is what the vault pays for one share: NAV less the sell fee.
    let live = feed.lastprice(&smag7).unwrap();
    let n = t.vault.nav_info();
    assert_eq!(live.price, t.vault.quote_sell(&D) * 10);
    assert!(live.price < n.nav && live.price > n.nav - n.nav * 31 / BPS);
    assert_eq!(live.timestamp, n.oldest_check);
    assert_eq!(
        feed.lastprice(&FeedAsset::Stellar(t.usd.token.address.clone()))
            .unwrap()
            .price,
        P
    );
    // The sources disagree by 5%: a lender gets no price, so it lends nothing against sMAG7.
    t.checks[2] = t.prices[2] * 105 / 100;
    t.wait(1);
    t.push_check();
    assert_eq!(t.vault.nav_info().blocked_by, 9);
    assert_eq!(feed.lastprice(&smag7), None);
    // Weekend: closed, so no price either.
    t.at(SAT_TS);
    assert_eq!(feed.lastprice(&smag7), None);
}

#[test]
fn smag7_is_a_complete_sep41_token() {
    use soroban_sdk::testutils::Ledger as _;
    let t = T::new();
    t.lp(5_000 * D);
    let (a, b, spender) = (t.user(1_000 * D), t.user(0), t.user(0));
    let got = t.buy(&a, 1_000 * D);
    assert_eq!(t.vault.decimals(), 7);
    assert_eq!(t.vault.symbol(), String::from_str(&t.env, "sMAG7"));
    assert!(!t.vault.name().is_empty());
    let token_err = |code: u32| Err(Ok(soroban_sdk::Error::from_contract_error(code)));

    // Allowances: approve, spend part, refuse more than is left, expire.
    let until = t.env.ledger().sequence() + 100;
    t.vault.approve(&a, &spender, &(got / 2), &until);
    assert_eq!(t.vault.allowance(&a, &spender), got / 2);
    t.vault.transfer_from(&spender, &a, &b, &(got / 4));
    assert_eq!(t.vault.balance(&b), got / 4);
    assert_eq!(t.vault.allowance(&a, &spender), got / 2 - got / 4);
    assert_eq!(
        t.vault.try_transfer_from(&spender, &a, &b, &(got / 2)),
        token_err(103)
    );
    t.vault.burn_from(&spender, &a, &1);
    assert_eq!(t.vault.allowance(&a, &spender), got / 2 - got / 4 - 1);
    t.env.ledger().set_sequence_number(until + 1);
    assert_eq!(t.vault.allowance(&a, &spender), 0);
    assert_eq!(
        t.vault.try_approve(&a, &spender, &1, &until),
        token_err(104)
    );
    t.vault.approve(&a, &spender, &0, &0);

    // No negative amounts, no overdrafts.
    assert_eq!(t.vault.try_transfer(&a, &b, &-1), token_err(101));
    assert_eq!(
        t.vault.try_approve(&a, &spender, &-1, &until),
        token_err(101)
    );
    assert_eq!(t.vault.try_transfer(&b, &a, &(got / 4 + 1)), token_err(102));

    // Burning gives up the claim: the supply falls with it and the books still balance.
    let before = t.vault.total_supply();
    t.vault.burn(&b, &(got / 4));
    assert_eq!(t.vault.balance(&b), 0);
    assert_eq!(t.vault.total_supply(), before - got / 4);
    assert_eq!(t.vault.pool().supply, t.vault.total_supply());
    assert_eq!(t.vault.try_burn(&b, &1), token_err(102));
}

#[path = "risk_test.rs"]
mod policy_tests;

#[test]
fn weighted_weights_survive_market_move_and_rebalance() {
    let mut t = T::new();
    let mut cfg = t.vault.config();
    cfg.components = vec![&t.env, symbol_short!("AAPL"), symbol_short!("MSFT")];
    cfg.rebalance_interval = 86_400;
    let idx = IndexVaultClient::new(&t.env, &t.env.register(IndexVault, (cfg,)));
    let ticker = String::from_str(&t.env, "sTECH");
    let weights = vec![&t.env, 7500, 2500];
    assert_eq!(t.vault.target_weights(), None);
    assert_eq!(
        idx.try_start_weighted(&ticker, &vec![&t.env, 7000, 500])
            .unwrap_err(),
        err(Error::InvalidConfig)
    );
    idx.start_weighted(&ticker, &weights);
    assert_eq!(idx.symbol(), ticker);
    assert_eq!(idx.target_weights(), Some(weights.clone()));
    assert_eq!(
        idx.try_start_weighted(&ticker, &weights).unwrap_err(),
        err(Error::AlreadyStarted)
    );
    assert!(idx.risk_info().enabled);
    assert!((idx.nav_info().nav - 100 * P).abs() <= 2);
    assert_eq!(
        idx.try_rebalance().unwrap_err(),
        err(Error::RebalanceTooSoon)
    );
    t.wait(86_400);
    t.prices[0] = t.prices[0] * 110 / 100;
    t.checks.clone_from(&t.prices);
    t.push();
    t.push_check();
    let before = idx.nav_info().nav;
    assert!((before - 1075 * P / 10).abs() <= 2);
    assert!(idx.components().get(0).unwrap().weight_bps > 7500);
    assert!((idx.rebalance() - before).abs() <= 2);
    for (component, target) in idx.components().iter().zip(weights.iter()) {
        assert!(component.weight_bps.abs_diff(target) <= 1);
    }
}

#[test]
fn weighted_launch_needs_live_guard() {
    let t = T::new();
    let mut cfg = t.vault.config();
    cfg.components = vec![&t.env, symbol_short!("NVDA"), symbol_short!("MSFT")];
    let idx = IndexVaultClient::new(&t.env, &t.env.register(IndexVault, (cfg,)));
    t.wait(301);
    let ticker = String::from_str(&t.env, "sAI");
    let weights = vec![&t.env, 5000, 5000];
    assert_eq!(
        idx.try_start_weighted(&ticker, &weights).unwrap_err(),
        err(Error::StalePrice)
    );
    assert_eq!(idx.target_weights(), None);
    t.heartbeat();
    idx.start_weighted(&ticker, &weights);
}

#[test]
fn arithmetic_overflow_reverts_with_its_own_code() {
    let t = T::new();
    let mut cfg = t.vault.config();
    cfg.fill_delay = u64::MAX;
    cfg.rebalance_interval = u64::MAX;
    let v = IndexVaultClient::new(&t.env, &t.env.register(IndexVault, (cfg,)));
    v.start();
    let lp = t.user(10 * D);
    v.lp_deposit(&lp, &(10 * D));
    let u = t.user(D);
    v.place_buy(&u, &D);
    // Times: an order's fill time and the next rebalance pass u64::MAX.
    assert_eq!(v.try_order_ready(&u).unwrap_err(), err(Error::Overflow));
    assert_eq!(v.try_settle(&10).unwrap_err(), err(Error::Overflow));
    assert_eq!(v.try_rebalance().unwrap_err(), err(Error::Overflow));
    // Amounts: far past any balance, they overflow before a token moves.
    assert_eq!(
        v.try_quote_buy(&i128::MAX).unwrap_err(),
        err(Error::Overflow)
    );
    assert_eq!(
        v.try_quote_sell(&i128::MAX).unwrap_err(),
        err(Error::Overflow)
    );
    assert_eq!(
        v.try_place_sell(&lp, &i128::MAX).unwrap_err(),
        err(Error::Overflow)
    );
    assert_eq!(
        v.try_lp_deposit(&lp, &i128::MAX).unwrap_err(),
        err(Error::Overflow)
    );
    assert_eq!(t.usd.balance(&lp), 0);
    assert_eq!(v.pool().lp_supply, 10 * D);
}

#[test]
fn checked_helpers_match_plain_arithmetic_in_range() {
    let env = Env::default();
    assert_eq!(add(&env, 2, 3), 5);
    assert_eq!(sub(&env, 2, 3), -1);
    assert_eq!(mul(&env, -4, 3), -12);
    // Division truncates toward zero, as `/` does.
    assert_eq!(div(&env, -7, 2), -7 / 2);
    assert_eq!(mul_div(&env, 7, 3, 2), 7 * 3 / 2);
    assert_eq!(mul_div(&env, -7, 3, 2), -7 * 3 / 2);
    assert_eq!(add_u64(&env, u64::MAX - 1, 1), u64::MAX);
    assert_eq!(add_u32(&env, u32::MAX - 1, 1), u32::MAX);
    let v = vec![&env, 10i128, 20];
    assert_eq!(at(&env, &v, 1, Error::BadPrice), 20);
}

#[test]
#[should_panic(expected = "Error(Contract, #90)")]
fn add_overflows() {
    add(&Env::default(), i128::MAX, 1);
}

#[test]
#[should_panic(expected = "Error(Contract, #90)")]
fn sub_overflows() {
    sub(&Env::default(), i128::MIN, 1);
}

#[test]
#[should_panic(expected = "Error(Contract, #90)")]
fn mul_overflows() {
    mul(&Env::default(), i128::MAX, 2);
}

#[test]
#[should_panic(expected = "Error(Contract, #90)")]
fn div_by_zero_fails() {
    div(&Env::default(), 1, 0);
}

#[test]
#[should_panic(expected = "Error(Contract, #90)")]
fn div_overflows() {
    div(&Env::default(), i128::MIN, -1);
}

#[test]
#[should_panic(expected = "Error(Contract, #90)")]
fn add_u64_overflows() {
    add_u64(&Env::default(), u64::MAX, 1);
}

#[test]
#[should_panic(expected = "Error(Contract, #90)")]
fn add_u32_overflows() {
    add_u32(&Env::default(), u32::MAX, 1);
}

#[test]
#[should_panic(expected = "Error(Contract, #14)")]
fn a_missing_entry_fails_with_the_given_error() {
    let env = Env::default();
    at(&env, &vec![&env, 1i128], 1, Error::BadPrice);
}

#[test]
fn edge_states_read_cleanly() {
    let t = T::new();
    // Before `start`: no claims, and anything that needs the units refuses.
    let idx = IndexVaultClient::new(&t.env, &t.env.register(IndexVault, (t.vault.config(),)));
    assert_eq!(idx.pool().liability, 0);
    assert_eq!(idx.try_settle(&1).unwrap_err(), err(Error::NotStarted));
    // No LP shares yet, and no order.
    let u = t.user(0);
    assert_eq!(t.vault.lp_value(&u), 0);
    assert!(!t.vault.order_ready(&u));
}

/// Review PoC: an order placed on the weekend had waited its whole time by the reopening, so its
/// owner could look at the first live price and take back only an order that loses. The wait now
/// counts from the reopening.
#[test]
fn a_weekend_order_cannot_be_cancelled_at_the_reopening_price() {
    let mut t = T::new();
    t.lp(10_000 * D);
    let u = t.user(100 * D);
    t.at(SAT_TS);
    t.vault.place_buy(&u, &(100 * D));
    t.at(REOPEN_TS + 60);
    t.move_all(-10);
    t.push_backup();
    assert!(t.vault.nav_info().live && t.vault.order_ready(&u));
    assert_eq!(t.vault.try_cancel(&u).unwrap_err(), err(Error::OrderReady));
    t.wait(CANCEL_ANY_TIME_AFTER - 62);
    t.push();
    t.push_backup();
    assert_eq!(t.vault.try_cancel(&u).unwrap_err(), err(Error::OrderReady));
    t.wait(1);
    t.push();
    t.push_backup();
    t.vault.cancel(&u);
    assert_eq!(t.usd.balance(&u), 100 * D);
}

/// The same within a session: a `settle` that finds the guard refusing starts the wait again.
#[test]
fn the_wait_starts_again_when_prices_come_back() {
    let t = T::new();
    t.lp(10_000 * D);
    let u = t.user(100 * D);
    t.vault.place_buy(&u, &(100 * D));
    t.wait(2 * CANCEL_ANY_TIME_AFTER);
    assert!(!t.vault.nav_info().live);
    assert_eq!(t.vault.settle(&10), 0);
    t.wait(1);
    t.heartbeat();
    assert_eq!(t.vault.try_cancel(&u).unwrap_err(), err(Error::OrderReady));
    t.wait(CANCEL_ANY_TIME_AFTER);
    t.heartbeat();
    t.vault.cancel(&u);
    assert_eq!(t.usd.balance(&u), 100 * D);
}

/// Review PoC: a sell whose payout failed was undone, so a seller could make its own account
/// unpayable once it saw a price it did not like. The sale stands, and its dollars wait for it.
#[test]
fn a_seller_cannot_undo_a_sell_by_refusing_the_dollars() {
    let mut t = T::new();
    t.lp(10_000 * D);
    let u = t.user(100 * D);
    let shares = t.buy(&u, 100 * D);
    t.vault.place_sell(&u, &shares);
    t.wait(25);
    t.move_all(10);
    let supply = t.vault.total_supply();
    let lp = t.vault.pool().assets;
    t.usd.sac.set_authorized(&u, &false);
    assert_eq!(t.vault.settle(&10), 1);
    let owed = t.vault.order(&u).unwrap();
    assert!(owed.buy && owed.amount > 109 * D);
    assert_eq!(t.vault.balance(&u), 0);
    assert_eq!(t.vault.total_supply(), supply - shares);
    let pool = t.vault.pool();
    assert_eq!(
        (pool.pending_usd, pool.assets),
        (owed.amount, lp - owed.amount)
    );
    t.usd.sac.set_authorized(&u, &true);
    t.vault.cancel(&u);
    assert_eq!(t.usd.balance(&u), owed.amount);
    assert_eq!((t.vault.pool().pending_usd, t.vault.order(&u)), (0, None));
}
