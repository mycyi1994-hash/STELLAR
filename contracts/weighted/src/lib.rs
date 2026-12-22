//! Orbit7 index vault: sMAG7 or a custom weighted basket of approved US stocks.
//!
//! The vault does not hold shares. A buyer pays dollars (`usd`: any SEP-41 token; on testnet,
//! Circle's USDC through its Stellar Asset Contract) and receives sMAG7 at the index value (NAV); a
//! seller returns sMAG7 and receives dollars at NAV. Liquidity providers
//! (LPs) fund the pool and take the other side: when the index rises they owe holders more, when it
//! falls they keep the difference, and they collect every fee.
//!
//! Rules, all enforced here:
//! - **Orders fill at the next live price.** A buy or sell is placed as an order (dollars or sMAG7
//!   held by the vault) and fills only at a price the relayer confirmed at least `fill_delay` after
//!   the order. Nobody, the relayer included, can trade against a price they already know is old.
//!   Anyone may call `settle`. While the guard passes, an order is about to fill and cannot be
//!   cancelled; it can whenever the guard refuses the prices or cannot answer, and once it could
//!   have filled for `CANCEL_ANY_TIME_AFTER` and nobody settled it. One open order per account, worth at
//!   least `MIN_ORDER` ($1).
//! - **One order never blocks the others.** A sale to an account that cannot be paid still
//!   happens. Dollars that cannot be delivered, for it or for a refund, wait outside the pool for
//!   the owner's `cancel`.
//! - **Price guard.** Every price comes through `PriceGuard` (`orbit7-guard`), a separate contract
//!   any protocol can call. NAV uses the Chainlink tokenized-stock NAV feeds; every stock is checked
//!   against a second, independent feed (the US stock price). Fills and LP moves happen only while
//!   the guard passes all seven: the market is in session (`MarketClock`), every price was set in
//!   this session (never one frozen across a weekend, holiday or early close) and recently
//!   confirmed, and the two feeds agree within the guard's limit. Otherwise orders wait, and a
//!   `settle` that finds them waiting records why (`held`). Orders can be placed any time.
//! - **Limits.** One order moves at most `max_trade`. Holder claims (supply x NAV) may not exceed
//!   `cap_bps` of the LPs' equity; a buy that would pass it is refunded.
//! - **If the pool runs short** (the index rose more than LPs can pay), buys are refunded and every
//!   seller gets a pro-rata share of the pool instead of NAV.
//! - The admin can pause new buys and LP deposits. Sells, cancels and LP withdrawals cannot be paused.
//! - `rebalance` (anyone, at most every `rebalance_interval`) resets the units to their target weights at the
//!   current NAV. It does not change NAV.
#![no_std]

mod risk;
pub use risk::RiskInfo;

use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype,
    panic_with_error, token, Address, Env, IntoVal, String, Symbol, TryFromVal, Val, Vec,
};

/// NAV and prices use 8 decimals; the index token and dollars (USDC) use 7.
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
/// The smallest order, in dollars (7 decimals): $1.
pub const MIN_ORDER: i128 = 10_000_000;
/// Seconds from which an order that could have filled (its delay over, the guard passing) can be
/// cancelled at live prices: nobody settles it, so it is stuck.
pub const CANCEL_ANY_TIME_AFTER: u64 = 900;
/// LP shares the first deposit leaves locked for good ($0.10 of it), so no one can hold the whole
/// pool in a single share and round a later deposit down to it.
pub const LP_LOCKED: i128 = 1_000_000;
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
    /// USDC is off its $1 peg on the guard's dollar oracle.
    DollarOffPeg = 19,
    /// A price relay's relayer or move limit changed since the guard was deployed.
    RelayChanged = 20,
    /// An order worth less than `MIN_ORDER` ($1).
    TooSmall = 21,
    /// The dollars for a sell or a refund could not be delivered (no USDC trustline, usually).
    PayoutFailed = 22,
    /// An arithmetic result does not fit its integer type (or a division by zero).
    Overflow = 90,
}

/// `MarketClock::status`, as `PriceGuard` reports it. `state` 0 is open.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MarketStatus {
    pub state: u32,
    pub stretch_open: u64,
    pub closes_at: u64,
    pub next_open: u64,
}

/// `PriceGuard::verdict`: the prices of the components and whether they may be used.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Verdict {
    pub reason: u32,
    pub prices: Vec<i128>,
    pub checks: Vec<i128>,
    pub gaps: Vec<u32>,
    pub source_times: Vec<u64>,
    pub max_gap_bps: u32,
    pub oldest_source: u64,
    pub primary_confirmed: u64,
    pub oldest_confirmed: u64,
    pub check_oldest_source: u64,
    pub market: MarketStatus,
}

/// The subset of `PriceGuard` the vault calls.
#[contractclient(name = "GuardClient")]
pub trait Guard {
    fn verdict(env: Env, assets: Vec<Symbol>) -> Verdict;
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    pub admin: Address,
    pub usd: Address,
    /// `PriceGuard`: market hours, freshness and the second source, for every price used.
    pub guard: Address,
    pub components: Vec<Symbol>,
    pub launch_nav: i128,
    pub fee_bps: u32,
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
/// `exposure_bps` is holder claims over LP equity. Weighted launches exclude
/// the locked portion of assets (`risk_info().reserve_usd`) from LP equity.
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
    TargetWeights,
    LpSupply,
    Lp(Address),
    Order(Address),
    Queue,
    PendingUsd,
    /// When `settle` last found orders waiting and the guard refusing.
    HeldAt,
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

/// Dollars owed to `user`, for a sale (22) or a refunded buy, could not be delivered. They stay
/// under its order, out of the queue, until it calls `cancel`, once the account can hold them.
#[contractevent(topics = ["unpaid"], data_format = "vec")]
pub struct Unpaid {
    #[topic]
    pub user: Address,
    pub amount: i128,
    pub reason: u32,
}

/// `settle` found orders waiting and the guard refusing the prices. `reason` is an `Error` code
/// (4 market closed, 5 stale price, 9 the two sources disagree).
#[contractevent(topics = ["held"], data_format = "vec")]
pub struct Held {
    pub reason: u32,
    pub waiting: u32,
    pub max_gap_bps: u32,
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

/// The guard's verdict on the components, and NAV at those prices.
struct Priced {
    nav: i128,
    v: Verdict,
}

impl Priced {
    /// Why the prices cannot be used now, or None if they can.
    fn blocked(&self) -> Option<Error> {
        match self.v.reason {
            0 => None,
            4 => Some(Error::MarketClosed),
            5 => Some(Error::StalePrice),
            19 => Some(Error::DollarOffPeg),
            20 => Some(Error::RelayChanged),
            _ => Some(Error::PriceMismatch),
        }
    }
}

// ---- checked arithmetic ---------------------------------------------------------------------
// Every integer operation on amounts, prices and times goes through these, so an overflow
// reverts with `Error::Overflow` rather than a bare trap. Results equal the plain operators
// whenever those do not overflow (`checked_div` truncates toward zero, as `/` does).

fn overflow(env: &Env) -> ! {
    panic_with_error!(env, Error::Overflow)
}

pub(crate) fn add(env: &Env, a: i128, b: i128) -> i128 {
    a.checked_add(b).unwrap_or_else(|| overflow(env))
}

pub(crate) fn sub(env: &Env, a: i128, b: i128) -> i128 {
    a.checked_sub(b).unwrap_or_else(|| overflow(env))
}

pub(crate) fn mul(env: &Env, a: i128, b: i128) -> i128 {
    a.checked_mul(b).unwrap_or_else(|| overflow(env))
}

/// `a / b`. Every divisor here is non-zero by an earlier check or by construction; a zero one
/// reverts with `Error::Overflow` too.
pub(crate) fn div(env: &Env, a: i128, b: i128) -> i128 {
    a.checked_div(b).unwrap_or_else(|| overflow(env))
}

/// `a * b / c`, multiplied first as before.
pub(crate) fn mul_div(env: &Env, a: i128, b: i128, c: i128) -> i128 {
    div(env, mul(env, a, b), c)
}

/// The fee on `amount` at `fee_bps`, and what is left after it: `(fee, amount - fee)`.
fn take_fee(env: &Env, amount: i128, fee_bps: u32) -> (i128, i128) {
    let fee = mul_div(env, amount, fee_bps as i128, BPS);
    (fee, sub(env, amount, fee))
}

pub(crate) fn add_u64(env: &Env, a: u64, b: u64) -> u64 {
    a.checked_add(b).unwrap_or_else(|| overflow(env))
}

pub(crate) fn add_u32(env: &Env, a: u32, b: u32) -> u32 {
    a.checked_add(b).unwrap_or_else(|| overflow(env))
}

/// Entry `i` of a vector whose length the caller already matched, or `e` if it is missing.
fn at<T>(env: &Env, v: &Vec<T>, i: u32, e: Error) -> T
where
    T: IntoVal<Env, Val> + TryFromVal<Env, Val>,
{
    v.get(i).unwrap_or_else(|| panic_with_error!(env, e))
}

fn config(env: &Env) -> Config {
    env.storage()
        .instance()
        .get(&Key::Config)
        .unwrap_or_else(|| panic_with_error!(env, Error::NotStarted))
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
    let v = GuardClient::new(env, &cfg.guard).verdict(&cfg.components);
    let nav = nav_of(units, &v).unwrap_or_else(|| overflow(env));
    Priced { nav, v }
}

/// NAV of `units` at the verdict's prices, `None` if it does not fit.
fn nav_of(units: &Vec<i128>, v: &Verdict) -> Option<i128> {
    let mut nav = 0i128;
    for (u, p) in units.iter().zip(v.prices.iter()) {
        nav = nav.checked_add(u.checked_mul(p)?.checked_div(UNIT_SCALE)?)?;
    }
    Some(nav)
}

/// While the guard passes prices the vault can use: the earliest time it may have done so without a
/// break, as far as the vault knows (the session's opening, or the last `settle` that found it
/// refusing). None while it refuses or cannot answer.
fn passing_since(env: &Env, cfg: &Config) -> Option<u64> {
    let Ok(Ok(v)) = GuardClient::new(env, &cfg.guard).try_verdict(&cfg.components) else {
        return None;
    };
    if v.reason != 0 || nav_of(&units(env), &v).is_none() {
        return None;
    }
    let held: u64 = env.storage().instance().get(&Key::HeldAt).unwrap_or(0);
    Some(v.market.stretch_open.max(held))
}

/// Prices for an action that needs the market open and every price live.
fn live_prices(env: &Env, cfg: &Config) -> Priced {
    let p = price_all(env, cfg, &units(env));
    if let Some(e) = p.blocked() {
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
    let held = token::Client::new(env, &cfg.usd).balance(&env.current_contract_address());
    sub(env, held, pending_usd(env))
}

fn liability(env: &Env, supply: i128, nav: i128) -> i128 {
    mul_div(env, supply, nav, PRICE_SCALE)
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
fn within_cap(env: &Env, cap_bps: u32, equity: i128, liab: i128) -> bool {
    equity > 0 && mul(env, liab, BPS) <= mul(env, equity, cap_bps as i128)
}

mod basket;

fn target_units(env: &Env, n: u32, nav: i128, prices: &Vec<i128>) -> Vec<i128> {
    let mut out = Vec::new(env);
    let weights: Option<Vec<u32>> = env.storage().instance().get(&Key::TargetWeights);
    if prices.len() != n {
        panic_with_error!(env, Error::BadPrice);
    }
    for (i, p) in prices.iter().enumerate() {
        if p <= 0 {
            panic_with_error!(env, Error::BadPrice);
        }
        let scaled = mul(env, nav, UNIT_SCALE);
        let allocation = match &weights {
            Some(w) => {
                let weight = at(env, w, i as u32, Error::InvalidConfig);
                mul_div(env, scaled, weight as i128, BPS)
            }
            None => div(env, scaled, n as i128),
        };
        if allocation < p {
            panic_with_error!(env, Error::BadPrice);
        }
        out.push_back(div(env, allocation, p));
    }
    out
}

fn order(env: &Env, user: &Address) -> Option<Order> {
    env.storage().persistent().get(&Key::Order(user.clone()))
}

fn keep_order(env: &Env, user: &Address) {
    env.storage()
        .persistent()
        .extend_ttl(&Key::Order(user.clone()), TTL_THRESHOLD, TTL_EXTEND);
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
    env.events().publish_event(&OrderPlaced {
        user: user.clone(),
        buy: o.buy,
        amount: o.amount,
    });
}

fn close_order(env: &Env, user: &Address) {
    env.storage().persistent().remove(&Key::Order(user.clone()));
    leave_queue(env, user);
}

fn leave_queue(env: &Env, user: &Address) {
    let mut q = queue(env);
    if let Some(i) = q.first_index_of(user) {
        q.remove(i);
    }
    env.storage().instance().set(&Key::Queue, &q);
}

/// Pay dollars to `to`, or false if the dollar contract refuses (an account with no trustline, a
/// frozen one). `settle` uses this, so one account that cannot be paid never stops the others.
fn try_pay(env: &Env, cfg: &Config, to: &Address, amount: i128) -> bool {
    matches!(
        token::Client::new(env, &cfg.usd).try_transfer(
            &env.current_contract_address(),
            to,
            &amount
        ),
        Ok(Ok(()))
    )
}

/// Pay a seller, or, if the dollars cannot be delivered, keep them for its `cancel`. The sale
/// stands either way: if it were undone, a seller could choose after seeing the price, by making
/// its own account unpayable.
fn pay_or_keep(env: &Env, cfg: &Config, user: &Address, amount: i128) {
    if amount <= 0 || try_pay(env, cfg, user, amount) {
        return;
    }
    env.storage().persistent().set(
        &Key::Order(user.clone()),
        &Order {
            buy: true,
            amount,
            placed_at: env.ledger().timestamp(),
        },
    );
    keep_order(env, user);
    set_pending_usd(env, add(env, pending_usd(env), amount));
    env.events().publish_event(&Unpaid {
        user: user.clone(),
        amount,
        reason: Error::PayoutFailed as u32,
    });
}

/// Close an order without a fill and return what it holds. Tokens always go back. Dollars that
/// cannot be delivered stay with the order, out of the queue, for its owner to `cancel`.
fn refund(env: &Env, cfg: &Config, user: &Address, o: &Order, reason: Error) {
    if o.buy {
        if !try_pay(env, cfg, user, o.amount) {
            leave_queue(env, user);
            env.events().publish_event(&Unpaid {
                user: user.clone(),
                amount: o.amount,
                reason: reason as u32,
            });
            return;
        }
        set_pending_usd(env, sub(env, pending_usd(env), o.amount));
    } else {
        orbit7_sep41::transfer(env, &env.current_contract_address(), user, None, o.amount);
    }
    close_order(env, user);
    env.events().publish_event(&Refunded {
        user: user.clone(),
        buy: o.buy,
        amount: o.amount,
        reason: reason as u32,
    });
}

fn record(env: &Env, f: Fill, fee: i128) {
    env.events().publish_event(&Filled {
        user: f.user.clone(),
        buy: f.buy,
        usd: f.usd,
        shares: f.shares,
        fee,
        nav: f.nav,
    });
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
fn fill(env: &Env, cfg: &Config, user: &Address, o: &Order, nav: i128, gap: u32) {
    let me = env.current_contract_address();
    let now = env.ledger().timestamp();
    let assets = pool_assets(env, cfg);
    let supply = orbit7_sep41::total_supply(env);
    let claims = liability(env, supply, nav);
    let policy = risk::info(env, cfg, assets, claims, gap);
    if o.buy {
        if is_paused(env) {
            return refund(env, cfg, user, o, Error::Paused);
        }
        if sub(env, sub(env, assets, claims), policy.reserve_usd) <= 0 {
            return refund(env, cfg, user, o, Error::Insolvent);
        }
        let (fee, net) = take_fee(env, o.amount, policy.buy_fee_bps);
        let shares = mul_div(env, net, PRICE_SCALE, nav);
        if shares <= 0 {
            return refund(env, cfg, user, o, Error::ZeroAmount);
        }
        let supply_after = add(env, supply, shares);
        let claims_after = liability(env, supply_after, nav);
        let gross_after = sub(env, add(env, assets, o.amount), claims_after);
        if !within_cap(
            env,
            policy.issue_cap_bps,
            sub(env, gross_after, policy.retained(env, fee)),
            claims_after,
        ) {
            return refund(env, cfg, user, o, Error::ExposureCap);
        }
        close_order(env, user);
        set_pending_usd(env, sub(env, pending_usd(env), o.amount));
        orbit7_sep41::mint(env, user, shares);
        policy.settle(env, fee, gross_after, supply_after);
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
        let mut gross = mul_div(env, o.amount, nav, PRICE_SCALE);
        if sub(env, assets, claims) < 0 {
            gross = mul_div(env, o.amount, assets, supply);
        }
        if gross > cfg.max_trade {
            return refund(env, cfg, user, o, Error::TradeTooLarge);
        }
        let (fee, usd_out) = take_fee(env, gross, cfg.fee_bps);
        close_order(env, user);
        orbit7_sep41::burn_unchecked(env, &me, o.amount);
        pay_or_keep(env, cfg, user, usd_out);
        let remaining = sub(env, supply, o.amount);
        let left = sub(env, assets, usd_out);
        policy.settle(
            env,
            fee,
            sub(env, left, liability(env, remaining, nav)),
            remaining,
        );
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

fn is_ready(env: &Env, cfg: &Config, o: &Order, p: &Priced) -> bool {
    p.v.primary_confirmed >= add_u64(env, o.placed_at, cfg.fill_delay)
}

fn launch(env: &Env, cfg: &Config, weighted: bool) {
    let n = cfg.components.len();
    let mut zeros = Vec::new(env);
    for _ in cfg.components.iter() {
        zeros.push_back(0i128);
    }
    let p = price_all(env, cfg, &zeros);
    if weighted {
        if let Some(reason) = p.blocked() {
            panic_with_error!(env, reason);
        }
    }
    if env.ledger().timestamp() > add_u64(env, p.v.oldest_source, LAUNCH_MAX_AGE) {
        panic_with_error!(env, Error::StalePrice);
    }
    let u = target_units(env, n, cfg.launch_nav, &p.v.prices);
    env.storage().instance().set(&Key::Units, &u);
    env.storage()
        .instance()
        .set(&Key::LastRebalance, &env.ledger().timestamp());
    env.events().publish_event(&Rebalanced {
        nav: cfg.launch_nav,
        units: u,
    });
    bump(env);
}

#[contractimpl]
impl IndexVault {
    pub fn __constructor(env: Env, cfg: Config) {
        let n = cfg.components.len();
        if n == 0
            || cfg.launch_nav <= 0
            || cfg.fee_bps > 500
            || cfg.fill_delay == 0
            || cfg.max_trade < MIN_ORDER
            || cfg.cap_bps == 0
            || cfg.cap_bps > 10_000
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
        launch(&env, &cfg, false);
    }

    /// Launch a custom vault once, with immutable targets summing to 10,000 basis points.
    /// The first allocation, like subsequent rebalances, requires a live guard verdict.
    pub fn start_weighted(env: Env, symbol: String, weights_bps: Vec<u32>) {
        let cfg = config(&env);
        cfg.admin.require_auth();
        if env.storage().instance().has(&Key::Units) {
            panic_with_error!(&env, Error::AlreadyStarted);
        }
        if !basket::valid(&env, &symbol, &cfg.components, &weights_bps) {
            panic_with_error!(&env, Error::InvalidConfig);
        }
        env.storage()
            .instance()
            .set(&Key::TargetWeights, &weights_bps);
        orbit7_sep41::init_metadata(
            &env,
            String::from_str(&env, "Orbit7 Custom Index"),
            symbol,
            7,
        );
        risk::enable(&env);
        launch(&env, &cfg, true);
    }

    /// None means exact equal weighting, without rounding targets to basis points.
    pub fn target_weights(env: Env) -> Option<Vec<u32>> {
        env.storage().instance().get(&Key::TargetWeights)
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
        if usd_in < MIN_ORDER {
            panic_with_error!(&env, Error::TooSmall);
        }
        if usd_in > cfg.max_trade {
            panic_with_error!(&env, Error::TradeTooLarge);
        }
        if order(&env, &user).is_some() {
            panic_with_error!(&env, Error::OrderOpen);
        }
        let me = env.current_contract_address();
        token::Client::new(&env, &cfg.usd).transfer(&user, &me, &usd_in);
        set_pending_usd(&env, add(&env, pending_usd(&env), usd_in));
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
        let value = mul_div(&env, shares, nav, PRICE_SCALE);
        if value > cfg.max_trade {
            panic_with_error!(&env, Error::TradeTooLarge);
        }
        if value < MIN_ORDER {
            panic_with_error!(&env, Error::TooSmall);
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

    /// Cancel `user`'s open order and return its dollars or tokens. Not while the guard passes: the
    /// order is then about to fill (anyone can call `settle`). Always possible when the guard
    /// refuses the prices or cannot answer, once the order could have filled for
    /// `CANCEL_ANY_TIME_AFTER`, and for dollars that could not be delivered.
    pub fn cancel(env: Env, user: Address) {
        user.require_auth();
        let cfg = config(&env);
        let o = match order(&env, &user) {
            Some(o) => o,
            None => panic_with_error!(&env, Error::NoOrder),
        };
        // A guard that fails is no price: a broken feed never keeps an order from its owner.
        if queue(&env).contains(&user) {
            if let Some(opened) = passing_since(&env, &cfg) {
                let first = o.placed_at.saturating_add(cfg.fill_delay).max(opened);
                if env.ledger().timestamp() < first.saturating_add(CANCEL_ANY_TIME_AFTER) {
                    panic_with_error!(&env, Error::OrderReady);
                }
            }
        }
        close_order(&env, &user);
        let me = env.current_contract_address();
        if o.buy {
            set_pending_usd(&env, sub(&env, pending_usd(&env), o.amount));
            token::Client::new(&env, &cfg.usd).transfer(&me, &user, &o.amount);
        } else {
            orbit7_sep41::transfer(&env, &me, &user, None, o.amount);
        }
        env.events().publish_event(&Cancelled {
            user,
            buy: o.buy,
            amount: o.amount,
        });
        bump(&env);
    }

    /// Fill up to `max` ready orders, oldest first, at the current live NAV. Anyone may call it.
    /// Returns how many orders it closed (filled or refunded). While the guard refuses the prices it
    /// fills nothing and, if orders are waiting, records why (`held`).
    pub fn settle(env: Env, max: u32) -> u32 {
        let cfg = config(&env);
        let p = price_all(&env, &cfg, &units(&env));
        let q = queue(&env);
        // Orders live in persistent storage. Every settle call, filled or held, extends the
        // queued ones so a long refusal cannot archive an order and stall the queue.
        for user in q.iter() {
            keep_order(&env, &user);
        }
        if let Some(e) = p.blocked() {
            let waiting = q.len();
            if waiting > 0 {
                env.storage()
                    .instance()
                    .set(&Key::HeldAt, &env.ledger().timestamp());
                env.events().publish_event(&Held {
                    reason: e as u32,
                    waiting,
                    max_gap_bps: p.v.max_gap_bps,
                });
            }
            return 0;
        }
        let limit = max.min(MAX_FILLS_PER_CALL);
        let mut done = 0;
        for user in q.iter() {
            if done >= limit {
                break;
            }
            // Every account in the queue has an order.
            let o = order(&env, &user).unwrap_or_else(|| panic_with_error!(&env, Error::NoOrder));
            if is_ready(&env, &cfg, &o, &p) {
                fill(&env, &cfg, &user, &o, p.nav, p.v.max_gap_bps);
                done = add_u32(&env, done, 1);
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
        // LP shares are priced on gross equity (assets less claims), the same basis as
        // `lp_withdraw`. The fee reserve belongs to the LPs who earned it: pricing on equity
        // net of the reserve would sell new shares at a discount to it.
        let claims = liability(&env, orbit7_sep41::total_supply(&env), p.nav);
        let gross = sub(&env, pool_assets(&env, &cfg), claims);
        let total = lp_supply(&env);
        let minted = if total == 0 {
            // A first LP may not walk into an existing deficit.
            if gross < 0 {
                panic_with_error!(&env, Error::Insolvent);
            }
            if usd_in < MIN_ORDER {
                panic_with_error!(&env, Error::TooSmall);
            }
            sub(&env, usd_in, LP_LOCKED)
        } else {
            if gross <= 0 {
                panic_with_error!(&env, Error::Insolvent);
            }
            mul_div(&env, usd_in, total, gross)
        };
        if minted <= 0 {
            panic_with_error!(&env, Error::ZeroAmount);
        }
        let me = env.current_contract_address();
        token::Client::new(&env, &cfg.usd).transfer(&user, &me, &usd_in);
        set_lp_balance(&env, &user, add(&env, lp_balance(&env, &user), minted));
        env.storage().instance().set(
            &Key::LpSupply,
            &add(&env, if total == 0 { LP_LOCKED } else { total }, minted),
        );
        env.events().publish_event(&LpAdded {
            user,
            usd_in,
            lp_shares: minted,
        });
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
        let liab = liability(&env, orbit7_sep41::total_supply(&env), p.nav);
        let gross = sub(&env, assets, liab);
        if gross <= 0 {
            panic_with_error!(&env, Error::Insolvent);
        }
        let total = lp_supply(&env);
        let owed = mul(&env, lp_shares, gross);
        let usd_out = div(&env, owed, total);
        // The leaver takes their part of the reserve. What stays must still cover the claims
        // within the cap without counting the remaining reserve.
        let keep = sub(&env, total, lp_shares);
        let reserve_after = mul_div(&env, risk::locked_now(&env, assets, liab), keep, total);
        if liab > 0 {
            let left = sub(&env, sub(&env, gross, usd_out), reserve_after);
            if !within_cap(&env, cfg.cap_bps, left, liab) {
                panic_with_error!(&env, Error::ExposureCap);
            }
        }
        risk::shrink(&env, keep, total);
        set_lp_balance(&env, &user, sub(&env, mine, lp_shares));
        env.storage().instance().set(&Key::LpSupply, &keep);
        token::Client::new(&env, &cfg.usd).transfer(
            &env.current_contract_address(),
            &user,
            &usd_out,
        );
        env.events().publish_event(&LpRemoved {
            user,
            lp_shares,
            usd_out,
        });
        bump(&env);
        usd_out
    }

    /// Reset the units to target weights at the current NAV. Anyone, at most every
    /// `rebalance_interval`, while the market is open and prices are live.
    pub fn rebalance(env: Env) -> i128 {
        let cfg = config(&env);
        let last: u64 = env
            .storage()
            .instance()
            .get(&Key::LastRebalance)
            .unwrap_or(0);
        let now = env.ledger().timestamp();
        if now < add_u64(&env, last, cfg.rebalance_interval) {
            panic_with_error!(&env, Error::RebalanceTooSoon);
        }
        let p = live_prices(&env, &cfg);
        let u = target_units(&env, cfg.components.len(), p.nav, &p.v.prices);
        env.storage().instance().set(&Key::Units, &u);
        env.storage().instance().set(&Key::LastRebalance, &now);
        let nav = price_all(&env, &cfg, &u).nav;
        env.events().publish_event(&Rebalanced { nav, units: u });
        bump(&env);
        nav
    }

    /// Pause or resume new buys and LP deposits. Admin only. Sells, cancels and withdrawals stay
    /// open; buy orders already placed are refunded at settlement while paused.
    pub fn set_paused(env: Env, paused: bool) {
        config(&env).admin.require_auth();
        env.storage().instance().set(&Key::Paused, &paused);
        env.events().publish_event(&PausedSet { paused });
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
        let p = price_all(&env, &cfg, &units(&env));
        let b = p.blocked();
        let st = p.v.market;
        NavInfo {
            nav: p.nav,
            oldest_source_time: p.v.oldest_source,
            oldest_check: p.v.oldest_confirmed,
            max_gap_bps: p.v.max_gap_bps,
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
        let p = price_all(&env, &cfg, &u);
        let mut out = Vec::new(&env);
        for (i, units) in u.iter().enumerate() {
            // The verdict and the components have one entry per unit.
            let i = i as u32;
            let price = at(&env, &p.v.prices, i, Error::BadPrice);
            let check = at(&env, &p.v.checks, i, Error::BadPrice);
            let value = mul_div(&env, units, price, UNIT_SCALE);
            out.push_back(Component {
                symbol: at(&env, &cfg.components, i, Error::InvalidConfig),
                units,
                price,
                check_price: check,
                gap_bps: at(&env, &p.v.gaps, i, Error::BadPrice),
                value,
                weight_bps: if p.nav > 0 {
                    mul_div(&env, value, BPS, p.nav) as u32
                } else {
                    0
                },
                source_time: at(&env, &p.v.source_times, i, Error::BadPrice),
            });
        }
        out
    }

    pub fn pool(env: Env) -> Pool {
        let cfg = config(&env);
        let assets = pool_assets(&env, &cfg);
        let supply = orbit7_sep41::total_supply(&env);
        let liab = match env.storage().instance().has(&Key::Units) {
            true => liability(&env, supply, price_all(&env, &cfg, &units(&env)).nav),
            false => 0,
        };
        // LP shares redeem against gross equity. The exposure uses equity net of the locked
        // reserve, as the cap checks do.
        let equity = risk::equity(&env, assets, liab);
        Pool {
            assets,
            liability: liab,
            lp_equity: sub(&env, assets, liab),
            supply,
            lp_supply: lp_supply(&env),
            exposure_bps: if equity > 0 {
                mul_div(&env, liab, BPS, equity)
            } else {
                -1
            },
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
                is_ready(&env, &cfg, &o, &p) && p.blocked().is_none() && queue(&env).contains(&user)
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

    /// Indicative policy at the current prices. Checked again before every fill.
    pub fn risk_info(env: Env) -> RiskInfo {
        let cfg = config(&env);
        let p = price_all(&env, &cfg, &units(&env));
        risk::info(
            &env,
            &cfg,
            pool_assets(&env, &cfg),
            liability(&env, orbit7_sep41::total_supply(&env), p.nav),
            p.v.max_gap_bps,
        )
    }

    /// sMAG7 a buy of `usd_in` would get at the current NAV (an estimate: orders fill later).
    pub fn quote_buy(env: Env, usd_in: i128) -> i128 {
        let cfg = config(&env);
        let p = price_all(&env, &cfg, &units(&env));
        let nav = p.nav;
        let policy = risk::info(
            &env,
            &cfg,
            pool_assets(&env, &cfg),
            liability(&env, orbit7_sep41::total_supply(&env), nav),
            p.v.max_gap_bps,
        );
        let (_, net) = take_fee(&env, usd_in, policy.buy_fee_bps);
        mul_div(&env, net, PRICE_SCALE, nav)
    }

    /// Dollars a sale of `shares` would get at the current NAV (an estimate: orders fill later).
    pub fn quote_sell(env: Env, shares: i128) -> i128 {
        let cfg = config(&env);
        let nav = price_all(&env, &cfg, &units(&env)).nav;
        let assets = pool_assets(&env, &cfg);
        let supply = orbit7_sep41::total_supply(&env);
        let mut gross = mul_div(&env, shares, nav, PRICE_SCALE);
        if supply > 0 && sub(&env, assets, liability(&env, supply, nav)) < 0 {
            gross = mul_div(&env, shares, assets, supply);
        }
        take_fee(&env, gross, cfg.fee_bps).1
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
        mul_div(&env, lp_balance(&env, &who), pool.lp_equity, total)
    }
}

#[cfg(test)]
mod test;
