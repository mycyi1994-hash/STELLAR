//! Tests only: a price source that says whatever a test tells it to, with no signatures and no
//! permission. Answers what `PriceGuard` asks a source and a dollar oracle.
#![no_std]

use soroban_sdk::{contract, contractimpl, contracttype, symbol_short, Address, Env, Symbol, Vec};

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Post {
    pub asset: Symbol,
    pub price: i128,
    pub source_time: u64,
    pub round: u128,
}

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

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

#[contract]
pub struct TestFeed;

#[contractimpl]
impl TestFeed {
    /// Say these prices, confirmed now.
    pub fn post(env: Env, posts: Vec<Post>) {
        for p in posts.iter() {
            let q = Quote {
                price: p.price,
                source_time: p.source_time,
                round: p.round,
                checked_at: env.ledger().timestamp(),
            };
            env.storage().persistent().set(&p.asset, &q);
            let moved = Self::moved_at(env.clone()).max(p.source_time);
            env.storage()
                .instance()
                .set(&symbol_short!("moved"), &moved);
        }
    }

    /// Say the feed last moved at `t`. A post moves it to its own time otherwise.
    pub fn set_moved(env: Env, t: u64) {
        env.storage().instance().set(&symbol_short!("moved"), &t);
    }

    pub fn moved_at(env: Env) -> u64 {
        env.storage()
            .instance()
            .get(&symbol_short!("moved"))
            .unwrap_or(0)
    }

    /// Fails on a stock never posted, as the real sources do.
    pub fn quotes(env: Env, assets: Vec<Symbol>) -> Vec<Quote> {
        let mut out = Vec::new(&env);
        for a in assets.iter() {
            let q: Option<Quote> = env.storage().persistent().get(&a);
            out.push_back(q.unwrap());
        }
        out
    }

    pub fn assets(env: Env) -> Vec<Asset> {
        Vec::new(&env)
    }

    pub fn decimals(_env: Env) -> u32 {
        8
    }

    pub fn lastprice(env: Env, asset: Asset) -> Option<PriceData> {
        let Asset::Other(s) = asset else { return None };
        let q: Quote = env.storage().persistent().get(&s)?;
        Some(PriceData {
            price: q.price,
            timestamp: q.source_time,
        })
    }
}
