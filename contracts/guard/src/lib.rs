//! PriceGuard: a US stock price only when it can be trusted, as a contract any Soroban protocol can
//! call.
//!
//! A lending market, a vault or an exchange that prices tokenized stocks has to ask four questions
//! before it uses a price, and this contract answers them in one call for any set of tickers:
//!
//! 1. **Is the market in session?** `MarketClock` says whether the US equity feeds are live, and
//!    every price must have been set during the current session: never a price frozen across a
//!    weekend, a holiday or an early close.
//! 2. **Do two fresh sources agree?** Three relays carry the same stocks: `primary`, `backup` (a
//!    second market, trading around the clock) and `check` (a feed that only moves in regular NYSE
//!    hours, so it votes only then, and only with a round set since that day's 09:30 open). A
//!    source votes when its relayer has confirmed it within `max_age` seconds and its own round is
//!    recent (`primary_max_age`, `backup_max_age`, `check_max_age`). With three votes the price is
//!    the median, and the nearer of the other two must be within `max_gap_bps` of it. With two
//!    votes they must be within `max_gap_bps`, and the price is the first of primary, backup,
//!    check. One source that is down, late or wrong cannot stop a price while the other two vote,
//!    and cannot set one: a gap too large to compute counts as disagreement. Outside regular hours
//!    only primary and backup vote, so both must be live and agree. With pinned relays (point 4),
//!    each relay is posted by its own key and the three keys must differ, so two agreeing votes
//!    always carry two different signatures.
//! 3. **Is the dollar still a dollar?** Prices are in US dollars, but buyers pay in USDC. A
//!    separate oracle (Reflector's SEP-40 feed on Stellar) must show USDC within `max_depeg_bps` of
//!    $1, confirmed within `dollar_max_age`.
//! 4. **Is each relay still run by its own key?** A relay's admin can rotate its relayer or raise
//!    its per-post move limit. The guard pins, at deployment, one relayer per relay and the move
//!    limit, and the constructor refuses three relayers that are not pairwise distinct. A relay
//!    whose relayer or limit differs from its pin loses its vote, so a relay admin can never swap in
//!    a new price source, and a relay handed to another relay's key (one key casting two votes)
//!    stops counting. If too few votes remain, the refusal is `RelayChanged`.
//!
//!    What this guarantees: one key can post to one voting relay only, so a leaked or misused key
//!    can neither price a stock alone nor outvote the other two. While all three vote, the median
//!    keeps the price between the two honest sources whatever that key posts. While only two vote
//!    (outside regular hours, or while a third source is down) it can (a) move the price by up to
//!    `max_gap_bps`, if its relay is the first of the two, or (b) hold prices by disagreeing.
//!
//!    What it does not guarantee: independent parties. The three keys are held by the same
//!    operator team (three separate CI secrets, each used by its own job). This is operational
//!    separation against a single leaked key, not protection against the operator or against
//!    someone with access to two of the keys. That each relayer copies its feed faithfully is
//!    checked after the fact (`npm run verify`), not enforced here.
//!
//! The limits are fixed when the guard is deployed. It has no admin, no storage beyond that
//! configuration and no upgrade path, so a consumer can check once what it trusts.
//!
//! ```ignore
//! let guard = PriceGuardClient::new(&env, &guard_id);
//! let prices = guard.checked_prices(&assets);  // or the reason as a contract error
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

/// Why a price is refused. The codes match the Orbit7 vault's (which adds its own order errors,
/// such as 21 `TooSmall`), so a refusal reads the same in both.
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
    /// A relay's relayer or move limit is no longer the one pinned for it at deployment.
    RelayChanged = 20,
    /// Kept so the codes stay stable. The guard no longer raises it: a gap too large to compute
    /// is a disagreement, and a dollar price too large to scale is no dollar price.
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
    /// The first source: its price is used when only two sources vote and it is one of them.
    pub primary: Address,
    /// A second market for the same stocks, trading around the clock.
    pub backup: Address,
    /// A feed that moves in regular NYSE hours only: a third vote then.
    pub check: Address,
    /// Largest gap allowed between the two sources that price a stock.
    pub max_gap_bps: u32,
    /// A source votes only if its relayer confirmed it within this many seconds.
    pub max_age: u64,
    /// The primary's own round may be at most this old: a feed that stopped does not vote on.
    pub primary_max_age: u64,
    /// The backup's own round may be at most this old (a thin market may not trade every minute).
    pub backup_max_age: u64,
    /// The check source's own round may be at most this old. It must also be from today's regular
    /// session (set at or after 09:30 New York).
    pub check_max_age: u64,
    /// The relayer each relay must keep, and the move limit all three must keep, to vote, if pinned.
    pub pins: RelayPins,
    /// The check that buyers' dollars are still worth $1, if set.
    pub dollar: DollarRule,
}

// Three addresses make `Pinned` large next to `Unpinned`; a contract type cannot box it, and the
// value is read once per call.
#[allow(clippy::large_enum_variant)]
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

/// What each relay must still have to vote: its own relayer, and the move limit. A rotated relayer
/// or a raised move limit drops that relay's vote. The three relayers must be pairwise distinct,
/// so one key never casts two votes.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Pins {
    /// The only key that may post to the `primary` relay.
    pub primary_relayer: Address,
    /// The only key that may post to the `backup` relay.
    pub backup_relayer: Address,
    /// The only key that may post to the `check` relay.
    pub check_relayer: Address,
    /// The per-post move limit every relay must keep.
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
    /// The price of each stock, from the source that priced it (see `sources`).
    pub prices: Vec<i128>,
    /// The price of the source that agreed with it.
    pub checks: Vec<i128>,
    /// Gap between the two per stock, in basis points of the larger.
    pub gaps: Vec<u32>,
    /// Source (`updatedAt`) time of each price used.
    pub source_times: Vec<u64>,
    pub max_gap_bps: u32,
    /// Oldest source time among the prices used.
    pub oldest_source: u64,
    /// Oldest relayer confirmation of the prices used.
    pub primary_confirmed: u64,
    /// Oldest relayer confirmation across the prices used and the agreeing ones.
    pub oldest_confirmed: u64,
    /// Oldest source time among the agreeing prices.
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

/// Gap between two prices, in basis points of the larger (saturating), or `None` when
/// `|price - check| * 10_000` does not fit in an i128 or the larger is zero. The same whichever
/// comes first: whether two sources agree must not depend on which of them a third one makes the
/// median.
fn checked_gap_bps(price: i128, check: i128) -> Option<u32> {
    let g = price
        .checked_sub(check)?
        .checked_abs()?
        .checked_mul(BPS)?
        .checked_div(price.max(check))?;
    Some(g.min(u32::MAX as i128) as u32)
}

/// Gap between two prices, in basis points of the larger (saturating). A gap too large
/// to compute is `u32::MAX` as well, so any limit refuses it, and the guard counts such a pair as
/// not agreeing.
pub fn gap_bps(price: i128, check: i128) -> u32 {
    checked_gap_bps(price, check).unwrap_or(u32::MAX)
}

/// The dollar oracle's price now. An oracle that fails, has no price, or answers one that cannot
/// be scaled to `DECIMALS` gives price 0, which `dollar_check` refuses as stale: a broken dollar
/// oracle holds prices but never makes the guard fail.
fn dollar_quote(env: &Env, check: &DollarCheck) -> DollarQuote {
    let none = DollarQuote {
        price: 0,
        time: 0,
        depeg_bps: u32::MAX,
    };
    let oracle = Sep40Client::new(env, &check.oracle);
    let Ok(Ok(Some(p))) = oracle.try_lastprice(&Asset::Other(check.asset.clone())) else {
        return none;
    };
    let Ok(Ok(d)) = oracle.try_decimals() else {
        return none;
    };
    let scaled = if d >= DECIMALS {
        10i128
            .checked_pow(d - DECIMALS)
            .and_then(|f| p.price.checked_div(f))
    } else {
        10i128
            .checked_pow(DECIMALS - d)
            .and_then(|f| p.price.checked_mul(f))
    };
    let Some(price) = scaled else {
        return DollarQuote {
            time: p.timestamp,
            ..none
        };
    };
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

/// Why the dollar stops every price at `now`, or None.
fn dollar_check(env: &Env, cfg: &GuardConfig, now: u64) -> Option<Error> {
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

/// A source the guard reads: 0 primary, 1 backup, 2 check. `NONE` marks a missing one.
pub const PRIMARY: u32 = 0;
pub const BACKUP: u32 = 1;
pub const CHECK: u32 = 2;
pub const NONE: u32 = 3;

/// Which sources priced and confirmed one stock, and which were fresh (bit `1 << source`).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Pick {
    /// The source whose price is used (`NONE` if no source has a quote).
    pub price: u32,
    /// The source that agreed with it (`NONE` if none could).
    pub check: u32,
    /// Bit `1 << source` for each source that is fresh and trusted now.
    pub fresh: u32,
}

/// Whether source `s`'s `relay` still has its own pinned relayer and the pinned move limit. A relay
/// that cannot answer is not trusted either.
fn trusted(env: &Env, cfg: &GuardConfig, s: u32, relay: &Address) -> bool {
    let RelayPins::Pinned(pins) = &cfg.pins else {
        return true;
    };
    let pin = match s {
        PRIMARY => &pins.primary_relayer,
        BACKUP => &pins.backup_relayer,
        _ => &pins.check_relayer,
    };
    let r = RelayClient::new(env, relay);
    matches!(r.try_relayer(), Ok(Ok(a)) if a == *pin)
        && matches!(r.try_max_move_bps(), Ok(Ok(m)) if m == pins.max_move_bps)
}

/// The relay's quotes for `assets`, or None if it cannot give one for each (a stock it never
/// posted, a relay that fails).
fn read(env: &Env, relay: &Address, assets: &Vec<Symbol>) -> Option<Vec<Quote>> {
    match RelayClient::new(env, relay).try_quotes(assets) {
        Ok(Ok(q)) if q.len() == assets.len() => Some(q),
        _ => None,
    }
}

/// Whether source `s`'s quote `q` may vote at `now`.
fn fresh(cfg: &GuardConfig, s: u32, q: &Quote, stretch_open: u64, now: u64) -> bool {
    if q.price <= 0 || now > q.checked_at.saturating_add(cfg.max_age) {
        return false;
    }
    match s {
        PRIMARY => {
            q.source_time >= stretch_open
                && now <= q.source_time.saturating_add(cfg.primary_max_age)
        }
        BACKUP => {
            q.source_time >= stretch_open && now <= q.source_time.saturating_add(cfg.backup_max_age)
        }
        // The check feed's heartbeat re-stamps the last close with a fresh time, weekends
        // included, so its age alone cannot say which session a price is from: only a round set
        // since today's 09:30 open votes.
        _ => {
            orbit7_session::regular_open(now).is_some_and(|open| q.source_time >= open)
                && now <= q.source_time.saturating_add(cfg.check_max_age)
        }
    }
}

/// The vote on one stock among its fresh sources (`mask`): the source whose price is used, the one
/// that agrees with it, and their gap; `None` if fewer than two vote or no two agree.
///
/// The price used is the median of three votes, or the first of two. The other source is the one
/// nearest to it. Its gap must be within `max_gap_bps`; one that does not fit an i128 is no
/// agreement, never a panic: one key posting an absurd price must not stop every read.
fn vote(cfg: &GuardConfig, q: &[Option<Quote>; 3], mask: u32) -> Option<(u32, u32, u32)> {
    let price = |s: u32| match q.get(s as usize) {
        Some(Some(x)) if mask & (1 << s) != 0 => Some(x.price),
        _ => None,
    };
    let sources = [PRIMARY, BACKUP, CHECK];
    let middle = match (price(PRIMARY), price(BACKUP), price(CHECK)) {
        (Some(a), Some(b), Some(c)) => a.max(b).min(a.min(b).max(c)),
        (a, b, c) => a.or(b).or(c)?,
    };
    // The first source at that price, so equal prices are always credited the same way.
    let used = sources.into_iter().find(|s| price(*s) == Some(middle))?;
    let mut best: Option<(u32, u32)> = None;
    for s in sources {
        if s == used {
            continue;
        }
        let Some(g) = price(s).and_then(|x| checked_gap_bps(middle, x)) else {
            continue;
        };
        if best.is_none_or(|(_, b)| g < b) {
            best = Some((s, g));
        }
    }
    best.filter(|(_, g)| *g <= cfg.max_gap_bps)
        .map(|(s, g)| (used, s, g))
}

fn judge(env: &Env, cfg: &GuardConfig, assets: &Vec<Symbol>) -> (Verdict, Vec<Pick>) {
    let market = ClockClient::new(env, &cfg.clock).status();
    let now = env.ledger().timestamp();
    let relays = [&cfg.primary, &cfg.backup, &cfg.check];
    let mut changed = false;
    let mut quotes: [Option<Vec<Quote>>; 3] = [None, None, None];
    let mut usable = [false; 3];
    for (s, relay) in relays.iter().enumerate() {
        quotes[s] = read(env, relay, assets);
        let ok = trusted(env, cfg, s as u32, relay);
        changed |= !ok;
        usable[s] = ok && quotes[s].is_some();
    }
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
    let mut picks = Vec::new(env);
    let (mut stale, mut mismatch) = (false, false);
    for i in 0..assets.len() {
        let q: [Option<Quote>; 3] = [0, 1, 2].map(|s| quotes[s].as_ref().and_then(|l| l.get(i)));
        let mut mask = 0u32;
        for s in 0..3u32 {
            if let (true, Some(x)) = (usable[s as usize], &q[s as usize]) {
                if fresh(cfg, s, x, v.market.stretch_open, now) {
                    mask |= 1 << s;
                }
            }
        }
        let (a, b, g) = match vote(cfg, &q, mask) {
            Some(c) => c,
            None => {
                if mask.count_ones() < 2 {
                    stale = true;
                } else {
                    mismatch = true;
                }
                // Show the first pair of fresh sources, else the first two that answered.
                let order: Vec<u32> = {
                    let mut o = Vec::new(env);
                    for s in 0..3u32 {
                        if mask & (1 << s) != 0 {
                            o.push_back(s);
                        }
                    }
                    for s in 0..3u32 {
                        if mask & (1 << s) == 0 && q[s as usize].is_some() {
                            o.push_back(s);
                        }
                    }
                    o
                };
                let a = order.get(0).unwrap_or(NONE);
                let b = order.get(1).unwrap_or(NONE);
                let g = match (
                    q.get(a as usize).cloned().flatten(),
                    q.get(b as usize).cloned().flatten(),
                ) {
                    (Some(x), Some(y)) => gap_bps(x.price, y.price),
                    _ => u32::MAX,
                };
                (a, b, g)
            }
        };
        picks.push_back(Pick {
            price: a,
            check: b,
            fresh: mask,
        });
        let x = q.get(a as usize).cloned().flatten();
        let y = q.get(b as usize).cloned().flatten();
        v.prices.push_back(x.as_ref().map_or(0, |x| x.price));
        v.checks.push_back(y.as_ref().map_or(0, |y| y.price));
        v.gaps.push_back(g);
        v.source_times
            .push_back(x.as_ref().map_or(0, |x| x.source_time));
        v.max_gap_bps = v.max_gap_bps.max(g);
        let (xs, xc) = x.as_ref().map_or((0, 0), |x| (x.source_time, x.checked_at));
        let (ys, yc) = y.as_ref().map_or((0, 0), |y| (y.source_time, y.checked_at));
        v.oldest_source = v.oldest_source.min(xs);
        v.primary_confirmed = v.primary_confirmed.min(xc);
        v.oldest_confirmed = v.oldest_confirmed.min(xc).min(yc);
        v.check_oldest_source = v.check_oldest_source.min(ys);
    }
    let m = &v.market;
    let reason = if m.state != 0 || m.stretch_open == 0 {
        Some(Error::MarketClosed)
    } else if stale && changed {
        Some(Error::RelayChanged)
    } else if stale {
        Some(Error::StalePrice)
    } else if mismatch {
        Some(Error::PriceMismatch)
    } else {
        dollar_check(env, cfg, now)
    };
    v.reason = reason.map_or(0, |e| e as u32);
    (v, picks)
}

#[contract]
pub struct PriceGuard;

#[contractimpl]
impl PriceGuard {
    pub fn __constructor(env: Env, cfg: GuardConfig) {
        if cfg.max_gap_bps == 0
            || cfg.max_gap_bps as i128 > BPS
            || cfg.max_age == 0
            || cfg.primary_max_age == 0
            || cfg.backup_max_age == 0
            || cfg.check_max_age == 0
            || cfg.primary == cfg.backup
            || cfg.primary == cfg.check
            || cfg.backup == cfg.check
            || matches!(&cfg.dollar, DollarRule::Checked(d)
                if d.max_depeg_bps == 0 || d.max_depeg_bps as i128 > BPS || d.max_age == 0)
            // One key per relay: two agreeing sources must always be two different keys.
            || matches!(&cfg.pins, RelayPins::Pinned(p)
                if p.primary_relayer == p.backup_relayer
                    || p.primary_relayer == p.check_relayer
                    || p.backup_relayer == p.check_relayer)
        {
            panic_with_error!(&env, Error::InvalidConfig);
        }
        env.storage().instance().set(&Key::Config, &cfg);
        env.storage().instance().extend_ttl(100_000, 500_000);
    }

    /// Everything the guard sees for `assets`, with `reason` 0 if every price may be used. Never
    /// refuses: whatever the relays or the dollar oracle hold, the answer is a verdict.
    pub fn verdict(env: Env, assets: Vec<Symbol>) -> Verdict {
        judge(&env, &config(&env), &assets).0
    }

    /// Per stock: which source priced it, which agreed, and which were fresh.
    pub fn sources(env: Env, assets: Vec<Symbol>) -> Vec<Pick> {
        judge(&env, &config(&env), &assets).1
    }

    /// `verdict` and `sources` from one read of the relays, so a consumer that records which
    /// sources priced each stock (the Orbit7 vault, on every fill) pays for one pass, not two.
    pub fn verdict_and_sources(env: Env, assets: Vec<Symbol>) -> (Verdict, Vec<Pick>) {
        judge(&env, &config(&env), &assets)
    }

    /// The agreed prices of `assets` (8 decimals), or the reason they cannot be used as a contract
    /// error: `MarketClosed`, `RelayChanged`, `StalePrice`, `PriceMismatch` or `DollarOffPeg`.
    pub fn checked_prices(env: Env, assets: Vec<Symbol>) -> Vec<i128> {
        let v = judge(&env, &config(&env), &assets).0;
        if v.reason != 0 {
            panic_with_error!(&env, reason_error(v.reason));
        }
        v.prices
    }

    pub fn config(env: Env) -> GuardConfig {
        config(&env)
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
    // The guard keeps no history: `price` and `prices` answer from the current price only.

    pub fn lastprice(env: Env, asset: Asset) -> Option<PriceData> {
        let sym = match asset {
            Asset::Other(s) => s,
            Asset::Stellar(_) => return None,
        };
        let v = judge(&env, &config(&env), &vec![&env, sym]).0;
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

    /// The price at `timestamp`: the current one if its source time falls in the same
    /// `resolution` period, else None.
    pub fn price(env: Env, asset: Asset, timestamp: u64) -> Option<PriceData> {
        let step = Self::resolution(env.clone()).max(1) as u64;
        let at = |t: u64| t.checked_div(step);
        Self::lastprice(env, asset).filter(|p| at(p.timestamp) == at(timestamp))
    }

    /// The last `records` prices: at most the current one, and None when there is none to give.
    pub fn prices(env: Env, asset: Asset, records: u32) -> Option<Vec<PriceData>> {
        if records == 0 {
            return None;
        }
        Self::lastprice(env.clone(), asset).map(|p| vec![&env, p])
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

    /// Seconds within which a relay must confirm a price to vote.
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
