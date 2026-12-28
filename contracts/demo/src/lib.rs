//! DemoPrices: the prices of the demo's tokens, on testnet only.
//!
//! This is not `PriceGuard`, and nothing that matters should rest on it. `PriceGuard` takes a price
//! with the signatures of Chainlink's nodes and checks it against a second source. The stocks here
//! have neither on Stellar yet: a fixed key copies the last price a public market gives for each
//! (`source` names it), and that key's word is all there is. Anyone can compare a price with the
//! market's own record, and nobody but the posters can change one.
//!
//! It answers as `PriceGuard` does (`verdict`, `verdict_and_sources`), so the same vault holds a
//! demo token and trades it the same way. What it can say no to is little: a stock it does not
//! carry, and a price nobody has confirmed for `max_age` seconds. The market it copies trades every
//! hour of every day, so it is always open.
//!
//! No admin: the posters, the stocks, the source and the age are fixed at deployment.
#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error, vec,
    Address, Env, Map, String, Symbol, Vec,
};

pub const DECIMALS: u32 = 8;
/// The highest price a post may carry: one billion dollars a share, with `DECIMALS`.
pub const MAX_PRICE: i128 = 100_000_000_000_000_000;
/// The most stocks one contract carries: a post writes all of them as one entry.
pub const MAX_ASSETS: u32 = 64;
/// `Verdict::reason` for a price nobody has confirmed lately, as `PriceGuard` numbers it.
pub const STALE: u32 = 5;
const TTL_THRESHOLD: u32 = 100_000;
const TTL_EXTEND: u32 = 500_000;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    InvalidConfig = 1,
    /// A stock this contract does not carry.
    UnknownAsset = 2,
    /// A price below zero or above `MAX_PRICE`, or not one price and one time for every stock.
    BadPrice = 7,
    /// A price from later than this ledger's time.
    FromTheFuture = 8,
    /// Not one of the posters.
    NotPoster = 9,
}

/// The newest price of a stock: its last trade's, when the market said so (`source_time`), and the
/// ledger time of the post.
#[contracttype]
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct Quote {
    pub price: i128,
    pub source_time: u64,
    pub checked_at: u64,
}

/// `MarketClock::status`, field for field. `state` 0 is open.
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

/// `PriceGuard::verdict`, field for field. No second source is asked here, so `checks` are 0.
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

/// `PriceGuard`'s per-stock pick. Here always the one price there is (0) and no second source (3).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Pick {
    pub price: u32,
    pub check: u32,
    pub fresh: u32,
}

#[contracttype]
enum Key {
    Posters,
    Source,
    MaxAge,
    Assets,
    Quotes,
}

/// A post: how many stocks it confirmed.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Posted {
    pub stocks: u32,
}

#[contract]
pub struct DemoPrices;

fn get<T: soroban_sdk::TryFromVal<Env, soroban_sdk::Val>>(env: &Env, key: &Key) -> T {
    env.storage()
        .instance()
        .get(key)
        .unwrap_or_else(|| panic_with_error!(env, Error::InvalidConfig))
}

fn book(env: &Env) -> Map<Symbol, Quote> {
    env.storage()
        .persistent()
        .get(&Key::Quotes)
        .unwrap_or(Map::new(env))
}

fn verdict_of(env: &Env, assets: &Vec<Symbol>) -> Verdict {
    let listed: Vec<Symbol> = get(env, &Key::Assets);
    let max_age: u64 = get(env, &Key::MaxAge);
    let now = env.ledger().timestamp();
    let book = book(env);
    let mut v = Verdict {
        reason: 0,
        prices: vec![env],
        checks: vec![env],
        gaps: vec![env],
        source_times: vec![env],
        max_gap_bps: 0,
        oldest_source: u64::MAX,
        primary_confirmed: u64::MAX,
        oldest_confirmed: u64::MAX,
        check_oldest_source: 0,
        market: MarketStatus {
            state: 0,
            stretch_open: 1,
            closes_at: u64::MAX,
            next_open: 0,
            regular_open: 1,
            last_regular_open: 1,
        },
    };
    for a in assets.iter() {
        if !listed.contains(&a) {
            panic_with_error!(env, Error::UnknownAsset);
        }
        let q = book.get(a).unwrap_or_default();
        if q.price <= 0 || q.checked_at.saturating_add(max_age) < now {
            v.reason = STALE;
        }
        v.prices.push_back(q.price);
        v.checks.push_back(0);
        v.gaps.push_back(0);
        v.source_times.push_back(q.source_time);
        v.oldest_source = v.oldest_source.min(q.source_time);
        v.primary_confirmed = v.primary_confirmed.min(q.checked_at);
    }
    if assets.is_empty() {
        panic_with_error!(env, Error::UnknownAsset);
    }
    v.oldest_confirmed = v.primary_confirmed;
    v
}

#[contractimpl]
impl DemoPrices {
    pub fn __constructor(
        env: Env,
        posters: Vec<Address>,
        assets: Vec<Symbol>,
        source: String,
        max_age: u64,
    ) {
        let mut seen: Map<Symbol, ()> = Map::new(&env);
        for a in assets.iter() {
            seen.set(a, ());
        }
        if posters.is_empty()
            || assets.is_empty()
            || assets.len() > MAX_ASSETS
            || seen.len() != assets.len()
            || source.is_empty()
            || max_age == 0
        {
            panic_with_error!(&env, Error::InvalidConfig);
        }
        let s = env.storage().instance();
        s.set(&Key::Posters, &posters);
        s.set(&Key::Assets, &assets);
        s.set(&Key::Source, &source);
        s.set(&Key::MaxAge, &max_age);
    }

    /// The newest prices, one for each stock in the order of `assets`, with the time the market gave
    /// each. A price of 0 says nothing about that stock: it keeps the one it has, and that one ages.
    /// So does a price from before the one on record. Posters only.
    pub fn post(env: Env, by: Address, prices: Vec<i128>, source_times: Vec<u64>) -> u32 {
        by.require_auth();
        if !get::<Vec<Address>>(&env, &Key::Posters).contains(&by) {
            panic_with_error!(&env, Error::NotPoster);
        }
        let assets: Vec<Symbol> = get(&env, &Key::Assets);
        if prices.len() != assets.len() || source_times.len() != assets.len() {
            panic_with_error!(&env, Error::BadPrice);
        }
        let now = env.ledger().timestamp();
        let mut book = book(&env);
        let mut stocks = 0;
        for ((a, price), source_time) in assets.iter().zip(prices.iter()).zip(source_times.iter()) {
            if !(0..=MAX_PRICE).contains(&price) {
                panic_with_error!(&env, Error::BadPrice);
            }
            if source_time > now {
                panic_with_error!(&env, Error::FromTheFuture);
            }
            let was = book.get(a.clone()).unwrap_or_default();
            if price == 0 || source_time < was.source_time {
                continue;
            }
            book.set(
                a,
                Quote {
                    price,
                    source_time,
                    checked_at: now,
                },
            );
            stocks += 1;
        }
        let s = env.storage();
        s.persistent().set(&Key::Quotes, &book);
        s.persistent()
            .extend_ttl(&Key::Quotes, TTL_THRESHOLD, TTL_EXTEND);
        s.instance().extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
        env.events().publish_event(&Posted { stocks });
        stocks
    }

    pub fn verdict(env: Env, assets: Vec<Symbol>) -> Verdict {
        verdict_of(&env, &assets)
    }

    pub fn verdict_and_sources(env: Env, assets: Vec<Symbol>) -> (Verdict, Vec<Pick>) {
        let v = verdict_of(&env, &assets);
        let mut picks = vec![&env];
        for _ in assets.iter() {
            picks.push_back(Pick {
                price: 0,
                check: 3,
                fresh: u32::from(v.reason == 0),
            });
        }
        (v, picks)
    }

    /// The newest price of each stock asked for; all zeros for one with none yet.
    pub fn quotes(env: Env, assets: Vec<Symbol>) -> Vec<Quote> {
        let book = book(&env);
        let mut out = vec![&env];
        for a in assets.iter() {
            out.push_back(book.get(a).unwrap_or_default());
        }
        out
    }

    pub fn assets(env: Env) -> Vec<Symbol> {
        get(&env, &Key::Assets)
    }

    pub fn posters(env: Env) -> Vec<Address> {
        get(&env, &Key::Posters)
    }

    pub fn source(env: Env) -> String {
        get(&env, &Key::Source)
    }

    pub fn max_age(env: Env) -> u64 {
        get(&env, &Key::MaxAge)
    }

    pub fn decimals(_env: Env) -> u32 {
        DECIMALS
    }
}

#[cfg(test)]
mod test;
