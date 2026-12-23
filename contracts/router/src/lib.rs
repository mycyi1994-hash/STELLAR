//! FeedRouter: one SEP-40 address for several feeds.
//!
//! A lending pool such as Blend has one oracle and asks it `lastprice(Stellar(token))` for every
//! reserve. Orbit7 has one NavFeed per vault: sMAG7's, and one for each basket and single stock.
//! This contract is the one address such a pool is given. Each token is listed at deployment with
//! the feed that prices it, and a question about a token is passed to that feed unchanged.
//!
//! - **It adds no price of its own.** What a feed answers is what the pool gets: the price and its
//!   time, or `None`.
//! - **It never fails.** A feed that fails, a price that is not positive and a token that is not
//!   listed are all `None`, so a pool that needs the price refuses the action instead of failing
//!   for a reason it cannot name.
//! - **One scale.** Every feed must answer in the same decimals at deployment, and that is what
//!   `decimals()` says. A feed that changes its answer afterwards is no price.
//! - **No admin.** The list is fixed. Another token is another router, and another pool.
#![no_std]

use soroban_sdk::{
    contract, contractclient, contracterror, contractimpl, contracttype, panic_with_error, vec,
    Address, Env, Symbol, Vec,
};

/// The most tokens one router lists: every question reads the list.
pub const MAX_ROUTES: u32 = 32;

/// SEP-40 asset.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

/// SEP-40 price record.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

/// The part of SEP-40 a router asks of a feed.
#[contractclient(name = "FeedClient")]
pub trait Feed {
    fn lastprice(env: Env, asset: Asset) -> Option<PriceData>;
    fn decimals(env: Env) -> u32;
    fn resolution(env: Env) -> u32;
}

/// A token and the feed that prices it.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Route {
    pub token: Address,
    pub feed: Address,
}

#[contracttype]
enum Key {
    Routes,
    Decimals,
    Resolution,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// No token, too many, a token listed twice, a feed that does not answer, or feeds that do not
    /// share one scale.
    InvalidConfig = 1,
}

#[contract]
pub struct FeedRouter;

#[contractimpl]
impl FeedRouter {
    pub fn __constructor(env: Env, routes: Vec<Route>) {
        if routes.is_empty() || routes.len() > MAX_ROUTES {
            panic_with_error!(&env, Error::InvalidConfig);
        }
        let mut decimals: Option<u32> = None;
        let mut resolution = 0u32;
        for (i, r) in routes.iter().enumerate() {
            // One token, one feed: the same token twice would make its price depend on the order.
            let again = routes
                .iter()
                .skip(i.saturating_add(1))
                .any(|o| o.token == r.token);
            let feed = FeedClient::new(&env, &r.feed);
            let (d, step) = match (feed.try_decimals(), feed.try_resolution()) {
                (Ok(Ok(d)), Ok(Ok(step))) => (d, step),
                _ => panic_with_error!(&env, Error::InvalidConfig),
            };
            if again || decimals.is_some_and(|known| known != d) {
                panic_with_error!(&env, Error::InvalidConfig);
            }
            decimals = Some(d);
            // The slowest feed is how often the router's answers can change.
            resolution = resolution.max(step);
        }
        env.storage().instance().set(&Key::Routes, &routes);
        env.storage()
            .instance()
            .set(&Key::Decimals, &decimals.unwrap_or_default());
        env.storage().instance().set(&Key::Resolution, &resolution);
        env.storage().instance().extend_ttl(100_000, 500_000);
    }

    /// The latest price of `asset` from its own feed, or `None`: the feed has none, the feed
    /// failed, its scale is no longer the router's, or the token is not listed.
    pub fn lastprice(env: Env, asset: Asset) -> Option<PriceData> {
        let Asset::Stellar(token) = &asset else {
            return None;
        };
        let route = Self::routes(env.clone())
            .iter()
            .find(|r| &r.token == token)?;
        let feed = FeedClient::new(&env, &route.feed);
        if !matches!(feed.try_decimals(), Ok(Ok(d)) if d == Self::decimals(env.clone())) {
            return None;
        }
        match feed.try_lastprice(&asset) {
            Ok(Ok(Some(p))) if p.price > 0 => Some(p),
            _ => None,
        }
    }

    /// The price at `timestamp`: the current one if it falls in the same `resolution` period, else
    /// None. The router keeps no history.
    pub fn price(env: Env, asset: Asset, timestamp: u64) -> Option<PriceData> {
        let step = Self::resolution(env.clone()).max(1) as u64;
        Self::lastprice(env, asset)
            .filter(|p| p.timestamp.checked_div(step) == timestamp.checked_div(step))
    }

    /// The last `records` prices: at most the current one, and None when there is none to give.
    pub fn prices(env: Env, asset: Asset, records: u32) -> Option<Vec<PriceData>> {
        if records == 0 {
            return None;
        }
        Self::lastprice(env.clone(), asset).map(|p| vec![&env, p])
    }

    pub fn assets(env: Env) -> Vec<Asset> {
        let mut out = Vec::new(&env);
        for r in Self::routes(env.clone()).iter() {
            out.push_back(Asset::Stellar(r.token));
        }
        out
    }

    pub fn base(env: Env) -> Asset {
        Asset::Other(Symbol::new(&env, "USD"))
    }

    pub fn decimals(env: Env) -> u32 {
        env.storage()
            .instance()
            .get(&Key::Decimals)
            .unwrap_or_default()
    }

    pub fn resolution(env: Env) -> u32 {
        env.storage()
            .instance()
            .get(&Key::Resolution)
            .unwrap_or_default()
    }

    /// Every token and the feed that prices it.
    pub fn routes(env: Env) -> Vec<Route> {
        env.storage()
            .instance()
            .get(&Key::Routes)
            .unwrap_or_else(|| Vec::new(&env))
    }
}

#[cfg(test)]
mod test;
