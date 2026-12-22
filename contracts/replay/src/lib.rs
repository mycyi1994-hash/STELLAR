//! Replay: DEMO ONLY. Shows an ordinary `PriceGuard` a moment that has passed.
//!
//! `play` takes the Chainlink reports of that moment, as their nodes signed them then, and has the
//! live `SignedFeed`s check the signatures. It then puts the prices on four `Stage`s, with every
//! time moved by the same distance so that the moment is now, and asks a `PriceGuard` that reads
//! those stages. The guard is the same code as the live one and cannot tell the difference.
//!
//! The Binance prices come from its public one-minute candles. Nobody signs those, here as live, so
//! here the caller says what they were. Do not take prices from the guard this contract asks.
#![no_std]

use soroban_sdk::{
    contract, contractclient, contractimpl, contracttype, symbol_short, Address, Bytes, BytesN,
    Env, Map, Symbol, Vec,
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

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Quote {
    pub price: i128,
    pub source_time: u64,
    pub round: u128,
    pub checked_at: u64,
}

/// `orbit7-stage`'s scene, field for field.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Scene {
    pub market: MarketStatus,
    pub quotes: Map<Symbol, Quote>,
    pub moved_at: u64,
}

/// `orbit7-signed`'s report, field for field.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Report {
    pub asset: Symbol,
    pub context: BytesN<96>,
    pub report: Bytes,
    pub signatures: Vec<BytesN<65>>,
}

/// `orbit7-signed`'s answer, field for field.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Answer {
    pub price: i128,
    pub time: u64,
    pub round: u64,
    pub low: i128,
    pub high: i128,
    pub signed_by: u32,
}

/// `PriceGuard::verdict`, field for field.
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

#[contractclient(name = "ClockClient")]
pub trait Clock {
    fn status_at(env: Env, t: u64) -> MarketStatus;
}

#[contractclient(name = "FeedClient")]
pub trait Feed {
    fn verify(env: Env, report: Report) -> Answer;
}

#[contractclient(name = "StageClient")]
pub trait Stage {
    fn put(env: Env, by: Address, scene: Scene);
}

#[contractclient(name = "GuardClient")]
pub trait Guard {
    fn verdict(env: Env, assets: Vec<Symbol>) -> Verdict;
}

/// The live contracts that check the past, and the stages and guard that show it.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Cast {
    pub clock: Address,
    pub primary_feed: Address,
    pub check_feed: Address,
    /// What the replay guard reads as its clock, primary, check and witness.
    pub clock_stage: Address,
    pub primary_stage: Address,
    pub check_stage: Address,
    pub witness_stage: Address,
    pub guard: Address,
}

/// An unsigned price of the moment.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Seen {
    pub asset: Symbol,
    pub price: i128,
    pub time: u64,
}

/// What the guard made of the moment.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Shown {
    pub verdict: Verdict,
    /// What the signed reports say, in the order given.
    pub primary: Vec<Answer>,
    pub check: Vec<Answer>,
}

#[contract]
pub struct Replay;

#[contractimpl]
impl Replay {
    pub fn __constructor(env: Env, cast: Cast) {
        env.storage().instance().set(&symbol_short!("cast"), &cast);
    }

    pub fn cast(env: Env) -> Option<Cast> {
        env.storage().instance().get(&symbol_short!("cast"))
    }

    /// Show the guard the moment `at`: the newest reports of each signed feed then, and what the
    /// witness had last seen. Every report must verify on the live feed. Returns the guard's
    /// verdict on `assets`.
    pub fn play(
        env: Env,
        at: u64,
        primary: Vec<Report>,
        check: Vec<Report>,
        witness: Vec<Seen>,
        assets: Vec<Symbol>,
    ) -> Option<Shown> {
        let cast = Self::cast(env.clone())?;
        let now = env.ledger().timestamp();
        // 0 stands for "none", then as now.
        let shift = |t: u64| match t {
            0 => 0,
            t => now.saturating_add(t).saturating_sub(at),
        };
        let m = ClockClient::new(&env, &cast.clock).status_at(&at);
        let market = MarketStatus {
            state: m.state,
            stretch_open: shift(m.stretch_open),
            closes_at: shift(m.closes_at),
            next_open: shift(m.next_open),
            regular_open: shift(m.regular_open),
            last_regular_open: shift(m.last_regular_open),
        };
        let put = |stage: &Address, prices: &Vec<Seen>| {
            let mut quotes = Map::new(&env);
            let mut moved_at = 0;
            for p in prices.iter() {
                moved_at = shift(p.time).max(moved_at);
                let q = Quote {
                    price: p.price,
                    source_time: shift(p.time),
                    round: p.time as u128,
                    checked_at: now,
                };
                quotes.set(p.asset, q);
            }
            let scene = Scene {
                market: market.clone(),
                quotes,
                moved_at,
            };
            StageClient::new(&env, stage).put(&env.current_contract_address(), &scene);
        };
        let verified = |feed: &Address, reports: &Vec<Report>| {
            let feed = FeedClient::new(&env, feed);
            let (mut answers, mut prices) = (Vec::new(&env), Vec::new(&env));
            for r in reports.iter() {
                let a = feed.verify(&r);
                prices.push_back(Seen {
                    asset: r.asset,
                    price: a.price,
                    time: a.time,
                });
                answers.push_back(a);
            }
            (answers, prices)
        };
        let (primary, seen) = verified(&cast.primary_feed, &primary);
        put(&cast.primary_stage, &seen);
        let (check, seen) = verified(&cast.check_feed, &check);
        put(&cast.check_stage, &seen);
        put(&cast.witness_stage, &witness);
        put(&cast.clock_stage, &Vec::new(&env));
        Some(Shown {
            verdict: GuardClient::new(&env, &cast.guard).verdict(&assets),
            primary,
            check,
        })
    }
}

#[cfg(test)]
mod test;
