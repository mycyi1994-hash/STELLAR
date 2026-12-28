//! MyBasket: an account's own mix of Orbit7's single-stock tokens.
//!
//! Orbit7's own baskets (sMAG7, sCLOUD3, sAI4) are vaults: one token each, equal weights. A mix of
//! one's own is not another vault. It is a list kept here for its owner: which stocks, and what
//! share of every dollar goes to each. Buying the mix is one order on each stock's own vault, all
//! placed in this one call, so the owner signs once.
//!
//! - **No token, no pool.** The account ends up holding the stocks' own tokens (sAAPL, sNVDA, ...),
//!   not a token of the mix. There is nothing to supply as liquidity and nothing to lend against
//!   but those tokens themselves, and no price of the mix that could be wrong.
//! - **Nothing is held here.** A buy's dollars go from the account straight to each vault, by the
//!   vault's own `place_buy`; a sale's tokens likewise. This contract never has a balance.
//! - **One mix per account.** The position is what the account holds of the mix's stocks, so a
//!   second mix over the same tokens would count them twice.
//! - **A buy is all or nothing.** If one vault refuses its order (one is already open there, the
//!   part is under its $1 minimum or over its limit, it is paused), the call fails with that
//!   vault's own error and no order is placed anywhere.
//! - **A sale names its amounts.** The owner signs how many tokens of each stock to put up, so
//!   what is sold is what was signed, whatever reached the account in between. A stock given as
//!   zero, and a vault that refuses, are left out and reported as zero; the call fails only when
//!   nothing at all could be sold.
//! - **A fixed list of vaults,** given at deployment. A mix names only those, each at most once,
//!   and its shares add up to the whole. No admin, nothing to change afterwards.
//!
//! Orders are the vaults' own: each waits for the next confirmed price and is filled by whoever
//! calls that vault's `settle`, exactly as an order placed there directly.
//!
//! Errors start at 201: a vault's own errors (1 to 90) and its token's (101 to 104) pass through as
//! they are, and are told apart from these.
#![no_std]

use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype,
    panic_with_error, Address, Env, String, Vec,
};

/// A mix's shares are in hundredths of a percent and add up to this.
pub const WHOLE: u32 = 10_000;
/// The longest name, in bytes.
pub const MAX_NAME: u32 = 32;
/// The most vaults one deployment lists. `cancel` asks each of them for the owner's order, so this
/// is what one transaction can ask with room to spare.
pub const MAX_VAULTS: u32 = 64;
/// The most stocks in a mix: a buy or a sale is an order on each one's vault, all in one transaction.
pub const MAX_PARTS: u32 = 12;
/// A mix is of at least two stocks: one stock is that stock.
pub const MIN_PARTS: u32 = 2;

const TTL_THRESHOLD: u32 = 100_000;
const TTL_EXTEND: u32 = 500_000;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// The list of vaults is empty, too long, or names one twice.
    InvalidConfig = 201,
    /// The name is empty or longer than `MAX_NAME`.
    InvalidName = 202,
    /// Fewer than `MIN_PARTS` stocks or more than `MAX_PARTS`, a share of zero, a stock named twice, or shares that do not
    /// add up to `WHOLE`.
    InvalidParts = 203,
    /// A stock whose vault is not on this deployment's list.
    UnknownVault = 204,
    /// The account has no mix.
    NoMix = 205,
    /// A buy of nothing, or amounts to sell that are not one for each of the mix's stocks or have
    /// one below zero.
    InvalidAmount = 206,
    /// Nothing of the mix could be sold: every amount was zero, or every vault refused.
    NothingToSell = 207,
    Overflow = 208,
}

/// One stock of a mix: its vault (which is also its token) and its share of every dollar.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Part {
    pub vault: Address,
    pub bps: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Mix {
    pub name: String,
    pub parts: Vec<Part>,
}

/// A vault's open order, as the vault answers it.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Order {
    pub buy: bool,
    pub amount: i128,
    pub placed_at: u64,
}

/// The part of a vault this contract uses. Its token balance is asked through SEP-41.
#[contractclient(name = "VaultClient")]
pub trait Vault {
    fn place_buy(env: Env, user: Address, usd_in: i128);
    fn place_sell(env: Env, user: Address, shares: i128);
    fn cancel(env: Env, user: Address);
    fn order(env: Env, user: Address) -> Option<Order>;
}

#[contracttype]
enum Key {
    Vaults,
    Mix(Address),
}

/// The mix was set or renamed.
#[contractevent]
pub struct Saved {
    #[topic]
    pub owner: Address,
    pub name: String,
    pub parts: Vec<Part>,
}

#[contractevent]
pub struct Cleared {
    #[topic]
    pub owner: Address,
}

/// A buy of the mix: `usd` in all, and what went to each stock, in the mix's order.
#[contractevent]
pub struct Bought {
    #[topic]
    pub owner: Address,
    pub usd: i128,
    pub amounts: Vec<i128>,
}

/// A sale: the tokens of each stock put up for sale, in the mix's order (zero where none).
#[contractevent]
pub struct Sold {
    #[topic]
    pub owner: Address,
    pub shares: Vec<i128>,
}

fn fail(env: &Env, e: Error) -> ! {
    panic_with_error!(env, e)
}

fn vaults(env: &Env) -> Vec<Address> {
    env.storage()
        .instance()
        .get(&Key::Vaults)
        .unwrap_or_else(|| fail(env, Error::InvalidConfig))
}

fn bump(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
}

fn load(env: &Env, owner: &Address) -> Mix {
    let key = Key::Mix(owner.clone());
    let mix: Mix = env
        .storage()
        .persistent()
        .get(&key)
        .unwrap_or_else(|| fail(env, Error::NoMix));
    env.storage()
        .persistent()
        .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
    mix
}

fn store(env: &Env, owner: &Address, mix: &Mix) {
    let key = Key::Mix(owner.clone());
    env.storage().persistent().set(&key, mix);
    env.storage()
        .persistent()
        .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
    Saved {
        owner: owner.clone(),
        name: mix.name.clone(),
        parts: mix.parts.clone(),
    }
    .publish(env);
}

fn check_name(env: &Env, name: &String) {
    if name.is_empty() || name.len() > MAX_NAME {
        fail(env, Error::InvalidName);
    }
}

fn check_parts(env: &Env, parts: &Vec<Part>) {
    let list = vaults(env);
    if parts.len() < MIN_PARTS || parts.len() > MAX_PARTS {
        fail(env, Error::InvalidParts);
    }
    let mut sum: u32 = 0;
    for (i, p) in parts.iter().enumerate() {
        if p.bps == 0 || p.bps > WHOLE {
            fail(env, Error::InvalidParts);
        }
        if !list.contains(&p.vault) {
            fail(env, Error::UnknownVault);
        }
        if parts.iter().take(i).any(|q| q.vault == p.vault) {
            fail(env, Error::InvalidParts);
        }
        sum += p.bps;
    }
    if sum != WHOLE {
        fail(env, Error::InvalidParts);
    }
}

/// `amount` × `bps` / `WHOLE`, rounded down.
fn fraction(env: &Env, amount: i128, bps: u32) -> i128 {
    amount
        .checked_mul(i128::from(bps))
        .unwrap_or_else(|| fail(env, Error::Overflow))
        / i128::from(WHOLE)
}

/// `usd` over the parts by their shares, each rounded down. What rounding leaves (less than one
/// smallest unit a part) goes to the first, so the amounts add up to `usd` exactly.
fn divide(env: &Env, usd: i128, parts: &Vec<Part>) -> Vec<i128> {
    let mut out: Vec<i128> = Vec::new(env);
    let mut used: i128 = 0;
    for p in parts.iter() {
        let a = fraction(env, usd, p.bps);
        used += a;
        out.push_back(a);
    }
    out.set(0, out.get_unchecked(0) + (usd - used));
    out
}

#[contract]
pub struct MyBasket;

#[contractimpl]
impl MyBasket {
    /// `vaults`: the single-stock vaults a mix may name.
    pub fn __constructor(env: Env, vaults: Vec<Address>) {
        if vaults.is_empty() || vaults.len() > MAX_VAULTS {
            fail(&env, Error::InvalidConfig);
        }
        for (i, v) in vaults.iter().enumerate() {
            if vaults.iter().take(i).any(|w| w == v) {
                fail(&env, Error::InvalidConfig);
            }
        }
        env.storage().instance().set(&Key::Vaults, &vaults);
        bump(&env);
    }

    /// Set `owner`'s mix, in place of any they had: its name and its stocks with their shares.
    pub fn set(env: Env, owner: Address, name: String, parts: Vec<Part>) {
        owner.require_auth();
        check_name(&env, &name);
        check_parts(&env, &parts);
        store(&env, &owner, &Mix { name, parts });
        bump(&env);
    }

    /// Give `owner`'s mix another name.
    pub fn rename(env: Env, owner: Address, name: String) {
        owner.require_auth();
        check_name(&env, &name);
        let mut mix = load(&env, &owner);
        mix.name = name;
        store(&env, &owner, &mix);
        bump(&env);
    }

    /// Forget `owner`'s mix. The tokens they hold are untouched.
    pub fn clear(env: Env, owner: Address) {
        owner.require_auth();
        let key = Key::Mix(owner.clone());
        if !env.storage().persistent().has(&key) {
            fail(&env, Error::NoMix);
        }
        env.storage().persistent().remove(&key);
        Cleared { owner }.publish(&env);
        bump(&env);
    }

    /// Buy `owner`'s mix with `usd` dollars (7 decimals): an order on each stock's vault for its
    /// share. Returns what went to each, in the mix's order. All of them are placed, or none.
    pub fn buy(env: Env, owner: Address, usd: i128) -> Vec<i128> {
        owner.require_auth();
        if usd <= 0 {
            fail(&env, Error::InvalidAmount);
        }
        let mix = load(&env, &owner);
        let amounts = divide(&env, usd, &mix.parts);
        for (p, a) in mix.parts.iter().zip(amounts.iter()) {
            VaultClient::new(&env, &p.vault).place_buy(&owner, &a);
        }
        Bought {
            owner,
            usd,
            amounts: amounts.clone(),
        }
        .publish(&env);
        bump(&env);
        amounts
    }

    /// Put `amounts` of the mix's tokens up for sale: one amount for each stock, in the mix's
    /// order, zero to leave a stock out. The amounts are the caller's to name, not worked out here
    /// from what the account holds: the owner signs each vault's order with its amount, and an
    /// amount read from a balance at signing would be another one once anything reached the
    /// account before the transaction is applied. Returns the tokens put up for each stock: zero
    /// for one left out, and for a vault that refused the order.
    pub fn sell(env: Env, owner: Address, amounts: Vec<i128>) -> Vec<i128> {
        owner.require_auth();
        let mix = load(&env, &owner);
        if amounts.len() != mix.parts.len() || amounts.iter().any(|a| a < 0) {
            fail(&env, Error::InvalidAmount);
        }
        let mut shares: Vec<i128> = Vec::new(&env);
        let mut placed = 0u32;
        for (p, amount) in mix.parts.iter().zip(amounts.iter()) {
            let taken = amount > 0
                && matches!(
                    VaultClient::new(&env, &p.vault).try_place_sell(&owner, &amount),
                    Ok(Ok(()))
                );
            if taken {
                placed += 1;
            }
            shares.push_back(if taken { amount } else { 0 });
        }
        if placed == 0 {
            fail(&env, Error::NothingToSell);
        }
        Sold {
            owner,
            shares: shares.clone(),
        }
        .publish(&env);
        bump(&env);
        shares
    }

    /// Cancel `owner`'s open orders on this deployment's vaults, where the vault lets go of them
    /// (it does not while the order is about to fill). Every vault on the list, not the mix's
    /// alone: an order placed for a stock the mix has dropped since, or for a mix since forgotten,
    /// is taken back too, and so is one the owner placed on such a vault directly. Returns how
    /// many were cancelled.
    pub fn cancel(env: Env, owner: Address) -> u32 {
        owner.require_auth();
        let mut n = 0u32;
        for v in vaults(&env).iter() {
            let vault = VaultClient::new(&env, &v);
            if vault.order(&owner).is_some() && matches!(vault.try_cancel(&owner), Ok(Ok(()))) {
                n += 1;
            }
        }
        bump(&env);
        n
    }

    /// `owner`'s mix, if they have one.
    pub fn mix(env: Env, owner: Address) -> Option<Mix> {
        env.storage().persistent().get(&Key::Mix(owner))
    }

    /// The vaults a mix may name.
    pub fn vaults(env: Env) -> Vec<Address> {
        vaults(&env)
    }
}

#[cfg(test)]
mod test;
