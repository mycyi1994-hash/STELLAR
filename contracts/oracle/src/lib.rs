//! OracleSource: one of the price oracles that already live on Stellar, read the way `PriceGuard`
//! reads a source.
//!
//! The guard takes its prices from contracts that answer `quotes`, `assets` and `moved_at`
//! (`orbit7-signed`, `orbit7-witness`). US stocks need a relayer to fill those, because no oracle on
//! Stellar carries them. XLM, BTC, ETH and USDC need nobody: Chainlink Data Feeds, RedStone and
//! Reflector (SEP-40) each keep them on chain already, each behind an interface of its own. One
//! instance of this contract stands in front of one oracle and answers in the guard's terms, so the
//! same guard can ask three independent oracles and give a price only when they agree.
//!
//! Nothing is kept but the configuration: every answer is read from the oracle in the same call, so
//! `checked_at` is always this ledger's time. There is no admin, and the oracle and its feeds cannot
//! be changed after deployment.
//!
//! `quotes` does not fail for a ticker this source lists. The guard drops a source for the whole
//! call when its `quotes` fails, so one feed the oracle cannot answer must not take the others with
//! it: that feed gets an empty quote (price 0), which the guard counts as no vote. The one failure
//! that cannot be caught is an oracle that uses up the transaction's budget.
//!
//! A price older than `max_age` is an empty quote as well. The guard lets a source that has no vote
//! still stop a price that is far from its last one, which is how it notices a stock split. These
//! assets do not split, and an oracle that stopped a month ago must not hold the other two back
//! for good.
#![no_std]

use soroban_sdk::{
    contract, contractclient, contracterror, contractimpl, contracttype, panic_with_error, Address,
    BytesN, Env, String, Symbol, TryFromVal, Val, Vec, I256, U256,
};

pub const DECIMALS: u32 = 8;
/// The decimals asked of Chainlink's proxy. It reports 18 for its feeds and refuses a request
/// below a minimum per feed that its owner can raise (8 today), so 18 is the request that cannot
/// be refused for being too coarse. The answer is brought down to `DECIMALS` here.
pub const CHAINLINK_DECIMALS: u32 = 18;
/// RedStone's adapter keeps its times in milliseconds, and its prices with `DECIMALS` already.
const MILLIS: u64 = 1_000;
const TTL_THRESHOLD: u32 = 100_000;
const TTL_EXTEND: u32 = 500_000;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// No feeds, a ticker listed twice, feeds of more than one kind of oracle, or no age limit.
    InvalidConfig = 1,
    /// A ticker this source was not deployed with.
    UnknownAsset = 2,
}

/// Where one price is found in the oracle.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Lookup {
    /// Chainlink Data Feeds: the feed's data id.
    Chainlink(BytesN<32>),
    /// RedStone: the feed id its adapter keeps the price under, such as "BTC".
    RedStone(String),
    /// Any SEP-40 oracle (Reflector): the ticker it knows as `Asset::Other`.
    Sep40(Symbol),
}

/// A ticker this source answers for, and where its price is.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Feed {
    pub asset: Symbol,
    pub lookup: Lookup,
}

/// The record `PriceGuard` reads per asset. The same one `orbit7-signed` keeps.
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

/// What Chainlink's Data Feeds proxy answers. `timestamp` is in seconds.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Round {
    pub answer: I256,
    pub round_id: u64,
    pub timestamp: u64,
}

/// What RedStone's adapter keeps per feed. `package_timestamp` is when its nodes signed the price
/// and `write_timestamp` when it reached the chain, both in milliseconds.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RedStonePrice {
    pub package_timestamp: u64,
    pub price: U256,
    pub write_timestamp: u64,
}

/// SEP-40 price record, with the oracle's own decimals. `timestamp` is in seconds.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Sep40Price {
    pub price: i128,
    pub timestamp: u64,
}

// The three oracles, as far as this contract reads them. Each of them may also answer with an error
// of its own (an unknown feed, no price yet). Any answer that is not the value named here is
// "no price".

#[contractclient(name = "ChainlinkClient")]
pub trait Chainlink {
    fn latest_round(env: Env, data_id: BytesN<32>, decimals: u32) -> Round;
}

#[contractclient(name = "RedStoneClient")]
pub trait RedStone {
    fn read_price_data_for_feed(env: Env, feed_id: String) -> RedStonePrice;
}

#[contractclient(name = "Sep40Client")]
pub trait Sep40 {
    fn lastprice(env: Env, asset: Asset) -> Option<Sep40Price>;
    fn decimals(env: Env) -> u32;
}

#[contracttype]
enum Key {
    Source,
    Oracle,
    Feeds,
    MaxAge,
}

fn setting<V: TryFromVal<Env, Val>>(env: &Env, key: &Key) -> V {
    env.storage()
        .instance()
        .get(key)
        .unwrap_or_else(|| panic_with_error!(env, Error::InvalidConfig))
}

/// A feed the oracle gave no usable price for. The guard counts it as no vote.
const EMPTY: Quote = Quote {
    price: 0,
    source_time: 0,
    round: 0,
    checked_at: 0,
};

/// One oracle answer: the price with `DECIMALS`, its time in seconds, and its round.
type Answer = (i128, u64, u128);

fn chainlink(env: &Env, oracle: &Address, data_id: &BytesN<32>) -> Option<Answer> {
    let Ok(Ok(r)) =
        ChainlinkClient::new(env, oracle).try_latest_round(data_id, &CHAINLINK_DECIMALS)
    else {
        return None;
    };
    let step = 10i128.checked_pow(CHAINLINK_DECIMALS.checked_sub(DECIMALS)?)?;
    let price = r
        .answer
        .checked_div(&I256::from_i128(env, step))?
        .to_i128()?;
    Some((price, r.timestamp, u128::from(r.round_id)))
}

fn redstone(env: &Env, oracle: &Address, feed_id: &String) -> Option<Answer> {
    let Ok(Ok(p)) = RedStoneClient::new(env, oracle).try_read_price_data_for_feed(feed_id) else {
        return None;
    };
    let price = i128::try_from(p.price.to_u128()?).ok()?;
    let seconds = p.package_timestamp.checked_div(MILLIS)?;
    Some((price, seconds, u128::from(p.package_timestamp)))
}

fn sep40(env: &Env, oracle: &Address, decimals: Option<u32>, ticker: &Symbol) -> Option<Answer> {
    let d = decimals?;
    let Ok(Ok(Some(p))) =
        Sep40Client::new(env, oracle).try_lastprice(&Asset::Other(ticker.clone()))
    else {
        return None;
    };
    let price = if d >= DECIMALS {
        p.price
            .checked_div(10i128.checked_pow(d.checked_sub(DECIMALS)?)?)?
    } else {
        p.price
            .checked_mul(10i128.checked_pow(DECIMALS.checked_sub(d)?)?)?
    };
    Some((price, p.timestamp, u128::from(p.timestamp)))
}

/// What it takes to read the oracle in this call.
struct Reader {
    oracle: Address,
    feeds: Vec<Feed>,
    /// A SEP-40 oracle says once how many decimals all its prices have. None if it did not say, or
    /// for another kind of oracle.
    decimals: Option<u32>,
    now: u64,
    max_age: u64,
}

fn reader(env: &Env) -> Reader {
    let oracle: Address = setting(env, &Key::Oracle);
    let feeds: Vec<Feed> = setting(env, &Key::Feeds);
    let decimals = match feeds.first().map(|f| f.lookup) {
        Some(Lookup::Sep40(_)) => match Sep40Client::new(env, &oracle).try_decimals() {
            Ok(Ok(d)) => Some(d),
            _ => None,
        },
        _ => None,
    };
    Reader {
        oracle,
        feeds,
        decimals,
        now: env.ledger().timestamp(),
        max_age: setting(env, &Key::MaxAge),
    }
}

/// The oracle's price for one feed now, or `EMPTY` if it has none that can be used: a call that
/// fails, no price, one that is not positive or does not fit, a time later than this ledger's, or
/// one more than `max_age` before it.
fn quote(env: &Env, r: &Reader, lookup: &Lookup) -> Quote {
    let answer = match lookup {
        Lookup::Chainlink(data_id) => chainlink(env, &r.oracle, data_id),
        Lookup::RedStone(feed_id) => redstone(env, &r.oracle, feed_id),
        Lookup::Sep40(ticker) => sep40(env, &r.oracle, r.decimals, ticker),
    };
    match answer {
        // A price from the future would count as fresh for as long as it is ahead.
        Some((price, source_time, round))
            if price > 0
                && source_time <= r.now
                && r.now <= source_time.saturating_add(r.max_age) =>
        {
            Quote {
                price,
                source_time,
                round,
                checked_at: r.now,
            }
        }
        _ => EMPTY,
    }
}

#[contract]
pub struct OracleSource;

#[contractimpl]
impl OracleSource {
    /// `source`: which oracle this reads, for people and tools. `feeds`: at least one, each ticker
    /// once, all of the same kind. `max_age`: seconds after which a price is none.
    pub fn __constructor(
        env: Env,
        source: String,
        oracle: Address,
        feeds: Vec<Feed>,
        max_age: u64,
    ) {
        let Some(first) = feeds.first() else {
            panic_with_error!(&env, Error::InvalidConfig);
        };
        if max_age == 0 {
            panic_with_error!(&env, Error::InvalidConfig);
        }
        let kind = core::mem::discriminant(&first.lookup);
        for (i, f) in feeds.iter().enumerate() {
            if core::mem::discriminant(&f.lookup) != kind
                || feeds.iter().take(i).any(|g| g.asset == f.asset)
            {
                panic_with_error!(&env, Error::InvalidConfig);
            }
        }
        let s = env.storage().instance();
        s.set(&Key::Source, &source);
        s.set(&Key::Oracle, &oracle);
        s.set(&Key::Feeds, &feeds);
        s.set(&Key::MaxAge, &max_age);
        s.extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
    }

    /// The oracle's prices for `assets` now, in order, with `DECIMALS`. An asset the oracle has no
    /// usable price for gets a quote with price 0. Fails only on a ticker this source does not list.
    pub fn quotes(env: Env, assets: Vec<Symbol>) -> Vec<Quote> {
        let r = reader(&env);
        let mut out = Vec::new(&env);
        for a in assets.iter() {
            let Some(feed) = r.feeds.iter().find(|f| f.asset == a) else {
                panic_with_error!(&env, Error::UnknownAsset);
            };
            out.push_back(quote(&env, &r, &feed.lookup));
        }
        // Nothing else ever writes here: whoever reads prices in a transaction keeps this alive.
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
        out
    }

    /// The newest time among this source's prices, 0 if the oracle answers for none in time. An oracle says
    /// when a price was last written, not whether it changed, so for the guard this is when the
    /// oracle last showed that it is alive.
    pub fn moved_at(env: Env) -> u64 {
        let r = reader(&env);
        let mut newest = 0;
        for f in r.feeds.iter() {
            newest = newest.max(quote(&env, &r, &f.lookup).source_time);
        }
        newest
    }

    /// Which oracle this reads, in words.
    pub fn source(env: Env) -> String {
        setting(&env, &Key::Source)
    }

    /// The oracle contract every answer comes from.
    pub fn oracle(env: Env) -> Address {
        setting(&env, &Key::Oracle)
    }

    /// Seconds after which this source gives a price no more.
    pub fn max_age(env: Env) -> u64 {
        setting(&env, &Key::MaxAge)
    }

    /// Each ticker and where its price is read, as set at deployment.
    pub fn feeds(env: Env) -> Vec<Feed> {
        setting(&env, &Key::Feeds)
    }

    pub fn assets(env: Env) -> Vec<Asset> {
        let feeds: Vec<Feed> = setting(&env, &Key::Feeds);
        let mut out = Vec::new(&env);
        for f in feeds.iter() {
            out.push_back(Asset::Other(f.asset));
        }
        out
    }

    pub fn decimals(_env: Env) -> u32 {
        DECIMALS
    }
}

#[cfg(test)]
mod guard_test;
#[cfg(test)]
mod test;
