//! AutoBuy: a standing order to buy one of Orbit7's baskets, a fixed amount every so often.
//!
//! An account says once: this many dollars of this basket, this often, this many times. It signs
//! that once, and the same signature lets this contract take those dollars from it, and no more,
//! when each buy comes due (a token allowance). After that nobody signs: anyone may call `run`,
//! and the buys that are due are made.
//!
//! - **Bought together.** A vault takes one open order per account, so the buys due on a vault are
//!   one order in this contract's name for their sum. When it has filled, `settle` hands the
//!   tokens out by what each account paid. If the vault gave the dollars back instead (it does
//!   when its pool cannot take the order), each account gets its dollars back and that turn is
//!   counted as passed over.
//! - **Three conditions, or the buy waits.** The market is open and the vault's price is
//!   confirmed (`tradable`), so the order fills at a price that is known. The price is not over
//!   the ceiling the owner set, if they set one. And the vault's pool is not too used: holders'
//!   claims are under `busy_bps` of it, a margin below the vault's own limit. A buy that waits is
//!   not skipped: it is made at the first `run` that finds the conditions met.
//! - **A buy that cannot be paid is skipped.** If the account no longer has the dollars, or took
//!   the allowance back, that turn is passed over and counted, and the next one comes a period
//!   later.
//! - **Only for the vaults listed at deployment,** Orbit7's own baskets. A mix of one's own is not
//!   a vault and has no standing order.
//! - **Nothing stays here.** Dollars are taken in the call that spends them; tokens arrive with
//!   the fill and leave in `settle`. No admin, nothing to change afterwards.
//!
//! Errors start at 301, clear of a vault's (1 to 90), its token's (101 to 104) and MyBasket's
//! (201 to 208).
#![no_std]

use soroban_sdk::{
    auth::{ContractContext, InvokerContractAuthEntry, SubContractInvocation},
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype,
    panic_with_error, token, vec, Address, Env, IntoVal, Symbol, Vec,
};

/// The least and the most one buy can be: the vaults' own limits for an order ($1 to $1,000).
pub const MIN_USD: i128 = 10_000_000;
pub const MAX_USD: i128 = 10_000_000_000;
/// The shortest and the longest period between two buys: an hour, thirty days.
pub const MIN_EVERY: u64 = 3_600;
pub const MAX_EVERY: u64 = 30 * 86_400;
/// The most buys one standing order can ask for.
pub const MAX_RUNS: u32 = 365;
/// The most standing orders on one vault, and the most buys made together in one order: `run`
/// reads every standing order on the vault and writes three entries for each buy it makes, and a
/// transaction's footprint is bounded.
pub const MAX_PLANS: u32 = 40;
pub const MAX_BATCH: u32 = 10;
/// The most vaults one deployment lists.
pub const MAX_VAULTS: u32 = 8;
const WHOLE: i128 = 10_000;

const TTL_THRESHOLD: u32 = 100_000;
const TTL_EXTEND: u32 = 500_000;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// No vaults, too many, one twice, or a `busy_bps` that is not a share of the whole.
    InvalidConfig = 301,
    /// A vault that is not on this deployment's list.
    UnknownVault = 302,
    /// An amount, a period or a number of buys outside the limits, or a negative ceiling.
    InvalidPlan = 303,
    /// The account has no standing order on that vault.
    NoPlan = 304,
    /// The vault has `MAX_PLANS` standing orders already.
    Full = 305,
    /// The buys made together last time have not been handed out yet: `settle` first.
    BatchOpen = 306,
    /// There is nothing to hand out on that vault.
    NoBatch = 307,
    /// The order is still waiting for its price on the vault.
    NotFilled = 308,
    Overflow = 309,
}

/// A standing order. `usd` every `every` seconds, `left` more times, the next one at `next`.
/// `max_nav` is the highest price to buy at (8 decimals), 0 for any. The rest is what it has done.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Plan {
    pub usd: i128,
    pub every: u64,
    pub next: u64,
    pub max_nav: i128,
    pub left: u32,
    /// Buys made, dollars spent on them, and tokens received.
    pub runs: u32,
    pub spent: i128,
    pub bought: i128,
    /// Turns passed over because the dollars could not be taken.
    pub missed: u32,
}

/// One account's part of the buys made together.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Part {
    pub owner: Address,
    pub usd: i128,
}

/// The buys made together on a vault and not handed out yet: who paid what, and the tokens this
/// contract held before the order, so that what the fill added is known.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Batch {
    pub parts: Vec<Part>,
    pub total: i128,
    pub held: i128,
    pub at: u64,
}

/// A vault's open order, as the vault answers it.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Order {
    pub buy: bool,
    pub amount: i128,
    pub placed_at: u64,
}

/// A vault's price and state, as the vault answers them.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct NavInfo {
    pub nav: i128,
    pub oldest_source_time: u64,
    pub oldest_check: u64,
    pub max_gap_bps: u32,
    pub stretch_open: u64,
    pub live: bool,
    pub blocked_by: u32,
    pub state: u32,
    pub next_open: u64,
    pub closes_at: u64,
    pub tradable: bool,
}

/// A vault's pool, as the vault answers it.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Pool {
    pub assets: i128,
    pub liability: i128,
    pub lp_equity: i128,
    pub supply: i128,
    pub lp_supply: i128,
    pub exposure_bps: i128,
    pub pending_usd: i128,
    pub open_orders: u32,
    pub paused: bool,
    pub last_rebalance: u64,
}

/// The part of a vault this contract uses. Its token is moved through SEP-41.
#[contractclient(name = "VaultClient")]
pub trait Vault {
    fn place_buy(env: Env, user: Address, usd_in: i128);
    fn order(env: Env, user: Address) -> Option<Order>;
    fn nav_info(env: Env) -> NavInfo;
    fn pool(env: Env) -> Pool;
}

#[contracttype]
enum Key {
    Usd,
    Vaults,
    Busy,
    Plan(Address, Address),
    Plans(Address),
    Batch(Address),
}

#[contractevent]
pub struct Started {
    #[topic]
    pub owner: Address,
    #[topic]
    pub vault: Address,
    pub usd: i128,
    pub every: u64,
    pub runs: u32,
    pub max_nav: i128,
}

#[contractevent]
pub struct Stopped {
    #[topic]
    pub owner: Address,
    #[topic]
    pub vault: Address,
}

/// Buys made together: how many, and their sum.
#[contractevent]
pub struct Ran {
    #[topic]
    pub vault: Address,
    pub buys: u32,
    pub usd: i128,
}

/// One account's buy, done: the dollars it paid and the tokens it got (0 if the dollars came back).
#[contractevent]
pub struct Bought {
    #[topic]
    pub owner: Address,
    #[topic]
    pub vault: Address,
    pub usd: i128,
    pub shares: i128,
}

fn fail(env: &Env, e: Error) -> ! {
    panic_with_error!(env, e)
}

fn usd(env: &Env) -> Address {
    env.storage()
        .instance()
        .get(&Key::Usd)
        .unwrap_or_else(|| fail(env, Error::InvalidConfig))
}

fn vaults(env: &Env) -> Vec<Address> {
    env.storage()
        .instance()
        .get(&Key::Vaults)
        .unwrap_or_else(|| fail(env, Error::InvalidConfig))
}

fn busy(env: &Env) -> i128 {
    env.storage().instance().get(&Key::Busy).unwrap_or(0)
}

fn listed(env: &Env, vault: &Address) {
    if !vaults(env).contains(vault) {
        fail(env, Error::UnknownVault);
    }
}

fn bump(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
}

fn plan_of(env: &Env, owner: &Address, vault: &Address) -> Option<Plan> {
    env.storage()
        .persistent()
        .get(&Key::Plan(owner.clone(), vault.clone()))
}

fn put_plan(env: &Env, owner: &Address, vault: &Address, plan: &Plan) {
    let key = Key::Plan(owner.clone(), vault.clone());
    env.storage().persistent().set(&key, plan);
    env.storage()
        .persistent()
        .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
}

fn owners(env: &Env, vault: &Address) -> Vec<Address> {
    env.storage()
        .persistent()
        .get(&Key::Plans(vault.clone()))
        .unwrap_or_else(|| Vec::new(env))
}

fn put_owners(env: &Env, vault: &Address, list: &Vec<Address>) {
    let key = Key::Plans(vault.clone());
    env.storage().persistent().set(&key, list);
    env.storage()
        .persistent()
        .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
}

fn drop_owner(env: &Env, vault: &Address, owner: &Address) {
    let mut list = owners(env, vault);
    if let Some(i) = list.first_index_of(owner) {
        list.remove(i);
        put_owners(env, vault, &list);
    }
}

fn mul(env: &Env, a: i128, b: i128) -> i128 {
    a.checked_mul(b)
        .unwrap_or_else(|| fail(env, Error::Overflow))
}

/// What `owner`'s standing orders may still take, over every vault: the allowance they need.
fn need(env: &Env, owner: &Address) -> i128 {
    let mut sum: i128 = 0;
    for v in vaults(env).iter() {
        if let Some(p) = plan_of(env, owner, &v) {
            sum += mul(env, p.usd, i128::from(p.left));
        }
    }
    sum
}

/// Set `owner`'s allowance to this contract to exactly what their standing orders may still take,
/// until the ledger `until`. Asks for the owner's authorization. The ledger is the caller's to
/// name, not worked out here: what the owner signs names this very call with its arguments, and a
/// ledger read at signing would be another one by the time the transaction is applied.
fn allow(env: &Env, owner: &Address, until: u32) {
    token::Client::new(env, &usd(env)).approve(
        owner,
        &env.current_contract_address(),
        &need(env, owner),
        &until,
    );
}

/// Whether the vault can be bought on now: open with a confirmed price, and its pool not too used.
fn open_for(env: &Env, vault: &Address) -> Option<i128> {
    let v = VaultClient::new(env, vault);
    let info = v.nav_info();
    if !info.tradable || info.nav <= 0 {
        return None;
    }
    if v.pool().exposure_bps > busy(env) {
        return None;
    }
    Some(info.nav)
}

/// Whether a standing order buys at this time and price.
fn due(plan: &Plan, now: u64, nav: i128) -> bool {
    plan.left > 0 && now >= plan.next && (plan.max_nav == 0 || nav <= plan.max_nav)
}

#[contract]
pub struct AutoBuy;

#[contractimpl]
impl AutoBuy {
    /// `usd`: the dollar the vaults take. `vaults`: the baskets a standing order may name.
    /// `busy_bps`: no buy while holders' claims are over this share of a vault's pool.
    pub fn __constructor(env: Env, usd: Address, vaults: Vec<Address>, busy_bps: u32) {
        if vaults.is_empty() || vaults.len() > MAX_VAULTS || i128::from(busy_bps) > WHOLE {
            fail(&env, Error::InvalidConfig);
        }
        for (i, v) in vaults.iter().enumerate() {
            if vaults.iter().take(i).any(|w| w == v) {
                fail(&env, Error::InvalidConfig);
            }
        }
        env.storage().instance().set(&Key::Usd, &usd);
        env.storage().instance().set(&Key::Vaults, &vaults);
        env.storage()
            .instance()
            .set(&Key::Busy, &i128::from(busy_bps));
        bump(&env);
    }

    /// Start, or change, `owner`'s standing order on `vault`: `usd` dollars every `every` seconds,
    /// `runs` times, never above `max_nav` (0 for any price). The first buy is due at once. The
    /// same signature sets the allowance this contract takes the dollars by, good until the ledger
    /// `until` (the token refuses one further off than the network keeps an entry; starting the
    /// order again renews it).
    #[allow(clippy::too_many_arguments)]
    pub fn start(
        env: Env,
        owner: Address,
        vault: Address,
        usd: i128,
        every: u64,
        runs: u32,
        max_nav: i128,
        until: u32,
    ) {
        owner.require_auth();
        listed(&env, &vault);
        if !(MIN_USD..=MAX_USD).contains(&usd)
            || !(MIN_EVERY..=MAX_EVERY).contains(&every)
            || runs == 0
            || runs > MAX_RUNS
            || max_nav < 0
        {
            fail(&env, Error::InvalidPlan);
        }
        let old = plan_of(&env, &owner, &vault);
        let mut list = owners(&env, &vault);
        if !list.contains(&owner) {
            if list.len() >= MAX_PLANS {
                fail(&env, Error::Full);
            }
            list.push_back(owner.clone());
            put_owners(&env, &vault, &list);
        }
        // What an earlier order on this vault did stays on the record.
        let plan = Plan {
            usd,
            every,
            next: env.ledger().timestamp(),
            max_nav,
            left: runs,
            runs: old.as_ref().map_or(0, |p| p.runs),
            spent: old.as_ref().map_or(0, |p| p.spent),
            bought: old.as_ref().map_or(0, |p| p.bought),
            missed: old.as_ref().map_or(0, |p| p.missed),
        };
        put_plan(&env, &owner, &vault, &plan);
        allow(&env, &owner, until);
        Started {
            owner,
            vault,
            usd,
            every,
            runs,
            max_nav,
        }
        .publish(&env);
        bump(&env);
    }

    /// End `owner`'s standing order on `vault`. The allowance shrinks to what their other orders
    /// need, until the ledger `until`. A buy already made and not handed out yet is still theirs.
    pub fn stop(env: Env, owner: Address, vault: Address, until: u32) {
        owner.require_auth();
        listed(&env, &vault);
        let mut plan = plan_of(&env, &owner, &vault).unwrap_or_else(|| fail(&env, Error::NoPlan));
        plan.left = 0;
        put_plan(&env, &owner, &vault, &plan);
        drop_owner(&env, &vault, &owner);
        allow(&env, &owner, until);
        Stopped { owner, vault }.publish(&env);
        bump(&env);
    }

    /// Make the buys that are due on `vault`, together, as one order on it. Anyone may call it.
    /// Returns how many were made: none while the market is shut, the price is not confirmed, the
    /// vault's pool is too used, or nothing is due at this price.
    pub fn run(env: Env, vault: Address) -> u32 {
        listed(&env, &vault);
        if env.storage().persistent().has(&Key::Batch(vault.clone())) {
            fail(&env, Error::BatchOpen);
        }
        bump(&env);
        let Some(nav) = open_for(&env, &vault) else {
            return 0;
        };
        let me = env.current_contract_address();
        let dollars = token::Client::new(&env, &usd(&env));
        let now = env.ledger().timestamp();
        let mut parts: Vec<Part> = Vec::new(&env);
        let mut total: i128 = 0;
        let mut done: Vec<Address> = Vec::new(&env);
        for owner in owners(&env, &vault).iter() {
            if parts.len() >= MAX_BATCH {
                break;
            }
            let Some(mut plan) = plan_of(&env, &owner, &vault) else {
                continue;
            };
            if !due(&plan, now, nav) || total + plan.usd > MAX_USD {
                continue;
            }
            // The dollars are taken now, by the allowance. If they cannot be, the turn is passed over.
            let paid = matches!(
                dollars.try_transfer_from(&me, &owner, &me, &plan.usd),
                Ok(Ok(()))
            );
            plan.next = now + plan.every;
            plan.left -= 1;
            if paid {
                plan.runs += 1;
                plan.spent += plan.usd;
                total += plan.usd;
                parts.push_back(Part {
                    owner: owner.clone(),
                    usd: plan.usd,
                });
            } else {
                plan.missed += 1;
            }
            if plan.left == 0 {
                done.push_back(owner.clone());
            }
            put_plan(&env, &owner, &vault, &plan);
        }
        for owner in done.iter() {
            drop_owner(&env, &vault, &owner);
        }
        if parts.is_empty() {
            return 0;
        }
        let held = token::Client::new(&env, &vault).balance(&me);
        // One order for the sum, in this contract's name. The vault takes the dollars from here:
        // that transfer is authorized for exactly this amount, to that vault, in the call that
        // follows and no other.
        env.authorize_as_current_contract(vec![
            &env,
            InvokerContractAuthEntry::Contract(SubContractInvocation {
                context: ContractContext {
                    contract: dollars.address.clone(),
                    fn_name: Symbol::new(&env, "transfer"),
                    args: (me.clone(), vault.clone(), total).into_val(&env),
                },
                sub_invocations: vec![&env],
            }),
        ]);
        VaultClient::new(&env, &vault).place_buy(&me, &total);
        let key = Key::Batch(vault.clone());
        env.storage().persistent().set(
            &key,
            &Batch {
                parts: parts.clone(),
                total,
                held,
                at: now,
            },
        );
        env.storage()
            .persistent()
            .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
        Ran {
            vault,
            buys: parts.len(),
            usd: total,
        }
        .publish(&env);
        parts.len()
    }

    /// Hand out what the last buys on `vault` got, once the vault has filled the order: the tokens,
    /// by what each account paid (what rounding leaves goes to the first). If the vault gave the
    /// dollars back instead, each account gets its dollars back and the turn counts as passed
    /// over. Anyone may call it. Returns the tokens handed out.
    pub fn settle(env: Env, vault: Address) -> i128 {
        listed(&env, &vault);
        let key = Key::Batch(vault.clone());
        let batch: Batch = env
            .storage()
            .persistent()
            .get(&key)
            .unwrap_or_else(|| fail(&env, Error::NoBatch));
        let me = env.current_contract_address();
        if VaultClient::new(&env, &vault).order(&me).is_some() {
            fail(&env, Error::NotFilled);
        }
        let shares = token::Client::new(&env, &vault);
        let got = shares.balance(&me) - batch.held;
        let mut given: i128 = 0;
        let mut each: Vec<i128> = Vec::new(&env);
        for p in batch.parts.iter() {
            let s = mul(&env, got, p.usd) / batch.total;
            given += s;
            each.push_back(s);
        }
        if got > 0 {
            each.set(0, each.get_unchecked(0) + (got - given));
        }
        let dollars = token::Client::new(&env, &usd(&env));
        for (p, s) in batch.parts.iter().zip(each.iter()) {
            let plan = plan_of(&env, &p.owner, &vault);
            if got > 0 {
                shares.transfer(&me, &p.owner, &s);
                if let Some(mut plan) = plan {
                    plan.bought += s;
                    put_plan(&env, &p.owner, &vault, &plan);
                }
            } else {
                // The vault refused the order at its price and returned the dollars.
                dollars.transfer(&me, &p.owner, &p.usd);
                if let Some(mut plan) = plan {
                    plan.runs = plan.runs.saturating_sub(1);
                    plan.spent -= p.usd;
                    plan.missed += 1;
                    put_plan(&env, &p.owner, &vault, &plan);
                }
            }
            Bought {
                owner: p.owner.clone(),
                vault: vault.clone(),
                usd: p.usd,
                shares: if got > 0 { s } else { 0 },
            }
            .publish(&env);
        }
        env.storage().persistent().remove(&key);
        bump(&env);
        if got > 0 {
            got
        } else {
            0
        }
    }

    /// How many buys `run` would make on `vault` now.
    pub fn ready(env: Env, vault: Address) -> u32 {
        listed(&env, &vault);
        if env.storage().persistent().has(&Key::Batch(vault.clone())) {
            return 0;
        }
        let Some(nav) = open_for(&env, &vault) else {
            return 0;
        };
        let now = env.ledger().timestamp();
        let mut n = 0u32;
        for owner in owners(&env, &vault).iter() {
            if plan_of(&env, &owner, &vault).is_some_and(|p| due(&p, now, nav)) {
                n += 1;
            }
        }
        n.min(MAX_BATCH)
    }

    /// `owner`'s standing order on `vault`, with what it has done so far.
    pub fn plan(env: Env, owner: Address, vault: Address) -> Option<Plan> {
        plan_of(&env, &owner, &vault)
    }

    /// The accounts with a standing order on `vault` that has buys left.
    pub fn plans(env: Env, vault: Address) -> Vec<Address> {
        owners(&env, &vault)
    }

    /// The buys made together on `vault` and not handed out yet.
    pub fn batch(env: Env, vault: Address) -> Option<Batch> {
        env.storage().persistent().get(&Key::Batch(vault))
    }

    /// The vaults a standing order may name.
    pub fn vaults(env: Env) -> Vec<Address> {
        vaults(&env)
    }
}

#[cfg(test)]
mod test;
