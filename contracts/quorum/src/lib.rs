//! Deploy once for each feed family. A signer has one replaceable vote over a complete
//! snapshot. Two fresh, identical votes select the median of three for every price, with
//! its actual Chainlink round and timestamp. No interpolation or mixing rounds. A snapshot
//! that moves any price more than 30% from the confirmed one needs all three votes.
//!
//! Auth is the Stellar account signature over the invocation (including contract ID and
//! arguments). The oldest observation of the agreeing pair timestamps a confirmation,
//! so one operator cannot keep prices fresh by echoing a peer's old vote.
#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error, Address,
    Env, String, Symbol, Vec,
};

pub const WINDOW: u64 = 45;
const MAX_PRICE: i128 = i128::MAX / 10_000;
const MAX_MOVE_BPS: i128 = 3_000;
const N: u32 = 3;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    BadConfig = 1,
    UnknownSigner = 2,
    Expired = 3,
    Replay = 4,
    BadSnapshot = 5,
    InvalidRound = 6,
    MoveTooLarge = 7,
    NotReady = 8,
    UnknownAsset = 9,
    Overflow = 90,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Post {
    pub asset: Symbol,
    pub price: i128,
    pub round: u128,
    pub source_time: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Quote {
    pub price: i128,
    pub round: u128,
    pub source_time: u64,
    pub checked_at: u64,
}

#[contracttype]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

#[contracttype]
#[derive(Clone)]
struct Vote {
    at: u64,
    posts: Vec<Post>,
}

#[contracttype]
#[derive(Clone)]
pub struct Config {
    pub signers: Vec<Address>,
    pub symbols: Vec<Symbol>,
    pub source: String,
}

/// Slots are UTC minutes since deployment, including the current minute. A signer gets
/// at most one participation credit per minute, regardless of the number of transactions.
#[contracttype]
#[derive(Clone)]
pub struct Health {
    pub since: u64,
    pub as_of: u64,
    pub last_seen: Vec<u64>,
    pub active_minutes: Vec<u64>,
    pub confirmed_minutes: u64,
    pub confirmed_at: u64,
    pub participants: u32,
}

#[contracttype]
enum Key {
    Config,
    Health,
    Vote(u32),
    Quotes,
}

#[contractevent(topics = ["quorum"], data_format = "vec")]
pub struct Confirmed {
    pub checked_at: u64,
    pub participants: u32,
    pub quotes: Vec<Quote>,
}

/// A signer's vote was recorded without confirming a snapshot (a confirmation emits `Confirmed`).
#[contractevent(topics = ["vote"], data_format = "vec")]
pub struct Voted {
    #[topic]
    pub signer: Address,
    pub observed_at: u64,
}

fn config(env: &Env) -> Config {
    env.storage()
        .instance()
        .get(&Key::Config)
        .unwrap_or_else(|| panic_with_error!(env, Error::BadConfig))
}

fn add_u64(env: &Env, a: u64, b: u64) -> u64 {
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

/// The participation bit of signer `i` (below `N`).
fn bit(i: u32) -> u32 {
    1 << i
}

/// Checks a snapshot and returns whether any price moved more than `MAX_MOVE_BPS` from the
/// confirmed one. Such a move is not refused outright: real prices can gap after an outage,
/// an earnings release or a split. It needs all three signers instead of two.
fn validate(env: &Env, cfg: &Config, posts: &Vec<Post>, previous: Option<&Vec<Quote>>) -> bool {
    let mut large = false;
    if posts.len() != cfg.symbols.len() {
        panic_with_error!(env, Error::BadSnapshot);
    }
    let now = env.ledger().timestamp();
    for (i, p) in posts.iter().enumerate() {
        let symbol = cfg
            .symbols
            .get(i as u32)
            .unwrap_or_else(|| panic_with_error!(env, Error::BadSnapshot));
        if p.asset != symbol
            || !(1..=MAX_PRICE).contains(&p.price)
            || p.round == 0
            || p.source_time == 0
            || p.source_time > now
        {
            panic_with_error!(env, Error::BadSnapshot);
        }
        if let Some(prices) = previous {
            let q = prices
                .get(i as u32)
                .unwrap_or_else(|| panic_with_error!(env, Error::BadSnapshot));
            if p.round == q.round && p.price == q.price && p.source_time == q.source_time {
                continue;
            }
            if p.source_time <= q.source_time || p.round <= q.round {
                panic_with_error!(env, Error::InvalidRound);
            }
            let moved = sub(env, p.price, q.price).abs();
            if mul(env, moved, 10_000) > mul(env, q.price, MAX_MOVE_BPS) {
                large = true;
            }
        }
    }
    large
}

fn new_minute(before: u64, after: u64) -> u64 {
    u64::from(before == 0 || after / 60 > before / 60)
}

#[contract]
pub struct Quorum;

#[contractimpl]
impl Quorum {
    /// No admin override. Replacing signers requires a new deployment and consumer opt-in.
    pub fn __constructor(env: Env, cfg: Config) {
        if cfg.signers.len() != N || cfg.symbols.is_empty() || cfg.symbols.len() > 7 {
            panic_with_error!(&env, Error::BadConfig);
        }
        for (i, a) in cfg.signers.iter().enumerate() {
            if cfg.signers.first_index_of(&a) != Some(i as u32) {
                panic_with_error!(&env, Error::BadConfig);
            }
        }
        for (i, a) in cfg.symbols.iter().enumerate() {
            if cfg.symbols.first_index_of(&a) != Some(i as u32) {
                panic_with_error!(&env, Error::BadConfig);
            }
        }
        let now = env.ledger().timestamp();
        let zeros = Vec::from_array(&env, [0u64; 3]);
        let h = Health {
            since: now,
            as_of: now,
            last_seen: zeros.clone(),
            active_minutes: zeros,
            confirmed_minutes: 0,
            confirmed_at: 0,
            participants: 0,
        };
        let s = env.storage().instance();
        s.set(&Key::Config, &cfg);
        s.set(&Key::Health, &h);
        s.extend_ttl(100_000, 500_000);
    }

    /// Returns true only when the confirmed snapshot advances. A successful false
    /// result still records the authenticated observation (event `Voted`), waiting for another vote.
    pub fn post(env: Env, signer: Address, observed_at: u64, posts: Vec<Post>) -> bool {
        let s = env.storage().instance();
        let cfg = config(&env);
        let Some(index) = cfg.signers.first_index_of(&signer) else {
            panic_with_error!(&env, Error::UnknownSigner);
        };
        signer.require_auth();
        let now = env.ledger().timestamp();
        let mut h = Self::health(env.clone());
        if observed_at == 0
            || observed_at < h.since
            || observed_at > now
            || now - observed_at > WINDOW
        {
            panic_with_error!(&env, Error::Expired);
        }
        let last = h
            .last_seen
            .get(index)
            .unwrap_or_else(|| panic_with_error!(&env, Error::UnknownSigner));
        if observed_at <= last {
            panic_with_error!(&env, Error::Replay);
        }
        let previous = s.get::<_, Vec<Quote>>(&Key::Quotes);
        let large = validate(&env, &cfg, &posts, previous.as_ref());
        let active = h
            .active_minutes
            .get(index)
            .unwrap_or_else(|| panic_with_error!(&env, Error::UnknownSigner));
        let count = add_u64(&env, active, new_minute(last, observed_at));
        h.last_seen.set(index, observed_at);
        h.active_minutes.set(index, count);
        let mut peer = 0;
        let mut mask = bit(index);
        for i in 0..N {
            if i == index {
                continue;
            }
            if let Some(v) = s.get::<_, Vote>(&Key::Vote(i)) {
                if now.saturating_sub(v.at) <= WINDOW && v.posts == posts {
                    peer = peer.max(v.at);
                    mask |= bit(i);
                }
            }
        }
        // With three operators, two equal reports are necessarily the median. Require
        // exact agreement even on timestamps and IDs, not just a small price spread.
        let checked_at = observed_at.min(peer);
        let everyone = (1u32 << N) - 1;
        let advanced = checked_at > h.confirmed_at && (!large || mask == everyone);
        if advanced {
            let mut quotes = Vec::new(&env);
            for p in posts.iter() {
                quotes.push_back(Quote {
                    price: p.price,
                    round: p.round,
                    source_time: p.source_time,
                    checked_at,
                });
            }
            s.set(&Key::Quotes, &quotes);
            h.confirmed_minutes = add_u64(
                &env,
                h.confirmed_minutes,
                new_minute(h.confirmed_at, checked_at),
            );
            h.confirmed_at = checked_at;
            h.participants = mask;
            env.events().publish_event(&Confirmed {
                checked_at,
                participants: mask,
                quotes,
            });
        } else {
            env.events().publish_event(&Voted {
                signer: signer.clone(),
                observed_at,
            });
        }
        s.set(
            &Key::Vote(index),
            &Vote {
                at: observed_at,
                posts,
            },
        );
        s.set(&Key::Health, &h);
        s.extend_ttl(100_000, 500_000);
        advanced
    }

    pub fn config(env: Env) -> Config {
        config(&env)
    }

    pub fn source(env: Env) -> String {
        config(&env).source
    }

    pub fn health(env: Env) -> Health {
        let mut h: Health = env
            .storage()
            .instance()
            .get(&Key::Health)
            .unwrap_or_else(|| panic_with_error!(&env, Error::BadConfig));
        h.as_of = env.ledger().timestamp();
        h
    }

    pub fn assets(env: Env) -> Vec<Asset> {
        let mut out = Vec::new(&env);
        for a in config(&env).symbols.iter() {
            out.push_back(Asset::Other(a));
        }
        out
    }

    pub fn quote(env: Env, asset: Symbol) -> Option<Quote> {
        let i = config(&env).symbols.first_index_of(&asset)?;
        env.storage()
            .instance()
            .get::<_, Vec<Quote>>(&Key::Quotes)?
            .get(i)
    }

    /// Compatible with PriceGuard. Fail closed before the first majority. Stale
    /// snapshots keep their original checked_at so the guard can explain a refusal.
    pub fn quotes(env: Env, assets: Vec<Symbol>) -> Vec<Quote> {
        let cfg = config(&env);
        let Some(stored) = env.storage().instance().get::<_, Vec<Quote>>(&Key::Quotes) else {
            panic_with_error!(&env, Error::NotReady);
        };
        let mut out = Vec::new(&env);
        for a in assets.iter() {
            let Some(i) = cfg.symbols.first_index_of(&a) else {
                panic_with_error!(&env, Error::UnknownAsset);
            };
            let q = stored
                .get(i)
                .unwrap_or_else(|| panic_with_error!(&env, Error::NotReady));
            out.push_back(q);
        }
        out
    }
}

#[cfg(test)]
mod test;
