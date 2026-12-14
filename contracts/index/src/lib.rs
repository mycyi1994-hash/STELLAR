//! Orbit7 index vault: sMAG7, a synthetic equal-weight Magnificent Seven index on Stellar.
//!
//! Stellar has no tokenized US stocks yet. sMAG7 tracks the price of the basket instead of holding
//! it: a buyer pays test dollars (USDC on mainnet) and receives sMAG7 at the index NAV; a seller
//! returns sMAG7 and receives dollars at NAV. Liquidity providers (LPs) fund the pool and take the
//! other side: when the index rises they owe holders more, when it falls they keep the difference,
//! and they collect every trading fee.
//!
//! Rules, all enforced here:
//! - NAV is the sum of fixed units of seven components times their prices from the NAV relay, which
//!   carries the Chainlink source time of every price. Every price must have been confirmed as the
//!   newest round by the relayer within `max_check_age`, and must come from the current session
//!   (set after the feeds last reopened), never a price frozen across a weekend or holiday.
//! - Every price-dependent action needs the US equity feeds to be live (FeedHours: Sunday 20:00 to
//!   Friday 20:00 New York, NYSE holidays and early closes observed). Over a weekend the prices are
//!   frozen, so no one can trade, add or remove liquidity against a stale number.
//! - One trade moves at most `max_trade`. Holder claims (supply x NAV) may not exceed
//!   `cap_bps` of the LPs' equity after a buy or an LP withdrawal.
//! - If LP equity ever goes negative (the index rose more than the pool can pay), buys and LP
//!   deposits stop and every seller is paid a pro-rata share of the pool instead of NAV.
//! - The admin can pause buys and LP deposits. Sells and LP withdrawals cannot be paused.
//! - `rebalance` (anyone, at most every `rebalance_interval`) resets the units to equal weight at the
//!   current NAV. It does not change NAV.
#![no_std]

use orbit7_session as session;
use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype,
    panic_with_error, token, Address, Env, String, Symbol, Vec,
};

/// NAV and prices use 8 decimals; the index token and dollars use 7.
pub const PRICE_SCALE: i128 = 100_000_000;
/// Units per index share are stored with 12 decimals.
pub const UNIT_SCALE: i128 = 1_000_000_000_000;
pub const BPS: i128 = 10_000;
/// At launch the prices may be up to a long weekend old (the feeds freeze Friday to Sunday).
pub const LAUNCH_MAX_AGE: u64 = 4 * 86_400;
const TTL_THRESHOLD: u32 = 100_000;
const TTL_EXTEND: u32 = 500_000;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    InvalidConfig = 1,
    NotStarted = 2,
    AlreadyStarted = 3,
    MarketClosed = 4,
    StalePrice = 5,
    Paused = 6,
    ZeroAmount = 7,
    TradeTooLarge = 8,
    Slippage = 9,
    ExposureCap = 10,
    Insolvent = 11,
    InsufficientLp = 12,
    RebalanceTooSoon = 13,
    BadPrice = 14,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Quote {
    pub price: i128,
    pub source_time: u64,
    pub round: u128,
    pub checked_at: u64,
}

/// The subset of the NAV relay the vault reads.
#[contractclient(name = "RelayClient")]
pub trait Relay {
    fn quotes(env: Env, assets: Vec<Symbol>) -> Vec<Quote>;
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    pub admin: Address,
    pub usd: Address,
    pub relay: Address,
    pub components: Vec<Symbol>,
    pub launch_nav: i128,
    pub fee_bps: u32,
    pub max_check_age: u64,
    pub max_trade: i128,
    pub cap_bps: u32,
    pub rebalance_interval: u64,
}

/// One component now: its units per share (12 decimals), price (8 decimals), value per share
/// (8 decimals), weight in basis points and Chainlink source time.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Component {
    pub symbol: Symbol,
    pub units: i128,
    pub price: i128,
    pub value: i128,
    pub weight_bps: u32,
    pub source_time: u64,
}

/// The index now. `state`, `next_open` and `closes_at` describe the US session (state 0 = open).
/// `oldest_check` is the least recent relayer confirmation; `stretch_open` when the live stretch began.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct NavInfo {
    pub nav: i128,
    pub oldest_source_time: u64,
    pub oldest_check: u64,
    pub stretch_open: u64,
    pub fresh: bool,
    pub state: u32,
    pub next_open: u64,
    pub closes_at: u64,
    pub tradable: bool,
}

/// The pool now, in dollars (7 decimals). `exposure_bps` is holder claims over LP equity.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Pool {
    pub assets: i128,
    pub liability: i128,
    pub lp_equity: i128,
    pub supply: i128,
    pub lp_supply: i128,
    pub exposure_bps: i128,
    pub paused: bool,
    pub last_rebalance: u64,
}

#[contracttype]
enum Key {
    Config,
    Units,
    Started,
    Paused,
    LastRebalance,
    LpSupply,
    Lp(Address),
}

#[contractevent(topics = ["buy"], data_format = "vec")]
pub struct Bought {
    #[topic]
    pub user: Address,
    pub usd_in: i128,
    pub fee: i128,
    pub shares: i128,
    pub nav: i128,
}

#[contractevent(topics = ["sell"], data_format = "vec")]
pub struct Sold {
    #[topic]
    pub user: Address,
    pub shares: i128,
    pub fee: i128,
    pub usd_out: i128,
    pub nav: i128,
}

#[contractevent(topics = ["lp_add"], data_format = "vec")]
pub struct LpAdded {
    #[topic]
    pub user: Address,
    pub usd_in: i128,
    pub lp_shares: i128,
}

#[contractevent(topics = ["lp_remove"], data_format = "vec")]
pub struct LpRemoved {
    #[topic]
    pub user: Address,
    pub lp_shares: i128,
    pub usd_out: i128,
}

#[contractevent(topics = ["rebalance"], data_format = "vec")]
pub struct Rebalanced {
    pub nav: i128,
    pub units: Vec<i128>,
}

#[contractevent(topics = ["paused"], data_format = "single-value")]
pub struct PausedSet {
    pub paused: bool,
}

#[contract]
pub struct IndexVault;

orbit7_sep41::impl_sep41!(IndexVault);

struct Priced {
    nav: i128,
    prices: Vec<i128>,
    oldest: u64,
    oldest_check: u64,
}

fn config(env: &Env) -> Config {
    env.storage().instance().get(&Key::Config).unwrap()
}

fn bump(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
}

fn units(env: &Env) -> Vec<i128> {
    match env.storage().instance().get(&Key::Units) {
        Some(u) => u,
        None => panic_with_error!(env, Error::NotStarted),
    }
}

fn price_all(env: &Env, cfg: &Config, units: &Vec<i128>) -> Priced {
    let quotes = RelayClient::new(env, &cfg.relay).quotes(&cfg.components);
    let mut nav: i128 = 0;
    let mut prices = Vec::new(env);
    let mut oldest = u64::MAX;
    let mut oldest_check = u64::MAX;
    for (i, q) in quotes.iter().enumerate() {
        if q.price <= 0 {
            panic_with_error!(env, Error::BadPrice);
        }
        nav += units.get(i as u32).unwrap() * q.price / UNIT_SCALE;
        prices.push_back(q.price);
        oldest = oldest.min(q.source_time);
        oldest_check = oldest_check.min(q.checked_at);
    }
    Priced {
        nav,
        prices,
        oldest,
        oldest_check,
    }
}

fn is_fresh(cfg: &Config, p: &Priced, now: u64, stretch_open: u64) -> bool {
    stretch_open > 0 && p.oldest >= stretch_open && now <= p.oldest_check + cfg.max_check_age
}

/// Prices for an action that needs the session open and every price live.
fn live_prices(env: &Env, cfg: &Config) -> Priced {
    let now = env.ledger().timestamp();
    let st = session::status(now);
    if st.state != session::State::Open {
        panic_with_error!(env, Error::MarketClosed);
    }
    let p = price_all(env, cfg, &units(env));
    if !is_fresh(cfg, &p, now, st.stretch_open) {
        panic_with_error!(env, Error::StalePrice);
    }
    p
}

fn usd_assets(env: &Env, cfg: &Config) -> i128 {
    token::Client::new(env, &cfg.usd).balance(&env.current_contract_address())
}

fn liability(env: &Env, nav: i128) -> i128 {
    orbit7_sep41::total_supply(env) * nav / PRICE_SCALE
}

fn lp_supply(env: &Env) -> i128 {
    env.storage().instance().get(&Key::LpSupply).unwrap_or(0)
}

fn lp_balance(env: &Env, who: &Address) -> i128 {
    env.storage()
        .persistent()
        .get(&Key::Lp(who.clone()))
        .unwrap_or(0)
}

fn set_lp_balance(env: &Env, who: &Address, v: i128) {
    let key = Key::Lp(who.clone());
    env.storage().persistent().set(&key, &v);
    env.storage()
        .persistent()
        .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
}

fn is_paused(env: &Env) -> bool {
    env.storage().instance().get(&Key::Paused).unwrap_or(false)
}

/// Holder claims within `cap_bps` of LP equity.
fn check_cap(env: &Env, cfg: &Config, assets: i128, liab: i128) {
    let equity = assets - liab;
    if equity <= 0 || liab * BPS > equity * cfg.cap_bps as i128 {
        panic_with_error!(env, Error::ExposureCap);
    }
}

fn equal_units(env: &Env, n: u32, nav: i128, prices: &Vec<i128>) -> Vec<i128> {
    let mut out = Vec::new(env);
    for p in prices.iter() {
        out.push_back(nav * UNIT_SCALE / (n as i128) / p);
    }
    out
}

#[contractimpl]
impl IndexVault {
    pub fn __constructor(env: Env, cfg: Config) {
        let n = cfg.components.len();
        if n == 0
            || cfg.launch_nav <= 0
            || cfg.fee_bps > 500
            || cfg.max_check_age == 0
            || cfg.max_trade <= 0
            || cfg.cap_bps == 0
            || cfg.cap_bps > 10_000
        {
            panic_with_error!(&env, Error::InvalidConfig);
        }
        orbit7_sep41::init_metadata(
            &env,
            String::from_str(&env, "Orbit7 Synthetic MAG7"),
            String::from_str(&env, "sMAG7"),
            7,
        );
        env.storage().instance().set(&Key::Config, &cfg);
    }

    /// Fix the launch units from the relay's current prices so NAV starts at `launch_nav`, equally
    /// weighted. Admin only, once, with prices from the last few days (the session need not be open).
    pub fn start(env: Env) {
        let cfg = config(&env);
        cfg.admin.require_auth();
        if env.storage().instance().has(&Key::Units) {
            panic_with_error!(&env, Error::AlreadyStarted);
        }
        let n = cfg.components.len();
        let mut ones = Vec::new(&env);
        for _ in 0..n {
            ones.push_back(0i128);
        }
        let p = price_all(&env, &cfg, &ones);
        if env.ledger().timestamp() > p.oldest + LAUNCH_MAX_AGE {
            panic_with_error!(&env, Error::StalePrice);
        }
        let u = equal_units(&env, n, cfg.launch_nav, &p.prices);
        env.storage().instance().set(&Key::Units, &u);
        env.storage()
            .instance()
            .set(&Key::LastRebalance, &env.ledger().timestamp());
        Rebalanced {
            nav: cfg.launch_nav,
            units: u,
        }
        .publish(&env);
        bump(&env);
    }

    /// Pay `usd_in` dollars, receive sMAG7 at NAV less the fee. Reverts if fewer than `min_shares`.
    pub fn buy(env: Env, user: Address, usd_in: i128, min_shares: i128) -> i128 {
        user.require_auth();
        let cfg = config(&env);
        if is_paused(&env) {
            panic_with_error!(&env, Error::Paused);
        }
        if usd_in <= 0 {
            panic_with_error!(&env, Error::ZeroAmount);
        }
        if usd_in > cfg.max_trade {
            panic_with_error!(&env, Error::TradeTooLarge);
        }
        let p = live_prices(&env, &cfg);
        let assets = usd_assets(&env, &cfg);
        if assets - liability(&env, p.nav) <= 0 {
            panic_with_error!(&env, Error::Insolvent);
        }
        let fee = usd_in * cfg.fee_bps as i128 / BPS;
        let shares = (usd_in - fee) * PRICE_SCALE / p.nav;
        if shares <= 0 {
            panic_with_error!(&env, Error::ZeroAmount);
        }
        if shares < min_shares {
            panic_with_error!(&env, Error::Slippage);
        }
        token::Client::new(&env, &cfg.usd).transfer(
            &user,
            &env.current_contract_address(),
            &usd_in,
        );
        orbit7_sep41::mint(&env, &user, shares);
        check_cap(&env, &cfg, assets + usd_in, liability(&env, p.nav));
        Bought {
            user,
            usd_in,
            fee,
            shares,
            nav: p.nav,
        }
        .publish(&env);
        bump(&env);
        shares
    }

    /// Return `shares` sMAG7, receive dollars at NAV less the fee (pro-rata if the pool is short).
    /// Reverts if less than `min_usd`.
    pub fn sell(env: Env, user: Address, shares: i128, min_usd: i128) -> i128 {
        user.require_auth();
        let cfg = config(&env);
        if shares <= 0 {
            panic_with_error!(&env, Error::ZeroAmount);
        }
        let p = live_prices(&env, &cfg);
        let assets = usd_assets(&env, &cfg);
        let supply = orbit7_sep41::total_supply(&env);
        let mut gross = shares * p.nav / PRICE_SCALE;
        if assets - liability(&env, p.nav) < 0 {
            gross = shares * assets / supply;
        }
        if gross > cfg.max_trade {
            panic_with_error!(&env, Error::TradeTooLarge);
        }
        let fee = gross * cfg.fee_bps as i128 / BPS;
        let usd_out = gross - fee;
        if usd_out < min_usd {
            panic_with_error!(&env, Error::Slippage);
        }
        orbit7_sep41::burn_unchecked(&env, &user, shares);
        token::Client::new(&env, &cfg.usd).transfer(
            &env.current_contract_address(),
            &user,
            &usd_out,
        );
        Sold {
            user,
            shares,
            fee,
            usd_out,
            nav: p.nav,
        }
        .publish(&env);
        bump(&env);
        usd_out
    }

    /// Add dollars to the LP pool, receive LP shares at the pool's equity per share.
    pub fn lp_deposit(env: Env, user: Address, usd_in: i128) -> i128 {
        user.require_auth();
        let cfg = config(&env);
        if is_paused(&env) {
            panic_with_error!(&env, Error::Paused);
        }
        if usd_in <= 0 {
            panic_with_error!(&env, Error::ZeroAmount);
        }
        let p = live_prices(&env, &cfg);
        let assets = usd_assets(&env, &cfg);
        let equity = assets - liability(&env, p.nav);
        let total = lp_supply(&env);
        let minted = if total == 0 {
            // A first LP may not walk into an existing deficit.
            if equity < 0 {
                panic_with_error!(&env, Error::Insolvent);
            }
            usd_in
        } else {
            if equity <= 0 {
                panic_with_error!(&env, Error::Insolvent);
            }
            usd_in * total / equity
        };
        if minted <= 0 {
            panic_with_error!(&env, Error::ZeroAmount);
        }
        token::Client::new(&env, &cfg.usd).transfer(
            &user,
            &env.current_contract_address(),
            &usd_in,
        );
        set_lp_balance(&env, &user, lp_balance(&env, &user) + minted);
        env.storage()
            .instance()
            .set(&Key::LpSupply, &(total + minted));
        LpAdded {
            user,
            usd_in,
            lp_shares: minted,
        }
        .publish(&env);
        bump(&env);
        minted
    }

    /// Burn LP shares for their part of the pool's equity. Reverts if it would push holder claims
    /// past the cap.
    pub fn lp_withdraw(env: Env, user: Address, lp_shares: i128) -> i128 {
        user.require_auth();
        let cfg = config(&env);
        if lp_shares <= 0 {
            panic_with_error!(&env, Error::ZeroAmount);
        }
        let mine = lp_balance(&env, &user);
        if lp_shares > mine {
            panic_with_error!(&env, Error::InsufficientLp);
        }
        let p = live_prices(&env, &cfg);
        let assets = usd_assets(&env, &cfg);
        let liab = liability(&env, p.nav);
        let equity = assets - liab;
        if equity <= 0 {
            panic_with_error!(&env, Error::Insolvent);
        }
        let total = lp_supply(&env);
        let usd_out = lp_shares * equity / total;
        if liab > 0 {
            check_cap(&env, &cfg, assets - usd_out, liab);
        }
        set_lp_balance(&env, &user, mine - lp_shares);
        env.storage()
            .instance()
            .set(&Key::LpSupply, &(total - lp_shares));
        token::Client::new(&env, &cfg.usd).transfer(
            &env.current_contract_address(),
            &user,
            &usd_out,
        );
        LpRemoved {
            user,
            lp_shares,
            usd_out,
        }
        .publish(&env);
        bump(&env);
        usd_out
    }

    /// Reset the units to equal weight at the current NAV. Anyone, at most every
    /// `rebalance_interval`, while the session is open and prices are fresh.
    pub fn rebalance(env: Env) -> i128 {
        let cfg = config(&env);
        let last: u64 = env
            .storage()
            .instance()
            .get(&Key::LastRebalance)
            .unwrap_or(0);
        let now = env.ledger().timestamp();
        if now < last + cfg.rebalance_interval {
            panic_with_error!(&env, Error::RebalanceTooSoon);
        }
        let p = live_prices(&env, &cfg);
        let u = equal_units(&env, cfg.components.len(), p.nav, &p.prices);
        env.storage().instance().set(&Key::Units, &u);
        env.storage().instance().set(&Key::LastRebalance, &now);
        let nav = price_all(&env, &cfg, &u).nav;
        Rebalanced { nav, units: u }.publish(&env);
        bump(&env);
        nav
    }

    /// Pause or resume buys and LP deposits. Admin only. Sells and withdrawals stay open.
    pub fn set_paused(env: Env, paused: bool) {
        config(&env).admin.require_auth();
        env.storage().instance().set(&Key::Paused, &paused);
        PausedSet { paused }.publish(&env);
    }

    // ---- views ------------------------------------------------------------------------------

    pub fn config(env: Env) -> Config {
        config(&env)
    }

    pub fn total_supply(env: Env) -> i128 {
        orbit7_sep41::total_supply(&env)
    }

    pub fn nav_info(env: Env) -> NavInfo {
        let cfg = config(&env);
        let now = env.ledger().timestamp();
        let p = price_all(&env, &cfg, &units(&env));
        let st = session::status(now);
        let fresh = is_fresh(&cfg, &p, now, st.stretch_open);
        let open = st.state == session::State::Open;
        NavInfo {
            nav: p.nav,
            oldest_source_time: p.oldest,
            oldest_check: p.oldest_check,
            stretch_open: st.stretch_open,
            fresh,
            state: st.state as u32,
            next_open: st.next_open,
            closes_at: st.closes_at,
            tradable: open && fresh && !is_paused(&env),
        }
    }

    pub fn components(env: Env) -> Vec<Component> {
        let cfg = config(&env);
        let u = units(&env);
        let quotes = RelayClient::new(&env, &cfg.relay).quotes(&cfg.components);
        let p = price_all(&env, &cfg, &u);
        let mut out = Vec::new(&env);
        for (i, q) in quotes.iter().enumerate() {
            let units = u.get(i as u32).unwrap();
            let value = units * q.price / UNIT_SCALE;
            out.push_back(Component {
                symbol: cfg.components.get(i as u32).unwrap(),
                units,
                price: q.price,
                value,
                weight_bps: if p.nav > 0 {
                    (value * BPS / p.nav) as u32
                } else {
                    0
                },
                source_time: q.source_time,
            });
        }
        out
    }

    pub fn pool(env: Env) -> Pool {
        let cfg = config(&env);
        let assets = usd_assets(&env, &cfg);
        let liab = match env.storage().instance().has(&Key::Units) {
            true => liability(&env, price_all(&env, &cfg, &units(&env)).nav),
            false => 0,
        };
        let equity = assets - liab;
        Pool {
            assets,
            liability: liab,
            lp_equity: equity,
            supply: orbit7_sep41::total_supply(&env),
            lp_supply: lp_supply(&env),
            exposure_bps: if equity > 0 { liab * BPS / equity } else { -1 },
            paused: is_paused(&env),
            last_rebalance: env
                .storage()
                .instance()
                .get(&Key::LastRebalance)
                .unwrap_or(0),
        }
    }

    /// sMAG7 a buy of `usd_in` would return now (ignores session, freshness and caps).
    pub fn quote_buy(env: Env, usd_in: i128) -> i128 {
        let cfg = config(&env);
        let nav = price_all(&env, &cfg, &units(&env)).nav;
        let fee = usd_in * cfg.fee_bps as i128 / BPS;
        (usd_in - fee) * PRICE_SCALE / nav
    }

    /// Dollars a sale of `shares` would return now (ignores session, freshness and caps).
    pub fn quote_sell(env: Env, shares: i128) -> i128 {
        let cfg = config(&env);
        let nav = price_all(&env, &cfg, &units(&env)).nav;
        let assets = usd_assets(&env, &cfg);
        let supply = orbit7_sep41::total_supply(&env);
        let mut gross = shares * nav / PRICE_SCALE;
        if supply > 0 && assets - liability(&env, nav) < 0 {
            gross = shares * assets / supply;
        }
        gross - gross * cfg.fee_bps as i128 / BPS
    }

    pub fn lp_balance(env: Env, who: Address) -> i128 {
        lp_balance(&env, &who)
    }

    /// Dollar value of `who`'s LP shares now (0 if the pool has no equity).
    pub fn lp_value(env: Env, who: Address) -> i128 {
        let total = lp_supply(&env);
        if total == 0 {
            return 0;
        }
        let pool = Self::pool(env.clone());
        if pool.lp_equity <= 0 {
            return 0;
        }
        lp_balance(&env, &who) * pool.lp_equity / total
    }
}

#[cfg(test)]
mod test;
