//! AutoBuy: a standing order to buy one of Orbit7's baskets, a fixed amount every so often.
//!
//! An account says once: this many dollars of this basket, this often, this many times. It signs
//! that once, and the same signature lets this contract take those dollars from it, and no more,
//! when each buy comes due (a token allowance). After that nobody signs: anyone may call `run`
//! with the accounts whose buys are due, and those buys are made.
//!
//! - **One vault a deployment.** Each basket has its own AutoBuy, so the dollars and tokens that
//!   pass through one are that basket's alone, and what came back from the vault can be told by
//!   counting them.
//! - **Bought together.** A vault takes one open order per account, so the buys made in one `run`
//!   are one order in this contract's name for their sum. When it has filled, `settle` hands the
//!   tokens out by what each account paid.
//! - **Told by the dollars.** If the vault gave the order's dollars back instead (it does when its
//!   pool cannot take the order), each account gets its dollars back and that turn is counted as
//!   passed over. Whether it did is read from this contract's dollars, not from its tokens: a
//!   token sent here by anyone cannot make a returned order look filled.
//! - **One account never holds up the others.** Dollars that cannot be delivered (an account that
//!   dropped its trustline, or was frozen) are kept here under its name for `claim`.
//! - **Conditions, or the buy waits.** The market is open with a confirmed price and not about to
//!   close, so the order fills at a price that is known. The price is not over the ceiling the
//!   owner set, if they set one. The vault's pool is not too used: holders' claims are under
//!   `busy_bps` of it, a margin below the vault's own limit. And the dollars can be taken. A buy
//!   that waits is not skipped: it is made by the first `run` that names it with the conditions met.
//! - **An order that got stuck can be taken back.** If the vault has not filled the order an hour
//!   after it was placed, anyone may `cancel` it where the vault allows: the dollars go back as
//!   above.
//! - **No list to fill up.** Standing orders are kept in numbered places that `owners` reads a
//!   page at a time; there is no most. Whoever calls `run` chooses which due accounts to name, at
//!   most `MAX_BATCH` a call, and anyone may name any.
//! - **Nothing stays here** but dollars waiting for `claim`. No admin, nothing to change afterwards.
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
/// The longest a standing order runs, from its first buy to its last: 24 weeks. The allowance it
/// is paid by lasts at most as long as the network keeps an entry (about 180 days), and an order
/// that outlived it would have turns nobody could pay for.
pub const MAX_SPAN: u64 = 168 * 86_400;
/// The most buys made together in one order: each takes dollars from an account and writes its
/// standing order, and a transaction's footprint is bounded.
pub const MAX_BATCH: u32 = 10;
/// The most accounts `owners` and `due` answer in one call.
pub const MAX_PAGE: u32 = 50;
/// No buy in the last minutes before the market closes: the order might not fill before it.
pub const CLOSE_MARGIN: u64 = 600;
/// How long an order must have waited on the vault before `cancel` takes it back.
pub const STUCK_AFTER: u64 = 3_600;
const WHOLE: i128 = 10_000;

/// Sixty days of ledgers, renewed whenever an entry is used a day or more after the last time:
/// longer than the longest period between two buys.
const TTL_EXTEND: u32 = 1_036_800;
const TTL_THRESHOLD: u32 = TTL_EXTEND - 17_280;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// A `busy_bps` that is not a share of the whole, or a deployment that was never set up.
    InvalidConfig = 301,
    /// An amount, a period or a number of buys outside the limits, a negative ceiling, or an
    /// order that would run longer than `MAX_SPAN`.
    InvalidPlan = 302,
    /// The account has no standing order on.
    NoPlan = 303,
    /// More than `MAX_BATCH` accounts named in one `run`.
    TooMany = 304,
    /// The buys made together last time have not been handed out yet: `settle` first.
    BatchOpen = 305,
    /// There is nothing to hand out.
    NoBatch = 306,
    /// The order is still waiting for its price on the vault, or has not waited long enough to be
    /// taken back.
    NotFilled = 307,
    Overflow = 308,
    /// No dollars are kept here for that account.
    NothingOwed = 309,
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
    /// Turns passed over because the vault gave the dollars back.
    pub missed: u32,
    /// Its place in the list `owners` reads, while it has buys left.
    pub slot: u32,
}

/// One account's part of the buys made together.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Part {
    pub owner: Address,
    pub usd: i128,
}

/// The buys made together and not handed out yet: who paid what, and what this contract held
/// besides them once the order was placed, so that what the vault sent since is known: `held`
/// tokens, and `spare` dollars over those kept for `claim`.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Batch {
    pub parts: Vec<Part>,
    pub total: i128,
    pub held: i128,
    pub spare: i128,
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
    fn cancel(env: Env, user: Address);
    fn order(env: Env, user: Address) -> Option<Order>;
    fn nav_info(env: Env) -> NavInfo;
    fn pool(env: Env) -> Pool;
}

#[contracttype]
enum Key {
    Usd,
    Vault,
    Busy,
    /// How many standing orders have buys left: the places `Slot(0)` to `Slot(Count - 1)`.
    Count,
    /// The dollars kept for `claim`, all accounts together.
    OwedSum,
    Plan(Address),
    Slot(u32),
    Batch,
    Owed(Address),
}

#[contractevent]
pub struct Started {
    #[topic]
    pub owner: Address,
    pub usd: i128,
    pub every: u64,
    pub runs: u32,
    pub max_nav: i128,
}

#[contractevent]
pub struct Stopped {
    #[topic]
    pub owner: Address,
}

/// Buys made together: how many, and their sum.
#[contractevent]
pub struct Ran {
    pub buys: u32,
    pub usd: i128,
}

/// One account's buy, done: the dollars it paid and the tokens it got. `back`: the vault gave the
/// dollars back and they were returned.
#[contractevent]
pub struct Bought {
    #[topic]
    pub owner: Address,
    pub usd: i128,
    pub shares: i128,
    pub back: bool,
}

/// Dollars that could not be delivered to `owner`, kept for `claim`.
#[contractevent]
pub struct Kept {
    #[topic]
    pub owner: Address,
    pub usd: i128,
}

#[contractevent]
pub struct Claimed {
    #[topic]
    pub owner: Address,
    pub usd: i128,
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

fn vault(env: &Env) -> Address {
    env.storage()
        .instance()
        .get(&Key::Vault)
        .unwrap_or_else(|| fail(env, Error::InvalidConfig))
}

fn busy(env: &Env) -> i128 {
    env.storage().instance().get(&Key::Busy).unwrap_or(0)
}

fn count(env: &Env) -> u32 {
    env.storage().instance().get(&Key::Count).unwrap_or(0)
}

fn owed_sum(env: &Env) -> i128 {
    env.storage().instance().get(&Key::OwedSum).unwrap_or(0)
}

fn bump(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
}

fn keep(env: &Env, key: &Key) {
    env.storage()
        .persistent()
        .extend_ttl(key, TTL_THRESHOLD, TTL_EXTEND);
}

fn plan_of(env: &Env, owner: &Address) -> Option<Plan> {
    env.storage().persistent().get(&Key::Plan(owner.clone()))
}

fn put_plan(env: &Env, owner: &Address, plan: &Plan) {
    let key = Key::Plan(owner.clone());
    env.storage().persistent().set(&key, plan);
    keep(env, &key);
}

fn owner_at(env: &Env, slot: u32) -> Option<Address> {
    env.storage().persistent().get(&Key::Slot(slot))
}

/// Give `owner` the next place in the list.
fn enlist(env: &Env, owner: &Address) -> u32 {
    let slot = count(env);
    let key = Key::Slot(slot);
    env.storage().persistent().set(&key, owner);
    keep(env, &key);
    env.storage().instance().set(&Key::Count, &(slot + 1));
    slot
}

/// Free the place `slot`: the account in the last place moves into it, so the list has no gaps.
fn delist(env: &Env, slot: u32) {
    let n = count(env);
    if n == 0 {
        return;
    }
    let last = n - 1;
    if slot != last {
        let mover = owner_at(env, last).unwrap_or_else(|| fail(env, Error::NoPlan));
        let key = Key::Slot(slot);
        env.storage().persistent().set(&key, &mover);
        keep(env, &key);
        if let Some(mut plan) = plan_of(env, &mover) {
            plan.slot = slot;
            put_plan(env, &mover, &plan);
        }
    }
    env.storage().persistent().remove(&Key::Slot(last));
    env.storage().instance().set(&Key::Count, &last);
}

fn mul(env: &Env, a: i128, b: i128) -> i128 {
    a.checked_mul(b)
        .unwrap_or_else(|| fail(env, Error::Overflow))
}

/// Whether the vault can be bought on now: open with a confirmed price and not about to close,
/// and its pool with holders' claims no higher than the share this deployment allows. A pool
/// with nothing of its own left answers a share below zero, and is not bought on either.
fn open_for(env: &Env) -> Option<i128> {
    let v = VaultClient::new(env, &vault(env));
    let info = v.nav_info();
    if !info.tradable || info.nav <= 0 {
        return None;
    }
    let now = env.ledger().timestamp();
    if info.closes_at > now && info.closes_at - now < CLOSE_MARGIN {
        return None;
    }
    let used = v.pool().exposure_bps;
    if used < 0 || used > busy(env) {
        return None;
    }
    Some(info.nav)
}

/// Whether a standing order buys at this time and price.
fn due(plan: &Plan, now: u64, nav: i128) -> bool {
    plan.left > 0 && now >= plan.next && (plan.max_nav == 0 || nav <= plan.max_nav)
}

/// Pay `to` its dollars, or keep them under its name if the dollar contract refuses.
fn pay(env: &Env, dollars: &token::Client, to: &Address, amount: i128) {
    let me = env.current_contract_address();
    if matches!(dollars.try_transfer(&me, to, &amount), Ok(Ok(()))) {
        return;
    }
    let key = Key::Owed(to.clone());
    let was: i128 = env.storage().persistent().get(&key).unwrap_or(0);
    env.storage().persistent().set(&key, &(was + amount));
    keep(env, &key);
    env.storage()
        .instance()
        .set(&Key::OwedSum, &(owed_sum(env) + amount));
    Kept {
        owner: to.clone(),
        usd: amount,
    }
    .publish(env);
}

/// Close the buys made together, once their order is off the vault: hand out the tokens the vault
/// sent, by what each account paid (what rounding leaves goes to the first), and if the order's
/// dollars came back, return each account's. Returns the tokens handed out.
fn finish(env: &Env, batch: &Batch) -> i128 {
    let me = env.current_contract_address();
    let shares = token::Client::new(env, &vault(env));
    let dollars = token::Client::new(env, &usd(env));
    let got = (shares.balance(&me) - batch.held).max(0);
    // What the vault sent back is what this contract holds over the dollars it kept for `claim`
    // and those it had besides when the order was placed.
    let back = dollars.balance(&me) - owed_sum(env) - batch.spare;
    let returned = back >= batch.total;
    if !returned && got == 0 {
        // Neither the tokens nor the dollars are here: nothing to hand out yet.
        fail(env, Error::NotFilled);
    }
    let mut given: i128 = 0;
    let mut each: Vec<i128> = Vec::new(env);
    for p in batch.parts.iter() {
        let s = mul(env, got, p.usd) / batch.total;
        given += s;
        each.push_back(s);
    }
    each.set(0, each.get_unchecked(0) + (got - given));
    for (p, s) in batch.parts.iter().zip(each.iter()) {
        if s > 0 {
            shares.transfer(&me, &p.owner, &s);
        }
        if returned {
            pay(env, &dollars, &p.owner, p.usd);
        }
        if let Some(mut plan) = plan_of(env, &p.owner) {
            plan.bought += s;
            if returned {
                plan.runs = plan.runs.saturating_sub(1);
                plan.spent -= p.usd;
                plan.missed += 1;
            }
            put_plan(env, &p.owner, &plan);
        }
        Bought {
            owner: p.owner.clone(),
            usd: p.usd,
            shares: s,
            back: returned,
        }
        .publish(env);
    }
    env.storage().persistent().remove(&Key::Batch);
    bump(env);
    got
}

fn open_batch(env: &Env) -> Batch {
    env.storage()
        .persistent()
        .get(&Key::Batch)
        .unwrap_or_else(|| fail(env, Error::NoBatch))
}

#[contract]
pub struct AutoBuy;

#[contractimpl]
impl AutoBuy {
    /// `usd`: the dollar the vault takes. `vault`: the basket this deployment buys.
    /// `busy_bps`: no buy while holders' claims are over this share of the vault's pool.
    pub fn __constructor(env: Env, usd: Address, vault: Address, busy_bps: u32) {
        if i128::from(busy_bps) > WHOLE || usd == vault {
            fail(&env, Error::InvalidConfig);
        }
        env.storage().instance().set(&Key::Usd, &usd);
        env.storage().instance().set(&Key::Vault, &vault);
        env.storage()
            .instance()
            .set(&Key::Busy, &i128::from(busy_bps));
        bump(&env);
    }

    /// Start, or change, `owner`'s standing order: `usd` dollars every `every` seconds, `runs`
    /// times, never above `max_nav` (0 for any price). The first buy is due at once. The same
    /// signature sets the allowance this contract takes the dollars by, to exactly what the order
    /// may spend, good until the ledger `until`. That ledger is the caller's to name, not worked
    /// out here: what the owner signs names this very call with its arguments, and a ledger read
    /// at signing would be another one by the time the transaction is applied.
    pub fn start(
        env: Env,
        owner: Address,
        usd: i128,
        every: u64,
        runs: u32,
        max_nav: i128,
        until: u32,
    ) {
        owner.require_auth();
        if !(MIN_USD..=MAX_USD).contains(&usd)
            || !(MIN_EVERY..=MAX_EVERY).contains(&every)
            || runs == 0
            || runs > MAX_RUNS
            || max_nav < 0
            || every * u64::from(runs - 1) > MAX_SPAN
        {
            fail(&env, Error::InvalidPlan);
        }
        let old = plan_of(&env, &owner);
        let slot = match &old {
            Some(p) if p.left > 0 => p.slot,
            _ => enlist(&env, &owner),
        };
        // What an earlier order did stays on the record.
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
            slot,
        };
        put_plan(&env, &owner, &plan);
        token::Client::new(&env, &self::usd(&env)).approve(
            &owner,
            &env.current_contract_address(),
            &mul(&env, usd, i128::from(runs)),
            &until,
        );
        Started {
            owner,
            usd,
            every,
            runs,
            max_nav,
        }
        .publish(&env);
        bump(&env);
    }

    /// End `owner`'s standing order and take the allowance back. A buy already made and not
    /// handed out yet is still theirs.
    pub fn stop(env: Env, owner: Address) {
        owner.require_auth();
        let mut plan = match plan_of(&env, &owner) {
            Some(p) if p.left > 0 => p,
            _ => fail(&env, Error::NoPlan),
        };
        delist(&env, plan.slot);
        plan.left = 0;
        put_plan(&env, &owner, &plan);
        token::Client::new(&env, &usd(&env)).approve(
            &owner,
            &env.current_contract_address(),
            &0,
            &0,
        );
        Stopped { owner }.publish(&env);
        bump(&env);
    }

    /// Make the buys of `owners` that are due, together, as one order on the vault. Anyone may
    /// call it, naming any accounts: one whose buy is not due, is over its ceiling, does not fit
    /// the order ($1,000 at most) or cannot be paid is left as it is, for a later call. Returns how
    /// many buys were made: none while the market is shut or about to close, the price is not
    /// confirmed, or the vault's pool is too used.
    pub fn run(env: Env, owners: Vec<Address>) -> u32 {
        if owners.len() > MAX_BATCH {
            fail(&env, Error::TooMany);
        }
        if env.storage().persistent().has(&Key::Batch) {
            fail(&env, Error::BatchOpen);
        }
        bump(&env);
        let Some(nav) = open_for(&env) else {
            return 0;
        };
        let me = env.current_contract_address();
        let vault = vault(&env);
        let dollars = token::Client::new(&env, &usd(&env));
        let now = env.ledger().timestamp();
        let mut parts: Vec<Part> = Vec::new(&env);
        let mut total: i128 = 0;
        for owner in owners.iter() {
            // An account named twice is not due the second time: its next buy is a period away.
            let Some(mut plan) = plan_of(&env, &owner) else {
                continue;
            };
            if !due(&plan, now, nav) || total + plan.usd > MAX_USD {
                continue;
            }
            // The dollars are taken now, by the allowance. If they cannot be, the buy waits.
            if !matches!(
                dollars.try_transfer_from(&me, &owner, &me, &plan.usd),
                Ok(Ok(()))
            ) {
                continue;
            }
            plan.next = now + plan.every;
            plan.left -= 1;
            plan.runs += 1;
            plan.spent += plan.usd;
            total += plan.usd;
            parts.push_back(Part {
                owner: owner.clone(),
                usd: plan.usd,
            });
            put_plan(&env, &owner, &plan);
            if plan.left == 0 {
                delist(&env, plan.slot);
            } else {
                keep(&env, &Key::Slot(plan.slot));
            }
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
        let spare = dollars.balance(&me) - owed_sum(&env);
        env.storage().persistent().set(
            &Key::Batch,
            &Batch {
                parts: parts.clone(),
                total,
                held,
                spare,
                at: now,
            },
        );
        keep(&env, &Key::Batch);
        Ran {
            buys: parts.len(),
            usd: total,
        }
        .publish(&env);
        parts.len()
    }

    /// Hand out what the last buys got, once the vault has closed their order: the tokens, by
    /// what each account paid (what rounding leaves goes to the first). If the vault gave the
    /// dollars back instead, each account gets its dollars back and the turn counts as passed
    /// over. Anyone may call it. Returns the tokens handed out.
    pub fn settle(env: Env) -> i128 {
        let batch = open_batch(&env);
        if VaultClient::new(&env, &vault(&env))
            .order(&env.current_contract_address())
            .is_some()
        {
            fail(&env, Error::NotFilled);
        }
        finish(&env, &batch)
    }

    /// Take the last buys' order back from the vault when it has waited there `STUCK_AFTER`
    /// seconds without a fill, and return the dollars as `settle` does. Anyone may call it. The
    /// vault refuses while the order is about to fill, and that refusal passes through.
    pub fn cancel(env: Env) -> i128 {
        let batch = open_batch(&env);
        if env.ledger().timestamp() < batch.at.saturating_add(STUCK_AFTER) {
            fail(&env, Error::NotFilled);
        }
        VaultClient::new(&env, &vault(&env)).cancel(&env.current_contract_address());
        finish(&env, &batch)
    }

    /// Send `owner` the dollars kept for it because they could not be delivered. Anyone may call
    /// it; they go to `owner` only. Returns them.
    pub fn claim(env: Env, owner: Address) -> i128 {
        let key = Key::Owed(owner.clone());
        let amount: i128 = env
            .storage()
            .persistent()
            .get(&key)
            .unwrap_or_else(|| fail(&env, Error::NothingOwed));
        env.storage().persistent().remove(&key);
        env.storage()
            .instance()
            .set(&Key::OwedSum, &(owed_sum(&env) - amount));
        token::Client::new(&env, &usd(&env)).transfer(
            &env.current_contract_address(),
            &owner,
            &amount,
        );
        Claimed { owner, usd: amount }.publish(&env);
        bump(&env);
        amount
    }

    /// The dollars kept for `owner`.
    pub fn owed(env: Env, owner: Address) -> i128 {
        env.storage()
            .persistent()
            .get(&Key::Owed(owner))
            .unwrap_or(0)
    }

    /// `owner`'s standing order, with what it has done so far.
    pub fn plan(env: Env, owner: Address) -> Option<Plan> {
        plan_of(&env, &owner)
    }

    /// How many standing orders have buys left.
    pub fn count(env: Env) -> u32 {
        count(&env)
    }

    /// The accounts with a standing order that has buys left, `n` of them (`MAX_PAGE` at most)
    /// from the place `from`.
    pub fn owners(env: Env, from: u32, n: u32) -> Vec<Address> {
        let end = from.saturating_add(n.min(MAX_PAGE)).min(count(&env));
        let mut out = Vec::new(&env);
        for slot in from..end {
            if let Some(owner) = owner_at(&env, slot) {
                out.push_back(owner);
            }
        }
        out
    }

    /// Of those accounts, the ones whose buy is due now, at the vault's price. None while `run`
    /// would make no buy at all.
    pub fn due(env: Env, from: u32, n: u32) -> Vec<Address> {
        let mut out = Vec::new(&env);
        if env.storage().persistent().has(&Key::Batch) {
            return out;
        }
        let Some(nav) = open_for(&env) else {
            return out;
        };
        let now = env.ledger().timestamp();
        for owner in Self::owners(env.clone(), from, n).iter() {
            if plan_of(&env, &owner).is_some_and(|p| due(&p, now, nav)) {
                out.push_back(owner);
            }
        }
        out
    }

    /// The buys made together and not handed out yet.
    pub fn batch(env: Env) -> Option<Batch> {
        env.storage().persistent().get(&Key::Batch)
    }

    /// The vault this deployment buys on.
    pub fn vault(env: Env) -> Address {
        vault(&env)
    }
}

#[cfg(test)]
mod test;
