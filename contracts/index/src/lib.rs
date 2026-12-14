//! Orbit7 index vault: sMAG7, one token that follows an equal-weight basket of seven US stocks.
//!
//! The vault does not hold shares. A buyer pays test dollars (USDC on mainnet) and receives sMAG7
//! at the index value (NAV); a seller returns sMAG7 and receives dollars at NAV. Liquidity providers
//! (LPs) fund the pool and take the other side: when the index rises they owe holders more, when it
//! falls they keep the difference, and they collect every fee.
//!
//! Rules, all enforced here:
//! - **Orders fill at the next live price.** A buy or sell is placed as an order (dollars or sMAG7
//!   held by the vault) and fills only at a price the relayer confirmed at least `fill_delay` after
//!   the order. Nobody, the relayer included, can trade against a price they already know is old.
//!   Anyone may call `settle`. An order can be cancelled until a live price for it has arrived.
//!   One open order per account.
//! - **Market hours.** Fills and LP moves happen only while `MarketClock` says the US equity feeds
//!   are live, and only with prices set after the feeds last reopened: never a price frozen across a
//!   weekend, holiday or early close. Orders can be placed any time.
//! - **Price guard.** NAV uses the Chainlink tokenized-stock NAV feeds (`relay`). Every stock is
//!   checked against a second, independent feed (`check_relay`, the US stock price): if any of the
//!   seven differs by more than `max_gap_bps`, or either relay has not confirmed its prices within
//!   `max_check_age`, nothing fills.
//! - **Limits.** One order moves at most `max_trade`. Holder claims (supply x NAV) may not exceed
//!   `cap_bps` of the LPs' equity; a buy that would pass it is refunded.
//! - **If the pool runs short** (the index rose more than LPs can pay), buys are refunded and every
//!   seller gets a pro-rata share of the pool instead of NAV.
//! - The admin can pause new buys and LP deposits. Sells, cancels and LP withdrawals cannot be paused.
//! - `rebalance` (anyone, at most every `rebalance_interval`) resets the units to equal weight at the
//!   current NAV. It does not change NAV.
#![no_std]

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
/// Open orders across all accounts.
pub const MAX_OPEN_ORDERS: u32 = 50;
/// Orders one `settle` call processes at most.
pub const MAX_FILLS_PER_CALL: u32 = 10;
/// Fills kept for anyone to read.
pub const RECENT_FILLS: u32 = 10;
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
    PriceMismatch = 9,
    ExposureCap = 10,
    Insolvent = 11,
    InsufficientLp = 12,
    RebalanceTooSoon = 13,
    BadPrice = 14,
    OrderOpen = 15,
    NoOrder = 16,
    OrderReady = 17,
    QueueFull = 18,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Quote {
    pub price: i128,
    pub source_time: u64,
    pub round: u128,
    pub checked_at: u64,
}

/// The subset of a price relay the vault reads.
#[contractclient(name = "RelayClient")]
pub trait Relay {
    fn quotes(env: Env, assets: Vec<Symbol>) -> Vec<Quote>;
}

/// `MarketClock::status`. `state` 0 is open.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MarketStatus {
    pub state: u32,
    pub stretch_open: u64,
    pub closes_at: u64,
    pub next_open: u64,
}

#[contractclient(name = "ClockClient")]
pub trait Clock {
    fn status(env: Env) -> MarketStatus;
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    pub admin: Address,
    pub usd: Address,
    pub clock: Address,
    /// Prices the index: Chainlink tokenized-stock NAV, 24/5.
    pub relay: Address,
    /// Checks every price: an independent feed of the same stocks.
    pub check_relay: Address,
    pub components: Vec<Symbol>,
    pub launch_nav: i128,
    pub fee_bps: u32,
    /// Both relays must have confirmed their prices within this many seconds.
    pub max_check_age: u64,
    /// The check feed's own round may be at most this old (it pauses outside NYSE hours).
    pub check_max_age: u64,
    /// Largest gap allowed between the two feeds for any stock.
    pub max_gap_bps: u32,
    /// An order fills only at a price confirmed at least this many seconds after it was placed.
    pub fill_delay: u64,
    pub max_trade: i128,
    pub cap_bps: u32,
    pub rebalance_interval: u64,
}

/// An open order. `amount` is dollars for a buy, sMAG7 for a sell (both 7 decimals).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Order {
    pub buy: bool,
    pub amount: i128,
    pub placed_at: u64,
}

/// A filled order.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Fill {
    pub user: Address,
    pub buy: bool,
    /// Dollars paid (buy, fee included) or received (sell, after the fee).
    pub usd: i128,
    pub shares: i128,
    pub nav: i128,
    pub at: u64,
}

/// One stock now: units per share (12 decimals), price and check price (8 decimals), value per
/// share (8 decimals), weight, gap between the two feeds, and the Chainlink source time.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Component {
    pub symbol: Symbol,
    pub units: i128,
    pub price: i128,
    pub check_price: i128,
    pub gap_bps: u32,
    pub value: i128,
    pub weight_bps: u32,
    pub source_time: u64,
}

/// The index now. `state`, `next_open`, `closes_at` and `stretch_open` come from `MarketClock`.
/// `live`: every price passes the guard. `tradable`: open, live and not paused.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct NavInfo {
    pub nav: i128,
    pub oldest_source_time: u64,
    pub oldest_check: u64,
    pub max_gap_bps: u32,
    pub stretch_open: u64,
    pub live: bool,
    /// 0 live; else the `Error` code that blocks fills (4 closed, 5 stale, 9 mismatch).
    pub blocked_by: u32,
    pub state: u32,
    pub next_open: u64,
    pub closes_at: u64,
    pub tradable: bool,
}

/// The pool now, in dollars (7 decimals). `assets` excludes dollars held for open buy orders.
/// `exposure_bps` is holder claims over LP equity.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Pool {
    pub assets: i128,
    pub liability: i128,
    pub lp_equity: i128,
    pub supply: i128,
    pub lp_supply: i128,
    pub exposure_bps: i128,
    pub pending_usd: i128,
    pub open_orders: u32,
    pub paused: bool,
    pub last_rebalance: u64,
}

#[contracttype]
enum Key {
    Config,
    Units,
    Paused,
    LastRebalance,
    LpSupply,
    Lp(Address),
    Order(Address),
    Queue,
    PendingUsd,
    Fills,
}

#[contractevent(topics = ["order"], data_format = "vec")]
pub struct OrderPlaced {
    #[topic]
    pub user: Address,
    pub buy: bool,
    pub amount: i128,
}

#[contractevent(topics = ["fill"], data_format = "vec")]
pub struct Filled {
    #[topic]
    pub user: Address,
    pub buy: bool,
    pub usd: i128,
    pub shares: i128,
    pub fee: i128,
    pub nav: i128,
}

#[contractevent(topics = ["cancel"], data_format = "vec")]
pub struct Cancelled {
    #[topic]
    pub user: Address,
    pub buy: bool,
    pub amount: i128,
}

/// An order closed without a fill, its dollars or sMAG7 returned. `reason` is an `Error` code.
#[contractevent(topics = ["refund"], data_format = "vec")]
pub struct Refunded {
    #[topic]
    pub user: Address,
    pub buy: bool,
    pub amount: i128,
    pub reason: u32,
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

/// Prices of all components from both relays.
struct Priced {
    nav: i128,
    prices: Vec<i128>,
    checks: Vec<i128>,
    /// Oldest Chainlink source time among the index prices.
    oldest: u64,
    /// Oldest relayer confirmation of the index prices.
    main_check: u64,
    /// Oldest relayer confirmation across both relays.
    oldest_check: u64,
    /// Oldest source time among the check prices.
    check_oldest: u64,
    max_gap_bps: u32,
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

fn gap_bps(price: i128, check: i128) -> u32 {
    let g = (price - check).abs() * BPS / check;
    g.min(u32::MAX as i128) as u32
}

fn price_all(env: &Env, cfg: &Config, units: &Vec<i128>) -> Priced {
    let main = RelayClient::new(env, &cfg.relay).quotes(&cfg.components);
    let chk = RelayClient::new(env, &cfg.check_relay).quotes(&cfg.components);
    let mut p = Priced {
        nav: 0,
        prices: Vec::new(env),
        checks: Vec::new(env),
        oldest: u64::MAX,
        main_check: u64::MAX,
        oldest_check: u64::MAX,
        check_oldest: u64::MAX,
        max_gap_bps: 0,
    };
    for i in 0..main.len() {
        let q = main.get(i).unwrap();
        let c = chk.get(i).unwrap();
        if q.price <= 0 || c.price <= 0 {
            panic_with_error!(env, Error::BadPrice);
        }
        p.nav += units.get(i).unwrap() * q.price / UNIT_SCALE;
        p.prices.push_back(q.price);
        p.checks.push_back(c.price);
        p.oldest = p.oldest.min(q.source_time);
        p.main_check = p.main_check.min(q.checked_at);
        p.oldest_check = p.oldest_check.min(q.checked_at).min(c.checked_at);
        p.check_oldest = p.check_oldest.min(c.source_time);
        p.max_gap_bps = p.max_gap_bps.max(gap_bps(q.price, c.price));
    }
    p
}

/// Why prices cannot be used now, or None if they can.
fn blocked(cfg: &Config, p: &Priced, st: &MarketStatus, now: u64) -> Option<Error> {
    if st.state != 0 || st.stretch_open == 0 {
        return Some(Error::MarketClosed);
    }
    if p.oldest < st.stretch_open
        || now > p.oldest_check + cfg.max_check_age
        || now > p.check_oldest + cfg.check_max_age
    {
        return Some(Error::StalePrice);
    }
    if p.max_gap_bps > cfg.max_gap_bps {
        return Some(Error::PriceMismatch);
    }
    None
}

fn clock(env: &Env, cfg: &Config) -> MarketStatus {
    ClockClient::new(env, &cfg.clock).status()
}

/// Prices for an action that needs the market open and every price live.
fn live_prices(env: &Env, cfg: &Config) -> Priced {
    let st = clock(env, cfg);
    let p = price_all(env, cfg, &units(env));
    if let Some(e) = blocked(cfg, &p, &st, env.ledger().timestamp()) {
        panic_with_error!(env, e);
    }
    p
}

fn pending_usd(env: &Env) -> i128 {
    env.storage().instance().get(&Key::PendingUsd).unwrap_or(0)
}

fn set_pending_usd(env: &Env, v: i128) {
    env.storage().instance().set(&Key::PendingUsd, &v);
}

/// Pool dollars: the vault's balance less dollars held for open buy orders.
fn pool_assets(env: &Env, cfg: &Config) -> i128 {
    token::Client::new(env, &cfg.usd).balance(&env.current_contract_address()) - pending_usd(env)
}

fn liability(supply: i128, nav: i128) -> i128 {
    supply * nav / PRICE_SCALE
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

/// Whether holder claims stay within `cap_bps` of LP equity.
fn within_cap(cfg: &Config, assets: i128, liab: i128) -> bool {
    let equity = assets - liab;
    equity > 0 && liab * BPS <= equity * cfg.cap_bps as i128
}

fn equal_units(env: &Env, n: u32, nav: i128, prices: &Vec<i128>) -> Vec<i128> {
    let mut out = Vec::new(env);
    for p in prices.iter() {
        out.push_back(nav * UNIT_SCALE / (n as i128) / p);
    }
    out
}

fn order(env: &Env, user: &Address) -> Option<Order> {
    env.storage().persistent().get(&Key::Order(user.clone()))
}

fn queue(env: &Env) -> Vec<Address> {
    env.storage()
        .instance()
        .get(&Key::Queue)
        .unwrap_or(Vec::new(env))
}

fn open_order(env: &Env, user: &Address, o: &Order) {
    let mut q = queue(env);
    if q.len() >= MAX_OPEN_ORDERS {
        panic_with_error!(env, Error::QueueFull);
    }
    q.push_back(user.clone());
    env.storage().instance().set(&Key::Queue, &q);
    let key = Key::Order(user.clone());
    env.storage().persistent().set(&key, o);
    env.storage()
        .persistent()
        .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
    OrderPlaced {
        user: user.clone(),
        buy: o.buy,
        amount: o.amount,
    }
    .publish(env);
}

fn close_order(env: &Env, user: &Address) {
    env.storage().persistent().remove(&Key::Order(user.clone()));
    let mut q = queue(env);
    if let Some(i) = q.first_index_of(user) {
        q.remove(i);
    }
    env.storage().instance().set(&Key::Queue, &q);
}

/// Return an order's dollars or sMAG7 to its owner.
fn give_back(env: &Env, cfg: &Config, user: &Address, o: &Order) {
    let me = env.current_contract_address();
    if o.buy {
        set_pending_usd(env, pending_usd(env) - o.amount);
        token::Client::new(env, &cfg.usd).transfer(&me, user, &o.amount);
    } else {
        orbit7_sep41::transfer(env, &me, user, None, o.amount);
    }
}

fn refund(env: &Env, cfg: &Config, user: &Address, o: &Order, reason: Error) {
    close_order(env, user);
    give_back(env, cfg, user, o);
    Refunded {
        user: user.clone(),
        buy: o.buy,
        amount: o.amount,
        reason: reason as u32,
    }
    .publish(env);
}

fn record(env: &Env, f: Fill, fee: i128) {
    Filled {
        user: f.user.clone(),
        buy: f.buy,
        usd: f.usd,
        shares: f.shares,
        fee,
        nav: f.nav,
    }
    .publish(env);
    let mut fills: Vec<Fill> = env
        .storage()
        .instance()
        .get(&Key::Fills)
        .unwrap_or(Vec::new(env));
    fills.push_front(f);
    while fills.len() > RECENT_FILLS {
        fills.pop_back();
    }
    env.storage().instance().set(&Key::Fills, &fills);
}

/// Fill one order at `nav`, or refund it if a limit stops it. The order must be ready.
fn fill(env: &Env, cfg: &Config, user: &Address, o: &Order, nav: i128) {
    let me = env.current_contract_address();
    let now = env.ledger().timestamp();
    let assets = pool_assets(env, cfg);
    let supply = orbit7_sep41::total_supply(env);
    if o.buy {
        if is_paused(env) {
            return refund(env, cfg, user, o, Error::Paused);
        }
        if assets - liability(supply, nav) <= 0 {
            return refund(env, cfg, user, o, Error::Insolvent);
        }
        let fee = o.amount * cfg.fee_bps as i128 / BPS;
        let shares = (o.amount - fee) * PRICE_SCALE / nav;
        if shares <= 0 {
            return refund(env, cfg, user, o, Error::ZeroAmount);
        }
        if !within_cap(cfg, assets + o.amount, liability(supply + shares, nav)) {
            return refund(env, cfg, user, o, Error::ExposureCap);
        }
        close_order(env, user);
        set_pending_usd(env, pending_usd(env) - o.amount);
        orbit7_sep41::mint(env, user, shares);
        let f = Fill {
            user: user.clone(),
            buy: true,
            usd: o.amount,
            shares,
            nav,
            at: now,
        };
        record(env, f, fee);
    } else {
        let mut gross = o.amount * nav / PRICE_SCALE;
        if assets - liability(supply, nav) < 0 {
            gross = o.amount * assets / supply;
        }
        if gross > cfg.max_trade {
            return refund(env, cfg, user, o, Error::TradeTooLarge);
        }
        let fee = gross * cfg.fee_bps as i128 / BPS;
        let usd_out = gross - fee;
        close_order(env, user);
        orbit7_sep41::burn_unchecked(env, &me, o.amount);
        token::Client::new(env, &cfg.usd).transfer(&me, user, &usd_out);
        let f = Fill {
            user: user.clone(),
            buy: false,
            usd: usd_out,
            shares: o.amount,
            nav,
            at: now,
        };
        record(env, f, fee);
    }
}

fn is_ready(cfg: &Config, o: &Order, p: &Priced) -> bool {
    p.main_check >= o.placed_at + cfg.fill_delay
}

#[contractimpl]
impl IndexVault {
    pub fn __constructor(env: Env, cfg: Config) {
        let n = cfg.components.len();
        if n == 0
            || cfg.launch_nav <= 0
            || cfg.fee_bps > 500
            || cfg.max_check_age == 0
            || cfg.check_max_age == 0
            || cfg.max_gap_bps == 0
            || cfg.fill_delay == 0
            || cfg.max_trade <= 0
            || cfg.cap_bps == 0
            || cfg.cap_bps > 10_000
            || cfg.relay == cfg.check_relay
        {
            panic_with_error!(&env, Error::InvalidConfig);
        }
        orbit7_sep41::init_metadata(
            &env,
            String::from_str(&env, "Orbit7 MAG7 Index"),
            String::from_str(&env, "sMAG7"),
            7,
        );
        env.storage().instance().set(&Key::Config, &cfg);
    }

    /// Fix the launch units from the index relay's current prices so NAV starts at `launch_nav`,
    /// equally weighted. Admin only, once, with prices from the last few days.
    pub fn start(env: Env) {
        let cfg = config(&env);
        cfg.admin.require_auth();
        if env.storage().instance().has(&Key::Units) {
            panic_with_error!(&env, Error::AlreadyStarted);
        }
        let n = cfg.components.len();
        let mut zeros = Vec::new(&env);
        for _ in 0..n {
            zeros.push_back(0i128);
        }
        let p = price_all(&env, &cfg, &zeros);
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

    /// Order sMAG7 for `usd_in` dollars, held by the vault until it fills at the next live price.
    /// Works while the market is closed too: the order then fills after the reopening.
    pub fn place_buy(env: Env, user: Address, usd_in: i128) {
        user.require_auth();
        let cfg = config(&env);
        units(&env);
        if is_paused(&env) {
            panic_with_error!(&env, Error::Paused);
        }
        if usd_in <= 0 {
            panic_with_error!(&env, Error::ZeroAmount);
        }
        if usd_in > cfg.max_trade {
            panic_with_error!(&env, Error::TradeTooLarge);
        }
        if order(&env, &user).is_some() {
            panic_with_error!(&env, Error::OrderOpen);
        }
        let me = env.current_contract_address();
        token::Client::new(&env, &cfg.usd).transfer(&user, &me, &usd_in);
        set_pending_usd(&env, pending_usd(&env) + usd_in);
        let o = Order {
            buy: true,
            amount: usd_in,
            placed_at: env.ledger().timestamp(),
        };
        open_order(&env, &user, &o);
        bump(&env);
    }

    /// Order the sale of `shares` sMAG7, held by the vault until it fills at the next live price.
    pub fn place_sell(env: Env, user: Address, shares: i128) {
        user.require_auth();
        let cfg = config(&env);
        if shares <= 0 {
            panic_with_error!(&env, Error::ZeroAmount);
        }
        if order(&env, &user).is_some() {
            panic_with_error!(&env, Error::OrderOpen);
        }
        let nav = price_all(&env, &cfg, &units(&env)).nav;
        if shares * nav / PRICE_SCALE > cfg.max_trade {
            panic_with_error!(&env, Error::TradeTooLarge);
        }
        orbit7_sep41::transfer(&env, &user, &env.current_contract_address(), None, shares);
        let o = Order {
            buy: false,
            amount: shares,
            placed_at: env.ledger().timestamp(),
        };
        open_order(&env, &user, &o);
        bump(&env);
    }

    /// Cancel `user`'s open order and return its dollars or sMAG7. Not possible once a live price
    /// for the order has arrived: then it fills (anyone can call `settle`).
    pub fn cancel(env: Env, user: Address) {
        user.require_auth();
        let cfg = config(&env);
        let o = match order(&env, &user) {
            Some(o) => o,
            None => panic_with_error!(&env, Error::NoOrder),
        };
        let p = price_all(&env, &cfg, &units(&env));
        let st = clock(&env, &cfg);
        if is_ready(&cfg, &o, &p) && blocked(&cfg, &p, &st, env.ledger().timestamp()).is_none() {
            panic_with_error!(&env, Error::OrderReady);
        }
        close_order(&env, &user);
        give_back(&env, &cfg, &user, &o);
        Cancelled {
            user,
            buy: o.buy,
            amount: o.amount,
        }
        .publish(&env);
        bump(&env);
    }

    /// Fill up to `max` ready orders, oldest first, at the current live NAV. Anyone may call it.
    /// Returns how many orders it closed (filled or refunded); 0 while the market is closed or the
    /// prices are not live.
    pub fn settle(env: Env, max: u32) -> u32 {
        let cfg = config(&env);
        let st = clock(&env, &cfg);
        let p = price_all(&env, &cfg, &units(&env));
        if blocked(&cfg, &p, &st, env.ledger().timestamp()).is_some() {
            return 0;
        }
        let limit = max.min(MAX_FILLS_PER_CALL);
        let mut done = 0;
        for user in queue(&env).iter() {
            if done >= limit {
                break;
            }
            let o = order(&env, &user).unwrap();
            if is_ready(&cfg, &o, &p) {
                fill(&env, &cfg, &user, &o, p.nav);
                done += 1;
            }
        }
        if done > 0 {
            bump(&env);
        }
        done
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
        let equity = pool_assets(&env, &cfg) - liability(orbit7_sep41::total_supply(&env), p.nav);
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
        let me = env.current_contract_address();
        token::Client::new(&env, &cfg.usd).transfer(&user, &me, &usd_in);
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

    /// Burn LP shares for their part of the pool's equity. Reverts if holder claims would pass the
    /// cap.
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
        let assets = pool_assets(&env, &cfg);
        let liab = liability(orbit7_sep41::total_supply(&env), p.nav);
        let equity = assets - liab;
        if equity <= 0 {
            panic_with_error!(&env, Error::Insolvent);
        }
        let total = lp_supply(&env);
        let usd_out = lp_shares * equity / total;
        if liab > 0 && !within_cap(&cfg, assets - usd_out, liab) {
            panic_with_error!(&env, Error::ExposureCap);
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
    /// `rebalance_interval`, while the market is open and prices are live.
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

    /// Pause or resume new buys and LP deposits. Admin only. Sells, cancels and withdrawals stay
    /// open; buy orders already placed are refunded at settlement while paused.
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
        let st = clock(&env, &cfg);
        let b = blocked(&cfg, &p, &st, now);
        NavInfo {
            nav: p.nav,
            oldest_source_time: p.oldest,
            oldest_check: p.oldest_check,
            max_gap_bps: p.max_gap_bps,
            stretch_open: st.stretch_open,
            live: b.is_none(),
            blocked_by: b.map(|e| e as u32).unwrap_or(0),
            state: st.state,
            next_open: st.next_open,
            closes_at: st.closes_at,
            tradable: b.is_none() && !is_paused(&env),
        }
    }

    pub fn components(env: Env) -> Vec<Component> {
        let cfg = config(&env);
        let u = units(&env);
        let main = RelayClient::new(&env, &cfg.relay).quotes(&cfg.components);
        let p = price_all(&env, &cfg, &u);
        let mut out = Vec::new(&env);
        for i in 0..main.len() {
            let units = u.get(i).unwrap();
            let price = p.prices.get(i).unwrap();
            let check = p.checks.get(i).unwrap();
            let value = units * price / UNIT_SCALE;
            out.push_back(Component {
                symbol: cfg.components.get(i).unwrap(),
                units,
                price,
                check_price: check,
                gap_bps: gap_bps(price, check),
                value,
                weight_bps: if p.nav > 0 {
                    (value * BPS / p.nav) as u32
                } else {
                    0
                },
                source_time: main.get(i).unwrap().source_time,
            });
        }
        out
    }

    pub fn pool(env: Env) -> Pool {
        let cfg = config(&env);
        let assets = pool_assets(&env, &cfg);
        let supply = orbit7_sep41::total_supply(&env);
        let liab = match env.storage().instance().has(&Key::Units) {
            true => liability(supply, price_all(&env, &cfg, &units(&env)).nav),
            false => 0,
        };
        let equity = assets - liab;
        Pool {
            assets,
            liability: liab,
            lp_equity: equity,
            supply,
            lp_supply: lp_supply(&env),
            exposure_bps: if equity > 0 { liab * BPS / equity } else { -1 },
            pending_usd: pending_usd(&env),
            open_orders: queue(&env).len(),
            paused: is_paused(&env),
            last_rebalance: env
                .storage()
                .instance()
                .get(&Key::LastRebalance)
                .unwrap_or(0),
        }
    }

    /// `user`'s open order, if any.
    pub fn order(env: Env, user: Address) -> Option<Order> {
        order(&env, &user)
    }

    /// Whether `user`'s order would fill if `settle` ran now.
    pub fn order_ready(env: Env, user: Address) -> bool {
        let cfg = config(&env);
        match order(&env, &user) {
            None => false,
            Some(o) => {
                let p = price_all(&env, &cfg, &units(&env));
                let st = clock(&env, &cfg);
                is_ready(&cfg, &o, &p) && blocked(&cfg, &p, &st, env.ledger().timestamp()).is_none()
            }
        }
    }

    /// Accounts with an open order, oldest first.
    pub fn queue(env: Env) -> Vec<Address> {
        queue(&env)
    }

    /// The last `RECENT_FILLS` fills, newest first.
    pub fn recent_fills(env: Env) -> Vec<Fill> {
        env.storage()
            .instance()
            .get(&Key::Fills)
            .unwrap_or(Vec::new(&env))
    }

    /// sMAG7 a buy of `usd_in` would get at the current NAV (an estimate: orders fill later).
    pub fn quote_buy(env: Env, usd_in: i128) -> i128 {
        let cfg = config(&env);
        let nav = price_all(&env, &cfg, &units(&env)).nav;
        let fee = usd_in * cfg.fee_bps as i128 / BPS;
        (usd_in - fee) * PRICE_SCALE / nav
    }

    /// Dollars a sale of `shares` would get at the current NAV (an estimate: orders fill later).
    pub fn quote_sell(env: Env, shares: i128) -> i128 {
        let cfg = config(&env);
        let nav = price_all(&env, &cfg, &units(&env)).nav;
        let assets = pool_assets(&env, &cfg);
        let supply = orbit7_sep41::total_supply(&env);
        let mut gross = shares * nav / PRICE_SCALE;
        if supply > 0 && assets - liability(supply, nav) < 0 {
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
