#![cfg(test)]
extern crate std;

use super::*;
use soroban_sdk::{
    testutils::{Address as _, MockAuth, MockAuthInvoke},
    vec, IntoVal, InvokeError,
};

/// A vault's errors a mix can meet, by the vault's own numbers.
const PAUSED: u32 = 6;
const ZERO_AMOUNT: u32 = 7;
const ORDER_OPEN: u32 = 15;
const ORDER_READY: u32 = 17;
const TOO_SMALL: u32 = 21;
/// A vault's smallest order: $1.
const MIN_ORDER: i128 = 10_000_000;

/// A vault as far as a mix sees it: one open order per account, a $1 minimum, its token's balance,
/// and the refusals a real vault makes. Every order asks for the account's authorization.
#[contract]
struct MockVault;

#[contracttype]
enum Say {
    Order(Address),
    Balance(Address),
    Paused,
    Locked,
}

fn refuse(env: &Env, code: u32) -> ! {
    panic_with_error!(env, soroban_sdk::Error::from_contract_error(code))
}

#[contractimpl]
impl MockVault {
    pub fn place_buy(env: Env, user: Address, usd_in: i128) {
        user.require_auth();
        if env.storage().instance().get(&Say::Paused).unwrap_or(false) {
            refuse(&env, PAUSED);
        }
        if usd_in <= 0 {
            refuse(&env, ZERO_AMOUNT);
        }
        if usd_in < MIN_ORDER {
            refuse(&env, TOO_SMALL);
        }
        let key = Say::Order(user);
        if env.storage().instance().has(&key) {
            refuse(&env, ORDER_OPEN);
        }
        let order = Order {
            buy: true,
            amount: usd_in,
            placed_at: env.ledger().timestamp(),
        };
        env.storage().instance().set(&key, &order);
    }

    pub fn place_sell(env: Env, user: Address, shares: i128) {
        user.require_auth();
        if env.storage().instance().get(&Say::Paused).unwrap_or(false) {
            refuse(&env, PAUSED);
        }
        let key = Say::Order(user.clone());
        if env.storage().instance().has(&key) {
            refuse(&env, ORDER_OPEN);
        }
        let held = Self::balance(env.clone(), user.clone());
        assert!(shares > 0 && shares <= held);
        env.storage()
            .instance()
            .set(&Say::Balance(user), &(held - shares));
        let order = Order {
            buy: false,
            amount: shares,
            placed_at: env.ledger().timestamp(),
        };
        env.storage().instance().set(&key, &order);
    }

    pub fn cancel(env: Env, user: Address) {
        user.require_auth();
        if env.storage().instance().get(&Say::Locked).unwrap_or(false) {
            refuse(&env, ORDER_READY);
        }
        let key = Say::Order(user.clone());
        let order: Order = env.storage().instance().get(&key).unwrap();
        if !order.buy {
            let held = Self::balance(env.clone(), user.clone());
            env.storage()
                .instance()
                .set(&Say::Balance(user), &(held + order.amount));
        }
        env.storage().instance().remove(&key);
    }

    pub fn order(env: Env, user: Address) -> Option<Order> {
        env.storage().instance().get(&Say::Order(user))
    }

    pub fn balance(env: Env, id: Address) -> i128 {
        env.storage().instance().get(&Say::Balance(id)).unwrap_or(0)
    }

    pub fn give(env: Env, user: Address, shares: i128) {
        env.storage().instance().set(&Say::Balance(user), &shares);
    }

    pub fn pause(env: Env, on: bool) {
        env.storage().instance().set(&Say::Paused, &on);
    }

    /// An order that is about to fill cannot be cancelled.
    pub fn lock(env: Env, on: bool) {
        env.storage().instance().set(&Say::Locked, &on);
    }
}

struct World {
    env: Env,
    basket: MyBasketClient<'static>,
    vaults: std::vec::Vec<MockVaultClient<'static>>,
    owner: Address,
}

fn world(n: usize) -> World {
    let env = Env::default();
    env.mock_all_auths();
    let vaults: std::vec::Vec<MockVaultClient<'static>> = (0..n)
        .map(|_| MockVaultClient::new(&env, &env.register(MockVault, ())))
        .collect();
    let list = Vec::from_iter(&env, vaults.iter().map(|v| v.address.clone()));
    let basket = MyBasketClient::new(&env, &env.register(MyBasket, (list,)));
    let owner = Address::generate(&env);
    World {
        env,
        basket,
        vaults,
        owner,
    }
}

impl World {
    fn part(&self, i: usize, bps: u32) -> Part {
        Part {
            vault: self.vaults[i].address.clone(),
            bps,
        }
    }

    fn name(&self, s: &str) -> String {
        String::from_str(&self.env, s)
    }

    /// The owner's mix over the first vaults, by these shares.
    fn set(&self, shares: &[u32]) {
        let parts = Vec::from_iter(
            &self.env,
            shares.iter().enumerate().map(|(i, b)| self.part(i, *b)),
        );
        self.basket.set(&self.owner, &self.name("Mine"), &parts);
    }

    fn amounts(&self, tokens: &[i128]) -> Vec<i128> {
        Vec::from_iter(&self.env, tokens.iter().copied())
    }

    fn orders(&self) -> std::vec::Vec<Option<i128>> {
        self.vaults
            .iter()
            .map(|v| v.order(&self.owner).map(|o| o.amount))
            .collect()
    }
}

type Refused = Result<soroban_sdk::Error, InvokeError>;

/// What a refused call comes back as: one of the mix's own errors.
fn err<T>(e: Error) -> Result<T, Refused> {
    Err(Ok(soroban_sdk::Error::from_contract_error(e as u32)))
}

/// The number of the error a vault refused with, passed through as it was.
fn vault_error<T: core::fmt::Debug, C: core::fmt::Debug>(r: Result<Result<T, C>, Refused>) -> u32 {
    match r {
        Err(Ok(e)) if e.is_type(soroban_sdk::xdr::ScErrorType::Contract) => e.get_code(),
        other => panic!("expected a vault's error, got {other:?}"),
    }
}

#[test]
fn a_deployment_lists_its_vaults_once_each() {
    let env = Env::default();
    let a = Address::generate(&env);
    let b = Address::generate(&env);
    let made = env.register(MyBasket, (vec![&env, a.clone(), b.clone()],));
    assert_eq!(
        MyBasketClient::new(&env, &made).vaults(),
        vec![&env, a.clone(), b.clone()]
    );

    let none: Vec<Address> = Vec::new(&env);
    let twice = vec![&env, a.clone(), b.clone(), a.clone()];
    let many = Vec::from_iter(&env, (0..=MAX_VAULTS).map(|_| Address::generate(&env)));
    for bad in [none, twice, many] {
        let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            env.register(MyBasket, (bad.clone(),))
        }));
        assert!(r.is_err());
    }
}

#[test]
fn a_mix_is_stocks_on_the_list_whose_shares_add_up() {
    let w = world(4);
    assert_eq!(w.basket.mix(&w.owner), None);
    w.set(&[5000, 3000, 2000]);
    let mix = w.basket.mix(&w.owner).unwrap();
    assert_eq!(mix.name, w.name("Mine"));
    assert_eq!(
        mix.parts,
        vec![&w.env, w.part(0, 5000), w.part(1, 3000), w.part(2, 2000)]
    );

    let set = |name: &str, parts: Vec<Part>| w.basket.try_set(&w.owner, &w.name(name), &parts);
    let e = &w.env;
    // One stock is that stock, not a mix.
    assert_eq!(
        set("One", vec![e, w.part(0, 10_000)]),
        err(Error::InvalidParts)
    );
    // Shares that fall short of the whole, or pass it.
    assert_eq!(
        set("Short", vec![e, w.part(0, 5000), w.part(1, 4999)]),
        err(Error::InvalidParts)
    );
    assert_eq!(
        set("Over", vec![e, w.part(0, 5000), w.part(1, 5001)]),
        err(Error::InvalidParts)
    );
    // A stock with no share, and a share larger than everything.
    assert_eq!(
        set("Zero", vec![e, w.part(0, 10_000), w.part(1, 0)]),
        err(Error::InvalidParts)
    );
    assert_eq!(
        set("Huge", vec![e, w.part(0, 10_001), w.part(1, 1)]),
        err(Error::InvalidParts)
    );
    // The same stock twice.
    assert_eq!(
        set("Twice", vec![e, w.part(0, 5000), w.part(0, 5000)]),
        err(Error::InvalidParts)
    );
    // One stock more than a mix may have, though each is listed and the shares add up.
    let wide = world(13);
    let parts = |n: usize| {
        let each = WHOLE / n as u32;
        Vec::from_iter(
            &wide.env,
            (0..n).map(|i| {
                wide.part(
                    i,
                    if i == 0 {
                        WHOLE - each * (n as u32 - 1)
                    } else {
                        each
                    },
                )
            }),
        )
    };
    let name = wide.name("Wide");
    assert_eq!(
        wide.basket.try_set(&wide.owner, &name, &parts(13)),
        err(Error::InvalidParts)
    );
    wide.basket.set(&wide.owner, &name, &parts(12));
    assert_eq!(wide.basket.mix(&wide.owner).unwrap().parts.len(), MAX_PARTS);
    // More stocks than there are vaults.
    assert_eq!(
        set(
            "Many",
            vec![
                e,
                w.part(0, 2000),
                w.part(1, 2000),
                w.part(2, 2000),
                w.part(3, 2000),
                w.part(0, 2000)
            ]
        ),
        err(Error::InvalidParts)
    );
    // A contract that is not one of the vaults.
    let stranger = Part {
        vault: Address::generate(e),
        bps: 5000,
    };
    assert_eq!(
        set("Else", vec![e, w.part(0, 5000), stranger]),
        err(Error::UnknownVault)
    );
    // A name of nothing, and one too long.
    let fine = vec![e, w.part(0, 5000), w.part(1, 5000)];
    assert_eq!(set("", fine.clone()), err(Error::InvalidName));
    assert_eq!(
        set(&"x".repeat(MAX_NAME as usize + 1), fine.clone()),
        err(Error::InvalidName)
    );
    // None of that touched the mix; a good one takes its place.
    assert_eq!(w.basket.mix(&w.owner).unwrap().parts.len(), 3);
    assert_eq!(
        set(&"x".repeat(MAX_NAME as usize), fine.clone()),
        Ok(Ok(()))
    );
    assert_eq!(w.basket.mix(&w.owner).unwrap().parts, fine);
}

#[test]
fn a_mix_is_renamed_and_forgotten_by_its_owner() {
    let w = world(3);
    assert_eq!(
        w.basket.try_rename(&w.owner, &w.name("Later")),
        err(Error::NoMix)
    );
    assert_eq!(w.basket.try_clear(&w.owner), err(Error::NoMix));
    w.set(&[6000, 4000]);
    w.basket.rename(&w.owner, &w.name("Chips and cloud"));
    let mix = w.basket.mix(&w.owner).unwrap();
    assert_eq!(mix.name, w.name("Chips and cloud"));
    assert_eq!(mix.parts, vec![&w.env, w.part(0, 6000), w.part(1, 4000)]);
    assert_eq!(
        w.basket.try_rename(&w.owner, &w.name("")),
        err(Error::InvalidName)
    );
    // Another account's mix is its own.
    let other = Address::generate(&w.env);
    assert_eq!(w.basket.mix(&other), None);
    w.basket.clear(&w.owner);
    assert_eq!(w.basket.mix(&w.owner), None);
}

#[test]
fn a_buy_is_an_order_on_each_vault_for_its_share() {
    let w = world(3);
    w.set(&[5000, 3000, 2000]);
    let placed = w.basket.buy(&w.owner, &1_000_000_000);
    assert_eq!(placed, vec![&w.env, 500_000_000, 300_000_000, 200_000_000]);
    assert_eq!(
        w.orders(),
        [Some(500_000_000), Some(300_000_000), Some(200_000_000)]
    );
    assert!(w.vaults.iter().all(|v| v.order(&w.owner).unwrap().buy));
}

#[test]
fn a_buy_adds_up_to_the_dollar_what_rounding_leaves_goes_to_the_first() {
    let w = world(3);
    w.set(&[3333, 3333, 3334]);
    // $100.0000001: thirds do not come out even.
    let usd = 1_000_000_001;
    let placed = w.basket.buy(&w.owner, &usd);
    assert_eq!(placed.iter().sum::<i128>(), usd);
    assert_eq!(placed, vec![&w.env, 333_300_001, 333_300_000, 333_400_000]);
}

#[test]
fn one_signature_on_the_buy_covers_every_vaults_order() {
    let w = world(2);
    w.set(&[7000, 3000]);
    let usd: i128 = 500_000_000;
    let legs = [
        MockAuthInvoke {
            contract: &w.vaults[0].address,
            fn_name: "place_buy",
            args: (&w.owner, 350_000_000i128).into_val(&w.env),
            sub_invokes: &[],
        },
        MockAuthInvoke {
            contract: &w.vaults[1].address,
            fn_name: "place_buy",
            args: (&w.owner, 150_000_000i128).into_val(&w.env),
            sub_invokes: &[],
        },
    ];
    // Signed for the buy alone, with nothing said about the vaults: they refuse.
    let bare = w
        .basket
        .mock_auths(&[MockAuth {
            address: &w.owner,
            invoke: &MockAuthInvoke {
                contract: &w.basket.address,
                fn_name: "buy",
                args: (&w.owner, usd).into_val(&w.env),
                sub_invokes: &[],
            },
        }])
        .try_buy(&w.owner, &usd);
    assert!(bare.is_err());
    assert_eq!(w.orders(), [None, None]);
    // Signed once for the buy and the two orders inside it.
    w.basket
        .mock_auths(&[MockAuth {
            address: &w.owner,
            invoke: &MockAuthInvoke {
                contract: &w.basket.address,
                fn_name: "buy",
                args: (&w.owner, usd).into_val(&w.env),
                sub_invokes: &legs,
            },
        }])
        .buy(&w.owner, &usd);
    assert_eq!(w.orders(), [Some(350_000_000), Some(150_000_000)]);
    // Nobody else buys in the owner's name.
    let thief = Address::generate(&w.env);
    let stolen = w
        .basket
        .mock_auths(&[MockAuth {
            address: &thief,
            invoke: &MockAuthInvoke {
                contract: &w.basket.address,
                fn_name: "buy",
                args: (&w.owner, usd).into_val(&w.env),
                sub_invokes: &[],
            },
        }])
        .try_buy(&w.owner, &usd);
    assert!(stolen.is_err());
}

#[test]
fn a_buy_is_all_or_nothing_and_fails_with_the_vaults_own_error() {
    let w = world(3);
    w.set(&[5000, 3000, 2000]);
    // An order is already open on the last stock's vault.
    w.vaults[2].place_buy(&w.owner, &MIN_ORDER);
    assert_eq!(
        vault_error(w.basket.try_buy(&w.owner, &1_000_000_000)),
        ORDER_OPEN
    );
    assert_eq!(w.orders(), [None, None, Some(MIN_ORDER)]);
    w.vaults[2].cancel(&w.owner);
    // A paused vault.
    w.vaults[1].pause(&true);
    assert_eq!(
        vault_error(w.basket.try_buy(&w.owner, &1_000_000_000)),
        PAUSED
    );
    assert_eq!(w.orders(), [None, None, None]);
    w.vaults[1].pause(&false);
    // $4: the smallest part, a fifth, is under the vault's dollar.
    assert_eq!(
        vault_error(w.basket.try_buy(&w.owner, &40_000_000)),
        TOO_SMALL
    );
    assert_eq!(w.orders(), [None, None, None]);
    // $5 is the least this mix takes.
    w.basket.buy(&w.owner, &50_000_000);
    assert_eq!(
        w.orders(),
        [Some(25_000_000), Some(15_000_000), Some(MIN_ORDER)]
    );
}

#[test]
fn a_buy_needs_a_mix_and_an_amount() {
    let w = world(2);
    assert_eq!(
        w.basket.try_buy(&w.owner, &1_000_000_000),
        err(Error::NoMix)
    );
    w.set(&[5000, 5000]);
    assert_eq!(w.basket.try_buy(&w.owner, &0), err(Error::InvalidAmount));
    assert_eq!(w.basket.try_buy(&w.owner, &-1), err(Error::InvalidAmount));
    assert_eq!(w.basket.try_buy(&w.owner, &i128::MAX), err(Error::Overflow));
    // The smallest unit there is: no vault takes an order of it.
    assert_eq!(vault_error(w.basket.try_buy(&w.owner, &1)), TOO_SMALL);
}

#[test]
fn a_sale_is_an_order_on_each_vault_for_the_amount_named() {
    let w = world(3);
    w.set(&[5000, 3000, 2000]);
    w.vaults[0].give(&w.owner, &40_000_000);
    w.vaults[1].give(&w.owner, &10_000_001);
    // Nothing of the third, and nothing asked of it.
    let shares = w
        .basket
        .sell(&w.owner, &w.amounts(&[10_000_000, 2_500_000, 0]));
    assert_eq!(shares, vec![&w.env, 10_000_000, 2_500_000, 0]);
    assert_eq!(w.orders(), [Some(10_000_000), Some(2_500_000), None]);
    assert!(!w.vaults[0].order(&w.owner).unwrap().buy);
    assert_eq!(w.vaults[0].balance(&w.owner), 30_000_000);
}

#[test]
fn selling_everything_takes_every_token() {
    let w = world(2);
    w.set(&[5000, 5000]);
    w.vaults[0].give(&w.owner, &12_345_678);
    w.vaults[1].give(&w.owner, &1);
    assert_eq!(
        w.basket.sell(&w.owner, &w.amounts(&[12_345_678, 1])),
        vec![&w.env, 12_345_678, 1]
    );
    assert_eq!(w.vaults[0].balance(&w.owner), 0);
    assert_eq!(w.vaults[1].balance(&w.owner), 0);
}

#[test]
fn what_is_sold_is_what_was_signed_whatever_reached_the_account_since() {
    let w = world(2);
    w.set(&[5000, 5000]);
    w.vaults[0].give(&w.owner, &40_000_000);
    w.vaults[1].give(&w.owner, &30_000_000);
    // What the owner signs: the sale with its amounts, and each vault's order for its amount.
    let all = w.amounts(&[40_000_000, 30_000_000]);
    let legs = [
        MockAuthInvoke {
            contract: &w.vaults[0].address,
            fn_name: "place_sell",
            args: (&w.owner, 40_000_000i128).into_val(&w.env),
            sub_invokes: &[],
        },
        MockAuthInvoke {
            contract: &w.vaults[1].address,
            fn_name: "place_sell",
            args: (&w.owner, 30_000_000i128).into_val(&w.env),
            sub_invokes: &[],
        },
    ];
    // Before it is applied, somebody sends the owner one unit of the first token.
    w.vaults[0].give(&w.owner, &40_000_001);
    let sold = w
        .basket
        .mock_auths(&[MockAuth {
            address: &w.owner,
            invoke: &MockAuthInvoke {
                contract: &w.basket.address,
                fn_name: "sell",
                args: (&w.owner, all.clone()).into_val(&w.env),
                sub_invokes: &legs,
            },
        }])
        .try_sell(&w.owner, &all);
    // Both orders are placed, for the amounts signed; the unit that arrived stays in the account.
    assert_eq!(sold, Ok(Ok(all)));
    assert_eq!(w.orders(), [Some(40_000_000), Some(30_000_000)]);
    assert_eq!(w.vaults[0].balance(&w.owner), 1);
}

#[test]
fn a_sale_leaves_out_a_vault_that_refuses_and_fails_only_if_nothing_sold() {
    let w = world(3);
    w.set(&[5000, 3000, 2000]);
    for v in &w.vaults {
        v.give(&w.owner, &20_000_000);
    }
    // An order is open on the first; the second is paused.
    w.vaults[0].place_buy(&w.owner, &MIN_ORDER);
    w.vaults[1].pause(&true);
    let half = w.amounts(&[10_000_000, 10_000_000, 10_000_000]);
    assert_eq!(
        w.basket.sell(&w.owner, &half),
        vec![&w.env, 0, 0, 10_000_000]
    );
    assert_eq!(w.vaults[0].balance(&w.owner), 20_000_000);
    assert_eq!(w.vaults[1].balance(&w.owner), 20_000_000);
    assert_eq!(w.vaults[2].balance(&w.owner), 10_000_000);
    // Now every vault has a reason.
    assert_eq!(
        w.basket.try_sell(&w.owner, &half),
        err(Error::NothingToSell)
    );
    // Nothing asked of any stock.
    assert_eq!(
        w.basket.try_sell(&w.owner, &w.amounts(&[0, 0, 0])),
        err(Error::NothingToSell)
    );
    // Not one amount for each stock of the mix, or one below zero.
    assert_eq!(
        w.basket.try_sell(&w.owner, &w.amounts(&[1, 1])),
        err(Error::InvalidAmount)
    );
    assert_eq!(
        w.basket.try_sell(&w.owner, &w.amounts(&[1, 1, 1, 1])),
        err(Error::InvalidAmount)
    );
    assert_eq!(
        w.basket.try_sell(&w.owner, &w.amounts(&[1, -1, 1])),
        err(Error::InvalidAmount)
    );
    // More than the account holds: that vault refuses, as it would the owner directly.
    let w2 = world(2);
    w2.set(&[5000, 5000]);
    w2.vaults[0].give(&w2.owner, &5);
    assert_eq!(
        w2.basket.sell(&w2.owner, &w2.amounts(&[5, 1])),
        vec![&w2.env, 5, 0]
    );
    assert_eq!(
        w2.basket
            .try_sell(&Address::generate(&w2.env), &w2.amounts(&[1, 1])),
        err(Error::NoMix)
    );
}

#[test]
fn cancel_takes_back_the_open_orders_a_vault_lets_go_of() {
    let w = world(3);
    w.set(&[5000, 3000, 2000]);
    assert_eq!(w.basket.cancel(&w.owner), 0);
    w.basket.buy(&w.owner, &1_000_000_000);
    // The second vault's order is about to fill: it stays.
    w.vaults[1].lock(&true);
    assert_eq!(w.basket.cancel(&w.owner), 2);
    assert_eq!(w.orders(), [None, Some(300_000_000), None]);
    w.vaults[1].lock(&false);
    assert_eq!(w.basket.cancel(&w.owner), 1);
    assert_eq!(w.orders(), [None, None, None]);
    // An order on a stock the mix has dropped since, and after the mix is forgotten altogether.
    w.basket.buy(&w.owner, &1_000_000_000);
    w.set(&[5000, 5000]);
    assert_eq!(w.basket.cancel(&w.owner), 3);
    w.basket.buy(&w.owner, &1_000_000_000);
    w.basket.clear(&w.owner);
    assert_eq!(w.basket.cancel(&w.owner), 2);
    assert_eq!(w.orders(), [None, None, None]);
    // An account with nothing open anywhere.
    assert_eq!(w.basket.cancel(&Address::generate(&w.env)), 0);
}
