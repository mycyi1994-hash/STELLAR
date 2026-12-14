extern crate std;
use super::*;
use orbit7_oracle::{NavRelay, NavRelayClient, Post};
use orbit7_test_usd::{TestUsd, TestUsdClient};
use soroban_sdk::{
    symbol_short,
    testutils::{Address as _, Ledger},
    vec, Env,
};

// Tuesday 15 Dec 2026 15:00 UTC = 10:00 New York: open.
const OPEN_TS: u64 = 1_797_346_800;
const D: i128 = 10_000_000; // one dollar / one share, 7 decimals
const P: i128 = PRICE_SCALE;

struct T {
    env: Env,
    usd: TestUsdClient<'static>,
    relay: NavRelayClient<'static>,
    vault: IndexVaultClient<'static>,
    admin: Address,
    syms: Vec<Symbol>,
    prices: std::vec::Vec<i128>,
    t: u64,
}

impl T {
    fn new() -> T {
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
        let usd_id = env.register(TestUsd, (admin.clone(), 1_000 * D, 86_400u64));
        let relay_id = env.register(
            NavRelay,
            (admin.clone(), admin.clone(), syms.clone(), 2_000u32),
        );
        let cfg = Config {
            admin: admin.clone(),
            usd: usd_id.clone(),
            relay: relay_id.clone(),
            components: syms.clone(),
            launch_nav: 100 * P,
            fee_bps: 30,
            max_check_age: 300,
            max_trade: 1_000 * D,
            cap_bps: 8_000,
            rebalance_interval: 30 * 86_400,
        };
        let vault_id = env.register(IndexVault, (cfg,));
        let mut t = T {
            usd: TestUsdClient::new(&env, &usd_id),
            relay: NavRelayClient::new(&env, &relay_id),
            vault: IndexVaultClient::new(&env, &vault_id),
            env,
            admin,
            syms,
            prices: std::vec![
                358 * P,
                495 * P,
                150 * P,
                254 * P,
                629 * P,
                399 * P,
                276 * P
            ],
            t: OPEN_TS - 60,
        };
        t.push();
        t.vault.start();
        t
    }

    fn push(&mut self) {
        self.t += 1;
        let mut posts = Vec::new(&self.env);
        for (i, s) in self.syms.iter().enumerate() {
            posts.push_back(Post {
                asset: s,
                price: self.prices[i],
                source_time: self.t,
                round: self.t as u128,
            });
        }
        self.relay.post(&posts);
    }

    /// Re-post the current rounds unchanged: the relayer's heartbeat.
    fn heartbeat(&mut self) {
        let mut posts = Vec::new(&self.env);
        for (i, s) in self.syms.iter().enumerate() {
            posts.push_back(Post {
                asset: s,
                price: self.prices[i],
                source_time: self.t,
                round: self.t as u128,
            });
        }
        self.relay.post(&posts);
    }

    /// Move every price by `pct` percent (at most 20 per step) and post.
    fn move_all(&mut self, pct: i128) {
        for p in self.prices.iter_mut() {
            *p = *p * (100 + pct) / 100;
        }
        self.push();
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
}

fn err(e: Error) -> Result<soroban_sdk::Error, soroban_sdk::InvokeError> {
    Ok(e.into())
}

#[test]
fn launches_equal_weight_at_100() {
    let t = T::new();
    let info = t.vault.nav_info();
    assert!((info.nav - 100 * P).abs() <= 7, "nav {}", info.nav);
    assert!(info.tradable);
    assert_eq!(info.state, 0);
    for c in t.vault.components().iter() {
        assert!((c.weight_bps as i128 - 1_428).abs() <= 1, "{:?}", c);
    }
    assert_eq!(t.vault.try_start(), Err(err(Error::AlreadyStarted)));
}

#[test]
fn buy_then_sell_after_a_rise() {
    let mut t = T::new();
    let lp = t.lp(10_000 * D);
    let u = t.user(100 * D);
    let shares = t.vault.buy(&u, &(100 * D), &0);
    // 100 - 0.30% fee at NAV 100 = 0.997 sMAG7.
    assert!((shares - 9_970_000).abs() <= 1, "{shares}");
    assert_eq!(t.vault.balance(&u), shares);
    t.env.ledger().set_timestamp(OPEN_TS + 600);
    t.t = OPEN_TS + 500;
    t.move_all(10);
    let nav = t.vault.nav_info().nav;
    assert!((nav - 110 * P).abs() <= 100);
    let quoted = t.vault.quote_sell(&shares);
    let out = t.vault.sell(&u, &shares, &quoted);
    assert_eq!(out, quoted);
    // 0.997 x 110 = 109.67, less 0.30% = 109.34.
    assert!((out - 1_093_400_000).abs() < 100_000, "{out}");
    assert_eq!(t.usd.balance(&u), out);
    assert_eq!(t.vault.total_supply(), 0);
    // The LP paid the holder's gain and kept both fees.
    let lp_value = t.vault.lp_value(&lp);
    assert!(lp_value < 10_000 * D && lp_value > 9_990 * D, "{lp_value}");
}

#[test]
fn closed_market_and_stale_prices_block_everything() {
    let mut t = T::new();
    t.lp(10_000 * D);
    let u = t.user(100 * D);
    t.vault.buy(&u, &(50 * D), &0);
    // Saturday 19 Dec 2026 15:00 UTC.
    t.env.ledger().set_timestamp(OPEN_TS + 4 * 86_400);
    assert_eq!(t.vault.try_buy(&u, &D, &0), Err(err(Error::MarketClosed)));
    assert_eq!(t.vault.try_sell(&u, &D, &0), Err(err(Error::MarketClosed)));
    assert_eq!(
        t.vault.try_lp_deposit(&u, &D),
        Err(err(Error::MarketClosed))
    );
    assert!(!t.vault.nav_info().tradable);
    // Wednesday, market open, but the relayer has not confirmed the prices for a day.
    t.env.ledger().set_timestamp(OPEN_TS + 86_400);
    assert_eq!(t.vault.try_buy(&u, &D, &0), Err(err(Error::StalePrice)));
    assert_eq!(t.vault.try_sell(&u, &D, &0), Err(err(Error::StalePrice)));
    // A heartbeat (same rounds, confirmed now) is enough: the prices are a day old but still the
    // newest, and they were set in this week's session.
    t.heartbeat();
    t.vault.buy(&u, &D, &0);
    // Next Monday, after the weekend: the relayer is live but the prices are last week's.
    t.env.ledger().set_timestamp(OPEN_TS + 6 * 86_400);
    t.heartbeat();
    assert_eq!(t.vault.try_buy(&u, &D, &0), Err(err(Error::StalePrice)));
    assert!(!t.vault.nav_info().fresh);
    // The first new rounds of the week reopen trading.
    t.t = OPEN_TS + 6 * 86_400 - 10;
    t.push();
    assert!(t.vault.nav_info().fresh);
    t.vault.buy(&u, &D, &0);
}

#[test]
fn caps_and_slippage() {
    let t = T::new();
    t.lp(1_000 * D);
    let u = t.user(5_000 * D);
    assert_eq!(
        t.vault.try_buy(&u, &(1_001 * D), &0),
        Err(err(Error::TradeTooLarge))
    );
    assert_eq!(
        t.vault.try_buy(&u, &(10 * D), &(10 * D)),
        Err(err(Error::Slippage))
    );
    assert_eq!(t.vault.try_buy(&u, &0, &0), Err(err(Error::ZeroAmount)));
    // Pool 1,000 of LP equity, cap 80%: claims may reach about 1,000 x 0.8 / (1 - 0.8 x 0)...
    // First 700 is fine: assets 1,700, claims 697.9, equity 1,002, 69.6%.
    t.vault.buy(&u, &(700 * D), &0);
    // Another 200 would take claims to 897 against equity 1,003: 89% > 80%.
    assert_eq!(
        t.vault.try_buy(&u, &(200 * D), &0),
        Err(err(Error::ExposureCap))
    );
    // And the LP cannot pull its money out from under the holders.
    let pool = t.vault.pool();
    assert!(
        pool.exposure_bps > 6_900 && pool.exposure_bps < 7_000,
        "{:?}",
        pool
    );
}

#[test]
fn lp_withdraw_respects_cap() {
    let t = T::new();
    let lp = t.lp(1_000 * D);
    let u = t.user(500 * D);
    t.vault.buy(&u, &(500 * D), &0);
    let mine = t.vault.lp_balance(&lp);
    assert_eq!(
        t.vault.try_lp_withdraw(&lp, &mine),
        Err(err(Error::ExposureCap))
    );
    let out = t.vault.lp_withdraw(&lp, &(mine / 10));
    assert!(out > 100 * D, "{out}");
    assert_eq!(
        t.vault.try_lp_withdraw(&u, &1),
        Err(err(Error::InsufficientLp))
    );
}

#[test]
fn pause_stops_entries_not_exits() {
    let t = T::new();
    let lp = t.lp(1_000 * D);
    let u = t.user(100 * D);
    let s = t.vault.buy(&u, &(50 * D), &0);
    t.vault.set_paused(&true);
    assert_eq!(t.vault.try_buy(&u, &D, &0), Err(err(Error::Paused)));
    assert_eq!(t.vault.try_lp_deposit(&u, &D), Err(err(Error::Paused)));
    t.vault.sell(&u, &s, &0);
    t.vault.lp_withdraw(&lp, &(t.vault.lp_balance(&lp) / 2));
    let _ = &t.admin;
}

#[test]
fn rebalance_keeps_nav_and_equalizes() {
    let mut t = T::new();
    assert_eq!(t.vault.try_rebalance(), Err(err(Error::RebalanceTooSoon)));
    // 30 days later (Thursday 14 Jan 2027 15:00 UTC), NVDA up 20%, TSLA down 20%.
    let later = OPEN_TS + 30 * 86_400;
    t.env.ledger().set_timestamp(later);
    t.t = later - 100;
    t.prices[2] = t.prices[2] * 12 / 10;
    t.prices[5] = t.prices[5] * 8 / 10;
    t.push();
    let before = t.vault.nav_info().nav;
    let nvda = t.vault.components().get(2).unwrap();
    assert!(nvda.weight_bps > 1_600);
    let after = t.vault.rebalance();
    assert!((after - before).abs() <= 10, "{before} {after}");
    for c in t.vault.components().iter() {
        assert!((c.weight_bps as i128 - 1_428).abs() <= 1);
    }
}

#[test]
fn insolvent_pool_pays_pro_rata() {
    let mut t = T::new();
    t.lp(1_000 * D);
    let u = t.user(700 * D);
    let s = t.vault.buy(&u, &(700 * D), &0);
    // Index up 20% three times: claims 697.9 x 1.728 = 1,206 > assets 1,700? No: still solvent.
    // Up 20% five times: x2.49, claims 1,737 > 1,700: insolvent.
    for i in 0..5 {
        t.env.ledger().set_timestamp(OPEN_TS + 100 * (i + 1));
        t.t = OPEN_TS + 100 * (i + 1) - 10;
        t.move_all(20);
    }
    let pool = t.vault.pool();
    assert!(pool.lp_equity < 0, "{:?}", pool);
    let v = t.user(10 * D);
    assert_eq!(
        t.vault.try_buy(&v, &(10 * D), &0),
        Err(err(Error::Insolvent))
    );
    // One trade moves at most 1,000, so the only holder exits in two sells and gets the whole
    // pool, less the fees (the first sale's fee stays in the pool for the second, so a little more).
    assert_eq!(t.vault.try_sell(&u, &s, &0), Err(err(Error::TradeTooLarge)));
    let a = t.vault.sell(&u, &(s / 2), &0);
    let b = t.vault.sell(&u, &(s - s / 2), &0);
    let total = 1_700 * D;
    assert!(
        a + b >= total - total * 30 / 10_000 && a + b < total,
        "{}",
        a + b
    );
    assert_eq!(t.vault.total_supply(), 0);
}
