//! PriceGuard: a US stock price only when it can be trusted, as a contract any Soroban protocol can
//! call.
//!
//! A lending market, a vault or an exchange that prices tokenized stocks calls `checked_prices` and
//! gets either prices it may use or the reason there are none. The price is always one that
//! Chainlink's nodes signed. It has to pass four questions first:
//!
//! 1. **Is the market in session?** `MarketClock` knows the calendar. The feeds show the rest: a
//!    source votes only if some price it carries has moved since the market opened, and the 24/5 feed
//!    only if one has moved since the exchange last should have. Chainlink renews every price daily,
//!    so on a day the exchange stays shut without notice every price looks fresh, and none of them
//!    moves (`moved_at` in `orbit7-signed`).
//! 2. **Is the price current?** Someone confirmed within `max_age` seconds that it is still the
//!    source's newest, and it is no older than the source ever lets a price get.
//! 3. **Do the sources agree?** Two sources are signed: `primary` (24/5) and `check` (regular
//!    New York hours only). A third, `witness`, trades around the clock but nobody signs it. A price
//!    needs another source within `max_gap_bps`, and none that votes further than `max_spread_bps`.
//!    When one stock is halted its signed prices stand still together while the others move: they
//!    agree with each other, and the witness is what shows that the price has gone elsewhere.
//!    The witness can confirm or block, and is never the price: with three votes the price is the
//!    middle one, or the signed one nearest to the middle if the middle one is the witness. With two
//!    it is the primary's, if that voted. (With `witness_alone` false the witness's vote only blocks,
//!    so two signed votes decide.)
//! 4. **Is the dollar still a dollar?** Prices are in US dollars, buyers pay in USDC. A separate
//!    oracle (Reflector's SEP-40 feed on Stellar) must show USDC within `max_depeg_bps` of $1.
//!
//! **What whoever runs this can do.** Nobody can bring in a price the nodes did not sign. The witness
//! key can hold prices back by disagreeing. It can also agree when it should not: outside regular
//! hours it is the only second source, so whoever holds it can let a signed price through that the
//! honest witness would have stopped, and in regular hours, when the two signed prices differ by more
//! than the limit, it decides which of the two is used. With `witness_alone` false it can only hold
//! back, and there are no prices outside regular hours. The feeds' watchers can stop confirming, which
//! stops prices.
//!
//! **A stock split.** The primary prices a token that keeps its value through a split; the check and
//! the witness price a share, which falls by the ratio. The guard's price stays the token's, so
//! nothing that reads it sees a jump, and the other two are multiplied by a ratio per stock (1 until
//! a split). Changing a ratio takes two things, and neither is enough alone. A watcher named at
//! deployment announces it (`announce_split`), in the open for `SPLIT_DELAY`, and any watcher can
//! call it off; unused, it lapses `SPLIT_WINDOW` later. Then anyone may apply it (`apply_split`),
//! but only in regular hours, at a moment when Chainlink's two signed prices are both of that
//! session and of the last hour, both vote, the stock passes under the new ratios, and each source
//! whose ratio changes comes as near the primary under it as a vote asks: the check within
//! `max_gap_bps`, the witness within `max_spread_bps`. A ratio changes by the step a split makes or
//! not at all: a whole number for one, up to `MAX_SPLIT`, either way round, or three for two. Two
//! such steps are 5% apart or more, over twice any spread a guard with watchers takes: a source
//! cannot fit two of them at once. So no announcement can lean a price, on the day of a real split
//! or on any other, and yesterday's close against this morning's open shows nothing. More than
//! twenty for one takes a new guard. The witness's ratio is its own, because its market may count a
//! split either way: it changes only at a moment when the witness votes as well, with the check's
//! ratio or after it, never before. So the watchers cannot move a ratio the prices do not show, and
//! a wrong print cannot set one nobody announced. What is left to them: on a day a stock moves by a
//! third within the hour, a watcher who also keeps a signed price from being renewed could bring in
//! a ratio no split made. That gives no wrong price, and takes the stock's price away until the
//! ratio is put right. And a number that went in one off can be put right: where the last step was
//! k for one, the watchers may announce k - 1 or k + 1 for one from the ratio before it (`was`),
//! for `MEND_WINDOW` after that step, and it has to be shown like any other. Nothing else counts
//! from the ratio before, and nothing later: an old one would offer numbers near a later split's,
//! and a right twenty for one would stand next to nineteen for good. The ratio in force is always
//! the one before it or one step from it, so nothing that can be announced is nearer than 5% to
//! the ratio in force. A ratio never sets a price: every price still needs two sources to agree.
//!
//! The guard has no admin and no upgrade path. What it stores is its configuration and those
//! ratios, so a consumer checks once what it trusts.
//!
//! ```ignore
//! let guard = PriceGuardClient::new(&env, &guard_id);
//! let prices = guard.checked_prices(&assets);  // or the reason as a contract error
//! let v = guard.verdict(&assets);              // never refuses: reason, gaps, ages, market
//! let p = guard.lastprice(&Asset::Other(sym)); // SEP-40: None unless this stock passes
//! ```
#![no_std]

use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype,
    panic_with_error, vec, Address, Env, Map, Symbol, Vec,
};

pub const DECIMALS: u32 = 8;
pub const BPS: i128 = 10_000;
/// A signed feed that does not vote may still not be further than this from the price used. The two
/// count a stock split differently: the primary prices a token that keeps its value, the check the
/// share. In the evening the check does not vote, and just after the open the primary may not yet. A
/// split of two for one or more is over this unless the stock also moves by 28% that day, one of three
/// for two unless it moves by 5%. The other side of it: after a real fall of more than 30% since the
/// close, or a rise of more than 43%, there is no price until the other feed has moved as well, in the
/// evening not before the next open.
pub const SPLIT_BPS: u32 = 3_000;
/// Seconds after which the check's price, when it does not vote, says nothing about splits: a check feed
/// Chainlink no longer serves must not stop the evenings for good. Longer than any holiday. The
/// primary's has no such limit: without a primary there are no evenings to save, and a split might be
/// what silenced it.
pub const RESTING_AGE: u64 = 7 * 86_400;
/// Seconds a split ratio is announced before it can be applied. Companies announce a split weeks
/// ahead, so a week costs nothing, and it is the week the feeds give a change of nodes.
pub const SPLIT_DELAY: u64 = 7 * 86_400;
/// Seconds after that in which an announced ratio can be applied. Then it lapses: an announcement
/// nobody used must not stand for years, waiting for a wrong print.
pub const SPLIT_WINDOW: u64 = 7 * 86_400;
/// The largest step a ratio takes at once: twenty for one, or one for twenty, the most any of the
/// seven stocks has made. Two whole numbers up to twenty are 5% apart or more. A guard with
/// watchers takes no spread of 2.5% or wider, so a ratio one off the true one never fits where the
/// true one does.
pub const MAX_SPLIT: u64 = 20;
/// For this long after a stock's ratio last changed, the split next to that step can be announced:
/// two weeks to put right a number one off, and no standing offer to take a right one away.
pub const MEND_WINDOW: u64 = 14 * 86_400;
/// Both signed prices that show a ratio are at most this old: an hour. Two prices of one morning
/// and one afternoon show nothing.
pub const SHOWN_AGE: u64 = 3_600;
/// The most either part of a ratio may be. A million shares to one is past any split.
pub const MAX_RATIO: u32 = 1_000_000;
const TTL_THRESHOLD: u32 = 100_000;
const TTL_EXTEND: u32 = 500_000;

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
    /// The calendar says the market is open, but no signed price has moved since it should have
    /// opened: an exchange closure nobody announced in time, or the first moments of a session.
    NotTrading = 24,
    /// Not one of this guard's watchers.
    NotWatcher = 25,
    /// A ratio is already announced for this stock.
    AlreadyAnnounced = 26,
    NotAnnounced = 27,
    /// The announced ratio cannot be applied before its day.
    TooEarly = 28,
    /// The sources do not show the announced ratios now: it is not regular hours, a signed price
    /// is not of this session and this hour or does not vote, the stock does not pass under them,
    /// or a source whose ratio changes is not near enough the primary under it.
    NotShown = 29,
}

/// The record every source keeps per stock (`orbit7-signed`, `orbit7-witness`).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Quote {
    pub price: i128,
    pub source_time: u64,
    pub round: u128,
    pub checked_at: u64,
}

/// What the guard reads from a source.
#[contractclient(name = "SourceClient")]
pub trait Source {
    fn quotes(env: Env, assets: Vec<Symbol>) -> Vec<Quote>;
    fn assets(env: Env) -> Vec<Asset>;
    /// When any price the source carries last changed.
    fn moved_at(env: Env) -> u64;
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
    /// When today's regular New York hours began, or 0 outside them.
    pub regular_open: u64,
    /// While open: when regular hours last began in this stretch, or 0 before the first time.
    pub last_regular_open: u64,
}

#[contractclient(name = "ClockClient")]
pub trait Clock {
    fn status(env: Env) -> MarketStatus;
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct GuardConfig {
    pub clock: Address,
    /// A signed feed that runs 24 hours on trading days (`orbit7-signed`).
    pub primary: Address,
    /// A signed feed that moves in regular New York hours only (`orbit7-signed`).
    pub check: Address,
    /// An unsigned market that trades around the clock (`orbit7-witness`), if there is one. Without
    /// it prices exist in regular hours only, and nothing shows that a single stock is halted.
    pub witness: Option<Address>,
    /// Whether the witness may be the only source that agrees with a price. If not, it can hold a price
    /// back but never let one through, and prices exist in regular hours only.
    pub witness_alone: bool,
    /// Largest gap allowed between the price and the source that agrees with it.
    pub max_gap_bps: u32,
    /// Largest gap allowed between the price and any source that votes.
    pub max_spread_bps: u32,
    /// A price counts only if it was the source's newest within this many seconds.
    pub max_age: u64,
    /// A signed price may be at most this old. While its market is open, Chainlink renews each one
    /// at least once a day.
    pub signed_max_age: u64,
    /// The witness's last trade may be at most this old.
    pub witness_max_age: u64,
    /// A source in which no price has changed for this long is not trading.
    pub max_still: u64,
    /// The check that buyers' dollars are still worth $1, if set.
    pub dollar: DollarRule,
    /// Who may announce a split ratio, and call one off. May be empty: then no ratio ever changes.
    pub watchers: Vec<Address>,
}

/// A source's price times `n / d` is in the primary's unit.
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Ratio {
    pub n: u32,
    pub d: u32,
}

/// The ratios of one stock's check and witness prices. Both are 1 until a split.
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Scales {
    pub check: Ratio,
    pub witness: Ratio,
}

const ONE: Ratio = Ratio { n: 1, d: 1 };
const UNSCALED: Scales = Scales {
    check: ONE,
    witness: ONE,
};

/// Ratios announced for a stock, which can be applied from `from` on.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AnnouncedSplit {
    pub scales: Scales,
    pub from: u64,
}

#[contractevent(topics = ["split_next"], data_format = "vec")]
pub struct SplitAnnounced {
    #[topic]
    pub asset: Symbol,
    pub scales: Scales,
    pub from: u64,
}

#[contractevent(topics = ["split_off"], data_format = "single-value")]
pub struct SplitWithdrawn {
    #[topic]
    pub asset: Symbol,
    pub scales: Scales,
}

/// The announced ratios are in force: the two signed prices showed them.
#[contractevent(topics = ["split"], data_format = "single-value")]
pub struct SplitApplied {
    #[topic]
    pub asset: Symbol,
    pub scales: Scales,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DollarRule {
    Unchecked,
    Checked(DollarCheck),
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
    /// The price of each stock, from the source that priced it (see `sources`), in the primary's
    /// unit: a check's or a witness's price is multiplied by the stock's ratio (`scales`).
    pub prices: Vec<i128>,
    /// The price of the source that agreed with it, in the primary's unit as well.
    pub checks: Vec<i128>,
    /// Gap between the two per stock, in basis points of the larger.
    pub gaps: Vec<u32>,
    /// Source (`updatedAt`) time of each price used.
    pub source_times: Vec<u64>,
    pub max_gap_bps: u32,
    /// Oldest source time among the prices used.
    pub oldest_source: u64,
    /// Oldest confirmation of the prices used.
    pub primary_confirmed: u64,
    /// Oldest confirmation across the prices used and the agreeing ones.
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
    /// The ratios in force, for the stocks that have any other than 1.
    Scales,
    /// What each ratio was before the step that made it what it is, where that is not 1.
    Was,
    /// When a ratio of each stock last changed.
    Stepped,
    /// The ratios announced for a stock.
    Next(Symbol),
}

fn scales_of(env: &Env, asset: &Symbol) -> Scales {
    kept(env, &Key::Scales, asset)
}

/// The ratios `asset` has under `key`: 1 and 1 unless others are kept.
fn kept(env: &Env, key: &Key, asset: &Symbol) -> Scales {
    let all: Option<Map<Symbol, Scales>> = env.storage().instance().get(key);
    all.and_then(|m| m.get(asset.clone())).unwrap_or(UNSCALED)
}

/// When a ratio of `asset` last changed, if any ever did.
fn stepped_at(env: &Env, asset: &Symbol) -> Option<u64> {
    let all: Option<Map<Symbol, u64>> = env.storage().instance().get(&Key::Stepped);
    all.and_then(|m| m.get(asset.clone()))
}

fn keep(env: &Env, key: &Key, asset: &Symbol, scales: Scales) {
    let mut all: Map<Symbol, Scales> = env
        .storage()
        .instance()
        .get(key)
        .unwrap_or_else(|| Map::new(env));
    if scales == UNSCALED {
        all.remove(asset.clone());
    } else {
        all.set(asset.clone(), scales);
    }
    env.storage().instance().set(key, &all);
}

/// `price` in the primary's unit, or None if that does not fit.
fn scale(price: i128, r: Ratio) -> Option<i128> {
    price.checked_mul(r.n as i128)?.checked_div(r.d as i128)
}

/// The step from ratio `old` to `new`, in lowest terms: (2, 1) for a two-for-one split. Neither
/// part of a ratio is over `MAX_RATIO` or zero, so the products fit.
fn step(new: Ratio, old: Ratio) -> (u64, u64) {
    let times = |x: u32, y: u32| (x as u64).saturating_mul(y as u64);
    let (mut a, mut b) = (times(new.n, old.d), times(new.d, old.n));
    let (x, y) = (a, b);
    while b != 0 {
        (a, b) = (b, a.checked_rem(b).unwrap_or(0));
    }
    (x.checked_div(a).unwrap_or(0), y.checked_div(a).unwrap_or(0))
}

/// Whether two ratios are the same number.
fn same(a: Ratio, b: Ratio) -> bool {
    step(a, b) == (1, 1)
}

/// Whether `new` is the split next to the one that made `old` out of `before`: where that was k for
/// one, k - 1 or k + 1 for one from the same ratio, and likewise one for k. With it a number that
/// went in one off can be put right, and nothing else can be reached from the ratio before.
fn next_to(new: Ratio, old: Ratio, before: Ratio) -> bool {
    let ((n0, d0), (n1, d1)) = (step(old, before), step(new, before));
    let beside = |a: u64, b: u64| a >= 2 && a.abs_diff(b) == 1 && (2..=MAX_SPLIT).contains(&b);
    (d0 == 1 && d1 == 1 && beside(n0, n1)) || (n0 == 1 && n1 == 1 && beside(d0, d1))
}

/// Whether the step from `old` to `new` is one a split makes: a whole number for one up to
/// `MAX_SPLIT`, either way round, or three for two. Every such step is over `SPLIT_BPS`.
fn a_split(new: Ratio, old: Ratio) -> bool {
    let (n, d) = step(new, old);
    let (large, small) = (n.max(d), n.min(d));
    (small == 1 && (2..=MAX_SPLIT).contains(&large)) || (large, small) == (3, 2)
}

/// The ratios announced for `asset`, unless their time has passed.
fn announced(env: &Env, asset: &Symbol) -> Option<AnnouncedSplit> {
    let a: AnnouncedSplit = env.storage().persistent().get(&Key::Next(asset.clone()))?;
    (env.ledger().timestamp() <= a.from.saturating_add(SPLIT_WINDOW)).then_some(a)
}

/// Require that `who` is a watcher and authorized this call.
fn watcher(env: &Env, cfg: &GuardConfig, who: &Address) {
    who.require_auth();
    if !cfg.watchers.contains(who) {
        panic_with_error!(env, Error::NotWatcher);
    }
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

/// A source the guard reads: 0 primary, 1 witness, 2 check. `NONE` marks a missing one.
pub const PRIMARY: u32 = 0;
pub const WITNESS: u32 = 1;
pub const CHECK: u32 = 2;
pub const NONE: u32 = 3;

/// Which sources priced and confirmed one stock, and which could vote (bit `1 << source`).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Pick {
    /// The source whose price is used (`NONE` if no source has a quote). Never `WITNESS` in a
    /// verdict that passes.
    pub price: u32,
    /// The source that agreed with it (`NONE` if none could).
    pub check: u32,
    /// Bit `1 << source` for each source that could vote.
    pub fresh: u32,
}

/// The source's quotes for `assets`, or None if it cannot give one for each (a stock it has no
/// price for, a source that fails).
fn read(env: &Env, source: &Address, assets: &Vec<Symbol>) -> Option<Vec<Quote>> {
    match SourceClient::new(env, source).try_quotes(assets) {
        Ok(Ok(q)) if q.len() == assets.len() => Some(q),
        _ => None,
    }
}

/// When source `s`'s market last opened, or None while it is shut. The check feed moves in regular
/// hours only. The primary must have moved since the exchange last should have opened as well: if it
/// did not open that day, the evening's prices are no better than the afternoon's.
fn opened(s: u32, m: &MarketStatus) -> Option<u64> {
    let t = match s {
        PRIMARY => m.stretch_open.max(m.last_regular_open),
        WITNESS => m.stretch_open,
        _ => m.regular_open,
    };
    Some(t).filter(|t| *t > 0)
}

/// Whether source `s` has changed a price since its market opened, and recently enough.
fn trading(env: &Env, cfg: &GuardConfig, s: u32, source: &Address, m: &MarketStatus) -> bool {
    let Some(opened) = opened(s, m) else {
        return false;
    };
    let moved = match SourceClient::new(env, source).try_moved_at() {
        Ok(Ok(t)) => t,
        _ => return false,
    };
    moved >= opened && env.ledger().timestamp() <= moved.saturating_add(cfg.max_still)
}

/// Whether source `s`'s quote `q` is its newest and recent, whatever its market does.
fn current(cfg: &GuardConfig, s: u32, q: &Quote, m: &MarketStatus, now: u64) -> bool {
    let (limit, since) = match s {
        // After a weekend each stock needs a price from the new session.
        PRIMARY => (cfg.signed_max_age, m.stretch_open),
        WITNESS => (cfg.witness_max_age, m.stretch_open),
        // The check feed moves on half a percent: once it trades, a price it has not renewed since
        // yesterday still holds.
        _ => (cfg.signed_max_age, 0),
    };
    q.price > 0
        && now <= q.checked_at.saturating_add(cfg.max_age)
        && now <= q.source_time.saturating_add(limit)
        && q.source_time >= since
}

/// Two sources and the gap between their prices.
type Pair = (u32, u32, u32);

/// The vote on one stock among the sources in `mask`: the signed source whose price is used, the
/// source that agrees with it, and their gap. Refused with the pair that is too far apart, or with
/// `None` if no signed source has another within `max_gap_bps`. A gap that does not fit an i128 is no
/// agreement, never a panic.
fn vote(
    cfg: &GuardConfig,
    q: &[Option<Quote>; 3],
    mask: u32,
    now: u64,
) -> Result<Pair, Option<Pair>> {
    let quote = |s: u32| q.get(s as usize).and_then(|x| x.as_ref());
    let given = |s: u32| quote(s).map(|x| x.price);
    let recent =
        |s: u32| quote(s).is_some_and(|x| now <= x.source_time.saturating_add(RESTING_AGE));
    let votes = |s: u32| mask & (1 << s) != 0;
    let (used, agrees, gap) = nearest_pair(
        [PRIMARY, WITNESS, CHECK]
            .map(|s| given(s).filter(|_| votes(s) && (s != WITNESS || cfg.witness_alone))),
    )
    .filter(|(_, _, g)| *g <= cfg.max_gap_bps)
    .ok_or(None)?;
    for s in [PRIMARY, WITNESS, CHECK] {
        let limit = match s {
            _ if votes(s) => cfg.max_spread_bps,
            PRIMARY => SPLIT_BPS,
            CHECK if recent(s) => SPLIT_BPS,
            _ => continue,
        };
        if let (Some(p), Some(x)) = (given(used), given(s).filter(|x| *x > 0)) {
            let g = gap_bps(p, x);
            if g > limit {
                return Err(Some((used, s, g)));
            }
        }
    }
    Ok((used, agrees, gap))
}

/// The signed source whose price would be used, the source nearest to it, and their gap.
fn nearest_pair(votes: [Option<i128>; 3]) -> Option<Pair> {
    let price = |s: u32| votes.get(s as usize).copied().flatten();
    // The other source nearest to `s`, and how far it is.
    let nearest = |s: u32, others: [u32; 2]| -> Option<(u32, u32)> {
        let p = price(s)?;
        others
            .into_iter()
            .filter_map(|o| Some((o, checked_gap_bps(p, price(o)?)?)))
            .min_by_key(|(_, g)| *g)
    };
    let used = match (price(PRIMARY), price(WITNESS), price(CHECK)) {
        (Some(a), Some(w), Some(c)) => {
            let middle = a.max(w).min(a.min(w).max(c));
            if a == middle {
                PRIMARY
            } else if c == middle {
                CHECK
            } else {
                nearest(WITNESS, [PRIMARY, CHECK])?.0
            }
        }
        (Some(_), _, _) => PRIMARY,
        (_, _, Some(_)) => CHECK,
        _ => return None,
    };
    let others = if used == PRIMARY {
        [WITNESS, CHECK]
    } else {
        [PRIMARY, WITNESS]
    };
    nearest(used, others).map(|(s, g)| (used, s, g))
}

fn judge(env: &Env, cfg: &GuardConfig, assets: &Vec<Symbol>) -> (Verdict, Vec<Pick>) {
    let (v, picks, _) = judge_with(env, cfg, assets, None);
    (v, picks)
}

/// What the three sources answered for the assets asked, as they gave it.
type Answers = [Option<Vec<Quote>>; 3];

/// `judge`, with `trial` in place of every stock's ratios if given. A trial asks what the stock
/// sources show, so it leaves the dollar out: a dollar off its peg says nothing about a split.
fn judge_with(
    env: &Env,
    cfg: &GuardConfig,
    assets: &Vec<Symbol>,
    trial: Option<Scales>,
) -> (Verdict, Vec<Pick>, Answers) {
    // Whoever uses the guard in a transaction keeps it alive.
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
    let in_force: Option<Map<Symbol, Scales>> = match trial {
        Some(_) => None,
        None => env.storage().instance().get(&Key::Scales),
    };
    let market = ClockClient::new(env, &cfg.clock).status();
    let now = env.ledger().timestamp();
    let sources = [Some(&cfg.primary), cfg.witness.as_ref(), Some(&cfg.check)];
    let mut quotes: Answers = [None, None, None];
    let mut trades = [false; 3];
    for (s, source) in sources.into_iter().enumerate() {
        if let Some(source) = source {
            quotes[s] = read(env, source, assets);
            trades[s] = trading(env, cfg, s as u32, source, &market);
        }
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
    // Too few votes; too few because a signed source stands still; votes that disagree.
    let (mut stale, mut still, mut mismatch) = (false, false, false);
    for i in 0..assets.len() {
        // The check's and the witness's prices in the primary's unit. One that does not fit is none.
        let scales = trial.or_else(|| {
            let a = assets.try_get(i).ok().flatten()?;
            in_force.as_ref()?.get(a)
        });
        let q: [Option<Quote>; 3] = [0, 1, 2].map(|s| {
            let list = quotes[s].as_ref()?;
            let x = list.try_get(i).ok().flatten()?;
            let r = match (scales, s as u32) {
                (Some(r), CHECK) => r.check,
                (Some(r), WITNESS) => r.witness,
                _ => return Some(x),
            };
            let price = scale(x.price, r)?;
            Some(Quote { price, ..x })
        });
        let (mut mask, mut idle) = (0u32, false);
        for s in 0..3u32 {
            let open = opened(s, &v.market).is_some();
            if let (true, Some(x)) = (open, &q[s as usize]) {
                if current(cfg, s, x, &v.market, now) {
                    if trades[s as usize] {
                        mask |= 1 << s;
                    } else {
                        idle |= s != WITNESS;
                    }
                }
            }
        }
        let voters = match cfg.witness_alone {
            true => mask,
            false => mask & !(1 << WITNESS),
        };
        let (a, b, g) = match vote(cfg, &q, mask, now) {
            Ok(pair) => pair,
            Err(Some(apart)) => {
                mismatch = true;
                apart
            }
            Err(None) => {
                if voters.count_ones() < 2 {
                    stale |= !idle;
                    still |= idle;
                } else {
                    mismatch = true;
                }
                // Show the first pair that could vote, else the first two that answered.
                let order: Vec<u32> = {
                    let mut o = Vec::new(env);
                    for votes in [true, false] {
                        for s in 0..3u32 {
                            if (voters & (1 << s) != 0) == votes && q[s as usize].is_some() {
                                o.push_back(s);
                            }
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
    } else if stale {
        Some(Error::StalePrice)
    } else if still {
        Some(Error::NotTrading)
    } else if mismatch {
        Some(Error::PriceMismatch)
    } else if trial.is_some() {
        None
    } else {
        dollar_check(env, cfg, now)
    };
    v.reason = reason.map_or(0, |e| e as u32);
    (v, picks, quotes)
}

/// Whether the sources show `trial` for the one stock in `one` now. It is regular hours, both
/// signed prices are of this session and of the last hour and vote, and the stock passes under
/// `trial`. A source whose ratio changes comes as near the primary under it as its vote asks: the
/// check within `max_gap_bps`, the witness within `max_spread_bps`. And a new ratio for the witness
/// needs the witness's vote: nothing else knows how its market counts.
fn shows(env: &Env, cfg: &GuardConfig, one: &Vec<Symbol>, in_force: Scales, trial: Scales) -> bool {
    let (v, picks, quotes) = judge_with(env, cfg, one, Some(trial));
    let now = env.ledger().timestamp();
    let open = v.market.regular_open;
    let held = |s: u32| quotes.get(s as usize).and_then(|q| q.as_ref()?.get(0));
    let recent = |s: u32| {
        held(s).is_some_and(|q| {
            q.source_time >= open && now <= q.source_time.saturating_add(SHOWN_AGE)
        })
    };
    let fits = |s: u32, r: Ratio, limit: u32| {
        let gap = || checked_gap_bps(held(PRIMARY)?.price, scale(held(s)?.price, r)?);
        gap().is_some_and(|g| g <= limit)
    };
    let mut needed = (1 << PRIMARY) | (1 << CHECK);
    let mut fit = true;
    if !same(trial.check, in_force.check) {
        fit &= fits(CHECK, trial.check, cfg.max_gap_bps);
    }
    if !same(trial.witness, in_force.witness) {
        needed |= 1 << WITNESS;
        fit &= fits(WITNESS, trial.witness, cfg.max_spread_bps);
    }
    let vote = picks.get(0).is_some_and(|p| p.fresh & needed == needed);
    v.reason == 0 && vote && fit && open > 0 && recent(PRIMARY) && recent(CHECK)
}

#[contract]
pub struct PriceGuard;

#[contractimpl]
impl PriceGuard {
    pub fn __constructor(env: Env, cfg: GuardConfig) {
        if cfg.max_gap_bps == 0
            || cfg.max_gap_bps > cfg.max_spread_bps
            || cfg.max_spread_bps as i128 > BPS
            || cfg.max_age == 0
            || cfg.signed_max_age == 0
            || cfg.max_still == 0
            || cfg.primary == cfg.check
            || cfg
                .witness
                .as_ref()
                .is_some_and(|w| *w == cfg.primary || *w == cfg.check || cfg.witness_max_age == 0)
            || matches!(&cfg.dollar, DollarRule::Checked(d)
                if d.max_depeg_bps == 0 || d.max_depeg_bps as i128 > BPS || d.max_age == 0)
            || cfg.watchers.len() > 8
            // Watchers announce splits, and two neighbouring ones must not both fit a source.
            || (!cfg.watchers.is_empty()
                && cfg.max_spread_bps.saturating_mul(2 * MAX_SPLIT as u32) as i128 >= BPS)
        {
            panic_with_error!(&env, Error::InvalidConfig);
        }
        env.storage().instance().set(&Key::Config, &cfg);
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
    }

    // ---- a stock split ----------------------------------------------------------------------

    /// Announce the ratios `asset`'s check and witness prices will need after a split. Watchers
    /// only. Each ratio stays as it is or changes by the step a split makes (a whole number for
    /// one up to `MAX_SPLIT`, either way round, or three for two), and one of them changes. Or
    /// it becomes the split next to the last one, from the ratio before it (`was`): nineteen for
    /// one where twenty went in, so a number one off can be put right. That counts for
    /// `MEND_WINDOW` after the stock's last step. They can be applied from `SPLIT_DELAY` on for
    /// `SPLIT_WINDOW`, and only if the prices show them.
    pub fn announce_split(env: Env, by: Address, asset: Symbol, scales: Scales) {
        let cfg = config(&env);
        watcher(&env, &cfg, &by);
        let key = Key::Next(asset.clone());
        if announced(&env, &asset).is_some() {
            panic_with_error!(&env, Error::AlreadyAnnounced);
        }
        let fits = |r: Ratio| (1..=MAX_RATIO).contains(&r.n) && (1..=MAX_RATIO).contains(&r.d);
        if !fits(scales.check) || !fits(scales.witness) {
            panic_with_error!(&env, Error::InvalidConfig);
        }
        let (now, was) = (scales_of(&env, &asset), kept(&env, &Key::Was, &asset));
        let today = env.ledger().timestamp();
        let mend =
            stepped_at(&env, &asset).is_some_and(|at| today <= at.saturating_add(MEND_WINDOW));
        // A ratio that stays is kept as it is written, so 2/2 is never a change from 1/1.
        let next = |new: Ratio, old: Ratio, before: Ratio| match (
            same(new, old),
            a_split(new, old) || (mend && next_to(new, old, before)),
        ) {
            (true, _) => Some(old),
            (_, true) => Some(new),
            _ => None,
        };
        let scales = match (
            next(scales.check, now.check, was.check),
            next(scales.witness, now.witness, was.witness),
        ) {
            (Some(check), Some(witness)) => Scales { check, witness },
            _ => panic_with_error!(&env, Error::InvalidConfig),
        };
        if scales == now || (cfg.witness.is_none() && scales.witness != now.witness) {
            panic_with_error!(&env, Error::InvalidConfig);
        }
        let from = today.saturating_add(SPLIT_DELAY);
        env.storage()
            .persistent()
            .set(&key, &AnnouncedSplit { scales, from });
        env.storage()
            .persistent()
            .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
        env.events().publish_event(&SplitAnnounced {
            asset,
            scales,
            from,
        });
    }

    /// Call off the ratios announced for `asset`. Any watcher may.
    pub fn withdraw_split(env: Env, by: Address, asset: Symbol) {
        watcher(&env, &config(&env), &by);
        let key = Key::Next(asset.clone());
        let Some(a) = announced(&env, &asset) else {
            panic_with_error!(&env, Error::NotAnnounced)
        };
        env.storage().persistent().remove(&key);
        env.events().publish_event(&SplitWithdrawn {
            asset,
            scales: a.scales,
        });
    }

    /// Put the announced ratios of `asset` in force, as far as the sources show them now. Anyone
    /// may, in their time. It takes regular hours, both signed prices of this session and this
    /// hour, both voting, the stock passing under the new ratios, and each changed source as near
    /// the primary as its vote asks (the check within `max_gap_bps`, the witness within
    /// `max_spread_bps`). The witness's ratio changes only if the witness votes then.
    /// So one announcement covers a witness that counts the split and one that does not: both
    /// ratios go in together if all three sources show them, else the check's alone, and the
    /// witness's later if its market shows it while the announcement lasts. Never the witness's
    /// before the check's: one print of the witness must not part it from the other two.
    pub fn apply_split(env: Env, asset: Symbol) {
        let cfg = config(&env);
        let key = Key::Next(asset.clone());
        let Some(a) = announced(&env, &asset) else {
            panic_with_error!(&env, Error::NotAnnounced)
        };
        if env.ledger().timestamp() < a.from {
            panic_with_error!(&env, Error::TooEarly);
        }
        let in_force = scales_of(&env, &asset);
        let one = vec![&env, asset.clone()];
        // All that is announced, then the check's ratio alone. Once the check's is in force the
        // second is no change, and the first is the witness's ratio alone.
        let trials = [
            a.scales,
            Scales {
                check: a.scales.check,
                witness: in_force.witness,
            },
        ];
        let mut shown = None;
        for (i, t) in trials.iter().enumerate() {
            let tried = trials.iter().take(i).any(|u| u == t);
            if *t != in_force && !tried && shows(&env, &cfg, &one, in_force, *t) {
                shown = Some(*t);
                break;
            }
        }
        let Some(scales) = shown else {
            panic_with_error!(&env, Error::NotShown)
        };
        // A step from the ratio in force leaves that ratio behind as the one before. The split
        // next to the last one, from the ratio before, leaves that where it is.
        let was = kept(&env, &Key::Was, &asset);
        let behind = |new: Ratio, old: Ratio, before: Ratio| match a_split(new, old) {
            true => old,
            false => before,
        };
        let was = Scales {
            check: behind(scales.check, in_force.check, was.check),
            witness: behind(scales.witness, in_force.witness, was.witness),
        };
        keep(&env, &Key::Was, &asset, was);
        keep(&env, &Key::Scales, &asset, scales);
        let mut stepped: Map<Symbol, u64> = env
            .storage()
            .instance()
            .get(&Key::Stepped)
            .unwrap_or_else(|| Map::new(&env));
        stepped.set(asset.clone(), env.ledger().timestamp());
        env.storage().instance().set(&Key::Stepped, &stepped);
        if scales == a.scales {
            env.storage().persistent().remove(&key);
        }
        env.events().publish_event(&SplitApplied { asset, scales });
    }

    /// The ratios in force for `asset`: 1 and 1 unless a split was announced and shown.
    pub fn scales(env: Env, asset: Symbol) -> Scales {
        scales_of(&env, &asset)
    }

    /// What each of `asset`'s ratios was before the step that made it what it is. The split
    /// next to that step can be announced from there, to put right a number one off.
    pub fn was(env: Env, asset: Symbol) -> Scales {
        kept(&env, &Key::Was, &asset)
    }

    /// When a ratio of `asset` last changed, or 0 if none ever did. The split next to that step
    /// can be announced until `MEND_WINDOW` after it.
    pub fn stepped(env: Env, asset: Symbol) -> u64 {
        stepped_at(&env, &asset).unwrap_or(0)
    }

    /// The ratios announced for `asset`, if any that can still be applied.
    pub fn next_split(env: Env, asset: Symbol) -> Option<AnnouncedSplit> {
        announced(&env, &asset)
    }

    /// Everything the guard sees for `assets`, with `reason` 0 if every price may be used. Never
    /// refuses: whatever the sources or the dollar oracle hold, the answer is a verdict.
    pub fn verdict(env: Env, assets: Vec<Symbol>) -> Verdict {
        judge(&env, &config(&env), &assets).0
    }

    /// Per stock: which source priced it, which agreed, and which could vote.
    pub fn sources(env: Env, assets: Vec<Symbol>) -> Vec<Pick> {
        judge(&env, &config(&env), &assets).1
    }

    /// `verdict` and `sources` from one read of the sources, so a consumer that records which
    /// sources priced each stock (the Orbit7 vault, on every fill) pays for one pass, not two.
    pub fn verdict_and_sources(env: Env, assets: Vec<Symbol>) -> (Verdict, Vec<Pick>) {
        judge(&env, &config(&env), &assets)
    }

    /// The agreed prices of `assets` (8 decimals), or the reason they cannot be used as a contract
    /// error: `MarketClosed`, `StalePrice`, `NotTrading`, `PriceMismatch` or `DollarOffPeg`.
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

    /// The stocks the primary feed carries.
    pub fn assets(env: Env) -> Vec<Asset> {
        SourceClient::new(&env, &config(&env).primary).assets()
    }

    pub fn base(env: Env) -> Asset {
        Asset::Other(Symbol::new(&env, "USD"))
    }

    pub fn decimals(_env: Env) -> u32 {
        DECIMALS
    }

    /// Seconds within which a price must have been confirmed as its source's newest.
    pub fn resolution(env: Env) -> u32 {
        config(&env).max_age.min(u32::MAX as u64) as u32
    }
}

fn reason_error(code: u32) -> Error {
    match code {
        4 => Error::MarketClosed,
        5 => Error::StalePrice,
        19 => Error::DollarOffPeg,
        24 => Error::NotTrading,
        _ => Error::PriceMismatch,
    }
}

#[cfg(test)]
mod corpus_test;
#[cfg(test)]
mod test;
