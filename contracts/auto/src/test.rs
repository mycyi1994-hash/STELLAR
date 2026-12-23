#![cfg(test)]
extern crate std;

use super::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger, MockAuth, MockAuthInvoke},
    token::StellarAssetClient,
    InvokeError,
};

const D: i128 = 10_000_000; // one dollar, one token
const P: i128 = 100_000_000; // price scale
const DAY: u64 = 86_400;
const BUSY: u32 = 7_000;
/// The ledger an allowance is asked to last until.
const UNTIL: u32 = 500_000;

/// A vault as far as a standing order sees it: one open order per account, paid for in the dollar
/// token when it is placed; a price, a state and a pool that the test sets; and its own token,
/// minted when the test fills an order.
#[contract]
struct MockVault;

#[contracttype]
enum Say {
    Usd,
    Order(Address),
    Balance(Address),
    Nav,
    Tradable,
    Exposure,
}

#[contractimpl]
impl MockVault {
    pub fn __constructor(env: Env, usd: Address) {
        env.storage().instance().set(&Say::Usd, &usd);
        env.storage().instance().set(&Say::Nav, &(100 * P));
        env.storage().instance().set(&Say::Tradable, &true);
        env.storage().instance().set(&Say::Exposure, &1_000i128);
    }

    pub fn place_buy(env: Env, user: Address, usd_in: i128) {
        user.require_auth();
        assert!((MIN_USD..=MAX_USD).contains(&usd_in));
        let key = Say::Order(user.clone());
        assert!(!env.storage().instance().has(&key));
        let usd: Address = env.storage().instance().get(&Say::Usd).unwrap();
        token::Client::new(&env, &usd).transfer(&user, env.current_contract_address(), &usd_in);
        let order = Order {
            buy: true,
            amount: usd_in,
            placed_at: env.ledger().timestamp(),
        };
        env.storage().instance().set(&key, &order);
    }

    pub fn order(env: Env, user: Address) -> Option<Order> {
        env.storage().instance().get(&Say::Order(user))
    }

    pub fn nav_info(env: Env) -> NavInfo {
        let tradable: bool = env.storage().instance().get(&Say::Tradable).unwrap();
        NavInfo {
            nav: env.storage().instance().get(&Say::Nav).unwrap(),
            oldest_source_time: 0,
            oldest_check: 0,
            max_gap_bps: 0,
            stretch_open: 0,
            live: tradable,
            blocked_by: if tradable { 0 } else { 4 },
            state: 0,
            next_open: 0,
            closes_at: 0,
            tradable,
        }
    }

    pub fn pool(env: Env) -> Pool {
        Pool {
            assets: 0,
            liability: 0,
            lp_equity: 0,
            supply: 0,
            lp_supply: 0,
            exposure_bps: env.storage().instance().get(&Say::Exposure).unwrap(),
            pending_usd: 0,
            open_orders: 0,
            paused: false,
            last_rebalance: 0,
        }
    }

    pub fn balance(env: Env, id: Address) -> i128 {
        env.storage().instance().get(&Say::Balance(id)).unwrap_or(0)
    }

    pub fn transfer(env: Env, from: Address, to: Address, amount: i128) {
        from.require_auth();
        let have = Self::balance(env.clone(), from.clone());
        assert!(amount >= 0 && amount <= have);
        env.storage()
            .instance()
            .set(&Say::Balance(from), &(have - amount));
        let there = Self::balance(env.clone(), to.clone());
        env.storage()
            .instance()
            .set(&Say::Balance(to), &(there + amount));
    }

    pub fn set(env: Env, nav: i128, tradable: bool, exposure: i128) {
        env.storage().instance().set(&Say::Nav, &nav);
        env.storage().instance().set(&Say::Tradable, &tradable);
        env.storage().instance().set(&Say::Exposure, &exposure);
    }

    /// Fill `user`'s order at the price now: its dollars become tokens.
    pub fn fill(env: Env, user: Address) {
        let key = Say::Order(user.clone());
        let order: Order = env.storage().instance().get(&key).unwrap();
        let nav: i128 = env.storage().instance().get(&Say::Nav).unwrap();
        let have = Self::balance(env.clone(), user.clone());
        env.storage()
            .instance()
            .set(&Say::Balance(user), &(have + order.amount * P / nav));
        env.storage().instance().remove(&key);
    }

    /// Close `user`'s order unfilled: its dollars go back.
    pub fn refund(env: Env, user: Address) {
        let key = Say::Order(user.clone());
        let order: Order = env.storage().instance().get(&key).unwrap();
        let usd: Address = env.storage().instance().get(&Say::Usd).unwrap();
        token::Client::new(&env, &usd).transfer(
            &env.current_contract_address(),
            &user,
            &order.amount,
        );
        env.storage().instance().remove(&key);
    }
}

struct World {
    env: Env,
    auto: AutoBuyClient<'static>,
    usd: token::Client<'static>,
    mint: StellarAssetClient<'static>,
    vault: MockVaultClient<'static>,
    other: MockVaultClient<'static>,
}

fn world() -> World {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(1_000_000);
    let sac = env.register_stellar_asset_contract_v2(Address::generate(&env));
    let usd = token::Client::new(&env, &sac.address());
    let mint = StellarAssetClient::new(&env, &sac.address());
    let vault = MockVaultClient::new(&env, &env.register(MockVault, (sac.address(),)));
    let other = MockVaultClient::new(&env, &env.register(MockVault, (sac.address(),)));
    let list = vec![&env, vault.address.clone(), other.address.clone()];
    let auto = AutoBuyClient::new(&env, &env.register(AutoBuy, (sac.address(), list, BUSY)));
    World {
        env,
        auto,
        usd,
        mint,
        vault,
        other,
    }
}

impl World {
    /// An account with `dollars`, and a standing order on the first vault for `usd` a day, `runs` times.
    fn saver(&self, dollars: i128, usd: i128, runs: u32) -> Address {
        let who = Address::generate(&self.env);
        self.mint.mint(&who, &(dollars * D));
        self.auto
            .start(&who, &self.vault.address, &usd, &DAY, &runs, &0, &UNTIL);
        who
    }

    fn plan(&self, who: &Address) -> Plan {
        self.auto.plan(who, &self.vault.address).unwrap()
    }

    fn later(&self, seconds: u64) {
        self.env
            .ledger()
            .set_timestamp(self.env.ledger().timestamp() + seconds);
    }

    /// Fill the standing orders' order on the first vault, and hand the tokens out.
    fn fill(&self) -> i128 {
        self.vault.fill(&self.auto.address);
        self.auto.settle(&self.vault.address)
    }
}

type Refused = Result<soroban_sdk::Error, InvokeError>;

fn err<T>(e: Error) -> Result<T, Refused> {
    Err(Ok(soroban_sdk::Error::from_contract_error(e as u32)))
}

#[test]
fn a_deployment_lists_its_vaults_once_each_and_a_share_of_the_pool() {
    let w = world();
    assert_eq!(
        w.auto.vaults(),
        vec![&w.env, w.vault.address.clone(), w.other.address.clone()]
    );
    let usd = w.usd.address.clone();
    let a = Address::generate(&w.env);
    let none: Vec<Address> = Vec::new(&w.env);
    let twice = vec![&w.env, a.clone(), a.clone()];
    let many = Vec::from_iter(&w.env, (0..=MAX_VAULTS).map(|_| Address::generate(&w.env)));
    let one = vec![&w.env, a.clone()];
    for (list, busy) in [(none, BUSY), (twice, BUSY), (many, BUSY), (one, 10_001)] {
        let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            w.env.register(AutoBuy, (usd.clone(), list.clone(), busy))
        }));
        assert!(r.is_err());
    }
}

#[test]
fn a_standing_order_is_an_amount_a_period_and_a_number_of_buys_within_the_limits() {
    let w = world();
    let who = Address::generate(&w.env);
    let v = &w.vault.address;
    let start = |usd: i128, every: u64, runs: u32, max: i128| {
        w.auto.try_start(&who, v, &usd, &every, &runs, &max, &UNTIL)
    };
    assert_eq!(start(MIN_USD - 1, DAY, 10, 0), err(Error::InvalidPlan));
    assert_eq!(start(MAX_USD + 1, DAY, 10, 0), err(Error::InvalidPlan));
    assert_eq!(start(10 * D, MIN_EVERY - 1, 10, 0), err(Error::InvalidPlan));
    assert_eq!(start(10 * D, MAX_EVERY + 1, 10, 0), err(Error::InvalidPlan));
    assert_eq!(start(10 * D, DAY, 0, 0), err(Error::InvalidPlan));
    assert_eq!(start(10 * D, DAY, MAX_RUNS + 1, 0), err(Error::InvalidPlan));
    assert_eq!(start(10 * D, DAY, 10, -1), err(Error::InvalidPlan));
    assert_eq!(
        w.auto.try_start(
            &who,
            &Address::generate(&w.env),
            &(10 * D),
            &DAY,
            &10,
            &0,
            &UNTIL
        ),
        err(Error::UnknownVault)
    );
    assert_eq!(w.auto.plan(&who, v), None);
    assert_eq!(w.auto.plans(v).len(), 0);

    assert_eq!(start(10 * D, DAY, 10, 120 * P), Ok(Ok(())));
    let plan = w.plan(&who);
    assert_eq!(
        (plan.usd, plan.every, plan.left, plan.max_nav),
        (10 * D, DAY, 10, 120 * P)
    );
    // The first buy is due at once.
    assert_eq!(plan.next, w.env.ledger().timestamp());
    assert_eq!(w.auto.plans(v), vec![&w.env, who.clone()]);
    // The same signature let this contract take exactly what the order may spend.
    assert_eq!(w.usd.allowance(&who, &w.auto.address), 100 * D);
    // An order on another vault adds to it; changing one sets it afresh.
    w.auto
        .start(&who, &w.other.address, &(5 * D), &DAY, &4, &0, &UNTIL);
    assert_eq!(w.usd.allowance(&who, &w.auto.address), 120 * D);
    w.auto.start(&who, v, &(20 * D), &(7 * DAY), &2, &0, &UNTIL);
    assert_eq!(w.usd.allowance(&who, &w.auto.address), 60 * D);
    assert_eq!(w.auto.plans(v).len(), 1);
}

#[test]
fn one_signature_starts_the_order_and_sets_its_allowance_whenever_it_is_applied() {
    let w = world();
    let who = Address::generate(&w.env);
    let v = w.vault.address.clone();
    let start = |subs: &[MockAuthInvoke]| {
        w.auto
            .mock_auths(&[MockAuth {
                address: &who,
                invoke: &MockAuthInvoke {
                    contract: &w.auto.address,
                    fn_name: "start",
                    args: (who.clone(), v.clone(), 10 * D, DAY, 4u32, 0i128, UNTIL)
                        .into_val(&w.env),
                    sub_invokes: subs,
                },
            }])
            .try_start(&who, &v, &(10 * D), &DAY, &4, &0, &UNTIL)
    };
    // Signed for the order alone, with nothing said about the allowance: refused.
    assert!(start(&[]).is_err());
    assert_eq!(w.auto.plan(&who, &v), None);
    // Signed for the order and the allowance it sets: four buys of $10, until the ledger named.
    // What is signed does not depend on the ledger it is applied in.
    let allowance = MockAuthInvoke {
        contract: &w.usd.address,
        fn_name: "approve",
        args: (who.clone(), w.auto.address.clone(), 40 * D, UNTIL).into_val(&w.env),
        sub_invokes: &[],
    };
    w.env
        .ledger()
        .set_sequence_number(w.env.ledger().sequence() + 1_000);
    assert_eq!(start(&[allowance]), Ok(Ok(())));
    w.env.mock_all_auths();
    assert_eq!(w.usd.allowance(&who, &w.auto.address), 40 * D);
    assert_eq!(w.plan(&who).left, 4);
}

#[test]
fn due_buys_are_one_order_and_the_tokens_go_out_by_what_each_paid() {
    let w = world();
    let a = w.saver(1_000, 30 * D, 5);
    let b = w.saver(1_000, 20 * D, 5);
    let c = w.saver(1_000, 10 * D + 1, 5);
    assert_eq!(w.auto.ready(&w.vault.address), 3);
    // Nobody signs from here on: not the accounts, not whoever calls.
    w.env.set_auths(&[]);
    assert_eq!(w.auto.run(&w.vault.address), 3);
    let total = 60 * D + 1;
    assert_eq!(w.vault.order(&w.auto.address).unwrap().amount, total);
    assert_eq!(w.usd.balance(&a), 970 * D);
    assert_eq!(w.usd.balance(&w.auto.address), 0);
    assert_eq!(w.usd.balance(&w.vault.address), total);
    let batch = w.auto.batch(&w.vault.address).unwrap();
    assert_eq!((batch.total, batch.parts.len(), batch.held), (total, 3, 0));
    // Not again until these are handed out, and not handed out until the vault has filled them.
    assert_eq!(w.auto.try_run(&w.vault.address), err(Error::BatchOpen));
    assert_eq!(w.auto.try_settle(&w.vault.address), err(Error::NotFilled));
    assert_eq!(w.auto.ready(&w.vault.address), 0);

    // Filled at $100: 0.6000000 tokens and a sliver, shared 30 : 20 : 10.
    w.vault.fill(&w.auto.address);
    let got = w.auto.settle(&w.vault.address);
    assert_eq!(got, total * P / (100 * P));
    let (ta, tb, tc) = (
        w.vault.balance(&a),
        w.vault.balance(&b),
        w.vault.balance(&c),
    );
    assert_eq!(ta + tb + tc, got);
    assert_eq!((tb, tc), (got * 20 * D / total, got * (10 * D + 1) / total));
    // What rounding leaves is the first's.
    assert_eq!(ta, got - tb - tc);
    assert_eq!(w.vault.balance(&w.auto.address), 0);
    assert_eq!(w.auto.batch(&w.vault.address), None);
    assert_eq!(w.auto.try_settle(&w.vault.address), err(Error::NoBatch));

    let plan = w.plan(&a);
    assert_eq!(
        (plan.runs, plan.spent, plan.bought, plan.left, plan.missed),
        (1, 30 * D, ta, 4, 0)
    );
    assert_eq!(plan.next, w.env.ledger().timestamp() + DAY);
    // Nothing more until a day has passed.
    assert_eq!(w.auto.run(&w.vault.address), 0);
    w.later(DAY);
    assert_eq!(w.auto.run(&w.vault.address), 3);
    w.vault.fill(&w.auto.address);
    w.auto.settle(&w.vault.address);
    assert_eq!(w.plan(&a).runs, 2);
    assert_eq!(w.usd.balance(&a), 940 * D);
}

#[test]
fn a_buy_waits_while_the_market_is_shut_the_pool_too_used_or_the_price_over_the_ceiling() {
    let w = world();
    let any = w.saver(1_000, 10 * D, 3);
    let capped = Address::generate(&w.env);
    w.mint.mint(&capped, &(1_000 * D));
    w.auto.start(
        &capped,
        &w.vault.address,
        &(10 * D),
        &DAY,
        &3,
        &(99 * P),
        &UNTIL,
    );
    let v = &w.vault.address;

    // Shut, or no confirmed price: nothing is bought, nothing is taken, and the buys stay due.
    w.vault.set(&(100 * P), &false, &1_000);
    assert_eq!((w.auto.ready(v), w.auto.run(v)), (0, 0));
    // Open, but holders' claims are over the share of the pool this deployment allows.
    w.vault.set(&(100 * P), &true, &(i128::from(BUSY) + 1));
    assert_eq!((w.auto.ready(v), w.auto.run(v)), (0, 0));
    assert_eq!(w.usd.balance(&any), 1_000 * D);
    assert_eq!((w.plan(&any).left, w.plan(&any).missed), (3, 0));

    // Open at $100, over one account's $99 ceiling: the other's buy is made alone.
    w.vault.set(&(100 * P), &true, &i128::from(BUSY));
    assert_eq!((w.auto.ready(v), w.auto.run(v)), (1, 1));
    w.fill();
    assert_eq!(
        (w.vault.balance(&any), w.vault.balance(&capped)),
        (D / 10, 0)
    );
    assert_eq!(w.plan(&capped).left, 3);
    // At $99 the waiting buy is made, the same day.
    w.vault.set(&(99 * P), &true, &1_000);
    assert_eq!(w.auto.run(v), 1);
    w.fill();
    assert_eq!(w.vault.balance(&capped), 10 * D * P / (99 * P));
    assert_eq!((w.plan(&capped).runs, w.plan(&capped).left), (1, 2));
}

#[test]
fn a_buy_that_cannot_be_paid_is_passed_over() {
    let w = world();
    let rich = w.saver(1_000, 10 * D, 3);
    let poor = w.saver(5, 10 * D, 3);
    let v = &w.vault.address;
    assert_eq!(w.auto.run(v), 1);
    assert_eq!(w.auto.batch(v).unwrap().total, 10 * D);
    let plan = w.plan(&poor);
    assert_eq!(
        (plan.missed, plan.runs, plan.left, plan.spent),
        (1, 0, 2, 0)
    );
    assert_eq!(plan.next, w.env.ledger().timestamp() + DAY);
    assert_eq!(w.usd.balance(&poor), 5 * D);
    w.fill();
    assert_eq!(w.plan(&rich).runs, 1);

    // Nobody can pay: no order, and nothing to hand out.
    w.later(DAY);
    w.usd.approve(&rich, &w.auto.address, &0, &0);
    assert_eq!(w.auto.run(v), 0);
    assert_eq!(w.auto.batch(v), None);
    assert_eq!(w.vault.order(&w.auto.address), None);
    assert_eq!((w.plan(&rich).missed, w.plan(&poor).missed), (1, 2));
}

#[test]
fn dollars_the_vault_gives_back_go_back_to_who_paid_them() {
    let w = world();
    let a = w.saver(100, 30 * D, 3);
    let b = w.saver(100, 20 * D, 3);
    let v = &w.vault.address;
    assert_eq!(w.auto.run(v), 2);
    assert_eq!((w.usd.balance(&a), w.usd.balance(&b)), (70 * D, 80 * D));
    w.vault.refund(&w.auto.address);
    assert_eq!(w.auto.settle(v), 0);
    assert_eq!((w.usd.balance(&a), w.usd.balance(&b)), (100 * D, 100 * D));
    assert_eq!(w.usd.balance(&w.auto.address), 0);
    assert_eq!(w.vault.balance(&a), 0);
    let plan = w.plan(&a);
    assert_eq!(
        (plan.runs, plan.spent, plan.bought, plan.missed, plan.left),
        (0, 0, 0, 1, 2)
    );
}

#[test]
fn a_stopped_order_buys_no_more_and_frees_its_allowance() {
    let w = world();
    let who = w.saver(1_000, 10 * D, 5);
    let v = &w.vault.address;
    w.auto
        .start(&who, &w.other.address, &(5 * D), &DAY, &4, &0, &UNTIL);
    assert_eq!(w.usd.allowance(&who, &w.auto.address), 70 * D);
    // A buy is made, and the order is stopped before the tokens are handed out.
    assert_eq!(w.auto.run(v), 1);
    w.auto.stop(&who, v, &UNTIL);
    assert_eq!(w.auto.plans(v).len(), 0);
    assert_eq!(w.plan(&who).left, 0);
    // What is left to take is the other order's.
    assert_eq!(w.usd.allowance(&who, &w.auto.address), 20 * D);
    // The buy already paid for is still theirs.
    w.fill();
    assert_eq!(w.vault.balance(&who), D / 10);
    assert_eq!(w.plan(&who).bought, D / 10);
    w.later(DAY);
    assert_eq!(w.auto.run(v), 0);
    assert_eq!(
        w.auto.try_stop(&Address::generate(&w.env), v, &UNTIL),
        err(Error::NoPlan)
    );
    assert_eq!(
        w.auto.try_stop(&who, &Address::generate(&w.env), &UNTIL),
        err(Error::UnknownVault)
    );
}

#[test]
fn an_order_ends_after_its_last_buy() {
    let w = world();
    let who = w.saver(100, 10 * D, 1);
    let v = &w.vault.address;
    assert_eq!(w.auto.run(v), 1);
    assert_eq!(w.auto.plans(v).len(), 0);
    w.fill();
    let plan = w.plan(&who);
    assert_eq!((plan.left, plan.runs, plan.bought), (0, 1, D / 10));
    w.later(DAY);
    assert_eq!((w.auto.ready(v), w.auto.run(v)), (0, 0));
    // Started again, what it did before stays on its record.
    w.auto.start(&who, v, &(10 * D), &DAY, &2, &0, &UNTIL);
    assert_eq!((w.plan(&who).runs, w.plan(&who).left), (1, 2));
}

#[test]
fn one_order_is_at_most_ten_buys_and_a_thousand_dollars() {
    let w = world();
    let v = &w.vault.address;
    for _ in 0..MAX_BATCH + 1 {
        w.saver(100, 10 * D, 2);
    }
    assert_eq!(w.auto.ready(v), MAX_BATCH);
    assert_eq!(w.auto.run(v), MAX_BATCH);
    w.fill();
    // The one left over is bought next.
    assert_eq!(w.auto.run(v), 1);
    w.fill();

    // Two buys of $600 do not fit one order of $1,000: one now, one after.
    let w = world();
    let v = &w.vault.address;
    let a = w.saver(2_000, 600 * D, 2);
    let b = w.saver(2_000, 600 * D, 2);
    assert_eq!(w.auto.run(v), 1);
    assert_eq!(w.auto.batch(v).unwrap().total, 600 * D);
    w.fill();
    assert_eq!(w.auto.run(v), 1);
    w.fill();
    assert_eq!((w.plan(&a).runs, w.plan(&b).runs), (1, 1));
}

#[test]
fn a_vault_takes_forty_standing_orders() {
    let w = world();
    let v = &w.vault.address;
    for _ in 0..MAX_PLANS {
        let who = Address::generate(&w.env);
        w.auto.start(&who, v, &(10 * D), &DAY, &1, &0, &UNTIL);
    }
    let late = Address::generate(&w.env);
    assert_eq!(
        w.auto.try_start(&late, v, &(10 * D), &DAY, &1, &0, &UNTIL),
        err(Error::Full)
    );
    // Calls about a contract that is not one of the vaults are refused.
    let stranger = Address::generate(&w.env);
    assert_eq!(w.auto.try_run(&stranger), err(Error::UnknownVault));
    assert_eq!(w.auto.try_settle(&stranger), err(Error::UnknownVault));
    assert_eq!(w.auto.try_ready(&stranger), err(Error::UnknownVault));
}
