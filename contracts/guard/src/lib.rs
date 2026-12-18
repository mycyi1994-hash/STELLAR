//! PriceGuard: a US stock price only when it can be trusted, as a contract any Soroban protocol can
//! call.
//!
//! A lending market, a vault or an exchange that prices tokenized stocks has to ask three questions
//! before it uses a price, and this contract answers them in one call for any set of tickers:
//!
//! 1. **Is the market in session?** `MarketClock` says whether the US equity feeds are live, and
//!    every price must have been set during the current session: never a price frozen across a
//!    weekend, a holiday or an early close.
//! 2. **Is the price fresh?** Both relays must have confirmed their prices within `max_age` seconds,
//!    and the check source's own round may be at most `check_max_age` old.
//! 3. **Does an independent source agree?** The `primary` relay prices; the `check` relay carries a
//!    different feed of the same stocks. If any asked-for stock differs by more than `max_gap_bps`,
//!    the price is refused. The check feed only moves in regular NYSE hours, so in pre-market,
//!    after-hours and overnight it holds the last regular price, and the wider
//!    `off_hours_gap_bps` applies (`MarketClock`'s calendar decides which hours are regular).
//! 4. **Is the dollar still a dollar?** Prices are in US dollars, but buyers pay in USDC. A third,
//!    separate oracle (Reflector's SEP-40 feed on Stellar) must show USDC within `max_depeg_bps` of
//!    $1, confirmed within `dollar_max_age`.
//! 5. **Is the relay still run by the same key?** Each relay's admin can rotate its relayer or raise
//!    its per-post move limit. The guard pins both at deployment and refuses every price once either
//!    changes, so a relay admin can stop prices but never swap in a new price source.
//!
//! The limits are fixed when the guard is deployed. It has no admin, no storage beyond that
//! configuration and no upgrade path, so a consumer can check once what it trusts.
//!
//! ```ignore
//! let guard = PriceGuardClient::new(&env, &guard_id);
//! let prices = guard.prices(&assets);          // or the reason as a contract error
//! let v = guard.verdict(&assets);              // never refuses: reason, gaps, ages, market
//! let p = guard.lastprice(&Asset::Other(sym)); // SEP-40: None unless this stock passes
//! ```
#![no_std]

use soroban_sdk::{
    contract, contractclient, contracterror, contractimpl, contracttype, panic_with_error, vec,
    Address, Env, Symbol, Vec,
};

pub const DECIMALS: u32 = 8;
pub const BPS: i128 = 10_000;

/// Why a price is refused. The codes match the Orbit7 vault's, so a refusal reads the same in both.
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    InvalidConfig = 1,
    MarketClosed = 4,
    StalePrice = 5,
    PriceMismatch = 9,
    BadPrice = 14,
    /// USDC is more than `max_depeg_bps` away from $1 on the dollar oracle.
    DollarOffPeg = 19,
    /// A relay's relayer or move limit is no longer the one this guard was deployed with.
    RelayChanged = 20,
    /// A price gap too large to compute (above about 1.7e26 dollars): refused.
    Overflow = 90,
}

/// The record a price relay keeps per stock (see `orbit7-oracle`).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Quote {
    pub price: i128,
    pub source_time: u64,
    pub round: u128,
    pub checked_at: u64,
}

#[contractclient(name = "RelayClient")]
pub trait Relay {
    fn quotes(env: Env, assets: Vec<Symbol>) -> Vec<Quote>;
    fn assets(env: Env) -> Vec<Asset>;
    fn relayer(env: Env) -> Address;
    fn max_move_bps(env: Env) -> u32;
}

/// Any SEP-40 oracle (Reflector's, for USDC/USD).
#[contractclient(name = "Sep40Client")]
pub trait Sep40 {
    fn lastprice(env: Env, asset: Asset) -> Option<PriceData>;
    fn decimals(env: Env) -> u32;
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
pub struct GuardConfig {
    pub clock: Address,
    /// The relay whose prices are used.
    pub primary: Address,
    /// An independent feed of the same stocks, used only to check `primary`.
    pub check: Address,
    /// Largest gap allowed between the two sources for any stock during regular NYSE hours.
    pub max_gap_bps: u32,
    /// Largest gap allowed in pre-market, after-hours and overnight, when the check feed holds the
    /// last regular-hours price while the primary keeps trading. At least `max_gap_bps`.
    pub off_hours_gap_bps: u32,
    /// Both relays must have confirmed their prices within this many seconds.
    pub max_age: u64,
    /// The check source's own round may be at most this old (it may pause outside exchange hours).
    pub check_max_age: u64,
    /// The relayer and move limit both relays must keep, if pinned.
    pub pins: RelayPins,
    /// The check that buyers' dollars are still worth $1, if set.
    pub dollar: DollarRule,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum RelayPins {
    Unpinned,
    Pinned(Pins),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DollarRule {
    Unchecked,
    Checked(DollarCheck),
}

/// What both relays must still have: a rotated relayer or a raised move limit stops every price.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Pins {
    pub relayer: Address,
    pub max_move_bps: u32,
}

/// A SEP-40 oracle (Reflector's on Stellar) quoting `asset` in US dollars. Its price must be within
/// `max_depeg_bps` of $1 and at most `max_age` seconds old.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DollarCheck {
    pub oracle: Address,
    pub asset: Symbol,
    pub max_depeg_bps: u32,
    pub max_age: u64,
}

/// What the dollar oracle says now: the price with `DECIMALS` (0 if it has none), its time, and its
/// distance from $1 in basis points.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DollarQuote {
    pub price: i128,
    pub time: u64,
    pub depeg_bps: u32,
}

/// What the guard sees for a set of stocks. Lists follow the order of the assets asked for.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Verdict {
    /// 0 when every price may be used; else the `Error` code that stops them.
    pub reason: u32,
    pub prices: Vec<i128>,
    pub checks: Vec<i128>,
    /// Gap between the two sources per stock, in basis points of the check price.
    pub gaps: Vec<u32>,
    /// Source (`updatedAt`) time of each primary price.
    pub source_times: Vec<u64>,
    pub max_gap_bps: u32,
    /// Oldest source time among the primary prices.
    pub oldest_source: u64,
    /// Oldest relayer confirmation of the primary prices.
    pub primary_confirmed: u64,
    /// Oldest relayer confirmation across both relays.
    pub oldest_confirmed: u64,
    /// Oldest source time among the check prices.
    pub check_oldest_source: u64,
    pub market: MarketStatus,
}

/// SEP-40 asset identifier. Only `Other` (a ticker) is priced.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

/// SEP-40 price record: price with `DECIMALS`, and the source time.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

#[contracttype]
enum Key {
    Config,
}

fn config(env: &Env) -> GuardConfig {
    env.storage()
        .instance()
        .get(&Key::Config)
        .unwrap_or_else(|| panic_with_error!(env, Error::InvalidConfig))
}

/// Gap between a price and its check, in basis points of the check (saturating), or `None` when
/// `|price - check| * 10_000` does not fit in an i128 or the check is zero.
fn checked_gap_bps(price: i128, check: i128) -> Option<u32> {
    let g = price
        .checked_sub(check)?
        .checked_abs()?
        .checked_mul(BPS)?
        .checked_div(check)?;
    Some(g.min(u32::MAX as i128) as u32)
}

/// Gap between a price and its check, in basis points of the check (saturating). A gap too large
/// to compute is `u32::MAX` as well, so any limit refuses it; the guard itself fails such a price
/// with `Error::Overflow`.
pub fn gap_bps(price: i128, check: i128) -> u32 {
    checked_gap_bps(price, check).unwrap_or(u32::MAX)
}

fn dollar_quote(env: &Env, check: &DollarCheck) -> DollarQuote {
    let oracle = Sep40Client::new(env, &check.oracle);
    let Some(p) = oracle.lastprice(&Asset::Other(check.asset.clone())) else {
        return DollarQuote {
            price: 0,
            time: 0,
            depeg_bps: u32::MAX,
        };
    };
    let d = oracle.decimals();
    let price = if d >= DECIMALS {
        10i128
            .checked_pow(d - DECIMALS)
            .and_then(|f| p.price.checked_div(f))
    } else {
        10i128
            .checked_pow(DECIMALS - d)
            .and_then(|f| p.price.checked_mul(f))
    }
    .unwrap_or_else(|| panic_with_error!(env, Error::Overflow));
    let depeg_bps = if price > 0 {
        gap_bps(price, 10i128.pow(DECIMALS))
    } else {
        u32::MAX
    };
    DollarQuote {
        price,
        time: p.timestamp,
        depeg_bps,
    }
}

/// Why the relays or the dollar stop every price at `now`, or None.
fn outside_checks(env: &Env, cfg: &GuardConfig, now: u64) -> Option<Error> {
    if let RelayPins::Pinned(pins) = &cfg.pins {
        for relay in [&cfg.primary, &cfg.check] {
            let r = RelayClient::new(env, relay);
            if r.relayer() != pins.relayer || r.max_move_bps() != pins.max_move_bps {
                return Some(Error::RelayChanged);
            }
        }
    }
    if let DollarRule::Checked(check) = &cfg.dollar {
        let q = dollar_quote(env, check);
        if q.price <= 0 || now > q.time.saturating_add(check.max_age) {
            return Some(Error::StalePrice);
        }
        if q.depeg_bps > check.max_depeg_bps {
            return Some(Error::DollarOffPeg);
        }
    }
    None
}

fn judge(env: &Env, cfg: &GuardConfig, assets: &Vec<Symbol>) -> Verdict {
    let main = RelayClient::new(env, &cfg.primary).quotes(assets);
    let chk = RelayClient::new(env, &cfg.check).quotes(assets);
    let market = ClockClient::new(env, &cfg.clock).status();
    let mut v = Verdict {
        reason: 0,
        prices: Vec::new(env),
        checks: Vec::new(env),
        gaps: Vec::new(env),
        source_times: Vec::new(env),
        max_gap_bps: 0,
        oldest_source: u64::MAX,
        primary_confirmed: u64::MAX,
        oldest_confirmed: u64::MAX,
        check_oldest_source: u64::MAX,
        market,
    };
    for (i, q) in main.iter().enumerate() {
        let c = chk
            .get(i as u32)
            .unwrap_or_else(|| panic_with_error!(env, Error::BadPrice));
        if q.price <= 0 || c.price <= 0 {
            panic_with_error!(env, Error::BadPrice);
        }
        // Fail closed: a gap too large to compute refuses the price.
        let gap = checked_gap_bps(q.price, c.price)
            .unwrap_or_else(|| panic_with_error!(env, Error::Overflow));
        v.prices.push_back(q.price);
        v.checks.push_back(c.price);
        v.gaps.push_back(gap);
        v.source_times.push_back(q.source_time);
        v.max_gap_bps = v.max_gap_bps.max(gap);
        v.oldest_source = v.oldest_source.min(q.source_time);
        v.primary_confirmed = v.primary_confirmed.min(q.checked_at);
        v.oldest_confirmed = v.oldest_confirmed.min(q.checked_at).min(c.checked_at);
        v.check_oldest_source = v.check_oldest_source.min(c.source_time);
    }
    let now = env.ledger().timestamp();
    v.reason = blocked(cfg, &v, now)
        .or_else(|| outside_checks(env, cfg, now))
        .map_or(0, |e| e as u32);
    v
}

/// The gap allowed at `now`: `max_gap_bps` in regular hours, `off_hours_gap_bps` otherwise.
fn gap_limit(cfg: &GuardConfig, now: u64) -> u32 {
    if orbit7_session::is_regular(now) {
        cfg.max_gap_bps
    } else {
        cfg.off_hours_gap_bps
    }
}

/// Why the prices in `v` cannot be used at `now`, or None if they can.
fn blocked(cfg: &GuardConfig, v: &Verdict, now: u64) -> Option<Error> {
    let m = &v.market;
    if m.state != 0 || m.stretch_open == 0 {
        return Some(Error::MarketClosed);
    }
    if v.oldest_source < m.stretch_open
        || now > v.oldest_confirmed.saturating_add(cfg.max_age)
        || now > v.check_oldest_source.saturating_add(cfg.check_max_age)
    {
        return Some(Error::StalePrice);
    }
    if v.max_gap_bps > gap_limit(cfg, now) {
        return Some(Error::PriceMismatch);
    }
    None
}

#[contract]
pub struct PriceGuard;

#[contractimpl]
impl PriceGuard {
    pub fn __constructor(env: Env, cfg: GuardConfig) {
        if cfg.max_gap_bps == 0
            || cfg.max_gap_bps as i128 > BPS
            || cfg.off_hours_gap_bps < cfg.max_gap_bps
            || cfg.off_hours_gap_bps as i128 > BPS
            || cfg.max_age == 0
            || cfg.check_max_age == 0
            || cfg.primary == cfg.check
            || matches!(&cfg.dollar, DollarRule::Checked(d)
                if d.max_depeg_bps == 0 || d.max_depeg_bps as i128 > BPS || d.max_age == 0)
        {
            panic_with_error!(&env, Error::InvalidConfig);
        }
        env.storage().instance().set(&Key::Config, &cfg);
        env.storage().instance().extend_ttl(100_000, 500_000);
    }

    /// Everything the guard sees for `assets`, with `reason` 0 if every price may be used. Never
    /// refuses (except for a non-positive price, which no relay stores, and with `Overflow` for a
    /// gap too large to compute).
    pub fn verdict(env: Env, assets: Vec<Symbol>) -> Verdict {
        judge(&env, &config(&env), &assets)
    }

    /// The primary prices of `assets` (8 decimals), or the reason they cannot be used as a contract
    /// error: `RelayChanged`, `MarketClosed`, `StalePrice`, `PriceMismatch` or `DollarOffPeg`.
    pub fn prices(env: Env, assets: Vec<Symbol>) -> Vec<i128> {
        let v = judge(&env, &config(&env), &assets);
        if v.reason != 0 {
            panic_with_error!(&env, reason_error(v.reason));
        }
        v.prices
    }

    pub fn config(env: Env) -> GuardConfig {
        config(&env)
    }

    /// The largest gap between the two sources allowed now (regular hours or not).
    pub fn gap_limit(env: Env) -> u32 {
        gap_limit(&config(&env), env.ledger().timestamp())
    }

    /// The dollar oracle's quote now, or None if this guard has no dollar check.
    pub fn dollar(env: Env) -> Option<DollarQuote> {
        match config(&env).dollar {
            DollarRule::Checked(d) => Some(dollar_quote(&env, &d)),
            DollarRule::Unchecked => None,
        }
    }

    // ---- SEP-40 -----------------------------------------------------------------------------
    // A SEP-40 consumer gets a price only while this stock passes the guard, and None otherwise.

    pub fn lastprice(env: Env, asset: Asset) -> Option<PriceData> {
        let sym = match asset {
            Asset::Other(s) => s,
            Asset::Stellar(_) => return None,
        };
        let v = judge(&env, &config(&env), &vec![&env, sym]);
        if v.reason != 0 {
            return None;
        }
        Some(PriceData {
            price: v
                .prices
                .get(0)
                .unwrap_or_else(|| panic_with_error!(&env, Error::BadPrice)),
            timestamp: v
                .source_times
                .get(0)
                .unwrap_or_else(|| panic_with_error!(&env, Error::BadPrice)),
        })
    }

    /// The stocks the primary relay carries.
    pub fn assets(env: Env) -> Vec<Asset> {
        RelayClient::new(&env, &config(&env).primary).assets()
    }

    pub fn base(env: Env) -> Asset {
        Asset::Other(Symbol::new(&env, "USD"))
    }

    pub fn decimals(_env: Env) -> u32 {
        DECIMALS
    }

    /// Seconds within which both relays must confirm a price.
    pub fn resolution(env: Env) -> u32 {
        config(&env).max_age.min(u32::MAX as u64) as u32
    }
}

fn reason_error(code: u32) -> Error {
    match code {
        4 => Error::MarketClosed,
        5 => Error::StalePrice,
        19 => Error::DollarOffPeg,
        20 => Error::RelayChanged,
        _ => Error::PriceMismatch,
    }
}

#[cfg(test)]
mod test;
