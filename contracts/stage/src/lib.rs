//! Stage: DEMO ONLY, never an oracle. A clock, a price source or a dollar oracle that repeats whatever
//! was last put on it. Whoever puts something on it first is the only one who may from then on.
//!
//! `orbit7-replay` puts a past moment on four of these, and an ordinary `PriceGuard` that reads them
//! then judges that moment with the same code it uses live. `tools/scenarios.mjs` does the same, on
//! stages of its own, with moments that never happened. Neither guard is a source of prices.
#![no_std]

use soroban_sdk::{
    contract, contractimpl, contracttype, panic_with_error, symbol_short, Address, Env, Error, Map,
    Symbol, Vec,
};

/// `MarketClock::status`, field for field.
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

/// A source's record of one stock, field for field.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Quote {
    pub price: i128,
    pub source_time: u64,
    pub round: u128,
    pub checked_at: u64,
}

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

/// What this stage repeats.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Scene {
    pub market: MarketStatus,
    pub quotes: Map<Symbol, Quote>,
    pub moved_at: u64,
}

fn scene(env: &Env) -> Scene {
    env.storage()
        .instance()
        .get(&symbol_short!("scene"))
        .unwrap_or_else(|| panic_with_error!(env, Error::from_contract_error(1)))
}

#[contract]
pub struct Stage;

#[contractimpl]
impl Stage {
    pub fn put(env: Env, by: Address, scene: Scene) {
        by.require_auth();
        let s = env.storage().instance();
        let owner: Address = s.get(&symbol_short!("owner")).unwrap_or_else(|| by.clone());
        if owner != by {
            panic_with_error!(&env, Error::from_contract_error(3));
        }
        s.set(&symbol_short!("owner"), &owner);
        s.set(&symbol_short!("scene"), &scene);
    }

    pub fn status(env: Env) -> MarketStatus {
        scene(&env).market
    }

    pub fn quotes(env: Env, assets: Vec<Symbol>) -> Vec<Quote> {
        let s = scene(&env);
        let mut out = Vec::new(&env);
        for a in assets.iter() {
            match s.quotes.get(a) {
                Some(q) => out.push_back(q),
                None => panic_with_error!(&env, Error::from_contract_error(2)),
            }
        }
        out
    }

    pub fn moved_at(env: Env) -> u64 {
        scene(&env).moved_at
    }

    pub fn assets(env: Env) -> Vec<Asset> {
        let mut out = Vec::new(&env);
        for a in scene(&env).quotes.keys().iter() {
            out.push_back(Asset::Other(a));
        }
        out
    }

    pub fn lastprice(env: Env, asset: Asset) -> Option<PriceData> {
        let Asset::Other(ticker) = asset else {
            return None;
        };
        let q = scene(&env).quotes.get(ticker)?;
        Some(PriceData {
            price: q.price,
            timestamp: q.source_time,
        })
    }

    pub fn decimals(_env: Env) -> u32 {
        8
    }
}
