//! SEP-41 token storage and rules shared by the test dollar and the index token.
//!
//! A contract stores its metadata with `init_metadata` and implements `TokenInterface` with
//! `impl_sep41!(Type)`; it mints and burns through `mint` / `burn_unchecked` under its own rules.
#![no_std]

use soroban_sdk::{contracterror, contracttype, panic_with_error, Address, Env, String};
pub use soroban_token_sdk;
use soroban_token_sdk::events::{Approve, Burn, MintWithAmountOnly, Transfer};

const BAL_TTL_THRESHOLD: u32 = 100_000;
const BAL_TTL_EXTEND: u32 = 500_000;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum TokenError {
    NegativeAmount = 101,
    InsufficientBalance = 102,
    InsufficientAllowance = 103,
    PastExpiration = 104,
}

#[contracttype]
#[derive(Clone)]
pub struct AllowanceValue {
    pub amount: i128,
    pub live_until_ledger: u32,
}

#[contracttype]
#[derive(Clone)]
pub enum TokenKey {
    Name,
    Symbol,
    Decimals,
    Supply,
    Balance(Address),
    Allowance(Address, Address),
}

pub fn init_metadata(env: &Env, name: String, symbol: String, decimals: u32) {
    let s = env.storage().instance();
    s.set(&TokenKey::Name, &name);
    s.set(&TokenKey::Symbol, &symbol);
    s.set(&TokenKey::Decimals, &decimals);
    s.set(&TokenKey::Supply, &0i128);
}

pub fn name(env: &Env) -> String {
    env.storage().instance().get(&TokenKey::Name).unwrap()
}
pub fn symbol(env: &Env) -> String {
    env.storage().instance().get(&TokenKey::Symbol).unwrap()
}
pub fn decimals(env: &Env) -> u32 {
    env.storage().instance().get(&TokenKey::Decimals).unwrap()
}
pub fn total_supply(env: &Env) -> i128 {
    env.storage().instance().get(&TokenKey::Supply).unwrap_or(0)
}

pub fn balance(env: &Env, id: &Address) -> i128 {
    let key = TokenKey::Balance(id.clone());
    match env.storage().persistent().get::<TokenKey, i128>(&key) {
        Some(b) => {
            env.storage()
                .persistent()
                .extend_ttl(&key, BAL_TTL_THRESHOLD, BAL_TTL_EXTEND);
            b
        }
        None => 0,
    }
}

fn set_balance(env: &Env, id: &Address, amount: i128) {
    let key = TokenKey::Balance(id.clone());
    env.storage().persistent().set(&key, &amount);
    env.storage()
        .persistent()
        .extend_ttl(&key, BAL_TTL_THRESHOLD, BAL_TTL_EXTEND);
}

fn check_nonnegative(env: &Env, amount: i128) {
    if amount < 0 {
        panic_with_error!(env, TokenError::NegativeAmount);
    }
}

fn credit(env: &Env, id: &Address, amount: i128) {
    let b = balance(env, id);
    set_balance(env, id, b.checked_add(amount).unwrap());
}

fn debit(env: &Env, id: &Address, amount: i128) {
    let b = balance(env, id);
    if b < amount {
        panic_with_error!(env, TokenError::InsufficientBalance);
    }
    set_balance(env, id, b - amount);
}

/// Mint under the caller contract's own rules (no auth here).
pub fn mint(env: &Env, to: &Address, amount: i128) {
    check_nonnegative(env, amount);
    credit(env, to, amount);
    let supply = total_supply(env).checked_add(amount).unwrap();
    env.storage().instance().set(&TokenKey::Supply, &supply);
    MintWithAmountOnly {
        to: to.clone(),
        amount,
    }
    .publish(env);
}

/// Burn under the caller contract's own rules (no auth here).
pub fn burn_unchecked(env: &Env, from: &Address, amount: i128) {
    check_nonnegative(env, amount);
    debit(env, from, amount);
    let supply = total_supply(env) - amount;
    env.storage().instance().set(&TokenKey::Supply, &supply);
    Burn {
        from: from.clone(),
        amount,
    }
    .publish(env);
}

pub fn allowance(env: &Env, from: &Address, spender: &Address) -> i128 {
    let key = TokenKey::Allowance(from.clone(), spender.clone());
    match env
        .storage()
        .temporary()
        .get::<TokenKey, AllowanceValue>(&key)
    {
        Some(a) if a.live_until_ledger >= env.ledger().sequence() => a.amount,
        _ => 0,
    }
}

pub fn approve(env: &Env, from: &Address, spender: &Address, amount: i128, live_until_ledger: u32) {
    check_nonnegative(env, amount);
    if amount > 0 && live_until_ledger < env.ledger().sequence() {
        panic_with_error!(env, TokenError::PastExpiration);
    }
    let key = TokenKey::Allowance(from.clone(), spender.clone());
    env.storage().temporary().set(
        &key,
        &AllowanceValue {
            amount,
            live_until_ledger,
        },
    );
    if amount > 0 {
        let live_for = live_until_ledger.saturating_sub(env.ledger().sequence());
        env.storage()
            .temporary()
            .extend_ttl(&key, live_for, live_for);
    }
    Approve {
        from: from.clone(),
        spender: spender.clone(),
        amount,
        live_until_ledger,
    }
    .publish(env);
}

fn spend_allowance(env: &Env, from: &Address, spender: &Address, amount: i128) {
    let key = TokenKey::Allowance(from.clone(), spender.clone());
    let current = allowance(env, from, spender);
    if current < amount {
        panic_with_error!(env, TokenError::InsufficientAllowance);
    }
    if amount > 0 {
        let live: AllowanceValue = env.storage().temporary().get(&key).unwrap();
        env.storage().temporary().set(
            &key,
            &AllowanceValue {
                amount: current - amount,
                live_until_ledger: live.live_until_ledger,
            },
        );
    }
}

pub fn transfer(env: &Env, from: &Address, to: &Address, to_muxed_id: Option<u64>, amount: i128) {
    check_nonnegative(env, amount);
    debit(env, from, amount);
    credit(env, to, amount);
    Transfer {
        from: from.clone(),
        to: to.clone(),
        to_muxed_id,
        amount,
    }
    .publish(env);
}

pub fn transfer_from(env: &Env, spender: &Address, from: &Address, to: &Address, amount: i128) {
    check_nonnegative(env, amount);
    spend_allowance(env, from, spender, amount);
    transfer(env, from, to, None, amount);
}

pub fn burn_from(env: &Env, spender: &Address, from: &Address, amount: i128) {
    check_nonnegative(env, amount);
    spend_allowance(env, from, spender, amount);
    burn_unchecked(env, from, amount);
}

/// Add the SEP-41 functions to a contract type, backed by the shared logic.
#[macro_export]
macro_rules! impl_sep41 {
    ($t:ident) => {
        #[soroban_sdk::contractimpl]
        impl $t {
            pub fn allowance(
                env: soroban_sdk::Env,
                from: soroban_sdk::Address,
                spender: soroban_sdk::Address,
            ) -> i128 {
                $crate::allowance(&env, &from, &spender)
            }
            pub fn approve(
                env: soroban_sdk::Env,
                from: soroban_sdk::Address,
                spender: soroban_sdk::Address,
                amount: i128,
                live_until_ledger: u32,
            ) {
                from.require_auth();
                $crate::approve(&env, &from, &spender, amount, live_until_ledger)
            }
            pub fn balance(env: soroban_sdk::Env, id: soroban_sdk::Address) -> i128 {
                $crate::balance(&env, &id)
            }
            pub fn transfer(
                env: soroban_sdk::Env,
                from: soroban_sdk::Address,
                to: soroban_sdk::MuxedAddress,
                amount: i128,
            ) {
                from.require_auth();
                $crate::transfer(&env, &from, &to.address(), to.id(), amount)
            }
            pub fn transfer_from(
                env: soroban_sdk::Env,
                spender: soroban_sdk::Address,
                from: soroban_sdk::Address,
                to: soroban_sdk::Address,
                amount: i128,
            ) {
                spender.require_auth();
                $crate::transfer_from(&env, &spender, &from, &to, amount)
            }
            pub fn burn(env: soroban_sdk::Env, from: soroban_sdk::Address, amount: i128) {
                from.require_auth();
                $crate::burn_unchecked(&env, &from, amount)
            }
            pub fn burn_from(
                env: soroban_sdk::Env,
                spender: soroban_sdk::Address,
                from: soroban_sdk::Address,
                amount: i128,
            ) {
                spender.require_auth();
                $crate::burn_from(&env, &spender, &from, amount)
            }
            pub fn decimals(env: soroban_sdk::Env) -> u32 {
                $crate::decimals(&env)
            }
            pub fn name(env: soroban_sdk::Env) -> soroban_sdk::String {
                $crate::name(&env)
            }
            pub fn symbol(env: soroban_sdk::Env) -> soroban_sdk::String {
                $crate::symbol(&env)
            }
        }
    };
}

#[cfg(test)]
mod test;
