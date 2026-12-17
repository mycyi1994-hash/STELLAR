//! Fixed-lot test baskets. One indivisible receipt redeems for the exact base units
//! of each SEP-41 token recorded at deployment. No NAV, oracle, manager or external
//! withdrawal route. A hybrid basket also holds a named synthetic token in kind.
//! This demonstrates token custody only. An asset's legal rights and issuer risk
//! must be assessed separately before it can represent a security.
#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error, token,
    Address, Env, String, Vec,
};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    InvalidBasket = 1,
    InvalidLots = 2,
    Overflow = 3,
    Shortfall = 4,
    TransferMismatch = 5,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Leg {
    pub token: Address,
    /// Atomic token units per whole basket lot. No rounding on either side.
    pub units: i128,
    /// A disclosure from the deployer. The contract cannot verify an issuer.
    pub synthetic: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Reserve {
    pub leg: Leg,
    pub required: i128,
    pub held: i128,
}

#[contracttype]
enum Key {
    Legs,
}

#[contractevent(topics = ["basket"], data_format = "vec")]
pub struct Exchange {
    #[topic]
    pub holder: Address,
    pub issue: bool,
    pub lots: i128,
}

fn units(env: &Env, per_lot: i128, lots: i128) -> i128 {
    per_lot
        .checked_mul(lots)
        .unwrap_or_else(|| panic_with_error!(env, Error::Overflow))
}

fn neg(env: &Env, amount: i128) -> i128 {
    amount
        .checked_neg()
        .unwrap_or_else(|| panic_with_error!(env, Error::Overflow))
}

fn exchange(env: &Env, holder: Address, lots: i128, issue: bool) {
    holder.require_auth();
    let me = env.current_contract_address();
    if lots <= 0 || holder == me {
        panic_with_error!(env, Error::InvalidLots);
    }
    let supply = orbit7_sep41::total_supply(env);
    if issue {
        if supply.checked_add(lots).is_none() {
            panic_with_error!(env, Error::Overflow);
        }
    } else {
        orbit7_sep41::burn_unchecked(env, &holder, lots);
    }
    let (from, to) = if issue {
        (&holder, &me)
    } else {
        (&me, &holder)
    };
    for leg in Basket::legs(env.clone()) {
        let token = token::Client::new(env, &leg.token);
        let held = token.balance(&me);
        if held < units(env, leg.units, supply) {
            // A missing leg freezes both directions, including first-come redemptions.
            panic_with_error!(env, Error::Shortfall);
        }
        let amount = units(env, leg.units, lots);
        let before = token.balance(&holder);
        token.transfer(from, to, &amount);
        let change = if issue { amount } else { neg(env, amount) };
        // Abort the entire invocation, including all earlier legs, on a transfer fee.
        if held.checked_add(change) != Some(token.balance(&me))
            || before.checked_sub(change) != Some(token.balance(&holder))
        {
            panic_with_error!(env, Error::TransferMismatch);
        }
    }
    if issue {
        orbit7_sep41::mint(env, &holder, lots);
    }
    Exchange {
        holder,
        issue,
        lots,
    }
    .publish(env);
}

#[contract]
pub struct Basket;

orbit7_sep41::impl_sep41!(Basket);

#[contractimpl]
impl Basket {
    pub fn __constructor(env: Env, legs: Vec<Leg>) {
        let mut seen = Vec::new(&env);
        let mut hybrid = false;
        if !(2..=7).contains(&legs.len()) {
            panic_with_error!(&env, Error::InvalidBasket);
        }
        for leg in &legs {
            if leg.units <= 0
                || leg.token == env.current_contract_address()
                || seen.contains(&leg.token)
                || (hybrid && leg.synthetic)
            {
                panic_with_error!(&env, Error::InvalidBasket);
            }
            // Reject missing token contracts. The recipe is immutable.
            token::Client::new(&env, &leg.token).decimals();
            seen.push_back(leg.token);
            hybrid |= leg.synthetic;
        }
        let (name, symbol) = if hybrid {
            ("Orbit7 Test Hybrid", "hTEST")
        } else {
            ("Orbit7 Test Basket", "bTEST")
        };
        orbit7_sep41::init_metadata(
            &env,
            String::from_str(&env, name),
            String::from_str(&env, symbol),
            0,
        );
        env.storage().instance().set(&Key::Legs, &legs);
    }

    pub fn legs(env: Env) -> Vec<Leg> {
        let storage = env.storage().instance();
        storage.extend_ttl(100_000, 500_000);
        storage
            .get(&Key::Legs)
            .unwrap_or_else(|| panic_with_error!(&env, Error::InvalidBasket))
    }

    pub fn total_supply(env: Env) -> i128 {
        orbit7_sep41::total_supply(&env)
    }

    /// Compare liabilities with real token balances, including any donations.
    pub fn reserves(env: Env) -> Vec<Reserve> {
        let supply = orbit7_sep41::total_supply(&env);
        let mut reserves = Vec::new(&env);
        for leg in Self::legs(env.clone()) {
            reserves.push_back(Reserve {
                held: token::Client::new(&env, &leg.token).balance(&env.current_contract_address()),
                required: units(&env, leg.units, supply),
                leg,
            });
        }
        reserves
    }

    pub fn issue(env: Env, holder: Address, lots: i128) {
        exchange(&env, holder, lots, true);
    }

    pub fn redeem(env: Env, holder: Address, lots: i128) {
        exchange(&env, holder, lots, false);
    }
}

#[cfg(test)]
mod test;
