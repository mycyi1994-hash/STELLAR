//! Bundle: signed prices and the call that needs them, in one transaction.
//!
//! A Stellar transaction makes one contract call. A borrower who holds a newer Chainlink report than
//! the feed does would need two: post the report, then borrow. This contract does both in order, so
//! the price is on chain when the lending pool asks for it, or nothing happens at all.
//!
//! It holds no money and no permission. The user signs one authorization: this call, with the inner one
//! named inside it.
#![no_std]

use soroban_sdk::{
    contract, contractclient, contractimpl, contracttype, Address, Bytes, BytesN, Env, Symbol, Val,
    Vec,
};

/// A signed Chainlink report, field for field as `orbit7-signed` takes it.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Report {
    pub asset: Symbol,
    pub context: BytesN<96>,
    pub report: Bytes,
    pub signatures: Vec<BytesN<65>>,
}

#[contractclient(name = "FeedClient")]
pub trait Feed {
    fn post(env: Env, reports: Vec<Report>) -> u32;
}

/// Reports for one feed.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Prices {
    pub feed: Address,
    pub reports: Vec<Report>,
}

#[contract]
pub struct Bundle;

#[contractimpl]
impl Bundle {
    /// Post `prices`, then call `function` of `contract` with `args` and return what it returns.
    ///
    /// The inner call would check the user's signature by itself. Asking for it here too makes this
    /// call the root of what the user signs, which is the form wallets and simulation expect.
    pub fn call(
        env: Env,
        user: Address,
        prices: Vec<Prices>,
        contract: Address,
        function: Symbol,
        args: Vec<Val>,
    ) -> Val {
        user.require_auth();
        // Every use keeps this contract alive.
        env.storage().instance().extend_ttl(100_000, 500_000);
        for p in prices.iter() {
            FeedClient::new(&env, &p.feed).post(&p.reports);
        }
        env.invoke_contract(&contract, &function, args)
    }
}

#[cfg(test)]
mod test;
