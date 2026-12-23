//! Orbit7 index vault: sMAG7, one token that follows an equal-weight basket of seven US stocks.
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
//!   cancelled: its owner could otherwise watch the market for the seconds before the fill and
//!   take back only the orders that lose. It can be cancelled whenever the guard refuses the
//!   prices or cannot answer (a closed market, a broken feed), and once it could have filled for
//!   `CANCEL_ANY_TIME_AFTER` and nobody settled it.
//! - **One order never blocks the others.** If a seller cannot be paid (an account with no USDC
//!   trustline), the sale still happens; if a refunded buyer cannot take the dollars back, the
//!   order still closes. Either way the dollars wait, outside the pool, for the owner's `cancel`.
//!   One open order per account, and every order is worth at least `MIN_ORDER` ($1): a buy pays
//!   at least $1, a sell is worth at least $1 at the NAV when it is placed (`TooSmall`).
//! - **Price guard.** Every price comes through `PriceGuard` (`orbit7-guard`), a separate contract
//!   any protocol can call. Every price it passes was signed by Chainlink's nodes and agrees with a
//!   second source. Fills and LP moves happen only while the guard passes all seven: the market is
//!   in session (`MarketClock`) and trading, every price is from this session (never one frozen
//!   across a weekend, holiday or early close) and recently confirmed. Otherwise orders wait, and a
//!   `settle` that finds them waiting records why (`held`, with the reason's code and name). A
//!   `settle` that closes orders records which two sources priced each stock (`priced`). Orders
//!   can be placed any time, and every `settle` keeps the queued orders from expiring.
//! - **Limits.** One order moves at most `max_trade`. Holder claims (supply x NAV) may not exceed
//!   `cap_bps` of the LPs' equity; a buy that would pass it is refunded.
//! - **If the pool runs short** (the index rose more than LPs can pay), buys are refunded and every
//!   seller gets a pro-rata share of the pool instead of NAV.
//! - **An LP move pays the trade fee on the index exposure it shifts.** A deposit takes over a
//!   share of what holders are owed, and a withdrawal hands one back; `fee_bps` of that share goes
//!   to the other LPs. A pool that owes holders nothing charges nothing. LP moves are instant and
//!   priced at the current NAV, so without it an LP could step out and back in around a known
//!   price change, or in and out around a known fill, at the others' expense and for free, where a
//!   trader moving the same exposure pays the fee.
//! - The admin can pause new buys and LP deposits. Sells, cancels and LP withdrawals cannot be paused.
//! - **A stock split.** The admin announces it at least `SPLIT_NOTICE` ahead (`schedule_split`).
//!   The units change by the split ratio at the first use after that time at which the guard's
//!   price has itself jumped by the ratio from its last one, so NAV does not jump. While a price is
//!   near neither the old level nor the new one, orders wait (`SplitUnclear`), for as long as it
//!   takes. The admin then ends the announcement (`end_split`), or anyone a day later, and the units
//!   follow the level the price is nearer to: the price decides, not the caller. Announcing a split
//!   that does not happen changes nothing, unless the stock then moves most of the way to the
//!   announced level by itself.
//! - `rebalance` (anyone, at most every `rebalance_interval`) resets the units to equal weight at the
//!   current NAV. It does not change NAV.
#![no_std]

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
/// The smallest order, in dollars (7 decimals): $1. A buy pays at least this; a sell is worth at
/// least this at the NAV when it is placed. Filling the queue takes real money, not dust.
pub const MIN_ORDER: i128 = 10_000_000;
/// Orders one `settle` call processes at most.
pub const MAX_FILLS_PER_CALL: u32 = 10;
/// Seconds from which an order that could have filled (its delay over, the guard passing) can be
/// cancelled at live prices: nobody settles it, so it is stuck.
pub const CANCEL_ANY_TIME_AFTER: u64 = 900;
/// Fills kept for anyone to read.
pub const RECENT_FILLS: u32 = 10;
/// LP shares the first deposit leaves locked for good ($0.10 of it). With them outstanding, no one
/// can hold the whole pool in a single share and round a later deposit down to it.
pub const LP_LOCKED: i128 = 1_000_000;
/// Seconds of notice before an announced split can take effect.
pub const SPLIT_NOTICE: u64 = 86_400;
/// How far ahead a split may be announced.
pub const SPLIT_WINDOW: u64 = 7 * 86_400;
/// How long after its time an unclear split waits for the admin before anyone may end it.
pub const SPLIT_PATIENCE: u64 = 86_400;
/// How close to its last price before the split, or to that price divided by the ratio, a stock must
/// be for the vault to tell whether the split has happened. The two bands never touch: a ratio is
/// at least 3:2.
pub const SPLIT_BAND_BPS: i128 = 1_000;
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
    /// An order worth less than `MIN_ORDER` ($1).
    TooSmall = 21,
    /// The dollars for a sell or a refund could not be delivered (no USDC trustline, usually).
    PayoutFailed = 22,
    /// A split is announced and the price does not say whether it has happened: prices wait.
    SplitUnclear = 23,
    /// The calendar says the market is open, but no signed price has moved since it should have
    /// opened.
    NotTrading = 24,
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
    pub regular_open: u64,
    pub last_regular_open: u64,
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

/// `PriceGuard`'s per-stock pick: the source whose price is used (0 primary, 1 witness, 2 check,
/// 3 none), the source that agreed with it, and a bit `1 << source` for each fresh source.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Pick {
    pub price: u32,
    pub check: u32,
    pub fresh: u32,
}

/// The subset of `PriceGuard` the vault calls.
#[contractclient(name = "GuardClient")]
pub trait Guard {
    fn verdict(env: Env, assets: Vec<Symbol>) -> Verdict;
    /// `verdict` plus each stock's `Pick`, from one read of the sources.
    fn verdict_and_sources(env: Env, assets: Vec<Symbol>) -> (Verdict, Vec<Pick>);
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
    /// The token's name and symbol (SEP-41), such as "Orbit7 MAG7 Index" and "sMAG7": one vault
    /// per basket, from seven stocks down to a single one.
    pub name: String,
    pub symbol: String,
}

/// The longest token name and symbol a vault takes.
pub const MAX_NAME: u32 = 32;
pub const MAX_SYMBOL: u32 = 12;

/// An announced stock split: `num` new shares for every `den` old ones, from `at` on.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Split {
    pub symbol: Symbol,
    pub num: u32,
    pub den: u32,
    /// The stock's last price before the split (8 decimals): the guard's at the announcement, then
    /// at every `settle` until the split takes effect.
    pub price_before: i128,
    pub at: u64,
}

impl Split {
    /// The last price before the split, divided by the ratio.
    fn level_after(&self) -> Option<i128> {
        self.price_before
            .checked_mul(self.den as i128)?
            .checked_div(self.num as i128)
    }

    /// Units per share after the split.
    fn scale(&self, units: i128) -> Option<i128> {
        units
            .checked_mul(self.num as i128)?
            .checked_div(self.den as i128)
    }

    /// Whether `p` is nearer to the level after the split than to the one before it. Nearer as a
    /// ratio: the line between them is the geometric mean, `p * p == before * after`.
    fn happened(&self, p: i128) -> Option<bool> {
        let line = self.price_before.checked_mul(self.level_after()?)?;
        let square = p.checked_mul(p)?;
        Some(if self.num > self.den {
            square < line
        } else {
            square > line
        })
    }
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
    /// 0 live; else the `Error` code that blocks fills (4 closed, 5 stale, 9 mismatch, 19 dollar
    /// off its peg, 23 an announced split is unclear, 24 the market is not trading).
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
    /// When `settle` last found orders waiting and the guard refusing.
    HeldAt,
    Fills,
    Split,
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

/// An order closed without a fill, its dollars or sMAG7 returned. `reason` is an `Error` code and
/// `reason_name` the same in words (`exposure_cap`, `insolvent`, `paused`, ...), so an explorer
/// shows why. `reason_name` is last, so readers of the first three fields are unaffected.
#[contractevent(topics = ["refund"], data_format = "vec")]
pub struct Refunded {
    #[topic]
    pub user: Address,
    pub buy: bool,
    pub amount: i128,
    pub reason: u32,
    pub reason_name: Symbol,
}

/// Dollars owed to `user`, for a sale (`payout_failed`) or a refunded buy, could not be delivered.
/// They stay under its order, out of the queue, until it calls `cancel`, once the account can hold
/// them.
#[contractevent(topics = ["unpaid"], data_format = "vec")]
pub struct Unpaid {
    #[topic]
    pub user: Address,
    pub amount: i128,
    pub reason: u32,
    pub reason_name: Symbol,
}

/// `settle` found orders waiting and the guard refusing the prices. `reason` is an `Error` code
/// (4 market closed, 5 stale price, 9 no two sources agree, 19 dollar off its peg, 24 not trading)
/// and `reason_name` the same in words (`market_closed`, `stale_price`, `price_mismatch`,
/// `dollar_off_peg`, `not_trading`). `reason_name` is last, so readers of the
/// first three fields are unaffected.
#[contractevent(topics = ["held"], data_format = "vec")]
pub struct Held {
    pub reason: u32,
    pub waiting: u32,
    pub max_gap_bps: u32,
    pub reason_name: Symbol,
}

/// `settle` closed orders at `nav`. For each stock (in `stocks` order), the two sources that
/// agreed on its price, the one whose price is used first: `primary_witness`, `check_witness`, ...
#[contractevent(topics = ["priced"], data_format = "map")]
pub struct PricedBy {
    pub nav: i128,
    pub stocks: Vec<Symbol>,
    pub sources: Vec<Symbol>,
}

#[contractevent(topics = ["lp_add"], data_format = "vec")]
pub struct LpAdded {
    #[topic]
    pub user: Address,
    pub usd_in: i128,
    pub lp_shares: i128,
    /// The fee on the exposure taken over, left in the pool.
    pub fee: i128,
}

#[contractevent(topics = ["lp_remove"], data_format = "vec")]
pub struct LpRemoved {
    #[topic]
    pub user: Address,
    pub lp_shares: i128,
    /// Dollars paid out, after the fee.
    pub usd_out: i128,
    /// The fee on the exposure handed back, left in the pool for the LPs who stay.
    pub fee: i128,
}

#[contractevent(topics = ["rebalance"], data_format = "vec")]
pub struct Rebalanced {
    pub nav: i128,
    pub units: Vec<i128>,
}

#[contractevent(topics = ["split_set"], data_format = "vec")]
pub struct SplitScheduled {
    #[topic]
    pub symbol: Symbol,
    pub num: u32,
    pub den: u32,
    pub at: u64,
}

/// The announcement ended without the split taking effect.
#[contractevent(topics = ["split_off"], data_format = "single-value")]
pub struct SplitEnded {
    pub symbol: Symbol,
}

/// The split took effect: the stock's new units per share, at `nav`.
#[contractevent(topics = ["split"], data_format = "vec")]
pub struct SplitApplied {
    #[topic]
    pub symbol: Symbol,
    pub num: u32,
    pub den: u32,
    pub units: i128,
    pub nav: i128,
}

#[contractevent(topics = ["paused"], data_format = "single-value")]
pub struct PausedSet {
    pub paused: bool,
}

#[contract]
pub struct IndexVault;

orbit7_sep41::impl_sep41!(IndexVault);

/// The guard's verdict on the components, which sources priced each, and NAV at those prices
/// (`None` if it does not fit an i128). `units` are the units NAV used: the stored ones, or those
/// after an announced split whose new price has arrived.
struct Priced {
    nav: Option<i128>,
    units: Vec<i128>,
    split: SplitStep,
    v: Verdict,
    picks: Vec<Pick>,
}

/// What an announced split means at the prices just read.
enum SplitStep {
    /// None announced, or it does not matter now.
    None,
    /// Not in the price yet: remember this one as the last before the split.
    Before(Split),
    /// The price has jumped by the ratio: the units change with it.
    Done(Split),
    /// The price is near neither level, or has jumped before the announced time.
    Unclear,
}

impl Priced {
    /// Why the prices cannot be used now, or None if they can. Prices whose NAV does not fit are
    /// held with `Overflow`, never filled at.
    fn blocked(&self) -> Option<Error> {
        refusal(&self.v).or(match self.split {
            SplitStep::Unclear => Some(Error::SplitUnclear),
            _ if self.nav.is_none() => Some(Error::Overflow),
            _ => None,
        })
    }

    /// NAV, failing with `Overflow` if it does not fit.
    fn nav(&self, env: &Env) -> i128 {
        self.nav
            .unwrap_or_else(|| panic_with_error!(env, Error::Overflow))
    }
}

/// The guard's reason for refusing its prices, as this contract's error of the same number.
fn refusal(v: &Verdict) -> Option<Error> {
    match v.reason {
        0 => None,
        4 => Some(Error::MarketClosed),
        5 => Some(Error::StalePrice),
        19 => Some(Error::DollarOffPeg),
        24 => Some(Error::NotTrading),
        _ => Some(Error::PriceMismatch),
    }
}

/// An `Error` as a word, for events an explorer shows: `market_closed`, `exposure_cap`, ...
fn reason_name(env: &Env, e: Error) -> Symbol {
    Symbol::new(
        env,
        match e {
            Error::InvalidConfig => "invalid_config",
            Error::NotStarted => "not_started",
            Error::AlreadyStarted => "already_started",
            Error::MarketClosed => "market_closed",
            Error::StalePrice => "stale_price",
            Error::Paused => "paused",
            Error::ZeroAmount => "zero_amount",
            Error::TradeTooLarge => "trade_too_large",
            Error::PriceMismatch => "price_mismatch",
            Error::ExposureCap => "exposure_cap",
            Error::Insolvent => "insolvent",
            Error::InsufficientLp => "insufficient_lp",
            Error::RebalanceTooSoon => "rebalance_too_soon",
            Error::BadPrice => "bad_price",
            Error::OrderOpen => "order_open",
            Error::NoOrder => "no_order",
            Error::OrderReady => "order_ready",
            Error::QueueFull => "queue_full",
            Error::DollarOffPeg => "dollar_off_peg",
            Error::NotTrading => "not_trading",
            Error::TooSmall => "too_small",
            Error::PayoutFailed => "payout_failed",
            Error::SplitUnclear => "split_unclear",
            Error::Overflow => "overflow",
        },
    )
}

/// The pair of sources that priced a stock, as a word, the one whose price is used first:
/// `primary_witness`, `check_witness`, ... (`none` if no pair agreed).
fn pair_name(env: &Env, p: &Pick) -> Symbol {
    Symbol::new(
        env,
        match (p.price, p.check) {
            (0, 1) => "primary_witness",
            (0, 2) => "primary_check",
            (2, 0) => "check_primary",
            (2, 1) => "check_witness",
            _ => "none",
        },
    )
}

// ---- checked arithmetic: an overflow fails with `Error::Overflow`, never wraps ----------------

fn add(env: &Env, a: i128, b: i128) -> i128 {
    a.checked_add(b)
        .unwrap_or_else(|| panic_with_error!(env, Error::Overflow))
}

fn sub(env: &Env, a: i128, b: i128) -> i128 {
    a.checked_sub(b)
        .unwrap_or_else(|| panic_with_error!(env, Error::Overflow))
}

fn mul(env: &Env, a: i128, b: i128) -> i128 {
    a.checked_mul(b)
        .unwrap_or_else(|| panic_with_error!(env, Error::Overflow))
}

/// `a / b`, truncated toward zero as Rust's `/`. A zero divisor fails with `Error::Overflow`.
fn div(env: &Env, a: i128, b: i128) -> i128 {
    a.checked_div(b)
        .unwrap_or_else(|| panic_with_error!(env, Error::Overflow))
}

/// `a * b / c`, in that order, as the unchecked expression rounds.
fn mul_div(env: &Env, a: i128, b: i128, c: i128) -> i128 {
    div(env, mul(env, a, b), c)
}

fn add_u64(env: &Env, a: u64, b: u64) -> u64 {
    a.checked_add(b)
        .unwrap_or_else(|| panic_with_error!(env, Error::Overflow))
}

/// Entry `i` of a vector the guard returned for the components; a short verdict is a bad price.
fn nth<T>(env: &Env, v: &Vec<T>, i: u32) -> T
where
    T: IntoVal<Env, Val> + TryFromVal<Env, Val>,
{
    v.get(i)
        .unwrap_or_else(|| panic_with_error!(env, Error::BadPrice))
}

fn config(env: &Env) -> Config {
    env.storage()
        .instance()
        .get(&Key::Config)
        .unwrap_or_else(|| panic_with_error!(env, Error::InvalidConfig))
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

/// NAV of `units` at the verdict's prices, `None` if it does not fit: any price a guard may hold,
/// however absurd, gives a verdict the vault can read.
fn priced(env: &Env, cfg: &Config, units: &Vec<i128>, v: Verdict, picks: Vec<Pick>) -> Priced {
    let mut units = units.clone();
    let split = split_step(env, cfg, &mut units, &v);
    let mut nav = Some(0i128);
    for (u, p) in units.iter().zip(v.prices.iter()) {
        nav = nav.and_then(|n| n.checked_add(u.checked_mul(p)?.checked_div(UNIT_SCALE)?));
    }
    Priced {
        nav,
        units,
        split,
        v,
        picks,
    }
}

/// The announced split, if any.
fn split(env: &Env) -> Option<Split> {
    env.storage().instance().get(&Key::Split)
}

/// Whether `p` is within `SPLIT_BAND_BPS` of `level`.
fn near(p: i128, level: i128) -> Option<bool> {
    let off = p.checked_sub(level)?.checked_abs()?.checked_mul(BPS)?;
    Some(off <= level.checked_mul(SPLIT_BAND_BPS)?)
}

/// Where an announced split stands at the verdict's price for that stock. `units` change here if
/// the split is in the price.
fn split_step(env: &Env, cfg: &Config, units: &mut Vec<i128>, v: &Verdict) -> SplitStep {
    let now = env.ledger().timestamp();
    let Some(s) = split(env) else {
        return SplitStep::None;
    };
    // A refused price fills nothing, and cannot show a split either.
    if v.reason != 0 {
        return SplitStep::None;
    }
    // None: a number that does not fit, so nothing can be told.
    let step = || {
        let i = cfg.components.first_index_of(&s.symbol)?;
        let p = v.prices.get(i)?;
        if near(p, s.level_after()?)? {
            if now < s.at {
                return None;
            }
            return Some((
                SplitStep::Done(s.clone()),
                Some((i, s.scale(units.get(i)?)?)),
            ));
        }
        // Before its time a price further off is an ordinary move, but not one nearer to the level
        // after the split: that one may be the split come early, on a day the stock also moved.
        if s.happened(p)? || (now >= s.at && !near(p, s.price_before)?) {
            return None;
        }
        let mut s = s.clone();
        s.price_before = p;
        Some((SplitStep::Before(s), None))
    };
    let Some((step, change)) = step() else {
        return SplitStep::Unclear;
    };
    if let Some((i, u)) = change {
        units.set(i, u);
    }
    step
}

/// Give the stock its units after the split and drop the announcement.
fn apply_split(env: &Env, s: &Split, units: &Vec<i128>, i: u32, nav: i128) {
    env.storage().instance().set(&Key::Units, units);
    env.storage().instance().remove(&Key::Split);
    env.events().publish_event(&SplitApplied {
        symbol: s.symbol.clone(),
        num: s.num,
        den: s.den,
        units: nth(env, units, i),
        nav,
    });
}

/// Store what `p` found out about an announced split: the units after it, or the stock's latest
/// price before it. Every call that moves money at a NAV does this first, so the units it priced
/// with are the units it leaves.
fn keep_split(env: &Env, cfg: &Config, p: &Priced) {
    let s = match &p.split {
        SplitStep::Done(s) => s,
        SplitStep::Before(s) => {
            env.storage().instance().set(&Key::Split, s);
            return;
        }
        _ => return,
    };
    let i = cfg.components.first_index_of(&s.symbol).unwrap_or(0);
    apply_split(env, s, &p.units, i, p.nav(env));
}

fn price_all(env: &Env, cfg: &Config, units: &Vec<i128>) -> Priced {
    let (v, picks) = GuardClient::new(env, &cfg.guard).verdict_and_sources(&cfg.components);
    priced(env, cfg, units, v, picks)
}

/// While the guard passes: the earliest time it may have done so without a break, as far as the
/// vault knows (the session's opening, or the last `settle` that found it refusing). None while it
/// refuses or cannot answer.
fn passing_since(env: &Env, cfg: &Config) -> Option<u64> {
    let p = try_price_all(env, cfg, &units(env)).filter(|p| p.blocked().is_none())?;
    let held: u64 = env.storage().instance().get(&Key::HeldAt).unwrap_or(0);
    Some(p.v.market.stretch_open.max(held))
}

/// `price_all`, or None if the guard cannot answer.
fn try_price_all(env: &Env, cfg: &Config, units: &Vec<i128>) -> Option<Priced> {
    match GuardClient::new(env, &cfg.guard).try_verdict_and_sources(&cfg.components) {
        Ok(Ok((v, picks))) => Some(priced(env, cfg, units, v, picks)),
        _ => None,
    }
}

/// Prices for an action that needs the market open and every price live.
fn live_prices(env: &Env, cfg: &Config) -> Priced {
    let p = price_all(env, cfg, &units(env));
    if let Some(e) = p.blocked() {
        panic_with_error!(env, e);
    }
    keep_split(env, cfg, &p);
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

/// The fee on an LP move: `fee_bps` of the holders' claims that change hands, `part` of `whole`
/// of `liab`. Nothing when holders are owed nothing.
fn lp_fee(env: &Env, cfg: &Config, liab: i128, part: i128, whole: i128) -> i128 {
    if liab <= 0 || whole <= 0 {
        return 0;
    }
    mul_div(
        env,
        mul_div(env, liab, part, whole),
        cfg.fee_bps as i128,
        BPS,
    )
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
fn within_cap(env: &Env, cfg: &Config, assets: i128, liab: i128) -> bool {
    let equity = sub(env, assets, liab);
    equity > 0 && mul(env, liab, BPS) <= mul(env, equity, cfg.cap_bps as i128)
}

fn equal_units(env: &Env, n: u32, nav: i128, prices: &Vec<i128>) -> Vec<i128> {
    let mut out = Vec::new(env);
    for p in prices.iter() {
        out.push_back(div(env, mul_div(env, nav, UNIT_SCALE, n as i128), p));
    }
    out
}

fn order(env: &Env, user: &Address) -> Option<Order> {
    env.storage().persistent().get(&Key::Order(user.clone()))
}

/// Extend a queued order's TTL, so an order waiting through a long refusal is never archived.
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
        reason_name: reason_name(env, Error::PayoutFailed),
    });
}

/// Close an order without a fill and return what it holds. sMAG7 always goes back. Dollars that
/// cannot be delivered stay with the order, out of the queue, for its owner to `cancel`.
fn refund(env: &Env, cfg: &Config, user: &Address, o: &Order, reason: Error) {
    if o.buy {
        if !try_pay(env, cfg, user, o.amount) {
            leave_queue(env, user);
            env.events().publish_event(&Unpaid {
                user: user.clone(),
                amount: o.amount,
                reason: reason as u32,
                reason_name: reason_name(env, reason),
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
        reason_name: reason_name(env, reason),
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
fn fill(env: &Env, cfg: &Config, user: &Address, o: &Order, nav: i128) {
    let me = env.current_contract_address();
    let now = env.ledger().timestamp();
    let assets = pool_assets(env, cfg);
    let supply = orbit7_sep41::total_supply(env);
    if o.buy {
        if is_paused(env) {
            return refund(env, cfg, user, o, Error::Paused);
        }
        if sub(env, assets, liability(env, supply, nav)) <= 0 {
            return refund(env, cfg, user, o, Error::Insolvent);
        }
        let fee = mul_div(env, o.amount, cfg.fee_bps as i128, BPS);
        let shares = mul_div(env, sub(env, o.amount, fee), PRICE_SCALE, nav);
        if shares <= 0 {
            return refund(env, cfg, user, o, Error::ZeroAmount);
        }
        if !within_cap(
            env,
            cfg,
            add(env, assets, o.amount),
            liability(env, add(env, supply, shares), nav),
        ) {
            return refund(env, cfg, user, o, Error::ExposureCap);
        }
        close_order(env, user);
        set_pending_usd(env, sub(env, pending_usd(env), o.amount));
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
        let mut gross = mul_div(env, o.amount, nav, PRICE_SCALE);
        if sub(env, assets, liability(env, supply, nav)) < 0 {
            gross = mul_div(env, o.amount, assets, supply);
        }
        if gross > cfg.max_trade {
            return refund(env, cfg, user, o, Error::TradeTooLarge);
        }
        let fee = mul_div(env, gross, cfg.fee_bps as i128, BPS);
        let f = Fill {
            user: user.clone(),
            buy: false,
            usd: sub(env, gross, fee),
            shares: o.amount,
            nav,
            at: now,
        };
        close_order(env, user);
        orbit7_sep41::burn_unchecked(env, &me, o.amount);
        pay_or_keep(env, cfg, user, f.usd);
        record(env, f, fee);
    }
}

fn is_ready(env: &Env, cfg: &Config, o: &Order, p: &Priced) -> bool {
    p.v.primary_confirmed >= add_u64(env, o.placed_at, cfg.fill_delay)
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
            || cfg.name.is_empty()
            || cfg.name.len() > MAX_NAME
            || cfg.symbol.is_empty()
            || cfg.symbol.len() > MAX_SYMBOL
        {
            panic_with_error!(&env, Error::InvalidConfig);
        }
        orbit7_sep41::init_metadata(&env, cfg.name.clone(), cfg.symbol.clone(), 7);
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
        for _ in cfg.components.iter() {
            zeros.push_back(0i128);
        }
        let p = price_all(&env, &cfg, &zeros);
        if env.ledger().timestamp() > add_u64(&env, p.v.oldest_source, LAUNCH_MAX_AGE) {
            panic_with_error!(&env, Error::StalePrice);
        }
        let u = equal_units(&env, n, cfg.launch_nav, &p.v.prices);
        env.storage().instance().set(&Key::Units, &u);
        env.storage()
            .instance()
            .set(&Key::LastRebalance, &env.ledger().timestamp());
        env.events().publish_event(&Rebalanced {
            nav: cfg.launch_nav,
            units: u,
        });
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
        let nav = price_all(&env, &cfg, &units(&env)).nav(&env);
        let value = mul_div(&env, shares, nav, PRICE_SCALE);
        if value > cfg.max_trade {
            panic_with_error!(&env, Error::TradeTooLarge);
        }
        // Valued at the same NAV as the limit above. A position worth less than $1 is sold by
        // topping it up first.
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

    /// Cancel `user`'s open order and return its dollars or sMAG7. Not while the guard passes:
    /// the order is then about to fill (anyone can call `settle`). Always possible when the guard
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
    /// fills nothing and, if orders are waiting, records why (`held`). When it closes orders it
    /// first records which sources priced each stock (`priced`).
    pub fn settle(env: Env, max: u32) -> u32 {
        let cfg = config(&env);
        let p = price_all(&env, &cfg, &units(&env));
        let q = queue(&env);
        // Orders live in persistent storage and the queue in the instance. Every settle call,
        // filled or held, extends both, so a long refusal cannot archive an order and stall the
        // queue.
        for user in q.iter() {
            keep_order(&env, &user);
        }
        if !q.is_empty() {
            bump(&env);
        }
        if let Some(e) = p.blocked() {
            if !q.is_empty() {
                env.storage()
                    .instance()
                    .set(&Key::HeldAt, &env.ledger().timestamp());
                env.events().publish_event(&Held {
                    reason: e as u32,
                    waiting: q.len(),
                    max_gap_bps: p.v.max_gap_bps,
                    reason_name: reason_name(&env, e),
                });
            }
            return 0;
        }
        keep_split(&env, &cfg, &p);
        let limit = max.min(MAX_FILLS_PER_CALL);
        let mut done = 0;
        for user in q.iter() {
            if done >= limit {
                break;
            }
            // Every account in the queue has an order.
            let o = order(&env, &user).unwrap_or_else(|| panic_with_error!(&env, Error::NoOrder));
            if is_ready(&env, &cfg, &o, &p) {
                if done == 0 {
                    let mut sources = Vec::new(&env);
                    for pick in p.picks.iter() {
                        sources.push_back(pair_name(&env, &pick));
                    }
                    env.events().publish_event(&PricedBy {
                        nav: p.nav(&env),
                        stocks: cfg.components.clone(),
                        sources,
                    });
                }
                fill(&env, &cfg, &user, &o, p.nav(&env));
                done += 1;
            }
        }
        done
    }

    /// Add dollars to the LP pool, receive LP shares at the pool's equity per share. The deposit
    /// takes over `usd_in / (equity + usd_in)` of what holders are owed and pays `fee_bps` of that
    /// to the pool, as a trader taking the same exposure would. The first deposit is at least $1
    /// and leaves `LP_LOCKED` shares that no one holds.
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
        let assets = pool_assets(&env, &cfg);
        let liab = liability(&env, orbit7_sep41::total_supply(&env), p.nav(&env));
        let equity = sub(&env, assets, liab);
        let total = lp_supply(&env);
        let (minted, fee) = if total == 0 {
            // A first LP may not walk into an existing deficit. It has no other LP to pay.
            if equity < 0 {
                panic_with_error!(&env, Error::Insolvent);
            }
            if usd_in < MIN_ORDER {
                panic_with_error!(&env, Error::TooSmall);
            }
            (sub(&env, usd_in, LP_LOCKED), 0)
        } else {
            if equity <= 0 {
                panic_with_error!(&env, Error::Insolvent);
            }
            let fee = lp_fee(&env, &cfg, liab, usd_in, add(&env, equity, usd_in)).min(usd_in);
            // The fee is the other LPs': it joins their equity before the newcomer buys in.
            let shares = mul_div(&env, sub(&env, usd_in, fee), total, add(&env, equity, fee));
            (shares, fee)
        };
        if minted <= 0 {
            panic_with_error!(&env, Error::ZeroAmount);
        }
        let me = env.current_contract_address();
        token::Client::new(&env, &cfg.usd).transfer(&user, &me, &usd_in);
        set_lp_balance(&env, &user, add(&env, lp_balance(&env, &user), minted));
        let before = if total == 0 { LP_LOCKED } else { total };
        env.storage()
            .instance()
            .set(&Key::LpSupply, &add(&env, before, minted));
        env.events().publish_event(&LpAdded {
            user,
            usd_in,
            lp_shares: minted,
            fee,
        });
        bump(&env);
        minted
    }

    /// Burn LP shares for their part of the pool's equity, less the fee: the shares hand back
    /// `lp_shares / lp_supply` of what holders are owed, and `fee_bps` of that stays in the pool
    /// for the LPs who remain. Returns the dollars paid out. Reverts if holder claims would pass
    /// the cap.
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
        let liab = liability(&env, orbit7_sep41::total_supply(&env), p.nav(&env));
        let equity = sub(&env, assets, liab);
        if equity <= 0 {
            panic_with_error!(&env, Error::Insolvent);
        }
        let total = lp_supply(&env);
        let owed = div(&env, mul(&env, lp_shares, equity), total);
        let fee = lp_fee(&env, &cfg, liab, lp_shares, total).min(owed);
        let usd_out = sub(&env, owed, fee);
        if liab > 0 && !within_cap(&env, &cfg, sub(&env, assets, usd_out), liab) {
            panic_with_error!(&env, Error::ExposureCap);
        }
        set_lp_balance(&env, &user, sub(&env, mine, lp_shares));
        env.storage()
            .instance()
            .set(&Key::LpSupply, &sub(&env, total, lp_shares));
        token::Client::new(&env, &cfg.usd).transfer(
            &env.current_contract_address(),
            &user,
            &usd_out,
        );
        env.events().publish_event(&LpRemoved {
            user,
            lp_shares,
            usd_out,
            fee,
        });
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
        if now < add_u64(&env, last, cfg.rebalance_interval) {
            panic_with_error!(&env, Error::RebalanceTooSoon);
        }
        let p = live_prices(&env, &cfg);
        let u = equal_units(&env, cfg.components.len(), p.nav(&env), &p.v.prices);
        env.storage().instance().set(&Key::Units, &u);
        env.storage().instance().set(&Key::LastRebalance, &now);
        let nav = price_all(&env, &cfg, &u).nav(&env);
        env.events().publish_event(&Rebalanced { nav, units: u });
        bump(&env);
        nav
    }

    /// Announce a split of `symbol`: `num` new shares for every `den` old ones, taking effect at
    /// `at`, between a day and a week from now. Admin only, one at a time, with live prices. The
    /// ratio must be at least 3:2 (or 2:3 for a reverse split): a smaller one could not be told
    /// from an ordinary price move. The units change only once the guard's price for the stock has
    /// jumped by the ratio from its last price before `at`, so an announcement alone cannot change
    /// NAV. Any `settle` records that last price: call it shortly before `at` if nobody trades.
    pub fn schedule_split(env: Env, symbol: Symbol, num: u32, den: u32, at: u64) {
        let cfg = config(&env);
        cfg.admin.require_auth();
        let now = env.ledger().timestamp();
        let (n, d) = (num as u64, den as u64);
        let i = cfg.components.first_index_of(&symbol);
        let far_enough = n.saturating_mul(2) >= d.saturating_mul(3)
            || d.saturating_mul(2) >= n.saturating_mul(3);
        if num == 0
            || den == 0
            || !far_enough
            || at < add_u64(&env, now, SPLIT_NOTICE)
            || at > add_u64(&env, now, SPLIT_WINDOW)
        {
            panic_with_error!(&env, Error::InvalidConfig);
        }
        let Some(i) = i else {
            panic_with_error!(&env, Error::InvalidConfig)
        };
        // A split announced earlier takes effect here if it is due.
        let p = live_prices(&env, &cfg);
        if split(&env).is_some() {
            panic_with_error!(&env, Error::AlreadyStarted);
        }
        let s = Split {
            symbol: symbol.clone(),
            num,
            den,
            price_before: nth(&env, &p.v.prices, i),
            at,
        };
        env.storage().instance().set(&Key::Split, &s);
        env.events().publish_event(&SplitScheduled {
            symbol,
            num,
            den,
            at,
        });
        bump(&env);
    }

    /// End the announced split. Before its time that withdraws it. After, for a price that has moved
    /// too far for the vault to tell on its own, the units follow the level the live price is nearer
    /// to: they change if that is the one after the split, and stay if it is the one before.
    ///
    /// Admin only, except that anyone may once orders have waited for a day (`SPLIT_PATIENCE`), so a
    /// silent admin cannot hold sells and withdrawals back.
    pub fn end_split(env: Env) {
        let cfg = config(&env);
        let Some(s) = split(&env) else {
            panic_with_error!(&env, Error::NotStarted)
        };
        let now = env.ledger().timestamp();
        let verdict = || GuardClient::new(&env, &cfg.guard).verdict(&cfg.components);
        let unclear = |v| {
            matches!(
                split_step(&env, &cfg, &mut units(&env), v),
                SplitStep::Unclear
            )
        };
        if now < s.at.saturating_add(SPLIT_PATIENCE) || !unclear(&verdict()) {
            cfg.admin.require_auth();
        }
        if now >= s.at {
            let v = verdict();
            if let Some(e) = refusal(&v) {
                panic_with_error!(&env, e);
            }
            let i = cfg.components.first_index_of(&s.symbol).unwrap_or(0);
            let p = nth(&env, &v.prices, i);
            let overflow = || panic_with_error!(&env, Error::Overflow);
            if s.happened(p).unwrap_or_else(overflow) {
                let mut u = units(&env);
                let scaled = s.scale(nth(&env, &u, i));
                u.set(
                    i,
                    scaled.unwrap_or_else(|| panic_with_error!(&env, Error::Overflow)),
                );
                let mut nav = 0;
                for (u, p) in u.iter().zip(v.prices.iter()) {
                    nav = add(&env, nav, mul_div(&env, u, p, UNIT_SCALE));
                }
                apply_split(&env, &s, &u, i, nav);
                return;
            }
        }
        env.storage().instance().remove(&Key::Split);
        env.events().publish_event(&SplitEnded { symbol: s.symbol });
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

    /// The announced split that has not taken effect yet, if any.
    pub fn pending_split(env: Env) -> Option<Split> {
        split(&env)
    }

    pub fn nav_info(env: Env) -> NavInfo {
        let cfg = config(&env);
        let p = price_all(&env, &cfg, &units(&env));
        let b = p.blocked();
        let st = p.v.market;
        NavInfo {
            // 0 when it does not fit; `live` is false then.
            nav: p.nav.unwrap_or(0),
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
        let p = price_all(&env, &cfg, &units(&env));
        let nav = p.nav(&env);
        let mut out = Vec::new(&env);
        for (i, units) in p.units.iter().enumerate() {
            let i = i as u32;
            let price = nth(&env, &p.v.prices, i);
            let check = nth(&env, &p.v.checks, i);
            let value = mul_div(&env, units, price, UNIT_SCALE);
            out.push_back(Component {
                symbol: nth(&env, &cfg.components, i),
                units,
                price,
                check_price: check,
                gap_bps: nth(&env, &p.v.gaps, i),
                value,
                weight_bps: if nav > 0 {
                    mul_div(&env, value, BPS, nav) as u32
                } else {
                    0
                },
                source_time: nth(&env, &p.v.source_times, i),
            });
        }
        out
    }

    pub fn pool(env: Env) -> Pool {
        let cfg = config(&env);
        let assets = pool_assets(&env, &cfg);
        let supply = orbit7_sep41::total_supply(&env);
        let liab = match env.storage().instance().has(&Key::Units) {
            true => liability(&env, supply, price_all(&env, &cfg, &units(&env)).nav(&env)),
            false => 0,
        };
        let equity = sub(&env, assets, liab);
        Pool {
            assets,
            liability: liab,
            lp_equity: equity,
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

    /// `user`'s open order, if any. One that is not in `queue` holds dollars that could not be paid,
    /// for a sale or a refund: `cancel` returns them.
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

    /// sMAG7 a buy of `usd_in` would get at the current NAV (an estimate: orders fill later).
    pub fn quote_buy(env: Env, usd_in: i128) -> i128 {
        let cfg = config(&env);
        let nav = price_all(&env, &cfg, &units(&env)).nav(&env);
        let fee = mul_div(&env, usd_in, cfg.fee_bps as i128, BPS);
        mul_div(&env, sub(&env, usd_in, fee), PRICE_SCALE, nav)
    }

    /// Dollars a sale of `shares` would get at the current NAV (an estimate: orders fill later).
    pub fn quote_sell(env: Env, shares: i128) -> i128 {
        let cfg = config(&env);
        let nav = price_all(&env, &cfg, &units(&env)).nav(&env);
        let assets = pool_assets(&env, &cfg);
        let supply = orbit7_sep41::total_supply(&env);
        let mut gross = mul_div(&env, shares, nav, PRICE_SCALE);
        if supply > 0 && sub(&env, assets, liability(&env, supply, nav)) < 0 {
            gross = mul_div(&env, shares, assets, supply);
        }
        sub(&env, gross, mul_div(&env, gross, cfg.fee_bps as i128, BPS))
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
