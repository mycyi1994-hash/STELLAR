//! Example: a lender that takes tokenized stock as collateral, priced with PriceGuard.
//!
//! The two lines that matter are the trait and the call in `value`. While the guard refuses, that
//! call fails with the reason, so nobody borrows against a wrong price and nobody is liquidated at
//! one. Paying back, and adding collateral without borrowing, need no price and always work.
//!
//! It lends out of its own balance, charges no interest and liquidates a whole loan at once. Copy it
//! to start, not to ship.
#![no_std]

use soroban_sdk::{
    contract, contractclient, contracterror, contractimpl, contracttype, panic_with_error,
    symbol_short, token::TokenClient, vec, Address, Env, Symbol, Vec,
};

#[contractclient(name = "GuardClient")]
pub trait Guard {
    fn checked_prices(env: Env, assets: Vec<Symbol>) -> Vec<i128>;
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    NoLoan = 101,
    TooMuch = 102,
    Healthy = 103,
    BadTerms = 104,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Terms {
    pub guard: Address,
    pub ticker: Symbol,
    /// One token stands for one share. Both tokens have 7 decimals.
    pub stock: Address,
    pub dollar: Address,
    /// The most a loan may be when it is taken, and before anyone may liquidate it, in percent of
    /// the collateral's value.
    pub borrow: i128,
    pub liquidate: i128,
    /// What whoever pays a loan back for its borrower earns, in percent of what they pay.
    pub bonus: i128,
}

#[contracttype]
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct Loan {
    pub shares: i128,
    pub owed: i128,
}

fn terms(env: &Env) -> Terms {
    env.storage()
        .instance()
        .get(&symbol_short!("terms"))
        .unwrap()
}

fn loan(env: &Env, who: &Address) -> Loan {
    env.storage().persistent().get(who).unwrap_or_default()
}

/// A month of ledgers. A loan that is written stays, and the contract with it, for that long from
/// then: the network archives an entry nobody pays for, and a loan's collateral is in it.
const MONTH: u32 = 535_680;

fn keep(env: &Env, who: &Address, l: &Loan) {
    env.storage().persistent().set(who, l);
    env.storage().persistent().extend_ttl(who, MONTH / 2, MONTH);
    env.storage().instance().extend_ttl(MONTH / 2, MONTH);
}

/// What the shares are worth now, in dollars, or the guard's reason as a contract error.
fn value(env: &Env, t: &Terms, shares: i128) -> i128 {
    let price = GuardClient::new(env, &t.guard).checked_prices(&vec![env, t.ticker.clone()]);
    shares * price.get_unchecked(0) / 100_000_000
}

#[contract]
pub struct Lender;

#[contractimpl]
impl Lender {
    pub fn __constructor(env: Env, terms: Terms) {
        // A loan is at most what may be liquidated, that at most the collateral, and the bonus is
        // none to as much again. Anything else could make loans nobody can close.
        let sane = 0 < terms.borrow && terms.borrow <= terms.liquidate && terms.liquidate <= 100;
        if !sane || !(0..=100).contains(&terms.bonus) {
            panic_with_error!(&env, Error::BadTerms);
        }
        env.storage()
            .instance()
            .set(&symbol_short!("terms"), &terms);
    }

    /// Add `shares` as collateral and borrow `dollars` against all of it. With no `dollars` it needs no
    /// price: a loan can be made safer at any time.
    pub fn borrow(env: Env, user: Address, shares: i128, dollars: i128) {
        user.require_auth();
        let t = terms(&env);
        let mut l = loan(&env, &user);
        l.shares += shares;
        l.owed += dollars;
        let too_much = || l.owed * 100 > value(&env, &t, l.shares) * t.borrow;
        if shares < 0 || dollars < 0 || (dollars > 0 && too_much()) {
            panic_with_error!(&env, Error::TooMuch);
        }
        keep(&env, &user, &l);
        let me = env.current_contract_address();
        TokenClient::new(&env, &t.stock).transfer(&user, &me, &shares);
        // An account that has closed its dollar trustline can still add shares.
        if dollars > 0 {
            TokenClient::new(&env, &t.dollar).transfer(&me, &user, &dollars);
        }
    }

    /// Pay the whole loan back and take the shares home. Needs no price.
    pub fn repay(env: Env, user: Address) {
        user.require_auth();
        let l = loan(&env, &user);
        Self::close(&env, &user, &user, l.shares);
    }

    /// Pay back a loan that is no longer covered. The payer gets shares worth what they paid and
    /// `bonus` percent more, at the guard's price. The rest stays the borrower's, to take home
    /// with `repay`.
    pub fn liquidate(env: Env, by: Address, user: Address) {
        by.require_auth();
        let (t, l) = (terms(&env), loan(&env, &user));
        let worth = value(&env, &t, l.shares);
        if l.owed * 100 <= worth * t.liquidate {
            panic_with_error!(&env, Error::Healthy);
        }
        let take = match worth {
            // The last division rounds down, to the borrower's side.
            w if w > 0 => (l.shares * l.owed * (100 + t.bonus) / (w * 100)).min(l.shares),
            _ => l.shares,
        };
        Self::close(&env, &by, &user, take);
    }

    pub fn loan(env: Env, user: Address) -> Loan {
        loan(&env, &user)
    }
}

impl Lender {
    /// `payer` pays what `user` owes and gets `take` of the shares. What is left stays as
    /// collateral with nothing owed: sending it to the borrower here would let a borrower who
    /// cannot receive it block the liquidation.
    fn close(env: &Env, payer: &Address, user: &Address, take: i128) {
        let (t, l) = (terms(env), loan(env, user));
        if l.owed == 0 && l.shares == 0 {
            panic_with_error!(env, Error::NoLoan);
        }
        match l.shares - take {
            0 => env.storage().persistent().remove(user),
            left => keep(
                env,
                user,
                &Loan {
                    shares: left,
                    owed: 0,
                },
            ),
        }
        let me = env.current_contract_address();
        if l.owed > 0 {
            TokenClient::new(env, &t.dollar).transfer(payer, &me, &l.owed);
        }
        TokenClient::new(env, &t.stock).transfer(&me, payer, &take);
    }
}

#[cfg(test)]
mod test;
