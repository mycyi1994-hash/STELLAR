//! TestRatio: a stand-in for the contract of a stock token that counts in today's shares.
//!
//! `NavFeed` lists such a token with the contract that reports how many shares one token stands
//! for (SEP-56's `convert_to_assets`). At a ten for one split a real one starts to answer ten
//! where it answered one. No such token is on Stellar testnet, and a split cannot be ordered, so
//! this contract answers the number its admin last gave it. That is all it does: it holds no
//! money, and it is not a token. On testnet it lets a Blend pool lend against a test token priced
//! this way, and shows what `NavFeed` does in the hours when the token has counted a split and the
//! guard has not (`tools/blend.mjs --share`).
//!
//! Do not put it in front of a real token: whoever holds the admin key sets the price.
#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error, Address,
    Env,
};

/// One token, and one share: 7 decimals, as `NavFeed` counts them.
pub const ONE_SHARE: i128 = 10_000_000;
const TTL_THRESHOLD: u32 = 100_000;
const TTL_EXTEND: u32 = 500_000;

#[contracttype]
enum Key {
    Admin,
    PerToken,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// A token stands for more than no shares.
    NotPositive = 1,
    /// The number of shares does not fit.
    TooLarge = 2,
}

/// The shares one token stands for changed (7 decimals).
#[contractevent(topics = ["ratio"], data_format = "single-value")]
pub struct RatioSet {
    pub per_token: i128,
}

fn per_token(env: &Env) -> i128 {
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
    env.storage()
        .instance()
        .get(&Key::PerToken)
        .unwrap_or(ONE_SHARE)
}

#[contract]
pub struct TestRatio;

#[contractimpl]
impl TestRatio {
    /// `per_token`: the shares one token stands for at the start (7 decimals; 10_000_000 is one).
    pub fn __constructor(env: Env, admin: Address, per_token: i128) {
        if per_token <= 0 {
            panic_with_error!(&env, Error::NotPositive);
        }
        env.storage().instance().set(&Key::Admin, &admin);
        env.storage().instance().set(&Key::PerToken, &per_token);
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
    }

    /// Shares (7 decimals) behind `shares` tokens (7 decimals): SEP-56's call, which `NavFeed`
    /// makes for one token.
    pub fn convert_to_assets(env: Env, shares: i128) -> i128 {
        match shares
            .checked_mul(per_token(&env))
            .and_then(|n| n.checked_div(ONE_SHARE))
        {
            Some(n) => n,
            None => panic_with_error!(&env, Error::TooLarge),
        }
    }

    /// The admin says what one token stands for from now on: what a stock split does to a real
    /// token's answer, or the split's undoing.
    pub fn set(env: Env, per_token: i128) {
        Self::admin(env.clone()).require_auth();
        if per_token <= 0 {
            panic_with_error!(&env, Error::NotPositive);
        }
        env.storage().instance().set(&Key::PerToken, &per_token);
        env.events().publish_event(&RatioSet { per_token });
    }

    pub fn per_token(env: Env) -> i128 {
        per_token(&env)
    }

    pub fn admin(env: Env) -> Address {
        env.storage().instance().get(&Key::Admin).unwrap()
    }
}

#[cfg(test)]
mod test;
