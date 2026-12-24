#![cfg(test)]
extern crate std;

use super::*;
use soroban_sdk::{
    testutils::{Address as _, IssuerFlags, Ledger, MockAuth, MockAuthInvoke},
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
/// token when it is placed; a price, a state, a closing time and a pool that the test sets; and
/// its own token, minted when the test fills an order.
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
    Closes,
}

#[contractimpl]
impl MockVault {
    pub fn __constructor(env: Env, usd: Address) {
        env.storage().instance().set(&Say::Usd, &usd);
        env.storage().instance().set(&Say::Nav, &(100 * P));
        env.storage().instance().set(&Say::Tradable, &true);
        env.storage().instance().set(&Say::Exposure, &1_000i128);
        env.storage().instance().set(&Say::Closes, &0u64);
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

    /// As the vault does: the owner takes an open order back, but not one that is about to fill.
    pub fn cancel(env: Env, user: Address) {
        user.require_auth();
        let tradable: bool = env.storage().instance().get(&Say::Tradable).unwrap();
        assert!(!tradable, "the order is about to fill");
        Self::refund(env, user);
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
            closes_at: env.storage().instance().get(&Say::Closes).unwrap(),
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

    pub fn closes(env: Env, at: u64) {
        env.storage().instance().set(&Say::Closes, &at);
    }

    /// Tokens out of nowhere, for a test that sends some where they are not expected.
    pub fn mint(env: Env, to: Address, amount: i128) {
        let have = Self::balance(env.clone(), to.clone());
        env.storage()
            .instance()
            .set(&Say::Balance(to), &(have + amount));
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
}

fn world() -> World {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(1_000_000);
    let sac = env.register_stellar_asset_contract_v2(Address::generate(&env));
    // The issuer can freeze a holder, as a regulated dollar's can.
    sac.issuer().set_flag(IssuerFlags::RevocableFlag);
    let usd = token::Client::new(&env, &sac.address());
    let mint = StellarAssetClient::new(&env, &sac.address());
    let vault = MockVaultClient::new(&env, &env.register(MockVault, (sac.address(),)));
    let auto = AutoBuyClient::new(
        &env,
        &env.register(AutoBuy, (sac.address(), vault.address.clone(), BUSY)),
    );
    World {
        env,
        auto,
        usd,
        mint,
        vault,
    }
}

impl World {
    /// An account with `dollars`, and a standing order for `usd` a day, `runs` times.
    fn saver(&self, dollars: i128, usd: i128, runs: u32) -> Address {
        let who = Address::generate(&self.env);
        self.mint.mint(&who, &(dollars * D));
        self.auto.start(&who, &usd, &DAY, &runs, &0, &UNTIL);
        who
    }

    fn plan(&self, who: &Address) -> Plan {
        self.auto.plan(who).unwrap()
    }

    fn later(&self, seconds: u64) {
        self.env
            .ledger()
            .set_timestamp(self.env.ledger().timestamp() + seconds);
    }

    /// Make the buys of these accounts that are due.
    fn run(&self, owners: &[&Address]) -> u32 {
        self.auto.run(&self.named(owners))
    }

    fn named(&self, owners: &[&Address]) -> Vec<Address> {
        Vec::from_iter(&self.env, owners.iter().map(|a| (*a).clone()))
    }

    /// Fill the standing orders' order on the vault, and hand the tokens out.
    fn fill(&self) -> i128 {
        self.vault.fill(&self.auto.address);
        self.auto.settle()
    }

    /// The list of standing orders has no gaps, and each one knows its place in it.
    fn sound(&self) {
        let n = self.auto.count();
        for slot in 0..n {
            let at = self.auto.owners(&slot, &1);
            assert_eq!(at.len(), 1);
            let plan = self.plan(&at.get_unchecked(0));
            assert!(plan.left > 0);
            assert_eq!(plan.slot, slot);
        }
        assert_eq!(self.auto.owners(&n, &MAX_PAGE).len(), 0);
    }
}

type Refused = Result<soroban_sdk::Error, InvokeError>;

fn err<T>(e: Error) -> Result<T, Refused> {
    Err(Ok(soroban_sdk::Error::from_contract_error(e as u32)))
}

#[test]
fn a_deployment_is_one_vault_and_a_share_of_its_pool() {
    let w = world();
    assert_eq!(w.auto.vault(), w.vault.address);
    let usd = w.usd.address.clone();
    let vault = w.vault.address.clone();
    for (dollar, busy) in [(usd.clone(), 10_001u32), (vault.clone(), BUSY)] {
        let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            w.env
                .register(AutoBuy, (dollar.clone(), vault.clone(), busy))
        }));
        assert!(r.is_err());
    }
}

#[test]
fn a_standing_order_is_an_amount_a_period_and_a_number_of_buys_within_the_limits() {
    let w = world();
    let who = Address::generate(&w.env);
    let start = |usd: i128, every: u64, runs: u32, max: i128| {
        w.auto.try_start(&who, &usd, &every, &runs, &max, &UNTIL)
    };
    assert_eq!(start(MIN_USD - 1, DAY, 10, 0), err(Error::InvalidPlan));
    assert_eq!(start(MAX_USD + 1, DAY, 10, 0), err(Error::InvalidPlan));
    assert_eq!(start(10 * D, MIN_EVERY - 1, 10, 0), err(Error::InvalidPlan));
    assert_eq!(start(10 * D, MAX_EVERY + 1, 10, 0), err(Error::InvalidPlan));
    assert_eq!(start(10 * D, DAY, 0, 0), err(Error::InvalidPlan));
    assert_eq!(start(10 * D, DAY, MAX_RUNS + 1, 0), err(Error::InvalidPlan));
    assert_eq!(start(10 * D, DAY, 10, -1), err(Error::InvalidPlan));
    // No longer than the allowance that pays for it can last: 24 weeks from the first buy to the last.
    assert_eq!(start(10 * D, 7 * DAY, 26, 0), err(Error::InvalidPlan));
    assert_eq!(start(10 * D, 30 * DAY, 7, 0), err(Error::InvalidPlan));
    assert_eq!(w.auto.plan(&who), None);
    assert_eq!(w.auto.count(), 0);
    assert_eq!(start(10 * D, 7 * DAY, 25, 0), Ok(Ok(())));
    assert_eq!(start(10 * D, 30 * DAY, 6, 0), Ok(Ok(())));

    assert_eq!(start(10 * D, DAY, 10, 120 * P), Ok(Ok(())));
    let plan = w.plan(&who);
    assert_eq!(
        (plan.usd, plan.every, plan.left, plan.max_nav),
        (10 * D, DAY, 10, 120 * P)
    );
    // The first buy is due at once.
    assert_eq!(plan.next, w.env.ledger().timestamp());
    // Changed three times, it is still one order in the list.
    assert_eq!(w.auto.owners(&0, &MAX_PAGE), vec![&w.env, who.clone()]);
    // The same signature let this contract take exactly what the order may spend.
    assert_eq!(w.usd.allowance(&who, &w.auto.address), 100 * D);
    // Changing it sets the allowance afresh.
    w.auto.start(&who, &(20 * D), &(7 * DAY), &2, &0, &UNTIL);
    assert_eq!(w.usd.allowance(&who, &w.auto.address), 40 * D);
    assert_eq!(w.auto.count(), 1);
    w.sound();
}

#[test]
fn one_signature_starts_the_order_and_sets_its_allowance_whenever_it_is_applied() {
    let w = world();
    let who = Address::generate(&w.env);
    let start = |subs: &[MockAuthInvoke]| {
        w.auto
            .mock_auths(&[MockAuth {
                address: &who,
                invoke: &MockAuthInvoke {
                    contract: &w.auto.address,
                    fn_name: "start",
                    args: (who.clone(), 10 * D, DAY, 4u32, 0i128, UNTIL).into_val(&w.env),
                    sub_invokes: subs,
                },
            }])
            .try_start(&who, &(10 * D), &DAY, &4, &0, &UNTIL)
    };
    // Signed for the order alone, with nothing said about the allowance: refused.
    assert!(start(&[]).is_err());
    assert_eq!(w.auto.plan(&who), None);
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
    assert_eq!(w.auto.due(&0, &MAX_PAGE), w.named(&[&a, &b, &c]));
    // Nobody signs from here on: not the accounts, not whoever calls.
    w.env.set_auths(&[]);
    assert_eq!(w.run(&[&a, &b, &c]), 3);
    let total = 60 * D + 1;
    assert_eq!(w.vault.order(&w.auto.address).unwrap().amount, total);
    assert_eq!(w.usd.balance(&a), 970 * D);
    assert_eq!(w.usd.balance(&w.auto.address), 0);
    assert_eq!(w.usd.balance(&w.vault.address), total);
    let batch = w.auto.batch().unwrap();
    assert_eq!(
        (batch.total, batch.parts.len(), batch.held, batch.spare),
        (total, 3, 0, 0)
    );
    // Not again until these are handed out, and not handed out until the vault has filled them.
    assert_eq!(w.auto.try_run(&w.named(&[&a])), err(Error::BatchOpen));
    assert_eq!(w.auto.try_settle(), err(Error::NotFilled));
    assert_eq!(w.auto.due(&0, &MAX_PAGE).len(), 0);

    // Filled at $100: 0.6000000 tokens and a sliver, shared 30 : 20 : 10.
    w.vault.fill(&w.auto.address);
    let got = w.auto.settle();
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
    assert_eq!(w.auto.batch(), None);
    assert_eq!(w.auto.try_settle(), err(Error::NoBatch));

    let plan = w.plan(&a);
    assert_eq!(
        (plan.runs, plan.spent, plan.bought, plan.left, plan.missed),
        (1, 30 * D, ta, 4, 0)
    );
    assert_eq!(plan.next, w.env.ledger().timestamp() + DAY);
    // Nothing more until a day has passed.
    assert_eq!(w.run(&[&a, &b, &c]), 0);
    w.later(DAY);
    assert_eq!(w.run(&[&a, &b, &c]), 3);
    w.vault.fill(&w.auto.address);
    w.auto.settle();
    assert_eq!(w.plan(&a).runs, 2);
    assert_eq!(w.usd.balance(&a), 940 * D);
}

#[test]
fn anyone_names_the_accounts_and_one_named_twice_or_with_no_order_buys_nothing_more() {
    let w = world();
    let a = w.saver(1_000, 10 * D, 3);
    let stranger = Address::generate(&w.env);
    w.env.set_auths(&[]);
    assert_eq!(w.run(&[&a, &stranger, &a]), 1);
    assert_eq!(w.auto.batch().unwrap().total, 10 * D);
    assert_eq!(w.usd.balance(&a), 990 * D);
    assert_eq!(w.plan(&a).left, 2);
}

#[test]
fn a_buy_waits_while_the_market_is_shut_or_closing_the_pool_too_used_or_the_price_over_the_ceiling()
{
    let w = world();
    let any = w.saver(1_000, 10 * D, 3);
    let capped = Address::generate(&w.env);
    w.mint.mint(&capped, &(1_000 * D));
    w.auto
        .start(&capped, &(10 * D), &DAY, &3, &(99 * P), &UNTIL);
    let both = [&any, &capped];
    let waits = || {
        assert_eq!(w.auto.due(&0, &MAX_PAGE).len(), 0);
        assert_eq!(w.run(&both), 0);
        assert_eq!(w.usd.balance(&any), 1_000 * D);
        assert_eq!((w.plan(&any).left, w.plan(&any).missed), (3, 0));
    };

    // Shut, or no confirmed price: nothing is bought, nothing is taken, and the buys stay due.
    w.vault.set(&(100 * P), &false, &1_000);
    waits();
    // Open, but holders' claims are over the share of the pool this deployment allows.
    w.vault.set(&(100 * P), &true, &(i128::from(BUSY) + 1));
    waits();
    // Open, with a pool that has nothing of its own left: the vault answers a share below zero.
    w.vault.set(&(100 * P), &true, &-1);
    waits();
    // Open, and closing within ten minutes: the order might not fill before the close.
    w.vault.set(&(100 * P), &true, &1_000);
    w.vault
        .closes(&(w.env.ledger().timestamp() + CLOSE_MARGIN - 1));
    waits();

    // Open at $100 with the close further off, over one account's $99 ceiling: the other's buy
    // is made alone.
    w.vault.closes(&(w.env.ledger().timestamp() + CLOSE_MARGIN));
    w.vault.set(&(100 * P), &true, &i128::from(BUSY));
    assert_eq!(w.auto.due(&0, &MAX_PAGE), w.named(&[&any]));
    assert_eq!(w.run(&both), 1);
    w.fill();
    assert_eq!(
        (w.vault.balance(&any), w.vault.balance(&capped)),
        (D / 10, 0)
    );
    assert_eq!(w.plan(&capped).left, 3);
    // At $99 the waiting buy is made, the same day.
    w.vault.set(&(99 * P), &true, &1_000);
    assert_eq!(w.run(&both), 1);
    w.fill();
    assert_eq!(w.vault.balance(&capped), 10 * D * P / (99 * P));
    assert_eq!((w.plan(&capped).runs, w.plan(&capped).left), (1, 2));
}

#[test]
fn a_buy_that_cannot_be_paid_waits_for_the_dollars() {
    let w = world();
    let rich = w.saver(1_000, 10 * D, 3);
    let poor = w.saver(5, 10 * D, 3);
    let since = w.env.ledger().timestamp();
    assert_eq!(w.run(&[&rich, &poor]), 1);
    assert_eq!(w.auto.batch().unwrap().total, 10 * D);
    // Nothing was taken and nothing is counted against it: its buy is still due.
    let plan = w.plan(&poor);
    assert_eq!(
        (plan.missed, plan.runs, plan.left, plan.spent, plan.next),
        (0, 0, 3, 0, since)
    );
    assert_eq!(w.usd.balance(&poor), 5 * D);
    w.fill();
    assert_eq!(w.plan(&rich).runs, 1);

    // An account that took the allowance back is not bought for either: no order at all.
    w.later(DAY);
    w.usd.approve(&rich, &w.auto.address, &0, &0);
    assert_eq!(w.run(&[&rich, &poor]), 0);
    assert_eq!(w.auto.batch(), None);
    assert_eq!(w.vault.order(&w.auto.address), None);
    assert_eq!((w.plan(&rich).left, w.plan(&rich).missed), (2, 0));

    // With the dollars there, the buy that waited is made.
    w.mint.mint(&poor, &(100 * D));
    assert_eq!(w.run(&[&rich, &poor]), 1);
    w.fill();
    assert_eq!((w.plan(&poor).runs, w.plan(&poor).left), (1, 2));
    assert_eq!(w.vault.balance(&poor), D / 10);
}

#[test]
fn dollars_the_vault_gives_back_go_back_to_who_paid_them() {
    let w = world();
    let a = w.saver(100, 30 * D, 3);
    let b = w.saver(100, 20 * D, 3);
    assert_eq!(w.run(&[&a, &b]), 2);
    assert_eq!((w.usd.balance(&a), w.usd.balance(&b)), (70 * D, 80 * D));
    w.vault.refund(&w.auto.address);
    assert_eq!(w.auto.settle(), 0);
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
fn a_token_sent_here_cannot_make_a_returned_order_look_filled() {
    let w = world();
    let a = w.saver(100, 30 * D, 3);
    let b = w.saver(100, 20 * D, 3);
    assert_eq!(w.run(&[&a, &b]), 2);
    w.vault.refund(&w.auto.address);
    // Somebody sends this contract one unit of the vault's token before the hand-out.
    let stranger = Address::generate(&w.env);
    w.vault.mint(&stranger, &1);
    w.vault.transfer(&stranger, &w.auto.address, &1);
    // The dollars came back, so they go back; the stray unit is handed out with them.
    assert_eq!(w.auto.settle(), 1);
    assert_eq!((w.usd.balance(&a), w.usd.balance(&b)), (100 * D, 100 * D));
    assert_eq!(w.usd.balance(&w.auto.address), 0);
    assert_eq!((w.vault.balance(&a), w.vault.balance(&b)), (1, 0));
    assert_eq!(w.auto.batch(), None);
    assert_eq!((w.plan(&a).missed, w.plan(&a).spent), (1, 0));
}

#[test]
fn dollars_sent_here_are_not_taken_for_an_order_coming_back() {
    let w = world();
    let a = w.saver(100, 30 * D, 3);
    let stranger = Address::generate(&w.env);
    w.mint.mint(&stranger, &(100 * D));
    // A dollar is here before the order and five more arrive after it: the order filled, and
    // neither is mistaken for its thirty coming back.
    w.usd.transfer(&stranger, &w.auto.address, &D);
    assert_eq!(w.run(&[&a]), 1);
    assert_eq!(w.auto.batch().unwrap().spare, D);
    w.usd.transfer(&stranger, &w.auto.address, &(5 * D));
    assert_eq!(w.fill(), 30 * D / 100);
    assert_eq!(w.usd.balance(&a), 70 * D);
    assert_eq!((w.plan(&a).runs, w.plan(&a).missed), (1, 0));
    // The next day's order does come back: exactly its thirty are returned, the strays stay.
    w.later(DAY);
    assert_eq!(w.run(&[&a]), 1);
    assert_eq!(w.auto.batch().unwrap().spare, 6 * D);
    w.vault.refund(&w.auto.address);
    assert_eq!(w.auto.settle(), 0);
    assert_eq!(w.usd.balance(&a), 70 * D);
    assert_eq!(w.usd.balance(&w.auto.address), 6 * D);
    assert_eq!((w.plan(&a).runs, w.plan(&a).missed), (1, 1));
}

#[test]
fn an_order_that_is_off_the_vault_with_nothing_to_show_is_not_closed() {
    let w = world();
    let a = w.saver(100, 30 * D, 3);
    assert_eq!(w.run(&[&a]), 1);
    // A fill at a price so high that no token comes of it: neither tokens nor dollars arrived.
    w.vault.set(&(i128::MAX / P), &true, &1_000);
    w.vault.fill(&w.auto.address);
    assert_eq!(w.auto.try_settle(), err(Error::NotFilled));
    assert!(w.auto.batch().is_some());
}

#[test]
fn an_account_that_cannot_be_paid_does_not_hold_up_the_others() {
    let w = world();
    let good = w.saver(100, 50 * D, 3);
    let bad = w.saver(100, D, 3);
    assert_eq!(w.run(&[&good, &bad]), 2);
    w.vault.refund(&w.auto.address);
    // `bad` can no longer receive the dollar: frozen by its issuer here; a trustline removed
    // does the same and needs nobody's help.
    w.mint.set_authorized(&bad, &false);
    assert_eq!(w.auto.settle(), 0);
    assert_eq!(w.usd.balance(&good), 100 * D);
    // Its dollar is kept here under its name.
    assert_eq!((w.auto.owed(&bad), w.auto.owed(&good)), (D, 0));
    assert_eq!(w.usd.balance(&w.auto.address), D);
    assert_eq!(w.auto.batch(), None);
    assert!(w.auto.try_claim(&bad).is_err());
    assert_eq!(w.auto.owed(&bad), D);

    // The next day's buys are made and handed out as ever; the kept dollar is not theirs.
    w.later(DAY);
    assert_eq!(w.run(&[&good, &bad]), 1);
    assert_eq!(w.auto.batch().unwrap().spare, 0);
    w.vault.refund(&w.auto.address);
    assert_eq!(w.auto.settle(), 0);
    assert_eq!(w.usd.balance(&good), 100 * D);
    assert_eq!(w.usd.balance(&w.auto.address), D);

    // Once it can be paid, anyone sends it what is kept, to it and nobody else.
    w.mint.set_authorized(&bad, &true);
    w.env.set_auths(&[]);
    assert_eq!(w.auto.claim(&bad), D);
    assert_eq!(w.usd.balance(&bad), 100 * D);
    assert_eq!(w.usd.balance(&w.auto.address), 0);
    assert_eq!(w.auto.try_claim(&bad), err(Error::NothingOwed));
    assert_eq!(w.auto.try_claim(&good), err(Error::NothingOwed));
}

#[test]
fn an_order_stuck_on_the_vault_is_taken_back_after_an_hour() {
    let w = world();
    let a = w.saver(100, 30 * D, 3);
    let b = w.saver(100, 20 * D, 3);
    assert_eq!(w.auto.try_cancel(), err(Error::NoBatch));
    assert_eq!(w.run(&[&a, &b]), 2);
    // The market shuts before the vault fills the order.
    w.vault.set(&(100 * P), &false, &1_000);
    w.env.set_auths(&[]);
    w.later(STUCK_AFTER - 1);
    assert_eq!(w.auto.try_cancel(), err(Error::NotFilled));
    w.later(1);
    assert_eq!(w.auto.cancel(), 0);
    assert_eq!(w.vault.order(&w.auto.address), None);
    assert_eq!((w.usd.balance(&a), w.usd.balance(&b)), (100 * D, 100 * D));
    assert_eq!(w.auto.batch(), None);
    assert_eq!(
        (w.plan(&a).missed, w.plan(&a).runs, w.plan(&a).left),
        (1, 0, 2)
    );

    // While the vault is about to fill the order it does not let go of it, and nothing changes.
    w.env.mock_all_auths();
    w.vault.set(&(100 * P), &true, &1_000);
    w.later(DAY);
    assert_eq!(w.run(&[&a, &b]), 2);
    w.later(STUCK_AFTER);
    assert!(w.auto.try_cancel().is_err());
    assert_eq!(w.auto.batch().unwrap().total, 50 * D);
    assert_eq!(w.fill(), 50 * D / 100);
}

#[test]
fn a_stopped_order_buys_no_more_and_frees_its_allowance() {
    let w = world();
    let who = w.saver(1_000, 10 * D, 5);
    assert_eq!(w.usd.allowance(&who, &w.auto.address), 50 * D);
    // A buy is made, and the order is stopped before the tokens are handed out.
    assert_eq!(w.run(&[&who]), 1);
    w.auto.stop(&who);
    assert_eq!(w.auto.count(), 0);
    assert_eq!(w.plan(&who).left, 0);
    assert_eq!(w.usd.allowance(&who, &w.auto.address), 0);
    // The buy already paid for is still theirs.
    w.fill();
    assert_eq!(w.vault.balance(&who), D / 10);
    assert_eq!(w.plan(&who).bought, D / 10);
    w.later(DAY);
    assert_eq!(w.run(&[&who]), 0);
    // There is nothing to stop twice, and nothing to stop for an account that never started.
    assert_eq!(w.auto.try_stop(&who), err(Error::NoPlan));
    assert_eq!(
        w.auto.try_stop(&Address::generate(&w.env)),
        err(Error::NoPlan)
    );
}

#[test]
fn an_order_ends_after_its_last_buy() {
    let w = world();
    let who = w.saver(100, 10 * D, 1);
    assert_eq!(w.run(&[&who]), 1);
    assert_eq!(w.auto.count(), 0);
    w.fill();
    let plan = w.plan(&who);
    assert_eq!((plan.left, plan.runs, plan.bought), (0, 1, D / 10));
    w.later(DAY);
    assert_eq!(w.auto.due(&0, &MAX_PAGE).len(), 0);
    assert_eq!(w.run(&[&who]), 0);
    // Started again, what it did before stays on its record.
    w.auto.start(&who, &(10 * D), &DAY, &2, &0, &UNTIL);
    assert_eq!((w.plan(&who).runs, w.plan(&who).left), (1, 2));
    assert_eq!(w.auto.count(), 1);
    w.sound();
}

#[test]
fn one_order_is_at_most_ten_buys_and_a_thousand_dollars() {
    let w = world();
    let all: std::vec::Vec<Address> = (0..MAX_BATCH + 1)
        .map(|_| w.saver(100, 10 * D, 1))
        .collect();
    let refs: std::vec::Vec<&Address> = all.iter().collect();
    assert_eq!(w.auto.try_run(&w.named(&refs)), err(Error::TooMany));
    // Ten at once, each on its last buy: all ten leave the list, and the eleventh keeps its place in it.
    assert_eq!(w.run(&refs[..MAX_BATCH as usize]), MAX_BATCH);
    assert_eq!(w.auto.count(), 1);
    w.sound();
    w.fill();
    assert_eq!(w.run(&refs[MAX_BATCH as usize..]), 1);
    w.fill();
    assert_eq!(w.auto.count(), 0);

    // Two buys of $600 do not fit one order of $1,000: one now, one after.
    let w = world();
    let a = w.saver(2_000, 600 * D, 2);
    let b = w.saver(2_000, 600 * D, 2);
    assert_eq!(w.run(&[&a, &b]), 1);
    assert_eq!(w.auto.batch().unwrap().total, 600 * D);
    w.fill();
    assert_eq!(w.run(&[&a, &b]), 1);
    w.fill();
    assert_eq!((w.plan(&a).runs, w.plan(&b).runs), (1, 1));
}

#[test]
fn the_list_of_standing_orders_has_no_most_and_no_gaps() {
    let w = world();
    // Sixty orders that can never buy (a ceiling of nothing) cost their owners the entries and
    // keep nobody else out.
    let idle: std::vec::Vec<Address> = (0..60)
        .map(|_| {
            let who = Address::generate(&w.env);
            w.auto.start(&who, &(10 * D), &DAY, &1, &1, &UNTIL);
            who
        })
        .collect();
    let late = w.saver(100, 10 * D, 2);
    assert_eq!(w.auto.count(), 61);
    // Read a page at a time, fifty at most.
    assert_eq!(w.auto.owners(&0, &1_000).len(), MAX_PAGE);
    assert_eq!(w.auto.owners(&50, &50).len(), 11);
    assert_eq!(w.auto.owners(&60, &50), w.named(&[&late]));
    assert_eq!(w.auto.owners(&61, &50).len(), 0);
    // Only the one that can buy is due.
    assert_eq!(w.auto.due(&0, &MAX_PAGE).len(), 0);
    assert_eq!(w.auto.due(&50, &MAX_PAGE), w.named(&[&late]));
    w.sound();

    // One in the middle stops: the last moves into its place.
    w.auto.stop(&idle[7]);
    assert_eq!(w.auto.count(), 60);
    assert_eq!(w.auto.owners(&7, &1), w.named(&[&late]));
    assert_eq!(w.plan(&late).slot, 7);
    w.sound();
    // The last stops: nobody moves.
    w.auto.stop(&idle[59]);
    assert_eq!(w.auto.count(), 59);
    w.sound();
    assert_eq!(w.run(&[&late]), 1);
    w.fill();
    assert_eq!(w.plan(&late).runs, 1);
}
