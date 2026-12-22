//! Witness: a second opinion on US stock prices that nobody signs.
//!
//! Chainlink prices come with their nodes' signatures (`orbit7-signed`). A market such as Binance,
//! which trades tokenized stocks around the clock, signs nothing: someone has to copy its prices.
//! This contract keeps such a copy, posted by one fixed key. `PriceGuard` uses it to confirm a
//! signed price or to block it, and never as the price itself, so that key can hold prices back but
//! cannot set one.
//!
//! There is no admin: the poster, the stocks and the source are fixed at deployment. `checked_at` is
//! the ledger time of the last post that carried a price, `source_time` when it was last traded,
//! and `moved_at` when any price here last changed.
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
    InvalidConfig = 1,
    /// A stock this witness does not carry, or has no price for yet.
    UnknownAsset = 2,
    /// A price that is not positive, or above `MAX_PRICE`.
    BadPrice = 7,
    /// A trade later than this ledger's time.
    FromTheFuture = 8,
    /// A trade older than the stored one, or a different price for the same one.
    NotNewer = 12,
}

/// One price in a post.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Post {
    pub asset: Symbol,
    pub price: i128,
    pub source_time: u64,
    pub round: u128,
}

/// The newest price of a stock. The same record `orbit7-signed` keeps.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Quote {
    pub price: i128,
    pub source_time: u64,
    pub round: u128,
    pub checked_at: u64,
}

/// SEP-40 asset identifier. Only `Other` (a ticker) is used here.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

#[contracttype]
enum Key {
    Poster,
    Source,
    Assets,
    MovedAt,
    Quote(Symbol),
}

#[contractevent(topics = ["seen"], data_format = "vec")]
pub struct Seen {
    #[topic]
    pub asset: Symbol,
    pub price: i128,
    pub source_time: u64,
}

fn setting<V: TryFromVal<Env, Val>>(env: &Env, key: &Key) -> V {
    env.storage()
        .instance()
        .get(key)
        .unwrap_or_else(|| panic_with_error!(env, Error::InvalidConfig))
}

#[contract]
pub struct Witness;

#[contractimpl]
impl Witness {
    /// `source`: which market this copies, for people and tools.
    pub fn __constructor(env: Env, poster: Address, source: String, assets: Vec<Symbol>) {
        if assets.is_empty() {
            panic_with_error!(&env, Error::InvalidConfig);
        }
        let s = env.storage().instance();
        s.set(&Key::Poster, &poster);
        s.set(&Key::Source, &source);
        s.set(&Key::Assets, &assets);
        s.set(&Key::MovedAt, &0u64);
        s.extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
    }

    /// Record the newest trade of each stock. The poster only. Repeating the stored trade says it is
    /// still the newest.
    pub fn post(env: Env, posts: Vec<Post>) {
        setting::<Address>(&env, &Key::Poster).require_auth();
        let assets: Vec<Symbol> = setting(&env, &Key::Assets);
        let before: u64 = setting(&env, &Key::MovedAt);
        let mut moved = before;
        let now = env.ledger().timestamp();
        for p in posts.iter() {
            if !assets.contains(&p.asset) {
                panic_with_error!(&env, Error::UnknownAsset);
            }
            if p.price <= 0 || p.price > MAX_PRICE {
                panic_with_error!(&env, Error::BadPrice);
            }
            if p.source_time > now {
                panic_with_error!(&env, Error::FromTheFuture);
            }
            let key = Key::Quote(p.asset.clone());
            let mut same = false;
            if let Some(last) = env.storage().persistent().get::<Key, Quote>(&key) {
                same = p.source_time == last.source_time && p.price == last.price;
                if !same && p.source_time <= last.source_time {
                    panic_with_error!(&env, Error::NotNewer);
                }
                if p.price != last.price {
                    moved = moved.max(p.source_time);
                }
            }
            env.storage().persistent().set(
                &key,
                &Quote {
                    price: p.price,
                    source_time: p.source_time,
                    round: p.round,
                    checked_at: now,
                },
            );
            env.storage()
                .persistent()
                .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
            if !same {
                env.events().publish_event(&Seen {
                    asset: p.asset,
                    price: p.price,
                    source_time: p.source_time,
                });
            }
        }
        if moved != before {
            env.storage().instance().set(&Key::MovedAt, &moved);
        }
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
    }

    /// The newest prices of several stocks, in order. Fails on one that has none.
    pub fn quotes(env: Env, assets: Vec<Symbol>) -> Vec<Quote> {
        let mut out = Vec::new(&env);
        for a in assets.iter() {
            match env.storage().persistent().get(&Key::Quote(a)) {
                Some(q) => out.push_back(q),
                None => panic_with_error!(&env, Error::UnknownAsset),
            }
        }
        out
    }

    /// When any price here last changed, by the market's clock. 0 before the first change.
    pub fn moved_at(env: Env) -> u64 {
        setting(&env, &Key::MovedAt)
    }

    /// The only key that may post.
    pub fn poster(env: Env) -> Address {
        setting(&env, &Key::Poster)
    }

    /// Which market this copies.
    pub fn source(env: Env) -> String {
        setting(&env, &Key::Source)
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
}

#[cfg(test)]
mod test;
