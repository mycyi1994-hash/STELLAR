//! AlwaysOpen: the market clock for assets that never stop trading.
//!
//! `PriceGuard` asks a clock whether the market is in session before it reads a price. US stocks
//! need `MarketClock`, which knows the New York calendar. XLM, BTC, ETH or a stablecoin trade every
//! hour of every day, so their clock has one answer. This contract gives it in the shape of
//! `MarketClock::status`, and the same guard prices them unchanged.
//!
//! It keeps nothing, takes nothing at deployment and nobody can change it.
#![no_std]

use soroban_sdk::{contract, contractimpl, contracttype, Env};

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

/// The guard reads an opening time of 0 as "shut", and counts a price only if it is no older than
/// the opening. The first second there is says: open, and for as long as any price can remember.
pub const OPENED: u64 = 1;

#[contract]
pub struct AlwaysOpen;

#[contractimpl]
impl AlwaysOpen {
    /// Open, since the beginning, with no close ahead.
    pub fn status(_env: Env) -> MarketStatus {
        MarketStatus {
            state: 0,
            stretch_open: OPENED,
            closes_at: u64::MAX,
            next_open: 0,
            regular_open: OPENED,
            last_regular_open: OPENED,
        }
    }
}

#[cfg(test)]
mod test;
