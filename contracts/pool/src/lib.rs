//! BinPool: a pool of one token and its dollar, with the liquidity laid out in price bins.
//!
//! - **Bins.** Bin `i` trades at one price, `base_price x (1 + bin_step)^i`. Inside a bin the two
//!   tokens exchange at that price, so a bin's worth is `x x price + y` whatever the mix. Bins above
//!   the active one hold only the token, bins below it only dollars, and the active bin may hold both.
//! - **Providing.** A provider picks the bins. An empty bin takes the side its place allows; a bin
//!   that already has liquidity takes more only in the mix it holds, so adding never moves a price
//!   and is never a swap without a fee. Shares are per bin. One provider's shares in every bin are
//!   one storage entry, and bins are stored sixteen to an entry.
//! - **Trading.** A buy takes the token from the active bin upward, a sell takes dollars from it
//!   downward. The fee is charged on what comes in and stays in the bin it was earned in.
//! - **The feed beside it.** The pool reads a SEP-40 feed for the token (Orbit7's NavFeed, which
//!   answers only while the price guard has a price). While the feed has a price: no trade executes
//!   further than `band_bps` on the wrong side of it, and a trade on the profitable side of it pays
//!   `capture_bps` of the difference to the bin's providers on top of the fee, so most of what an
//!   arbitrageur would take after a gap stays with them.
//! - **The clock beside the feed.** A feed with no price is the ordinary state of a closed market,
//!   and then the pool still trades, at `closed_fee_bps`. Whether the market is closed is asked of a
//!   market clock, directly, in a call whose failure fails the trade. While the clock says the
//!   market is open, no price is no trade (`NoPrice`): the guard refuses the prices, the feed
//!   failed, or a caller wrapped the trade in so many contracts that the feed could not ask its own
//!   sources (Soroban's call stack has a limit, and a feed that never fails answers "none" when it
//!   is hit). None of those is a reason to trade as if nobody were looking. So the first trade
//!   after a weekend meets the feed's new price, and the gap's share is taken.
//!
//! Both tokens have 7 decimals, as Stellar's assets do. No admin, no pause, no upgrade. Unaudited.
#![no_std]

#[cfg(test)]
mod test;

use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype,
    panic_with_error, token, Address, Env, Map, Symbol, Vec,
};

/// Prices are dollars' smallest units per the token's smallest unit, times this.
pub const SCALE: i128 = 1_000_000_000_000_000_000;
/// Fee rates are parts per million of what comes in.
pub const PPM: i128 = 1_000_000;
const BPS: i128 = 10_000;
const MILLION: i128 = 1_000_000;
/// Bins are numbered from `-MAX_ID` to `MAX_ID`. With the widest step this is a price range of
/// about 7x either way, which keeps every power inside an i128.
pub const MAX_ID: i32 = 1_000;
/// The decimals of both tokens: Stellar's assets', and Orbit7's.
pub const DECIMALS: u32 = 7;
/// A feed price above this (a trillion dollars a token, times `SCALE`) is not a price.
pub const MAX_FEED_PRICE: i128 = 1_000_000_000_000 * SCALE;
/// The widest bin: 0.20%.
pub const MAX_STEP_BPS: u32 = 20;
/// No fee takes more than half of what comes in.
pub const MAX_FEE_PPM: i128 = 500_000;
/// Bins stored in one entry.
const CHUNK: i32 = 16;
/// A trade crosses at most this many bins, and a deposit or withdrawal names at most this many:
/// each bounds what one transaction reads and writes.
pub const MAX_BINS: u32 = 64;
/// The most bins one provider's position spreads over (it is one storage entry).
pub const MAX_POSITION: u32 = 256;
/// The most bins `bins` returns in one call.
pub const MAX_VIEW: u32 = 200;

const DAY: u32 = 17_280;
const TTL_THRESHOLD: u32 = 30 * DAY;
const TTL_EXTEND: u32 = 60 * DAY;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// The configuration cannot make a pool.
    InvalidConfig = 1,
    /// An amount of zero or less, or a list that is empty or too long.
    InvalidAmount = 2,
    /// A bin outside `-MAX_ID..=MAX_ID`.
    InvalidBin = 3,
    /// The wrong token for that bin: only the token above the active bin, only dollars below it.
    WrongSide = 4,
    /// The deposit is too small to be a share of the bin.
    TooSmall = 5,
    /// More shares than the provider has in that bin.
    NotEnoughShares = 6,
    /// The trade would execute further from the feed's price than the band allows.
    OutsideBand = 7,
    /// Not enough liquidity within reach: the bins ran out, or the trade needs more than `MAX_BINS`.
    NoLiquidity = 8,
    /// The trade would pay out less than the caller's minimum.
    Slippage = 9,
    /// A number too large to compute with.
    Overflow = 10,
    /// The position would spread over more than `MAX_POSITION` bins.
    TooManyBins = 11,
    /// The market is open and the feed has no price to trade against.
    NoPrice = 12,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    /// The token (sMAG7, a stock token).
    pub token_x: Address,
    /// Its dollar (USDC).
    pub token_y: Address,
    /// A SEP-40 feed that prices `token_x` in dollars.
    pub feed: Address,
    /// The market clock the feed's prices follow (`status().state` is 0 while the market is open):
    /// while it is open, a feed with no price stops trading instead of making it cheaper.
    pub clock: Address,
    /// The width of a bin, in basis points: 10 is 0.10%.
    pub bin_step_bps: u32,
    /// The price of bin 0, in dollars per token with 7 decimals.
    pub base_price: i128,
    /// The fee while the feed has a price, in basis points of what comes in.
    pub fee_bps: u32,
    /// The fee while the feed has none.
    pub closed_fee_bps: u32,
    /// How far on the wrong side of the feed's price a trade may execute, in basis points.
    pub band_bps: u32,
    /// The share of a mispricing kept for the bin's providers, in basis points.
    pub capture_bps: u32,
}

/// One bin as stored.
#[contracttype]
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct Bin {
    pub x: i128,
    pub y: i128,
    pub shares: i128,
}

/// One bin as shown: its number, its price (times `SCALE`) and what it holds.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BinView {
    pub id: i32,
    pub price: i128,
    pub x: i128,
    pub y: i128,
    pub shares: i128,
}

/// What a provider offers one bin: up to `x` of the token and `y` dollars.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Offer {
    pub id: i32,
    pub x: i128,
    pub y: i128,
}

/// Shares to take out of one bin.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Take {
    pub id: i32,
    pub shares: i128,
}

/// A provider's part of one bin: the shares, and what they are worth now.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Held {
    pub id: i32,
    pub shares: i128,
    pub x: i128,
    pub y: i128,
}

/// What a trade would do, or did.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Quote {
    /// What goes out to the trader.
    pub out: i128,
    /// The part of what came in that stayed in the bins as fee.
    pub fee: i128,
    /// The active bin after the trade.
    pub active: i32,
    /// Whether the feed had a price.
    pub anchored: bool,
}

/// The pool at a glance.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Info {
    pub active: i32,
    /// The active bin's price, times `SCALE`.
    pub price: i128,
    /// The feed's price in the same unit, or 0 when it has none.
    pub feed_price: i128,
    /// Everything in the pool.
    pub x: i128,
    pub y: i128,
}

#[contracttype]
enum Key {
    Config,
    /// Decimals of the two tokens and of the feed, read once.
    Units,
    Active,
    Totals,
    Chunk(i32),
    Position(Address),
}

#[contracttype]
#[derive(Clone)]
struct Units {
    x: u32,
    y: u32,
    feed: u32,
}

#[contracttype]
#[derive(Clone, Default)]
struct Totals {
    x: i128,
    y: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

/// The two questions the pool asks its feed (SEP-40).
#[contractclient(name = "FeedClient")]
pub trait Feed {
    fn lastprice(env: Env, asset: Asset) -> Option<PriceData>;
    fn decimals(env: Env) -> u32;
}

/// `MarketClock::status`, field for field.
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct MarketStatus {
    pub state: u32,
    pub stretch_open: u64,
    pub closes_at: u64,
    pub next_open: u64,
    pub regular_open: u64,
    pub last_regular_open: u64,
}

/// The one question the pool asks its clock.
#[contractclient(name = "ClockClient")]
pub trait Clock {
    fn status(env: Env) -> MarketStatus;
}

#[contractevent]
pub struct Added {
    #[topic]
    pub user: Address,
    pub x: i128,
    pub y: i128,
    pub bins: u32,
}

#[contractevent]
pub struct Removed {
    #[topic]
    pub user: Address,
    pub x: i128,
    pub y: i128,
    pub bins: u32,
}

#[contractevent]
pub struct Swapped {
    #[topic]
    pub user: Address,
    pub buy: bool,
    pub amount_in: i128,
    pub out: i128,
    pub fee: i128,
    pub active: i32,
    pub anchored: bool,
}

/* ---------- numbers ---------- */

fn fail(env: &Env, e: Error) -> ! {
    panic_with_error!(env, e)
}

fn mul(env: &Env, a: i128, b: i128) -> i128 {
    a.checked_mul(b)
        .unwrap_or_else(|| fail(env, Error::Overflow))
}

fn add(env: &Env, a: i128, b: i128) -> i128 {
    a.checked_add(b)
        .unwrap_or_else(|| fail(env, Error::Overflow))
}

/// `a x b / c`, rounded down. All three are zero or more, and `c` is not zero.
fn mul_div(env: &Env, a: i128, b: i128, c: i128) -> i128 {
    mul(env, a, b) / c
}

/// `a x b / c`, rounded up.
fn mul_div_up(env: &Env, a: i128, b: i128, c: i128) -> i128 {
    let p = mul(env, a, b);
    let q = p / c;
    if p % c == 0 {
        q
    } else {
        q + 1
    }
}

fn pow10(env: &Env, n: u32) -> i128 {
    10i128
        .checked_pow(n)
        .unwrap_or_else(|| fail(env, Error::Overflow))
}

/// `(1 + step)^n`, times `SCALE`, by squaring.
fn growth(env: &Env, step_bps: u32, n: u32) -> i128 {
    let mut base = SCALE + SCALE / BPS * step_bps as i128;
    let mut out = SCALE;
    let mut n = n;
    while n > 0 {
        if n & 1 == 1 {
            out = mul_div(env, out, base, SCALE);
        }
        n >>= 1;
        if n > 0 {
            base = mul_div(env, base, base, SCALE);
        }
    }
    out
}

/// A dollar price with 7 decimals as the pool's own: dollar units per token unit, times `SCALE`.
/// Both tokens have 7 decimals, so that is the price with eleven more.
fn raw_price(env: &Env, price: i128) -> i128 {
    mul(env, price, pow10(env, 18 - DECIMALS))
}

/// The price of bin `id`, times `SCALE`.
fn price_of(env: &Env, cfg: &Config, id: i32) -> i128 {
    let base = raw_price(env, cfg.base_price);
    // The growth factor with twelve decimals, so that neither product leaves an i128.
    let g = growth(env, cfg.bin_step_bps, id.unsigned_abs()) / MILLION;
    let p = if id >= 0 {
        mul(env, base / MILLION, g) / MILLION
    } else {
        mul(env, base, MILLION * MILLION) / g
    };
    if p <= 0 {
        fail(env, Error::Overflow);
    }
    p
}

fn check_id(env: &Env, id: i32) {
    check_id_or(env, id, Error::InvalidBin);
}

/* ---------- storage ---------- */

fn config(env: &Env) -> Config {
    env.storage()
        .instance()
        .get(&Key::Config)
        .unwrap_or_else(|| fail(env, Error::InvalidConfig))
}

fn units(env: &Env) -> Units {
    env.storage()
        .instance()
        .get(&Key::Units)
        .unwrap_or_else(|| fail(env, Error::InvalidConfig))
}

fn active(env: &Env) -> i32 {
    env.storage().instance().get(&Key::Active).unwrap_or(0)
}

fn totals(env: &Env) -> Totals {
    env.storage()
        .instance()
        .get(&Key::Totals)
        .unwrap_or_default()
}

fn touch(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
}

/// The bins a transaction works on, read once per chunk and written back once.
struct Book {
    chunks: Map<i32, Vec<Bin>>,
    dirty: Vec<i32>,
}

impl Book {
    fn new(env: &Env) -> Self {
        Book {
            chunks: Map::new(env),
            dirty: Vec::new(env),
        }
    }

    fn chunk(&mut self, env: &Env, c: i32) -> Vec<Bin> {
        if let Some(v) = self.chunks.get(c) {
            return v;
        }
        let v: Vec<Bin> = env
            .storage()
            .persistent()
            .get(&Key::Chunk(c))
            .unwrap_or_else(|| {
                let mut v = Vec::new(env);
                for _ in 0..CHUNK {
                    v.push_back(Bin::default());
                }
                v
            });
        self.chunks.set(c, v.clone());
        v
    }

    fn get(&mut self, env: &Env, id: i32) -> Bin {
        let c = id.div_euclid(CHUNK);
        self.chunk(env, c)
            .get(id.rem_euclid(CHUNK) as u32)
            .unwrap_or_default()
    }

    fn set(&mut self, env: &Env, id: i32, bin: Bin) {
        let c = id.div_euclid(CHUNK);
        let mut v = self.chunk(env, c);
        v.set(id.rem_euclid(CHUNK) as u32, bin);
        self.chunks.set(c, v);
        if !self.dirty.contains(c) {
            self.dirty.push_back(c);
        }
    }

    fn save(&self, env: &Env) {
        for c in self.dirty.iter() {
            if let Some(v) = self.chunks.get(c) {
                let key = Key::Chunk(c);
                env.storage().persistent().set(&key, &v);
                env.storage()
                    .persistent()
                    .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
            }
        }
    }
}

fn position(env: &Env, user: &Address) -> Map<i32, i128> {
    env.storage()
        .persistent()
        .get(&Key::Position(user.clone()))
        .unwrap_or(Map::new(env))
}

fn save_position(env: &Env, user: &Address, p: &Map<i32, i128>) {
    let key = Key::Position(user.clone());
    if p.is_empty() {
        env.storage().persistent().remove(&key);
        return;
    }
    env.storage().persistent().set(&key, p);
    env.storage()
        .persistent()
        .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
}

/* ---------- the feed ---------- */

/// The feed's price in the pool's unit, or None when it has none to give: it answers none, it
/// fails, or its number is not positive or too large to be a price.
fn feed_price(env: &Env, cfg: &Config, u: &Units) -> Option<i128> {
    let feed = FeedClient::new(env, &cfg.feed);
    match feed.try_lastprice(&Asset::Stellar(cfg.token_x.clone())) {
        Ok(Ok(Some(p))) if p.price > 0 => {
            // price x 10^(18 - its decimals): both tokens have the same decimals.
            let scale = 10i128.checked_pow(18u32.saturating_sub(u.feed))?;
            p.price.checked_mul(scale).filter(|g| *g <= MAX_FEED_PRICE)
        }
        _ => None,
    }
}

/// The price a trade is measured against: the feed's, or None while the market is closed. With no
/// price while the clock says the market is open there is no trade. The clock is asked directly,
/// so a call that cannot reach it fails the trade.
fn anchor(env: &Env, cfg: &Config, u: &Units) -> Option<i128> {
    let price = feed_price(env, cfg, u);
    if price.is_none() && ClockClient::new(env, &cfg.clock).status().state == 0 {
        fail(env, Error::NoPrice);
    }
    price
}

/// The fee, in parts per million of what comes in, for a trade executing at `price` in a bin.
/// With a feed price: the fee, plus `capture_bps` of how far the bin's price is on the trader's
/// profitable side of it. A trade on the wrong side by more than the band is refused.
fn fee_ppm(env: &Env, cfg: &Config, feed: Option<i128>, price: i128, buy: bool) -> i128 {
    let Some(g) = feed else {
        return cfg.closed_fee_bps as i128 * 100;
    };
    let band = cfg.band_bps as i128;
    let wrong = if buy {
        mul(env, price, BPS) > mul(env, g, BPS + band)
    } else {
        mul(env, price, BPS) < mul(env, g, BPS - band)
    };
    if wrong {
        fail(env, Error::OutsideBand);
    }
    // How far the bin is on the side that pays the trader: buying below, or selling above.
    let edge = if buy { g - price } else { price - g };
    let mut rate = cfg.fee_bps as i128 * 100;
    if edge > 0 {
        let edge_ppm = mul_div(env, edge, PPM, g);
        rate += mul_div(env, edge_ppm, cfg.capture_bps as i128, BPS);
    }
    rate.min(MAX_FEE_PPM)
}

/* ---------- trading ---------- */

/// Walks the bins for one trade. `book` holds what changed; nothing is stored or moved here.
fn trade(env: &Env, cfg: &Config, u: &Units, book: &mut Book, buy: bool, amount_in: i128) -> Quote {
    if amount_in <= 0 {
        fail(env, Error::InvalidAmount);
    }
    let feed = anchor(env, cfg, u);
    let mut id = active(env);
    let mut left = amount_in;
    let mut out = 0i128;
    let mut fee = 0i128;
    let mut steps = 0u32;
    while left > 0 {
        check_id_or(env, id, Error::NoLiquidity);
        steps += 1;
        if steps > MAX_BINS {
            fail(env, Error::NoLiquidity);
        }
        let mut bin = book.get(env, id);
        // What the bin can give: the token to a buyer, dollars to a seller.
        let have = if buy { bin.x } else { bin.y };
        if have == 0 {
            id += if buy { 1 } else { -1 };
            continue;
        }
        let price = price_of(env, cfg, id);
        let rate = fee_ppm(env, cfg, feed, price, buy);
        // What must come in, before the fee, to take everything the bin can give.
        let full_net = if buy {
            mul_div_up(env, have, price, SCALE)
        } else {
            mul_div_up(env, have, SCALE, price)
        };
        let full = mul_div_up(env, full_net, PPM, PPM - rate);
        if left >= full {
            out = add(env, out, have);
            fee = add(env, fee, full - full_net);
            left -= full;
            if buy {
                bin.x = 0;
                bin.y = add(env, bin.y, full);
            } else {
                bin.y = 0;
                bin.x = add(env, bin.x, full);
            }
            book.set(env, id, bin);
            id += if buy { 1 } else { -1 };
        } else {
            let paid = mul_div_up(env, left, rate, PPM);
            let net = left - paid;
            let got = if buy {
                mul_div(env, net, SCALE, price)
            } else {
                mul_div(env, net, price, SCALE)
            };
            let got = got.min(have);
            out = add(env, out, got);
            fee = add(env, fee, paid);
            if buy {
                bin.x -= got;
                bin.y = add(env, bin.y, left);
            } else {
                bin.y -= got;
                bin.x = add(env, bin.x, left);
            }
            book.set(env, id, bin);
            left = 0;
        }
    }
    // The pointer rests on the last bin that still has something for the next trade either way.
    let id = id.clamp(-MAX_ID, MAX_ID);
    Quote {
        out,
        fee,
        active: id,
        anchored: feed.is_some(),
    }
}

fn check_id_or(env: &Env, id: i32, e: Error) {
    if !(-MAX_ID..=MAX_ID).contains(&id) {
        fail(env, e);
    }
}

#[contract]
pub struct BinPool;

#[contractimpl]
impl BinPool {
    /// `active` is the bin the price starts in. The two tokens' and the feed's decimals are read here.
    pub fn __constructor(env: Env, cfg: Config, active: i32) {
        if cfg.bin_step_bps == 0
            || cfg.bin_step_bps > MAX_STEP_BPS
            || cfg.base_price <= 0
            || cfg.fee_bps as i128 * 100 > MAX_FEE_PPM
            || cfg.closed_fee_bps as i128 * 100 > MAX_FEE_PPM
            || cfg.band_bps as i128 >= BPS
            || cfg.capture_bps as i128 > BPS
            || cfg.token_x == cfg.token_y
        {
            fail(&env, Error::InvalidConfig);
        }
        check_id(&env, active);
        let u = Units {
            x: token::Client::new(&env, &cfg.token_x).decimals(),
            y: token::Client::new(&env, &cfg.token_y).decimals(),
            feed: FeedClient::new(&env, &cfg.feed).decimals(),
        };
        // Stellar's assets have 7 decimals, and so do Orbit7's tokens: the arithmetic is checked
        // for those and takes no others.
        if u.x != DECIMALS || u.y != DECIMALS || u.feed > 18 {
            fail(&env, Error::InvalidConfig);
        }
        // The clock must answer now: it is asked on every trade that finds no price.
        ClockClient::new(&env, &cfg.clock).status();
        env.storage().instance().set(&Key::Config, &cfg);
        env.storage().instance().set(&Key::Units, &u);
        env.storage().instance().set(&Key::Active, &active);
        // Both ends of the range must be prices the pool can compute.
        price_of(&env, &cfg, MAX_ID);
        price_of(&env, &cfg, -MAX_ID);
    }

    /// Provide liquidity. Each offer names a bin and the most of each token to put there; what the
    /// bin does not take is never moved. Returns what was taken in all: `(x, y)`.
    ///
    /// An empty bin takes dollars below the active bin, the token above it and either in it. A bin
    /// with liquidity takes more only in the mix it holds.
    pub fn add(env: Env, user: Address, offers: Vec<Offer>) -> (i128, i128) {
        user.require_auth();
        if offers.is_empty() || offers.len() > MAX_BINS {
            fail(&env, Error::InvalidAmount);
        }
        let cfg = config(&env);
        let act = active(&env);
        let mut book = Book::new(&env);
        let mut pos = position(&env, &user);
        let (mut in_x, mut in_y) = (0i128, 0i128);
        for o in offers.iter() {
            check_id(&env, o.id);
            if o.x < 0 || o.y < 0 || (o.x == 0 && o.y == 0) {
                fail(&env, Error::InvalidAmount);
            }
            let mut bin = book.get(&env, o.id);
            let (dx, dy, minted) = if bin.shares == 0 {
                if (o.id > act && o.y > 0) || (o.id < act && o.x > 0) {
                    fail(&env, Error::WrongSide);
                }
                let price = price_of(&env, &cfg, o.id);
                (o.x, o.y, add(&env, mul_div(&env, o.x, price, SCALE), o.y))
            } else {
                // In the bin's own mix: the smaller of the two shares the offer would buy.
                let by_x = if bin.x > 0 {
                    Some(mul_div(&env, o.x, bin.shares, bin.x))
                } else {
                    None
                };
                let by_y = if bin.y > 0 {
                    Some(mul_div(&env, o.y, bin.shares, bin.y))
                } else {
                    None
                };
                let minted = match (by_x, by_y) {
                    (Some(a), Some(b)) => a.min(b),
                    (Some(a), None) => a,
                    (None, Some(b)) => b,
                    (None, None) => 0,
                };
                (
                    mul_div_up(&env, minted, bin.x, bin.shares),
                    mul_div_up(&env, minted, bin.y, bin.shares),
                    minted,
                )
            };
            // Less than one share of this bin: nothing of the offer is taken, and the other bins
            // of the call are not held up by it.
            if minted <= 0 {
                continue;
            }
            bin.x = add(&env, bin.x, dx);
            bin.y = add(&env, bin.y, dy);
            bin.shares = add(&env, bin.shares, minted);
            book.set(&env, o.id, bin);
            pos.set(o.id, add(&env, pos.get(o.id).unwrap_or(0), minted));
            in_x = add(&env, in_x, dx);
            in_y = add(&env, in_y, dy);
        }
        if pos.len() > MAX_POSITION {
            fail(&env, Error::TooManyBins);
        }
        // No offer was a share of its bin.
        if in_x == 0 && in_y == 0 {
            fail(&env, Error::TooSmall);
        }
        let here = env.current_contract_address();
        if in_x > 0 {
            token::Client::new(&env, &cfg.token_x).transfer(&user, &here, &in_x);
        }
        if in_y > 0 {
            token::Client::new(&env, &cfg.token_y).transfer(&user, &here, &in_y);
        }
        book.save(&env);
        save_position(&env, &user, &pos);
        let mut t = totals(&env);
        t.x = add(&env, t.x, in_x);
        t.y = add(&env, t.y, in_y);
        env.storage().instance().set(&Key::Totals, &t);
        touch(&env);
        env.events().publish_event(&Added {
            user,
            x: in_x,
            y: in_y,
            bins: offers.len(),
        });
        (in_x, in_y)
    }

    /// Take liquidity out: shares of bins back for their part of what the bins hold now, fees
    /// included. Returns `(x, y)`.
    pub fn remove(env: Env, user: Address, takes: Vec<Take>) -> (i128, i128) {
        user.require_auth();
        if takes.is_empty() || takes.len() > MAX_BINS {
            fail(&env, Error::InvalidAmount);
        }
        let cfg = config(&env);
        let mut book = Book::new(&env);
        let mut pos = position(&env, &user);
        let (mut out_x, mut out_y) = (0i128, 0i128);
        for t in takes.iter() {
            check_id(&env, t.id);
            let held = pos.get(t.id).unwrap_or(0);
            if t.shares <= 0 {
                fail(&env, Error::InvalidAmount);
            }
            if t.shares > held {
                fail(&env, Error::NotEnoughShares);
            }
            let mut bin = book.get(&env, t.id);
            let dx = mul_div(&env, t.shares, bin.x, bin.shares);
            let dy = mul_div(&env, t.shares, bin.y, bin.shares);
            bin.x -= dx;
            bin.y -= dy;
            bin.shares -= t.shares;
            book.set(&env, t.id, bin);
            if held == t.shares {
                pos.remove(t.id);
            } else {
                pos.set(t.id, held - t.shares);
            }
            out_x = add(&env, out_x, dx);
            out_y = add(&env, out_y, dy);
        }
        book.save(&env);
        save_position(&env, &user, &pos);
        let mut tot = totals(&env);
        tot.x -= out_x;
        tot.y -= out_y;
        env.storage().instance().set(&Key::Totals, &tot);
        touch(&env);
        let here = env.current_contract_address();
        if out_x > 0 {
            token::Client::new(&env, &cfg.token_x).transfer(&here, &user, &out_x);
        }
        if out_y > 0 {
            token::Client::new(&env, &cfg.token_y).transfer(&here, &user, &out_y);
        }
        env.events().publish_event(&Removed {
            user,
            x: out_x,
            y: out_y,
            bins: takes.len(),
        });
        (out_x, out_y)
    }

    /// Trade. `buy` pays `amount_in` dollars for the token; a sell pays `amount_in` of the token
    /// for dollars. Fails unless at least `min_out` comes back.
    pub fn swap(env: Env, user: Address, buy: bool, amount_in: i128, min_out: i128) -> Quote {
        user.require_auth();
        let cfg = config(&env);
        let u = units(&env);
        let mut book = Book::new(&env);
        let q = trade(&env, &cfg, &u, &mut book, buy, amount_in);
        if q.out <= 0 || q.out < min_out {
            fail(&env, Error::Slippage);
        }
        let here = env.current_contract_address();
        let (token_in, token_out) = if buy {
            (&cfg.token_y, &cfg.token_x)
        } else {
            (&cfg.token_x, &cfg.token_y)
        };
        token::Client::new(&env, token_in).transfer(&user, &here, &amount_in);
        book.save(&env);
        env.storage().instance().set(&Key::Active, &q.active);
        let mut t = totals(&env);
        if buy {
            t.y = add(&env, t.y, amount_in);
            t.x -= q.out;
        } else {
            t.x = add(&env, t.x, amount_in);
            t.y -= q.out;
        }
        env.storage().instance().set(&Key::Totals, &t);
        touch(&env);
        token::Client::new(&env, token_out).transfer(&here, &user, &q.out);
        env.events().publish_event(&Swapped {
            user,
            buy,
            amount_in,
            out: q.out,
            fee: q.fee,
            active: q.active,
            anchored: q.anchored,
        });
        q
    }

    /// What `swap` would do now, with nothing moved.
    pub fn quote(env: Env, buy: bool, amount_in: i128) -> Quote {
        let cfg = config(&env);
        let u = units(&env);
        let mut book = Book::new(&env);
        trade(&env, &cfg, &u, &mut book, buy, amount_in)
    }

    pub fn config(env: Env) -> Config {
        config(&env)
    }

    pub fn info(env: Env) -> Info {
        let cfg = config(&env);
        let u = units(&env);
        let act = active(&env);
        let t = totals(&env);
        Info {
            active: act,
            price: price_of(&env, &cfg, act),
            feed_price: feed_price(&env, &cfg, &u).unwrap_or(0),
            x: t.x,
            y: t.y,
        }
    }

    /// The bins from `from` to `to`, both included: at most `MAX_VIEW` of them.
    pub fn bins(env: Env, from: i32, to: i32) -> Vec<BinView> {
        check_id(&env, from);
        check_id(&env, to);
        if to < from || (to - from) as u32 >= MAX_VIEW {
            fail(&env, Error::InvalidAmount);
        }
        let cfg = config(&env);
        let mut book = Book::new(&env);
        let mut out = Vec::new(&env);
        for id in from..=to {
            let b = book.get(&env, id);
            out.push_back(BinView {
                id,
                price: price_of(&env, &cfg, id),
                x: b.x,
                y: b.y,
                shares: b.shares,
            });
        }
        out
    }

    /// A provider's bins, lowest first, with what each part is worth now.
    pub fn position(env: Env, user: Address) -> Vec<Held> {
        let pos = position(&env, &user);
        let mut book = Book::new(&env);
        let mut out = Vec::new(&env);
        for (id, shares) in pos.iter() {
            let b = book.get(&env, id);
            out.push_back(Held {
                id,
                shares,
                x: mul_div(&env, shares, b.x, b.shares),
                y: mul_div(&env, shares, b.y, b.shares),
            });
        }
        out
    }
}
