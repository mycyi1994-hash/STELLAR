extern crate std;
use super::*;
use orbit7_clock::MarketClock;
use orbit7_guard::{DollarCheck, DollarRule, GuardConfig, PriceGuard};
use orbit7_test_feed::{Post, TestFeed, TestFeedClient};
use soroban_sdk::{
    symbol_short,
    testutils::{storage::Persistent as _, Address as _, Events, IssuerFlags, Ledger},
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

/// The dollar token: transfers and balances, plus minting and freezing by the issuer for the tests.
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
    /// What the guard reads: two signed feeds and a witness that says nothing unless a test asks.
    primary: TestFeedClient<'static>,
    check: TestFeedClient<'static>,
    witness: TestFeedClient<'static>,
    vault: IndexVaultClient<'static>,
    admin: Address,
    syms: Vec<Symbol>,
    prices: std::vec::Vec<i128>,
    checks: std::vec::Vec<i128>,
    round: u64,
    check_round: u64,
}

fn feed(env: &Env) -> TestFeedClient<'static> {
    TestFeedClient::new(env, &env.register(TestFeed, ()))
}

fn guard_config(env: &Env, primary: &Address, witness: &Address, check: &Address) -> GuardConfig {
    GuardConfig {
        clock: env.register(MarketClock, ()),
        primary: primary.clone(),
        check: check.clone(),
        witness: Some(witness.clone()),
        witness_alone: true,
        max_gap_bps: 300,
        max_spread_bps: 500,
        max_age: 300,
        signed_max_age: 93_600,
        witness_max_age: 3_600,
        max_still: 43_200,
        dollar: DollarRule::Unchecked,
        watchers: Vec::new(env),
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
        name: String::from_str(admin.env(), "Orbit7 MAG7 Index"),
        symbol: String::from_str(admin.env(), "sMAG7"),
    }
}

impl T {
    fn new() -> T {
        T::with(|_, _| {})
    }

    fn with(tweak: impl FnOnce(&Env, &mut GuardConfig)) -> T {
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
        let (primary, check, witness) = (feed(&env), feed(&env), feed(&env));
        let mut g = guard_config(&env, &primary.address, &witness.address, &check.address);
        tweak(&env, &mut g);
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
            primary,
            check,
            witness,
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
        self.primary.post(&posts);
    }

    fn push_check(&mut self) {
        self.check_round = self.check_round.max(self.now() - 1) + 1;
        let posts = self.posts(&self.checks, self.check_round - 1, self.check_round);
        self.check.post(&posts);
    }

    /// The witness says what the primary says.
    fn push_witness(&self) {
        let posts = self.posts(&self.prices, self.round - 1, self.round);
        self.witness.post(&posts);
    }

    /// Both signed feeds: the same rounds, confirmed now.
    fn heartbeat(&self) {
        self.primary
            .post(&self.posts(&self.prices, self.round - 1, self.round));
        self.check
            .post(&self.posts(&self.checks, self.check_round - 1, self.check_round));
    }

    /// Thirty seconds pass and a watcher confirms both feeds.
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

/// The free option a review found: an order fills 20 to 50 seconds after it is placed, and its
/// owner could watch the market and cancel only when the price moved against it. While the guard
/// passes there is no cancelling, before the fill price arrives or after.
#[test]
fn an_order_about_to_fill_cannot_be_cancelled() {
    let t = T::new();
    t.lp(10_000 * D);
    let u = t.user(100 * D);
    t.vault.place_buy(&u, &(100 * D));
    assert_eq!(t.vault.try_cancel(&u).unwrap_err(), err(Error::OrderReady));
    t.wait(10);
    t.heartbeat();
    assert_eq!(t.vault.try_cancel(&u).unwrap_err(), err(Error::OrderReady));
    t.wait(15);
    t.heartbeat();
    assert_eq!(t.vault.try_cancel(&u).unwrap_err(), err(Error::OrderReady));
    assert_eq!(t.vault.settle(&10), 1);
    assert!(t.vault.balance(&u) > 0);
    assert_eq!(t.vault.try_cancel(&u).unwrap_err(), err(Error::NoOrder));
}

#[test]
fn an_order_can_be_cancelled_while_the_guard_refuses() {
    let t = T::new();
    t.lp(10_000 * D);
    let u = t.user(100 * D);
    t.at(SAT_TS);
    t.vault.place_buy(&u, &(100 * D));
    t.vault.cancel(&u);
    assert_eq!(t.usd.balance(&u), 100 * D);
    assert_eq!(t.vault.queue().len(), 0);
    assert_eq!(t.vault.pool().pending_usd, 0);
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
    // outside regular hours, so the witness must confirm it.
    t.move_all(-5);
    t.push_witness();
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
        reason_name: Symbol::new(&t.env, "price_mismatch"),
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
    t.primary.post(&t.posts(&t.prices, t.round - 1, t.round));
    assert_eq!(t.vault.nav_info().blocked_by, 5);
}

#[test]
fn an_old_check_round_blocks_fills() {
    let mut t = T::with(|_, c| c.signed_max_age = 3_600);
    t.lp(10_000 * D);
    // Two hours later the check feed is still on its old round (only heartbeats).
    t.wait(7_200);
    t.push();
    t.heartbeat();
    assert_eq!(t.vault.nav_info().blocked_by, 5);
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
    t.lp(1_000 * D);
    let u = t.user(700 * D);
    let s = t.buy(&u, 700 * D);
    for _ in 0..5 {
        t.move_all(20);
    }
    assert!(t.vault.pool().lp_equity < 0);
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
    let out = t.sell(&u, half);
    let gross = half * assets / supply;
    assert_eq!(out, gross - gross * 30 / 10_000);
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

/// An LP who joins takes over part of what holders are owed, and one who leaves hands it back.
/// Each pays the 0.30% trade fee on that part, to the other LPs. With no holders it is free.
#[test]
fn an_lp_move_pays_the_trade_fee_on_the_exposure_it_shifts() {
    let t = T::new();
    let a = t.lp(1_000 * D);
    // Nobody holds sMAG7 yet: in and out at par.
    let b = t.lp(1_000 * D);
    assert_eq!(t.vault.lp_withdraw(&b, &(1_000 * D)), 1_000 * D);
    // A holder buys $500: the pool now owes about $498.50.
    let u = t.user(500 * D);
    t.buy(&u, 500 * D);
    let before = t.vault.lp_value(&a);
    let pool = t.vault.pool();
    let (l, e, total) = (pool.liability, pool.lp_equity, pool.lp_supply);
    // b's $1,000 will be about half the pool, so it takes over about $249 of the claims.
    let fee_in = l * (1_000 * D) / (e + 1_000 * D) * 30 / BPS;
    let minted = t.vault.lp_deposit(&b, &(1_000 * D));
    assert_eq!(
        t.env.events().all().filter_by_contract(&t.vault.address),
        [LpAdded {
            user: b.clone(),
            usd_in: 1_000 * D,
            lp_shares: minted,
            fee: fee_in,
        }
        .to_xdr(&t.env, &t.vault.address)]
    );
    // The fee joins the others' equity first, so b's shares are worth its dollars less the fee.
    assert_eq!(minted, (1_000 * D - fee_in) * total / (e + fee_in));
    assert!((t.vault.lp_value(&b) - (1_000 * D - fee_in)).abs() <= 1);
    assert!(fee_in > 74 * D / 100 && fee_in < 75 * D / 100);
    // Leaving hands the same share back, for the same fee.
    let pool = t.vault.pool();
    let owed = minted * pool.lp_equity / pool.lp_supply;
    let fee_out = pool.liability * minted / pool.lp_supply * 30 / BPS;
    let out = t.vault.lp_withdraw(&b, &minted);
    assert_eq!(
        t.env.events().all().filter_by_contract(&t.vault.address),
        [LpRemoved {
            user: b.clone(),
            lp_shares: minted,
            usd_out: owed - fee_out,
            fee: fee_out,
        }
        .to_xdr(&t.env, &t.vault.address)]
    );
    assert_eq!(out, owed - fee_out);
    // The round trip cost b what a trader pays to buy and sell that $249: about $1.50. It went to
    // the LP who stayed, but for the ten-thousandth that the locked shares own.
    let cost = 1_000 * D - out;
    assert!(cost > 14 * D / 10 && cost < 16 * D / 10);
    assert!((t.vault.lp_value(&a) - before - cost).abs() <= cost / 5_000);
}

/// LP moves are instant, and orders wait in public. Without the fee an LP could deposit just
/// before a fill and withdraw just after, taking most of its fee from the LPs who carry the risk.
#[test]
fn an_lp_cannot_step_in_for_one_fill_and_out_again_for_the_fee() {
    let t = T::new();
    let a = t.lp(1_000 * D);
    let before = t.vault.lp_value(&a);
    let u = t.user(300 * D);
    t.vault.place_buy(&u, &(300 * D));
    // The order is visible and fills in 20 seconds: a passer-by brings ten times the pool.
    let j = t.lp(10_000 * D);
    t.wait(25);
    t.heartbeat();
    assert_eq!(t.vault.settle(&10), 1);
    let out = t.vault.lp_withdraw(&j, &t.vault.lp_balance(&j));
    // It was credited ten elevenths of the $0.90 trade fee, and paid the fee on the ten elevenths
    // of the new claims it handed back: under a cent is left of the $0.82.
    assert!(out - 10_000 * D < D / 100);
    // The LP who stayed keeps the trade fee.
    assert!(t.vault.lp_value(&a) > before + 89 * D / 100);
}

/// The price the vault uses can lag the market by a few tenths of a percent. An LP who sees the
/// index is about to be marked up could leave before and return after, skipping its share of the
/// loss. With the fee that pays only if the move beats the two fees, as for a trader.
#[test]
fn an_lp_cannot_sidestep_a_known_price_change_for_free() {
    let mut t = T::new();
    let a = t.lp(1_000 * D);
    let b = t.lp(1_000 * D);
    let u = t.user(700 * D);
    t.buy(&u, 700 * D);
    let pool = t.vault.pool();
    // b leaves, the index is marked up 0.5%, b comes back with everything it took out.
    let out = t.vault.lp_withdraw(&b, &t.vault.lp_balance(&b));
    for p in t.prices.iter_mut() {
        *p = *p * 1_005 / 1_000;
    }
    t.checks = t.prices.clone();
    t.wait(1);
    t.push();
    t.push_check();
    t.vault.lp_deposit(&b, &out);
    // Had it stayed, b would own half of what is left after the mark-up.
    let stayed = (pool.assets - pool.supply * t.vault.nav_info().nav / P) / 2;
    assert!(t.vault.lp_value(&b) < stayed);
    assert!(t.vault.lp_value(&a) > stayed);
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
    use orbit7_navfeed::{Asset as FeedAsset, NavFeed, NavFeedClient, Shares, Stock, Unit};
    let mut t = T::new();
    let stock_token = Address::generate(&t.env);
    let feed_id = t.env.register(
        NavFeed,
        (
            Some(t.vault.address.clone()),
            vec![&t.env, t.usd.token.address.clone()],
            t.vault.config().guard,
            vec![
                &t.env,
                Stock {
                    token: stock_token.clone(),
                    ticker: symbol_short!("NVDA"),
                    shares: Shares::One,
                    unit: Unit::Token,
                },
            ],
        ),
    );
    let feed = NavFeedClient::new(&t.env, &feed_id);
    let smag7 = FeedAsset::Stellar(t.vault.address.clone());
    // A lender's price is what the vault pays for one sMAG7: NAV less the 0.30% fee.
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
    // A token that stands for one NVDA share, at the price the real guard passes.
    let nvda = FeedAsset::Stellar(stock_token);
    assert_eq!(feed.lastprice(&nvda).unwrap().price, 150 * P);
    // The sources disagree by 5%: a lender gets no price, so it lends nothing against either.
    t.checks[2] = t.prices[2] * 105 / 100;
    t.wait(1);
    t.push_check();
    assert_eq!(t.vault.nav_info().blocked_by, 9);
    assert_eq!(feed.lastprice(&smag7), None);
    assert_eq!(feed.lastprice(&nvda), None);
    // Weekend: closed, so no price either.
    t.at(SAT_TS);
    assert_eq!(feed.lastprice(&smag7), None);
    assert_eq!(feed.lastprice(&nvda), None);
}

/// If the index ever outruns the pool, sellers are paid pro rata, below NAV. A lender must value
/// sMAG7 at what it can be redeemed for, not at a NAV the pool cannot pay.
#[test]
fn navfeed_values_smag7_at_what_the_pool_can_pay() {
    use orbit7_navfeed::{Asset as FeedAsset, NavFeed, NavFeedClient, Shares, Stock, Unit};
    let mut t = T::new();
    let stock_token = Address::generate(&t.env);
    let feed_id = t.env.register(
        NavFeed,
        (
            Some(t.vault.address.clone()),
            vec![&t.env, t.usd.token.address.clone()],
            t.vault.config().guard,
            vec![
                &t.env,
                Stock {
                    token: stock_token.clone(),
                    ticker: symbol_short!("NVDA"),
                    shares: Shares::One,
                    unit: Unit::Token,
                },
            ],
        ),
    );
    let feed = NavFeedClient::new(&t.env, &feed_id);
    let smag7 = FeedAsset::Stellar(t.vault.address.clone());
    t.lp(1_000 * D);
    let u = t.user(700 * D);
    let s = t.buy(&u, 700 * D);
    for _ in 0..5 {
        t.move_all(20);
    }
    let (n, pool) = (t.vault.nav_info(), t.vault.pool());
    assert!(n.live && pool.lp_equity < 0);
    // NAV is about 247, but the pool holds 1,700 dollars for 6.98 sMAG7: about 243.6 each.
    let pays = D * pool.assets / pool.supply;
    let price = feed.lastprice(&smag7).unwrap().price;
    assert_eq!(price, (pays - pays * 30 / BPS) * 10);
    assert!(price < n.nav - n.nav / 100);
    // A sale fetches that price (to rounding), not NAV.
    assert!(s > 2 * D);
    assert!((t.sell(&u, 2 * D) - 2 * D * price / P).abs() <= 10);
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

/// Arithmetic that does not fit fails with `Error::Overflow` (a contract error), never wraps or
/// aborts.
#[test]
fn arithmetic_overflow_fails_with_a_contract_error() {
    let t = T::new();
    t.lp(1_000 * D);
    assert_eq!(
        t.vault.try_quote_buy(&i128::MAX).unwrap_err(),
        err(Error::Overflow)
    );
    assert_eq!(
        t.vault.try_quote_sell(&i128::MAX).unwrap_err(),
        err(Error::Overflow)
    );
    // In range, the checked quotes round exactly as the plain expressions do.
    let nav = t.vault.nav_info().nav;
    let usd = 123 * D + 4_567;
    let fee = usd * 30 / BPS;
    assert_eq!(t.vault.quote_buy(&usd), (usd - fee) * PRICE_SCALE / nav);
    let gross = 3 * D * nav / PRICE_SCALE;
    assert_eq!(t.vault.quote_sell(&(3 * D)), gross - gross * 30 / BPS);
}

/// A configured delay or interval so long that `now + delay` does not fit in a u64.
#[test]
fn time_overflow_fails_with_a_contract_error() {
    let t = T::new();
    let mut cfg = t.vault.config();
    cfg.fill_delay = u64::MAX;
    cfg.rebalance_interval = u64::MAX;
    let v = IndexVaultClient::new(&t.env, &t.env.register(IndexVault, (cfg,)));
    v.start();
    let u = t.user(D);
    v.place_buy(&u, &D);
    assert_eq!(v.try_order_ready(&u).unwrap_err(), err(Error::Overflow));
    assert_eq!(v.try_settle(&10).unwrap_err(), err(Error::Overflow));
    assert_eq!(v.try_rebalance().unwrap_err(), err(Error::Overflow));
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
    assert_eq!(add_u64(&env, u64::MAX - 1, 1), u64::MAX);
    let v = vec![&env, 10i128, 20];
    assert_eq!(nth(&env, &v, 1), 20);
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
#[should_panic(expected = "Error(Contract, #14)")]
fn nth_past_the_end_is_a_bad_price() {
    let env = Env::default();
    nth(&env, &vec![&env, 1i128], 1);
}

#[test]
fn lp_value_and_quotes_follow_the_pool() {
    let mut t = T::new();
    let nobody = t.user(0);
    // No LP shares yet: nothing to value.
    assert_eq!(t.vault.lp_value(&nobody), 0);
    let a = t.lp(250 * D);
    let b = t.lp(750 * D);
    let pool = t.vault.pool();
    assert_eq!(
        t.vault.lp_value(&a),
        t.vault.lp_balance(&a) * pool.lp_equity / pool.lp_supply
    );
    assert_eq!(
        (t.vault.lp_value(&a), t.vault.lp_value(&b)),
        (250 * D - LP_LOCKED, 750 * D)
    );
    assert_eq!(t.vault.lp_value(&nobody), 0);
    // The index runs far past what the pool can pay: LP shares are worth nothing and a sale is
    // quoted at a pro-rata share of the pool.
    let u = t.user(700 * D);
    let s = t.buy(&u, 700 * D);
    for _ in 0..5 {
        t.move_all(20);
    }
    let pool = t.vault.pool();
    assert!(pool.lp_equity < 0);
    assert_eq!(t.vault.lp_value(&a), 0);
    let gross = s * pool.assets / pool.supply;
    assert_eq!(t.vault.quote_sell(&s), gross - gross * 30 / BPS);
}

#[test]
fn orders_wait_while_usdc_is_off_its_peg_or_the_exchange_does_not_open() {
    let usdc = symbol_short!("USDC");
    let mut dollar = None;
    let mut t = T::with(|env, c| {
        let d = feed(env);
        c.dollar = DollarRule::Checked(DollarCheck {
            oracle: d.address.clone(),
            asset: usdc.clone(),
            max_depeg_bps: 200,
            max_age: 3_600,
        });
        d.post(&vec![env, dollar_at(&usdc, P, OPEN_TS)]);
        dollar = Some(d);
    });
    let dollar = dollar.unwrap();
    let quote = |t: &T, price| dollar.post(&vec![&t.env, dollar_at(&usdc, price, t.now())]);
    t.lp(10_000 * D);
    let u = t.user(100 * D);
    t.vault.place_buy(&u, &(100 * D));
    // USDC at $0.96 on the dollar oracle: the order waits, and the vault says why.
    t.wait(25);
    quote(&t, 96_000_000);
    t.push();
    assert_eq!(t.vault.nav_info().blocked_by, 19);
    assert_eq!(t.vault.settle(&10), 0);
    // Back on its peg, but no price has moved since the exchange should have opened: 10:00 New
    // York on a day it stays shut without notice.
    t.wait(1);
    quote(&t, 99_900_000);
    let night = OPEN_TS - 6 * 3_600;
    t.primary.set_moved(&night);
    t.check.set_moved(&night);
    assert_eq!(t.vault.nav_info().blocked_by, 24);
    assert_eq!(t.vault.settle(&10), 0);
    // It opens after all: filled.
    t.push();
    t.push_check();
    assert!(t.vault.nav_info().live);
    assert_eq!(t.vault.settle(&10), 1);
}

fn dollar_at(asset: &Symbol, price: i128, source_time: u64) -> Post {
    Post {
        asset: asset.clone(),
        price,
        source_time,
        round: source_time as u128,
    }
}

/// The remaining TTL, in ledgers, of `user`'s order.
fn order_ttl(t: &T, user: &Address) -> u32 {
    t.env.as_contract(&t.vault.address, || {
        t.env
            .storage()
            .persistent()
            .get_ttl(&Key::Order(user.clone()))
    })
}

#[test]
fn a_long_refusal_never_archives_a_held_order() {
    let mut t = T::new();
    t.lp(10_000 * D);
    let u = t.user(100 * D);
    t.vault.place_buy(&u, &(100 * D));
    assert_eq!(order_ttl(&t, &u), TTL_EXTEND);
    // The check feed puts NVDA 5% above the index feed: every settle is held.
    t.checks[2] = t.prices[2] * 105 / 100;
    t.wait(25);
    t.push_check();
    t.heartbeat();
    let start = t.env.ledger().sequence();
    // Four steps of 400,000 ledgers (about 23 days each at 5 s): together more than three times
    // the TTL the order got when it was placed. Each settle is held and extends the order back to
    // the full TTL. (The test environment does not archive expired entries, so the TTL itself is
    // what is checked: without the extension it would run out after the second step.)
    for step in 1..=4u32 {
        t.env.ledger().set_sequence_number(start + step * 400_000);
        t.heartbeat();
        assert_eq!(t.vault.settle(&10), 0);
        assert_eq!(t.vault.nav_info().blocked_by, 9);
        assert_eq!(order_ttl(&t, &u), TTL_EXTEND);
    }
    assert!(t.env.ledger().sequence() > start + 3 * TTL_EXTEND);
    // The sources agree again: the order that waited fills.
    t.checks[2] = t.prices[2];
    t.wait(1);
    t.push_check();
    assert_eq!(t.vault.settle(&10), 1);
    assert!(t.vault.balance(&u) > 0);
    assert_eq!(t.vault.queue().len(), 0);
}

#[test]
fn orders_worth_less_than_a_dollar_are_refused() {
    let t = T::new();
    t.lp(10_000 * D);
    let u = t.user(200 * D);
    // A stroop, or a cent short of a dollar, cannot take a place in the queue.
    for dust in [1, MIN_ORDER - 1] {
        assert_eq!(
            t.vault.try_place_buy(&u, &dust).unwrap_err(),
            err(Error::TooSmall)
        );
    }
    assert_eq!(t.vault.queue().len(), 0);
    assert_eq!(t.usd.balance(&u), 200 * D);
    // A dollar exactly is an order.
    let s = t.buy(&u, MIN_ORDER);
    assert!(s > 0);
    let s = s + t.buy(&u, 100 * D);
    // A sell is valued at the NAV, as the per-order limit is: under $1 is refused, $1 passes.
    let nav = t.vault.nav_info().nav;
    let dollar = (MIN_ORDER * P + nav - 1) / nav;
    assert_eq!(
        t.vault.try_place_sell(&u, &(dollar - 1)).unwrap_err(),
        err(Error::TooSmall)
    );
    assert_eq!(
        t.vault.try_place_sell(&u, &1).unwrap_err(),
        err(Error::TooSmall)
    );
    assert_eq!(t.vault.balance(&u), s);
    t.vault.place_sell(&u, &dollar);
    assert_eq!(t.vault.order(&u).unwrap().amount, dollar);
    // Zero is still `ZeroAmount`, and the order check still comes first.
    assert_eq!(
        t.vault.try_place_buy(&t.user(0), &0).unwrap_err(),
        err(Error::ZeroAmount)
    );
    assert_eq!(
        t.vault.try_place_sell(&u, &1).unwrap_err(),
        err(Error::OrderOpen)
    );
}

#[test]
#[should_panic(expected = "Error(Contract, #1)")]
fn a_per_order_limit_below_the_minimum_is_refused() {
    let env = Env::default();
    let a = Address::generate(&env);
    let syms = vec![&env, symbol_short!("AAPL")];
    let mut cfg = base_config(&a, &a, &a, &syms);
    cfg.max_trade = MIN_ORDER - 1;
    env.register(IndexVault, (cfg,));
}

#[test]
#[should_panic(expected = "Error(Contract, #1)")]
fn a_token_without_a_symbol_is_refused() {
    let env = Env::default();
    let a = Address::generate(&env);
    let syms = vec![&env, symbol_short!("AAPL")];
    let mut cfg = base_config(&a, &a, &a, &syms);
    cfg.symbol = String::from_str(&env, "");
    env.register(IndexVault, (cfg,));
}

#[test]
#[should_panic(expected = "Error(Contract, #1)")]
fn a_token_name_longer_than_a_wallet_shows_is_refused() {
    let env = Env::default();
    let a = Address::generate(&env);
    let syms = vec![&env, symbol_short!("AAPL")];
    let mut cfg = base_config(&a, &a, &a, &syms);
    cfg.name = String::from_str(&env, "Orbit7 Apple Incorporated Common Stock");
    env.register(IndexVault, (cfg,));
}

/// One vault is one basket, and its token is named in its configuration. A single stock is a
/// basket of one: a pool of its own, orders filled the same way, and a price that is that stock's.
#[test]
fn a_vault_of_one_stock_is_named_for_it_and_follows_its_price() {
    let mut t = T::new();
    let aapl = vec![&t.env, symbol_short!("AAPL")];
    let mut cfg = base_config(
        &t.admin,
        &t.usd.token.address,
        &t.vault.config().guard,
        &aapl,
    );
    cfg.name = String::from_str(&t.env, "Orbit7 Apple");
    cfg.symbol = String::from_str(&t.env, "sAAPL");
    let v = IndexVaultClient::new(&t.env, &t.env.register(IndexVault, (cfg,)));
    assert_eq!(v.name(), String::from_str(&t.env, "Orbit7 Apple"));
    assert_eq!(v.symbol(), String::from_str(&t.env, "sAAPL"));
    assert_eq!(v.decimals(), 7);
    // The seven-stock vault beside it keeps its own name.
    assert_eq!(t.vault.symbol(), String::from_str(&t.env, "sMAG7"));

    v.start();
    let near = |nav: i128, want: i128| (nav - want).abs() <= P / 1_000;
    assert!(near(v.nav_info().nav, 100 * P));
    let lp = t.user(10_000 * D);
    v.lp_deposit(&lp, &(10_000 * D));
    let u = t.user(1_000 * D);
    v.place_buy(&u, &(100 * D));
    t.wait(25);
    t.heartbeat();
    assert_eq!(v.settle(&10), 1);
    // $100 less the 0.30% fee, at $100 a token.
    assert!((v.balance(&u) - 997 * D / 1_000).abs() <= D / 1_000);
    assert_eq!(t.vault.balance(&u), 0);

    // Apple alone rises 10%: its token follows all of it, the seven-stock index a seventh.
    t.prices[0] = t.prices[0] * 110 / 100;
    t.checks = t.prices.clone();
    t.wait(1);
    t.push();
    t.push_check();
    assert!(near(v.nav_info().nav, 110 * P));
    assert!(near(t.vault.nav_info().nav, 100 * P + 10 * P / 7));
}

#[test]
fn a_full_queue_costs_a_dollar_per_order() {
    let t = T::new();
    t.lp(100_000 * D);
    for _ in 0..MAX_OPEN_ORDERS {
        let o = t.user(MIN_ORDER);
        t.vault.place_buy(&o, &MIN_ORDER);
    }
    assert_eq!(
        t.vault.pool().pending_usd,
        MAX_OPEN_ORDERS as i128 * MIN_ORDER
    );
    assert_eq!(
        t.vault
            .try_place_buy(&t.user(MIN_ORDER), &MIN_ORDER)
            .unwrap_err(),
        err(Error::QueueFull)
    );
    // At the next live price five settle calls clear it.
    t.wait(25);
    t.heartbeat();
    for _ in 0..MAX_OPEN_ORDERS / MAX_FILLS_PER_CALL {
        assert_eq!(t.vault.settle(&MAX_FILLS_PER_CALL), MAX_FILLS_PER_CALL);
    }
    assert_eq!(t.vault.queue().len(), 0);
}

#[test]
fn settle_names_the_sources_that_priced_and_the_reason_for_a_refund() {
    let t = T::new();
    t.lp(1_000 * D);
    let u = t.user(1_000 * D);
    // A buy past the exposure cap: refunded, and the event says why in words.
    t.vault.place_buy(&u, &(1_000 * D));
    t.wait(25);
    t.heartbeat();
    let nav = t.vault.nav_info().nav;
    assert_eq!(t.vault.settle(&10), 1);
    // These tests vote with primary and check (the witness never speaks).
    let mut sources = Vec::new(&t.env);
    for _ in t.syms.iter() {
        sources.push_back(Symbol::new(&t.env, "primary_check"));
    }
    let priced = PricedBy {
        nav,
        stocks: t.syms.clone(),
        sources: sources.clone(),
    };
    let refunded = Refunded {
        user: u.clone(),
        buy: true,
        amount: 1_000 * D,
        reason: Error::ExposureCap as u32,
        reason_name: Symbol::new(&t.env, "exposure_cap"),
    };
    let ev = t.env.events().all().filter_by_contract(&t.vault.address);
    let ev = ev.events();
    assert_eq!(ev.first(), Some(&priced.to_xdr(&t.env, &t.vault.address)));
    assert_eq!(ev.last(), Some(&refunded.to_xdr(&t.env, &t.vault.address)));
    // A fill: one `priced` event, then the fill.
    t.vault.place_buy(&u, &(100 * D));
    t.wait(25);
    t.heartbeat();
    assert_eq!(t.vault.settle(&10), 1);
    let ev = t.env.events().all().filter_by_contract(&t.vault.address);
    let names: std::vec::Vec<_> = ev
        .events()
        .iter()
        .filter_map(|e| match &e.body {
            soroban_sdk::xdr::ContractEventBody::V0(b) => b.topics.first().cloned(),
        })
        .collect();
    let sym = |s: &str| {
        soroban_sdk::xdr::ScVal::Symbol(soroban_sdk::xdr::ScSymbol(s.try_into().unwrap()))
    };
    assert_eq!(names.iter().filter(|n| **n == sym("priced")).count(), 1);
    assert_eq!(names.last(), Some(&sym("fill")));
    // With the witness too, the median is the primary, and the witness the first to agree.
    t.push_witness();
    t.vault.place_buy(&u, &(100 * D));
    t.wait(25);
    t.heartbeat();
    t.push_witness();
    let nav = t.vault.nav_info().nav;
    assert_eq!(t.vault.settle(&10), 1);
    let mut both = Vec::new(&t.env);
    for _ in t.syms.iter() {
        both.push_back(Symbol::new(&t.env, "primary_witness"));
    }
    let ev = t.env.events().all().filter_by_contract(&t.vault.address);
    assert_eq!(
        ev.events().first(),
        Some(
            &PricedBy {
                nav,
                stocks: t.syms.clone(),
                sources: both,
            }
            .to_xdr(&t.env, &t.vault.address)
        )
    );
}

#[test]
fn every_error_has_a_name_for_the_explorer() {
    let env = Env::default();
    let named = [
        (Error::MarketClosed, "market_closed"),
        (Error::StalePrice, "stale_price"),
        (Error::PriceMismatch, "price_mismatch"),
        (Error::DollarOffPeg, "dollar_off_peg"),
        (Error::NotTrading, "not_trading"),
        (Error::ExposureCap, "exposure_cap"),
        (Error::Insolvent, "insolvent"),
        (Error::Paused, "paused"),
        (Error::TradeTooLarge, "trade_too_large"),
        (Error::ZeroAmount, "zero_amount"),
        (Error::TooSmall, "too_small"),
        (Error::PayoutFailed, "payout_failed"),
        (Error::SplitUnclear, "split_unclear"),
    ];
    for (e, name) in named {
        assert_eq!(reason_name(&env, e), Symbol::new(&env, name));
    }
    let none = Pick {
        price: 3,
        check: 3,
        fresh: 0,
    };
    assert_eq!(pair_name(&env, &none), Symbol::new(&env, "none"));
    for (price, check, name) in [
        (0, 1, "primary_witness"),
        (0, 2, "primary_check"),
        (2, 0, "check_primary"),
        (2, 1, "check_witness"),
    ] {
        let p = Pick {
            price,
            check,
            fresh: 7,
        };
        assert_eq!(pair_name(&env, &p), Symbol::new(&env, name));
    }
}

/// A guard in front of the real one: it forwards (mode 0), fails every call (mode 1), or answers
/// live prices too large for NAV to fit an i128 (mode 2). What a broken feed can do to a vault.
#[soroban_sdk::contract]
struct SwitchGuard;

#[soroban_sdk::contractimpl]
impl SwitchGuard {
    pub fn __constructor(env: Env, inner: Address) {
        env.storage().instance().set(&0u32, &inner);
        env.storage().instance().set(&1u32, &0u32);
    }

    pub fn set_mode(env: Env, mode: u32) {
        env.storage().instance().set(&1u32, &mode);
    }

    pub fn verdict_and_sources(env: Env, assets: Vec<Symbol>) -> (Verdict, Vec<Pick>) {
        let inner: Address = env.storage().instance().get(&0u32).unwrap();
        let mode: u32 = env.storage().instance().get(&1u32).unwrap();
        if mode == 1 {
            panic_with_error!(&env, Error::Overflow);
        }
        let (mut v, picks): (Verdict, Vec<Pick>) = env.invoke_contract(
            &inner,
            &Symbol::new(&env, "verdict_and_sources"),
            vec![&env, assets.into_val(&env)],
        );
        if mode == 2 {
            let mut huge = Vec::new(&env);
            for _ in v.prices.iter() {
                huge.push_back(i128::MAX / 2);
            }
            v.prices = huge;
            v.reason = 0;
        }
        (v, picks)
    }

    pub fn verdict(env: Env, assets: Vec<Symbol>) -> Verdict {
        Self::verdict_and_sources(env, assets).0
    }
}

/// A second vault, started and funded, priced through a `SwitchGuard` over `t`'s guard.
fn switched(t: &T) -> (IndexVaultClient<'static>, SwitchGuardClient<'static>) {
    let g = t.env.register(SwitchGuard, (t.vault.config().guard,));
    let cfg = base_config(&t.admin, &t.usd.token.address, &g, &t.syms);
    let v = IndexVaultClient::new(&t.env, &t.env.register(IndexVault, (cfg,)));
    v.start();
    let lp = t.user(10_000 * D);
    v.lp_deposit(&lp, &(10_000 * D));
    (v, SwitchGuardClient::new(&t.env, &g))
}

/// Review PoC: a guard that fails every call made `cancel` fail too, so escrowed dollars and
/// sMAG7 could not be taken back. `settle` and `nav_info` still fail (they need prices), but
/// `cancel` lets every order go: before the fill delay and after it.
#[test]
fn a_broken_guard_never_traps_an_order() {
    let t = T::new();
    let (v, g) = switched(&t);
    let (a, b, c) = (t.user(10 * D), t.user(10 * D), t.user(10 * D));
    v.place_buy(&c, &(10 * D));
    t.wait(25);
    t.heartbeat();
    assert_eq!(v.settle(&10), 1);
    let shares = v.balance(&c);
    v.place_sell(&c, &shares);
    v.place_buy(&a, &(10 * D));
    v.place_buy(&b, &(10 * D));
    g.set_mode(&1);
    assert!(v.try_settle(&10).is_err());
    assert!(v.try_nav_info().is_err());
    // Within the fill delay no price for the order can exist yet.
    v.cancel(&a);
    // After it, the guard cannot answer: the order goes back as well.
    t.wait(25);
    v.cancel(&b);
    v.cancel(&c);
    assert_eq!((t.usd.balance(&a), t.usd.balance(&b)), (10 * D, 10 * D));
    assert_eq!(v.balance(&c), shares);
    assert_eq!(v.queue().len(), 0);
    // `pool` values holders at NAV, so it waits for the guard like `nav_info`.
    g.set_mode(&0);
    assert_eq!(v.pool().pending_usd, 0);
}

/// An order nobody settled for `CANCEL_ANY_TIME_AFTER` after it could first fill is stuck: its
/// owner can cancel it even while prices are live.
#[test]
fn a_stuck_order_can_always_be_cancelled() {
    let t = T::new();
    t.lp(10_000 * D);
    let u = t.user(100 * D);
    t.vault.place_buy(&u, &(100 * D));
    t.wait(25);
    t.heartbeat();
    assert_eq!(t.vault.try_cancel(&u).unwrap_err(), err(Error::OrderReady));
    // Ready and live for almost the whole window, and nobody calls settle.
    t.wait(CANCEL_ANY_TIME_AFTER - 6);
    t.heartbeat();
    assert!(t.vault.order_ready(&u));
    assert_eq!(t.vault.try_cancel(&u).unwrap_err(), err(Error::OrderReady));
    t.wait(1);
    t.heartbeat();
    t.vault.cancel(&u);
    assert_eq!(t.usd.balance(&u), 100 * D);
}

/// Live prices whose NAV does not fit an i128 hold orders (`held` with `overflow`) instead of
/// failing `settle`, `nav_info` says why, and the order can be cancelled.
#[test]
fn a_nav_too_large_to_compute_holds_orders_instead_of_failing() {
    let t = T::new();
    let (v, g) = switched(&t);
    let u = t.user(10 * D);
    v.place_buy(&u, &(10 * D));
    t.wait(25);
    t.heartbeat();
    g.set_mode(&2);
    assert_eq!(v.settle(&10), 0);
    let events = t.env.events().all().filter_by_contract(&v.address);
    let n = v.nav_info();
    assert_eq!((n.live, n.blocked_by, n.nav), (false, 90, 0));
    let held = Held {
        reason: 90,
        waiting: 1,
        max_gap_bps: n.max_gap_bps,
        reason_name: Symbol::new(&t.env, "overflow"),
    };
    assert_eq!(events, [held.to_xdr(&t.env, &v.address)]);
    assert!(!v.order_ready(&u));
    assert_eq!(v.try_quote_buy(&D).unwrap_err(), err(Error::Overflow));
    v.cancel(&u);
    assert_eq!(t.usd.balance(&u), 10 * D);
}

/// Whatever a source says, up to the largest number there is: orders wait and can be taken back.
#[test]
fn an_absurd_price_cannot_trap_orders() {
    let mut t = T::new();
    t.lp(10_000 * D);
    let u = t.user(10 * D);
    t.vault.place_buy(&u, &(10 * D));
    t.wait(25);
    for wrong in [1, 1_000_000_000 * P, i128::MAX] {
        t.prices[2] = wrong;
        t.wait(1);
        t.push();
        t.push_check();
        assert_eq!(t.vault.settle(&10), 0);
        let n = t.vault.nav_info();
        assert_eq!((n.live, n.blocked_by), (false, 9));
    }
    t.vault.cancel(&u);
    assert_eq!(t.usd.balance(&u), 10 * D);
}

/// Review PoC: sMAG7 needs no trustline, so anyone could send $1 of it to an account that cannot
/// hold USDC and place a sell. The payout failed, and with it every `settle`, for as long as the
/// order stayed. Now its dollars wait for it and the queue moves on.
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
    let late = t.user(100 * D);
    t.vault.place_buy(&late, &(100 * D));
    t.wait(25);
    t.heartbeat();
    let (supply, assets) = (t.vault.total_supply(), t.vault.pool().assets);
    assert_eq!(t.vault.settle(&1), 1);
    // Checked before any other call: it lists the last one's events.
    let events = t.env.events().all();
    let owed = t.vault.order(&g).unwrap().amount;
    let unpaid = Unpaid {
        user: g.clone(),
        amount: owed,
        reason: Error::PayoutFailed as u32,
        reason_name: Symbol::new(&t.env, "payout_failed"),
    }
    .to_xdr(&t.env, &t.vault.address);
    assert!(events
        .filter_by_contract(&t.vault.address)
        .events()
        .contains(&unpaid));
    // Sold: its sMAG7 is burned, and its dollars are out of the pool.
    assert_eq!(
        (t.vault.total_supply(), t.vault.pool().assets),
        (supply - got, assets - owed)
    );
    assert_eq!(
        (t.vault.balance(&g), t.vault.pool().pending_usd),
        (0, owed + 100 * D)
    );
    assert_eq!(t.vault.settle(&10), 2);
    assert!(t.usd.balance(&holder) > 496 * D); // $500 less two fees
    assert!(t.vault.balance(&late) > 0);
}

/// A buyer whose account can no longer hold the dollar when the refund comes: the order leaves the
/// queue, its dollars stay apart from the pool, and it can be cancelled once the account can hold
/// them again.
#[test]
fn a_refund_that_cannot_be_paid_waits_for_its_owner() {
    let t = T::new();
    t.lp(10_000 * D);
    let (u, w) = (t.user(100 * D), t.user(100 * D));
    t.vault.place_buy(&u, &(100 * D));
    t.vault.place_buy(&w, &(100 * D));
    t.usd.sac.set_authorized(&u, &false);
    t.vault.set_paused(&true);
    t.wait(25);
    t.heartbeat();
    assert_eq!(t.vault.settle(&10), 2);
    assert_eq!((t.usd.balance(&w), t.usd.balance(&u)), (100 * D, 0));
    assert_eq!(t.vault.queue().len(), 0);
    let pool = t.vault.pool();
    assert_eq!((pool.pending_usd, pool.assets), (100 * D, 10_000 * D));
    assert!(t.vault.order(&u).is_some() && !t.vault.order_ready(&u));
    // Still frozen: the cancel fails and nothing changes. Then it works, though prices are live.
    assert!(t.vault.try_cancel(&u).is_err());
    assert_eq!(t.vault.pool().pending_usd, 100 * D);
    t.usd.sac.set_authorized(&u, &true);
    t.vault.cancel(&u);
    assert_eq!(t.usd.balance(&u), 100 * D);
    assert_eq!((t.vault.pool().pending_usd, t.vault.order(&u)), (0, None));
}

/// Review PoC: a first LP deposits the least it can, gives the pool dollars to make its share
/// dear, and a later deposit rounds down. With shares locked for good the most a later LP loses is
/// a few cents, and the donor loses its donation to the locked shares and to them.
#[test]
fn a_first_lp_cannot_inflate_the_share_price() {
    let t = T::new();
    let a = t.user(100_000 * D);
    assert_eq!(
        t.vault.try_lp_deposit(&a, &(MIN_ORDER - 1)).unwrap_err(),
        err(Error::TooSmall)
    );
    assert_eq!(t.vault.lp_deposit(&a, &MIN_ORDER), MIN_ORDER - LP_LOCKED);
    assert_eq!(t.vault.pool().lp_supply, MIN_ORDER);
    // It keeps one share and gives the pool $1,000.
    t.vault.lp_withdraw(&a, &(MIN_ORDER - LP_LOCKED - 1));
    t.usd.token.transfer(&a, &t.vault.address, &(1_000 * D));
    let b = t.user(1_990 * D);
    t.vault.lp_deposit(&b, &(1_990 * D));
    assert!(t.vault.lp_value(&b) > 1_990 * D - D / 100);
    assert!(t.vault.lp_value(&a) < D / 100);
}

/// A vault with a 2:1 split of NVDA announced, at its time.
fn split_vault() -> (T, u64) {
    let mut t = T::new();
    t.lp(10_000 * D);
    let at = t.now() + SPLIT_NOTICE;
    t.vault.schedule_split(&symbol_short!("NVDA"), &2, &1, &at);
    t.at(at);
    t.push();
    t.push_check();
    (t, at)
}

/// NVDA's price on both feeds.
fn set_nvda(t: &mut T, price: i128) {
    t.prices[2] = price;
    t.checks = t.prices.clone();
    t.wait(1);
    t.push();
    t.push_check();
}

#[test]
fn a_split_doubles_the_units_when_the_price_halves_and_nav_does_not_move() {
    let (mut t, _) = split_vault();
    let u = t.user(100 * D);
    let shares = t.buy(&u, 100 * D);
    let (nav, before) = (t.vault.nav_info().nav, t.vault.components().get(2).unwrap());
    // The time has come but the sources still quote the old shares: nothing changes.
    assert!(t.vault.pending_split().is_some());
    set_nvda(&mut t, 75 * P);
    // Every read uses the new units at once, before any transaction stores them.
    let c = t.vault.components().get(2).unwrap();
    assert_eq!((c.units, c.price), (2 * before.units, 75 * P));
    assert!((t.vault.nav_info().nav - nav).abs() <= 2);
    assert_eq!(c.weight_bps, before.weight_bps);
    assert!(t.vault.pending_split().is_some());
    // The next fill stores them.
    let got = t.sell(&u, shares);
    assert!(got > 99 * D && got < 100 * D);
    assert_eq!(t.vault.pending_split(), None);
    assert_eq!(t.vault.components().get(2).unwrap().units, 2 * before.units);
    assert!((t.vault.nav_info().nav - nav).abs() <= 2);
}

/// Announcing a split that does not happen leaves the units alone, whatever the ordinary moves of
/// the stock, until it is withdrawn.
#[test]
fn an_announced_split_that_does_not_happen_changes_nothing() {
    let (mut t, _) = split_vault();
    let units = t.vault.components().get(2).unwrap().units;
    set_nvda(&mut t, 137 * P); // an ordinary fall, under 10%
    t.vault.lp_deposit(&t.user(D), &D);
    assert_eq!(t.vault.components().get(2).unwrap().units, units);
    // A second one waits until the first has ended.
    let later = |t: &T| t.now() + SPLIT_NOTICE;
    let again = |t: &T| {
        t.vault
            .try_schedule_split(&symbol_short!("AAPL"), &3, &2, &later(t))
    };
    assert_eq!(again(&t).unwrap_err(), err(Error::AlreadyStarted));
    t.vault.end_split();
    assert_eq!(t.vault.try_end_split().unwrap_err(), err(Error::NotStarted));
    assert!(again(&t).is_ok());
}

/// Review PoC: NVDA splits 2:1 and opens 12% above half its last price, near neither level. The
/// announcement used to lapse a week later, with the old units and a NAV 8% too low. Now it waits
/// for as long as it takes, and ending it gives the units of the level the price is nearer to.
#[test]
fn an_unclear_split_waits_until_it_is_ended_and_then_follows_the_price() {
    let (mut t, at) = split_vault();
    let u = t.user(1_000 * D);
    let shares = t.buy(&u, 1_000 * D);
    let (nav, units) = (
        t.vault.nav_info().nav,
        t.vault.components().get(2).unwrap().units,
    );
    set_nvda(&mut t, 84 * P);
    t.vault.place_sell(&u, &shares);
    for days in [0, 7, 30] {
        t.at(at + days * 86_400);
        t.push();
        t.push_check();
        assert_eq!(t.vault.nav_info().blocked_by, Error::SplitUnclear as u32);
        assert_eq!(t.vault.settle(&10), 0);
    }
    t.vault.end_split();
    assert_eq!(t.vault.pending_split(), None);
    let c = t.vault.components().get(2).unwrap();
    assert_eq!(c.units, 2 * units);
    // Two shares of $84 for each of $150: NAV rises by $18 a share and not a cent else.
    let n = t.vault.nav_info();
    assert!((n.nav - nav - 18 * P * units / UNIT_SCALE).abs() <= 2);
    t.wait(25);
    t.heartbeat();
    assert_eq!(t.vault.settle(&10), 1);
}

/// A price the guard refuses shows no split: what is displayed meanwhile keeps the old units.
#[test]
fn a_refused_price_shows_no_split() {
    let (mut t, _) = split_vault();
    let units = t.vault.components().get(2).unwrap().units;
    t.prices[2] = 75 * P;
    t.wait(1);
    t.push();
    let n = t.vault.nav_info();
    assert_eq!(n.blocked_by, Error::PriceMismatch as u32);
    assert_eq!(t.vault.components().get(2).unwrap().units, units);
}

/// The admin cannot decide a split against the price: near the old level, ending it keeps the
/// units, and while the guard refuses the price it cannot be ended at all.
#[test]
fn ending_a_split_cannot_change_units_the_price_does_not_support() {
    let (mut t, _) = split_vault();
    let units = t.vault.components().get(2).unwrap().units;
    set_nvda(&mut t, 125 * P); // 17% down: unclear, but nearer to 150 than to 75
    assert_eq!(t.vault.nav_info().blocked_by, Error::SplitUnclear as u32);
    t.checks[2] = 60 * P;
    t.wait(1);
    t.push_check();
    assert_eq!(
        t.vault.try_end_split().unwrap_err(),
        err(Error::PriceMismatch)
    );
    assert!(t.vault.pending_split().is_some());
    t.checks[2] = 125 * P;
    t.wait(1);
    t.push_check();
    t.vault.end_split();
    assert_eq!(t.vault.components().get(2).unwrap().units, units);
    assert!(t.vault.nav_info().live);
}

/// Before its time a split can only be withdrawn, whatever the price is.
#[test]
fn ending_a_split_early_withdraws_it() {
    let mut t = T::new();
    let at = t.now() + SPLIT_NOTICE;
    t.vault.schedule_split(&symbol_short!("NVDA"), &2, &1, &at);
    let units = t.vault.components().get(2).unwrap().units;
    set_nvda(&mut t, 75 * P);
    t.vault.end_split();
    assert_eq!(t.vault.components().get(2).unwrap().units, units);
    assert_eq!(t.vault.pending_split(), None);
}

#[test]
fn a_split_needs_notice_a_known_stock_and_a_clear_ratio() {
    let t = T::new();
    let nvda = symbol_short!("NVDA");
    let ok = t.now() + SPLIT_NOTICE;
    for (sym, num, den, at) in [
        (nvda.clone(), 2, 1, ok - 1),
        (nvda.clone(), 2, 1, t.now() + SPLIT_WINDOW + 1),
        (nvda.clone(), 5, 4, ok),
        (nvda.clone(), 4, 5, ok),
        (nvda.clone(), 1, 1, ok),
        (nvda.clone(), 0, 1, ok),
        (nvda.clone(), 1, 0, ok),
        (symbol_short!("ORCL"), 2, 1, ok),
    ] {
        assert_eq!(
            t.vault
                .try_schedule_split(&sym, &num, &den, &at)
                .unwrap_err(),
            err(Error::InvalidConfig)
        );
    }
    t.vault.schedule_split(&nvda, &1, &10, &ok);
    assert_eq!(t.vault.pending_split().unwrap().price_before, 150 * P);
}

/// A reverse split the price left unclear is decided the same way: by the level it is nearer to.
#[test]
fn an_unclear_reverse_split_follows_the_price_too() {
    for (price, fewer) in [(184, 1), (264, 2)] {
        let mut t = T::new();
        let at = t.now() + SPLIT_NOTICE;
        t.vault.schedule_split(&symbol_short!("NVDA"), &1, &2, &at);
        let units = t.vault.components().get(2).unwrap().units;
        t.at(at);
        set_nvda(&mut t, price * P);
        assert_eq!(t.vault.nav_info().blocked_by, Error::SplitUnclear as u32);
        t.vault.end_split();
        assert_eq!(t.vault.components().get(2).unwrap().units, units / fewer);
    }
}

/// A price exactly between the levels has not split, and an announcement counts from its own second.
#[test]
fn a_split_is_decided_on_the_line_and_on_the_second() {
    let mut t = T::new();
    let nvda = symbol_short!("NVDA");
    // 2:3 is the smallest reverse split that can be told from an ordinary move.
    t.vault
        .schedule_split(&nvda, &2, &3, &(t.now() + SPLIT_NOTICE));
    t.vault.end_split();
    let units = t.vault.components().get(2).unwrap().units;
    // Between $150 and a quarter of it: $75 is on the line, $30 is past it.
    for (price, more) in [(75, 1), (30, 4)] {
        t.checks = t.prices.clone();
        t.push();
        t.push_check();
        let at = t.now() + SPLIT_NOTICE;
        t.vault.schedule_split(&nvda, &4, &1, &at);
        t.at(at - 1);
        set_nvda(&mut t, price * P);
        assert_eq!(t.now(), at);
        t.vault.end_split();
        assert_eq!(t.vault.components().get(2).unwrap().units, more * units);
        set_nvda(&mut t, 150 * P);
    }
}

/// Every call that moves money at a NAV stores the split it priced with, an LP's too.
#[test]
fn an_lp_move_keeps_the_units_it_was_priced_with() {
    let (mut t, _) = split_vault();
    let units = t.vault.components().get(2).unwrap().units;
    set_nvda(&mut t, 75 * P);
    t.vault.lp_deposit(&t.user(D), &D);
    assert_eq!(t.vault.pending_split(), None);
    // 20% up on an ordinary day after the split leaves nothing unclear.
    set_nvda(&mut t, 90 * P);
    assert!(t.vault.nav_info().live);
    assert_eq!(t.vault.components().get(2).unwrap().units, 2 * units);
}

#[test]
fn a_price_confirmed_exactly_the_delay_after_an_order_fills_it() {
    let t = T::new();
    t.lp(1_000 * D);
    let u = t.user(D);
    t.vault.place_buy(&u, &D);
    for (wait, fills) in [(19, 0), (1, 1)] {
        t.wait(wait);
        t.heartbeat();
        assert_eq!(t.vault.settle(&10), fills);
    }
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
    t.push_witness();
    assert!(t.vault.nav_info().live && t.vault.order_ready(&u));
    assert_eq!(t.vault.try_cancel(&u).unwrap_err(), err(Error::OrderReady));
    t.wait(CANCEL_ANY_TIME_AFTER - 62);
    t.push();
    t.push_witness();
    assert_eq!(t.vault.try_cancel(&u).unwrap_err(), err(Error::OrderReady));
    t.wait(1);
    t.push();
    t.push_witness();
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

/// Review PoC: a stock that rallies between the announcement and the split. The ratio is measured
/// from its last price before the split, not from the announcement's.
#[test]
fn a_split_applies_after_the_stock_has_drifted() {
    let mut t = T::new();
    t.lp(10_000 * D);
    let at = t.now() + SPLIT_NOTICE;
    t.vault.schedule_split(&symbol_short!("NVDA"), &2, &1, &at);
    let units = t.vault.components().get(2).unwrap().units;
    // Settled on the way, as a keeper does, with no order waiting.
    for price in [170 * P, 182 * P] {
        t.prices[2] = price;
        t.checks = t.prices.clone();
        t.wait(1);
        t.push();
        t.push_check();
        t.vault.settle(&1);
    }
    assert_eq!(t.vault.pending_split().unwrap().price_before, 182 * P);
    t.at(at);
    t.push();
    t.push_check();
    let nav = t.vault.nav_info().nav;
    set_nvda(&mut t, 91 * P);
    assert!((t.vault.nav_info().nav - nav).abs() <= 2);
    t.vault.settle(&1);
    assert_eq!(t.vault.pending_split(), None);
    assert_eq!(t.vault.components().get(2).unwrap().units, 2 * units);
}

/// Review PoC: a 3:2 split is announced, and the stock falls 20% without it. The price says
/// neither, so orders wait and can be cancelled; the units stay, and withdrawing the announcement
/// brings trading back at the lower price.
#[test]
fn an_unclear_price_holds_orders_while_a_split_is_announced() {
    let mut t = T::new();
    t.lp(10_000 * D);
    let at = t.now() + SPLIT_NOTICE;
    t.vault.schedule_split(&symbol_short!("NVDA"), &3, &2, &at);
    t.at(at);
    t.push();
    t.push_check();
    let u = t.user(100 * D);
    t.vault.place_buy(&u, &(50 * D));
    let (nav, units) = (
        t.vault.nav_info().nav,
        t.vault.components().get(2).unwrap().units,
    );
    t.wait(25);
    set_nvda(&mut t, 120 * P);
    let n = t.vault.nav_info();
    assert!(!n.live && n.nav < nav);
    assert_eq!(n.blocked_by, Error::SplitUnclear as u32);
    assert_eq!(t.vault.settle(&10), 0);
    assert_eq!(
        t.vault.try_lp_deposit(&u, &(10 * D)).unwrap_err(),
        err(Error::SplitUnclear)
    );
    t.vault.cancel(&u);
    assert_eq!(t.vault.components().get(2).unwrap().units, units);
    t.vault.end_split();
    assert!(t.vault.nav_info().live);
    assert!(t.buy(&u, 50 * D) > 0);
}

/// A price that jumps by the ratio before the announced time is not explained either: it waits
/// for that time.
#[test]
fn a_split_that_comes_early_waits_for_its_time() {
    let mut t = T::new();
    t.lp(10_000 * D);
    let at = t.now() + SPLIT_NOTICE;
    t.vault.schedule_split(&symbol_short!("NVDA"), &2, &1, &at);
    let nav = t.vault.nav_info().nav;
    set_nvda(&mut t, 75 * P);
    assert!(!t.vault.nav_info().live);
    t.at(at);
    t.push();
    t.push_check();
    let n = t.vault.nav_info();
    assert!(n.live && (n.nav - nav).abs() <= 2);
}

/// The feed's day starts the evening before, so a split can be in the price hours early, on a day
/// the stock also moves 12%. That is no ordinary fall of 44%: orders wait for the announced time,
/// and the price from before it is kept.
#[test]
fn an_early_split_with_a_move_is_not_taken_for_a_fall() {
    let mut t = T::new();
    t.lp(10_000 * D);
    let u = t.user(1_000 * D);
    let shares = t.buy(&u, 1_000 * D);
    let at = t.now() + SPLIT_NOTICE + 4 * 3_600;
    t.vault.schedule_split(&symbol_short!("NVDA"), &2, &1, &at);
    let units = t.vault.components().get(2).unwrap().units;
    t.vault.place_sell(&u, &shares);
    t.at(at - 4 * 3_600);
    set_nvda(&mut t, 84 * P);
    assert_eq!(t.vault.nav_info().blocked_by, Error::SplitUnclear as u32);
    assert_eq!(t.vault.settle(&10), 0);
    assert_eq!(t.vault.pending_split().unwrap().price_before, 150 * P);
    t.at(at);
    set_nvda(&mut t, 84 * P);
    t.vault.end_split();
    assert_eq!(t.vault.components().get(2).unwrap().units, 2 * units);
}

/// An admin who does not answer holds orders and withdrawals back for a day, not for good.
#[test]
fn after_a_day_anyone_can_end_an_unclear_split() {
    use soroban_sdk::testutils::MockAuth;
    let nobody: &[MockAuth] = &[];
    for (price, after) in [(84 * P, 2), (125 * P, 1)] {
        let (mut t, at) = split_vault();
        let units = t.vault.components().get(2).unwrap().units;
        t.at(at + SPLIT_PATIENCE - 2);
        set_nvda(&mut t, price); // one second later
        assert_eq!(t.vault.nav_info().blocked_by, Error::SplitUnclear as u32);
        t.env.mock_auths(nobody);
        assert!(t.vault.try_end_split().is_err());
        t.env.mock_all_auths();
        set_nvda(&mut t, price);
        t.env.mock_auths(nobody);
        t.vault.end_split();
        assert_eq!(t.vault.pending_split(), None);
        assert_eq!(t.vault.components().get(2).unwrap().units, after * units);
        assert!(t.vault.nav_info().live);
    }
    // While the price is clear, the announcement is the admin's alone, however old.
    let (mut t, at) = split_vault();
    t.at(at + SPLIT_PATIENCE);
    set_nvda(&mut t, 149 * P);
    t.env.mock_auths(nobody);
    assert!(t.vault.try_end_split().is_err());
}

/// Every call that acts for somebody, with nobody's signature and with a stranger's. The other
/// tests sign for everyone, so without this one a missing check would go unnoticed.
#[test]
fn every_call_needs_the_signature_of_the_one_it_acts_for() {
    use soroban_sdk::testutils::{MockAuth, MockAuthInvoke};
    let mut t = T::new();
    let (e, v) = (&t.env, &t.vault);
    let lp = t.lp(10_000 * D);
    let (buyer, holder, stranger) = (t.user(200 * D), t.user(200 * D), t.user(200 * D));
    let shares = t.buy(&holder, 100 * D);
    v.approve(&holder, &stranger, &shares, &1_000);
    let nvda = symbol_short!("NVDA");
    let at = t.now() + SPLIT_NOTICE;
    let unstarted = {
        let mut cfg = v.config();
        cfg.launch_nav = P;
        IndexVaultClient::new(e, &e.register(IndexVault, (cfg,)))
    };
    // (name, who must sign, the call). Each call would succeed with that signature.
    type Call<'a> = std::boxed::Box<dyn Fn() -> bool + 'a>;
    let calls: std::vec::Vec<(&str, &Address, Vec<soroban_sdk::Val>, Call)> = std::vec![
        (
            "place_buy",
            &buyer,
            (buyer.clone(), 10 * D).into_val(e),
            std::boxed::Box::new(|| v.try_place_buy(&buyer, &(10 * D)).is_ok()),
        ),
        (
            "place_sell",
            &holder,
            (holder.clone(), shares / 4).into_val(e),
            std::boxed::Box::new(|| v.try_place_sell(&holder, &(shares / 4)).is_ok()),
        ),
        (
            "lp_deposit",
            &buyer,
            (buyer.clone(), 10 * D).into_val(e),
            std::boxed::Box::new(|| v.try_lp_deposit(&buyer, &(10 * D)).is_ok()),
        ),
        (
            "lp_withdraw",
            &lp,
            (lp.clone(), D).into_val(e),
            std::boxed::Box::new(|| v.try_lp_withdraw(&lp, &D).is_ok()),
        ),
        (
            "schedule_split",
            &t.admin,
            (nvda.clone(), 2u32, 1u32, at).into_val(e),
            std::boxed::Box::new(|| v.try_schedule_split(&nvda, &2, &1, &at).is_ok()),
        ),
        (
            "end_split",
            &t.admin,
            ().into_val(e),
            std::boxed::Box::new(|| v.try_end_split().is_ok()),
        ),
        (
            "set_paused",
            &t.admin,
            (true,).into_val(e),
            std::boxed::Box::new(|| v.try_set_paused(&true).is_ok()),
        ),
        (
            "transfer",
            &holder,
            (holder.clone(), stranger.clone(), 1i128).into_val(e),
            std::boxed::Box::new(|| v.try_transfer(&holder, &stranger, &1).is_ok()),
        ),
        (
            "approve",
            &holder,
            (holder.clone(), stranger.clone(), 2i128, 1_000u32).into_val(e),
            std::boxed::Box::new(|| v.try_approve(&holder, &stranger, &2, &1_000).is_ok()),
        ),
        (
            "transfer_from",
            &stranger,
            (stranger.clone(), holder.clone(), lp.clone(), 1i128).into_val(e),
            std::boxed::Box::new(|| v.try_transfer_from(&stranger, &holder, &lp, &1).is_ok()),
        ),
        (
            "burn",
            &holder,
            (holder.clone(), 1i128).into_val(e),
            std::boxed::Box::new(|| v.try_burn(&holder, &1).is_ok()),
        ),
        (
            "burn_from",
            &stranger,
            (stranger.clone(), holder.clone(), 1i128).into_val(e),
            std::boxed::Box::new(|| v.try_burn_from(&stranger, &holder, &1).is_ok()),
        ),
        // The guard refuses on the weekend below, so an order can be taken back.
        (
            "cancel",
            &buyer,
            (buyer.clone(),).into_val(e),
            std::boxed::Box::new(|| v.try_cancel(&buyer).is_ok()),
        ),
    ];
    let outsider = Address::generate(e);
    for (name, signer, args, call) in calls {
        let signed_by = |who: &Address| {
            e.mock_auths(&[MockAuth {
                address: who,
                invoke: &MockAuthInvoke {
                    contract: &v.address,
                    fn_name: name,
                    args: args.clone(),
                    sub_invokes: &[],
                },
            }]);
        };
        if name == "cancel" {
            t.at(SAT_TS);
            assert!(!v.nav_info().live && v.order(&buyer).is_some());
        }
        e.set_auths(&[]);
        assert!(!call(), "{name} ran with no signature");
        signed_by(&outsider);
        assert!(!call(), "{name} ran with a stranger's signature");
        e.mock_all_auths();
        assert!(call(), "{name} refused the right one");
        // And that one signature was asked for, by name.
        assert!(e.auths().iter().any(|(who, _)| who == signer), "{name}");
    }
    e.set_auths(&[]);
    assert!(unstarted.try_start().is_err());
    // With it, at prices that are not too old to launch at, it runs.
    let id = unstarted.address.clone();
    t.env.mock_all_auths();
    t.push();
    assert!(IndexVaultClient::new(&t.env, &id).try_start().is_ok());
}
