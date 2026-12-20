//! Price relay: one source of US stock prices, carried from another chain to Soroban.
//!
//! Orbit7 runs two of these, one per source, so the vault can check them against each other:
//! the Coinbase tokenized-stock NAV feeds on Base (24/5) and the US stock price feeds on Arbitrum
//! (NYSE hours), both Chainlink `AggregatorV3`. A relayer reads a feed and posts its answer here
//! together with the feed's own `updatedAt` and round id; `source()` says which feeds. The contract
//! does not trust the relayer's clock: every price carries the source time, which must move forward
//! and may not be in the future, so a consumer can bound staleness against the source, not the post.
//! A single post may not move a price by more than `max_move_bps` from the last one, so a bad read or
//! a compromised relayer cannot jump the index in one step. A post names each asset at most once,
//! and a price changes at most once per ledger, so the limit cannot be compounded inside one
//! transaction or one ledger. No price may exceed `MAX_PRICE` (a billion dollars a share).
//!
//! Chainlink's tokenized-stock feeds update on deviation, so a price can be hours old and still be the
//! latest. The relayer re-posts an unchanged round as a heartbeat: that refreshes `checked_at`, the
//! last ledger time the relayer confirmed this round is still the newest on Base. Consumers bound
//! `checked_at` for liveness and `source_time` for which session the price belongs to.
//!
//! Prices use 8 decimals, like the source feeds. Reads follow SEP-40 (`lastprice`, `decimals`,
//! `base`, `assets`, `resolution`) so any Soroban protocol that speaks SEP-40 can consume them.
#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error, Address,
    Env, String, Symbol, TryFromVal, Val, Vec,
};

pub const DECIMALS: u32 = 8;
/// The highest price a post may carry: one billion dollars a share, with `DECIMALS`.
pub const MAX_PRICE: i128 = 100_000_000_000_000_000;
const TTL_THRESHOLD: u32 = 100_000;
const TTL_EXTEND: u32 = 500_000;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    AlreadyInitialized = 1,
    UnknownAsset = 2,
    NonPositivePrice = 3,
    SourceTimeNotIncreasing = 4,
    SourceTimeInFuture = 5,
    MoveTooLarge = 6,
    LengthMismatch = 7,
    InvalidConfig = 8,
    /// A post that names the same asset twice.
    DuplicateAsset = 9,
    /// A second price change for an asset in the same ledger.
    OneChangePerLedger = 10,
    /// A price above `MAX_PRICE`.
    PriceTooHigh = 11,
    Overflow = 90,
}

/// SEP-40 asset identifier. Only `Other` (a ticker) is used here.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

/// SEP-40 price record: price with `DECIMALS`, and the source (Chainlink `updatedAt`) time.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

/// Full record of the last post of an asset.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Quote {
    pub price: i128,
    /// Chainlink `updatedAt` of the source round, unix seconds.
    pub source_time: u64,
    /// Chainlink round id of the source round.
    pub round: u128,
    /// Ledger time the relayer last confirmed this round is still the newest on the source.
    pub checked_at: u64,
}

/// One price in a batch post.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Post {
    pub asset: Symbol,
    pub price: i128,
    pub source_time: u64,
    pub round: u128,
}

#[contracttype]
enum Key {
    Admin,
    Relayer,
    Assets,
    MaxMoveBps,
    Source,
    Quote(Symbol),
}

#[contractevent(topics = ["price"], data_format = "vec")]
pub struct PricePosted {
    #[topic]
    pub asset: Symbol,
    pub price: i128,
    pub source_time: u64,
    pub round: u128,
}

#[contractevent(topics = ["relayer"], data_format = "single-value")]
pub struct RelayerSet {
    pub relayer: Address,
}

#[contractevent(topics = ["max_move"], data_format = "single-value")]
pub struct MaxMoveSet {
    pub max_move_bps: u32,
}

/// A setting the constructor writes.
fn setting<V: TryFromVal<Env, Val>>(env: &Env, key: &Key) -> V {
    env.storage()
        .instance()
        .get(key)
        .unwrap_or_else(|| panic_with_error!(env, Error::InvalidConfig))
}

fn sub(env: &Env, a: i128, b: i128) -> i128 {
    a.checked_sub(b)
        .unwrap_or_else(|| panic_with_error!(env, Error::Overflow))
}

fn mul(env: &Env, a: i128, b: i128) -> i128 {
    a.checked_mul(b)
        .unwrap_or_else(|| panic_with_error!(env, Error::Overflow))
}

#[contract]
pub struct PriceRelay;

#[contractimpl]
impl PriceRelay {
    /// `source`: which feeds this relay carries, for people and tools. `assets`: the tickers it
    /// serves. `max_move_bps`: largest move one post may make (e.g. 2_000 = 20%).
    pub fn __constructor(
        env: Env,
        admin: Address,
        relayer: Address,
        source: String,
        assets: Vec<Symbol>,
        max_move_bps: u32,
    ) {
        if assets.is_empty() || max_move_bps == 0 || max_move_bps > 10_000 {
            panic_with_error!(&env, Error::InvalidConfig);
        }
        let s = env.storage().instance();
        s.set(&Key::Admin, &admin);
        s.set(&Key::Relayer, &relayer);
        s.set(&Key::Assets, &assets);
        s.set(&Key::MaxMoveBps, &max_move_bps);
        s.set(&Key::Source, &source);
    }

    /// Post a batch of prices. Relayer only. Each asset appears at most once. Each price must be
    /// positive and at most `MAX_PRICE`, its source time must be later than the stored one and
    /// not ahead of the ledger, and it may not move more than `max_move_bps` from the stored price.
    /// A price that already changed in this ledger cannot change again until the next one. A post
    /// that repeats the stored round only refreshes `checked_at`.
    pub fn post(env: Env, posts: Vec<Post>) {
        let relayer: Address = setting(&env, &Key::Relayer);
        relayer.require_auth();
        let assets: Vec<Symbol> = setting(&env, &Key::Assets);
        let max_move: u32 = setting(&env, &Key::MaxMoveBps);
        let now = env.ledger().timestamp();
        let mut seen: Vec<Symbol> = Vec::new(&env);
        for p in posts.iter() {
            if !assets.contains(&p.asset) {
                panic_with_error!(&env, Error::UnknownAsset);
            }
            // Each entry's move is measured from the stored price, which the entry before it may
            // have just set: a repeated asset would compound the limit.
            if seen.contains(&p.asset) {
                panic_with_error!(&env, Error::DuplicateAsset);
            }
            seen.push_back(p.asset.clone());
            if p.price <= 0 {
                panic_with_error!(&env, Error::NonPositivePrice);
            }
            if p.price > MAX_PRICE {
                panic_with_error!(&env, Error::PriceTooHigh);
            }
            if p.source_time > now {
                panic_with_error!(&env, Error::SourceTimeInFuture);
            }
            let key = Key::Quote(p.asset.clone());
            if let Some(last) = env.storage().persistent().get::<Key, Quote>(&key) {
                if p.round == last.round
                    && p.source_time == last.source_time
                    && p.price == last.price
                {
                    // Heartbeat: the same round is still the newest.
                    let q = Quote {
                        checked_at: now,
                        ..last
                    };
                    env.storage().persistent().set(&key, &q);
                    env.storage()
                        .persistent()
                        .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
                    continue;
                }
                if p.source_time <= last.source_time {
                    panic_with_error!(&env, Error::SourceTimeNotIncreasing);
                }
                // Stored in this ledger already (ledger times only move forward): a second change
                // now, from another transaction, would compound the move limit.
                if last.checked_at >= now {
                    panic_with_error!(&env, Error::OneChangePerLedger);
                }
                let diff = sub(&env, p.price, last.price).abs();
                if mul(&env, diff, 10_000) > mul(&env, last.price, max_move as i128) {
                    panic_with_error!(&env, Error::MoveTooLarge);
                }
            }
            let q = Quote {
                price: p.price,
                source_time: p.source_time,
                round: p.round,
                checked_at: now,
            };
            env.storage().persistent().set(&key, &q);
            env.storage()
                .persistent()
                .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
            env.events().publish_event(&PricePosted {
                asset: p.asset.clone(),
                price: p.price,
                source_time: p.source_time,
                round: p.round,
            });
        }
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
    }

    /// Rotate the relayer key. Admin only.
    pub fn set_relayer(env: Env, relayer: Address) {
        let admin: Address = setting(&env, &Key::Admin);
        admin.require_auth();
        env.storage().instance().set(&Key::Relayer, &relayer);
        env.events().publish_event(&RelayerSet { relayer });
    }

    /// Change the largest move one post may make. Admin only. If a stock really moves further than
    /// the limit between two source rounds, the relay refuses that round and the vault stops
    /// filling; the admin raises the limit for one post and lowers it again.
    pub fn set_max_move_bps(env: Env, max_move_bps: u32) {
        let admin: Address = setting(&env, &Key::Admin);
        admin.require_auth();
        if max_move_bps == 0 || max_move_bps > 10_000 {
            panic_with_error!(&env, Error::InvalidConfig);
        }
        env.storage()
            .instance()
            .set(&Key::MaxMoveBps, &max_move_bps);
        env.events().publish_event(&MaxMoveSet { max_move_bps });
    }

    /// Full last record of an asset, or None if never posted.
    pub fn quote(env: Env, asset: Symbol) -> Option<Quote> {
        env.storage().persistent().get(&Key::Quote(asset))
    }

    /// Last records of several assets, in order. Panics on an asset never posted.
    pub fn quotes(env: Env, assets: Vec<Symbol>) -> Vec<Quote> {
        let mut out = Vec::new(&env);
        for a in assets.iter() {
            match env.storage().persistent().get::<Key, Quote>(&Key::Quote(a)) {
                Some(q) => out.push_back(q),
                None => panic_with_error!(&env, Error::UnknownAsset),
            }
        }
        out
    }

    pub fn relayer(env: Env) -> Address {
        setting(&env, &Key::Relayer)
    }

    pub fn admin(env: Env) -> Address {
        setting(&env, &Key::Admin)
    }

    /// Which feeds this relay carries.
    pub fn source(env: Env) -> String {
        setting(&env, &Key::Source)
    }

    pub fn max_move_bps(env: Env) -> u32 {
        setting(&env, &Key::MaxMoveBps)
    }

    // ---- SEP-40 ---------------------------------------------------------------------------

    pub fn base(_env: Env) -> Asset {
        Asset::Other(Symbol::new(&_env, "USD"))
    }

    pub fn assets(env: Env) -> Vec<Asset> {
        let list: Vec<Symbol> = setting(&env, &Key::Assets);
        let mut out = Vec::new(&env);
        for s in list.iter() {
            out.push_back(Asset::Other(s));
        }
        out
    }

    pub fn decimals(_env: Env) -> u32 {
        DECIMALS
    }

    /// Seconds between source updates the consumer should expect at most while the market is open.
    pub fn resolution(_env: Env) -> u32 {
        300
    }

    pub fn lastprice(env: Env, asset: Asset) -> Option<PriceData> {
        match asset {
            Asset::Other(s) => env
                .storage()
                .persistent()
                .get::<Key, Quote>(&Key::Quote(s))
                .map(|q| PriceData {
                    price: q.price,
                    timestamp: q.source_time,
                }),
            Asset::Stellar(_) => None,
        }
    }
}

#[cfg(test)]
mod test;
