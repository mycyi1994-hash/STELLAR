extern crate std;

use super::*;
use soroban_sdk::{
    testutils::{Address as _, MockAuth, MockAuthInvoke},
    token::StellarAssetClient,
    IntoVal, Val,
};

const D: i128 = 10_000_000;

/// A guard that answers one price, or refuses.
#[contract]
struct FakeGuard;

#[contractimpl]
impl FakeGuard {
    pub fn set(env: Env, price: Option<i128>) {
        env.storage()
            .instance()
            .set(&symbol_short!("price"), &price);
    }
    pub fn checked_prices(env: Env, assets: Vec<Symbol>) -> Vec<i128> {
        assert_eq!(assets, vec![&env, symbol_short!("TSLA")]);
        let price: Option<i128> = env
            .storage()
            .instance()
            .get(&symbol_short!("price"))
            .unwrap();
        match price {
            Some(p) => vec![&env, p],
            None => panic_with_error!(&env, soroban_sdk::Error::from_contract_error(9)),
        }
    }
}

struct T {
    env: Env,
    lender: LenderClient<'static>,
    guard: FakeGuardClient<'static>,
    stock: TokenClient<'static>,
    dollar: TokenClient<'static>,
    user: Address,
    other: Address,
    issuer: Address,
}

fn setup() -> T {
    let env = Env::default();
    env.mock_all_auths();
    let token = |env: &Env| env.register_stellar_asset_contract_v2(Address::generate(env));
    let (stock, dollar) = (token(&env), token(&env).address());
    let (stock, issuer) = (stock.address(), stock.issuer().address());
    let guard = env.register(FakeGuard, ());
    let terms = Terms {
        guard: guard.clone(),
        ticker: symbol_short!("TSLA"),
        stock: stock.clone(),
        dollar: dollar.clone(),
        borrow: 50,
        liquidate: 75,
        bonus: 5,
    };
    let lender = env.register(Lender, (terms,));
    let (user, other) = (Address::generate(&env), Address::generate(&env));
    StellarAssetClient::new(&env, &stock).mint(&user, &(10 * D));
    StellarAssetClient::new(&env, &dollar).mint(&lender, &(10_000 * D));
    StellarAssetClient::new(&env, &dollar).mint(&other, &(10_000 * D));
    let guard = FakeGuardClient::new(&env, &guard);
    guard.set(&Some(400 * 100_000_000));
    T {
        lender: LenderClient::new(&env, &lender),
        guard,
        stock: TokenClient::new(&env, &stock),
        dollar: TokenClient::new(&env, &dollar),
        env,
        issuer,
        user,
        other,
    }
}

#[test]
fn borrows_to_the_limit_and_pays_back() {
    let t = setup();
    // 10 shares at $400: $2,000 and not a cent more.
    let over = t.lender.try_borrow(&t.user, &(10 * D), &(2_000 * D + 1));
    assert_eq!(over.unwrap_err(), Ok(Error::TooMuch.into()));
    t.lender.borrow(&t.user, &(10 * D), &(2_000 * D));
    let l = t.lender.loan(&t.user);
    assert_eq!((l.shares, l.owed), (10 * D, 2_000 * D));
    assert_eq!(
        (t.stock.balance(&t.user), t.dollar.balance(&t.user)),
        (0, 2_000 * D)
    );
    // Paying back asks for no price.
    t.guard.set(&None);
    t.lender.repay(&t.user);
    assert_eq!(
        (t.stock.balance(&t.user), t.dollar.balance(&t.user)),
        (10 * D, 0)
    );
    let again = t.lender.try_repay(&t.user);
    assert_eq!(again.unwrap_err(), Ok(Error::NoLoan.into()));
}

/// While there is no price a borrower can still make the loan safer, and nothing else.
#[test]
fn adding_collateral_needs_no_price() {
    let t = setup();
    t.lender.borrow(&t.user, &(4 * D), &(500 * D));
    t.guard.set(&None);
    t.lender.borrow(&t.user, &(6 * D), &0);
    assert_eq!(t.lender.loan(&t.user).shares, 10 * D);
    assert!(t.lender.try_borrow(&t.user, &0, &1).is_err());
}

/// Nor does it need an account that can still receive dollars.
#[test]
fn adding_collateral_needs_no_dollar_trustline() {
    let t = setup();
    // An issuer can always send its own token, and here has no trustline for the dollar.
    let user = t.issuer.clone();
    t.lender.borrow(&user, &(2 * D), &0);
    assert_eq!(t.lender.loan(&user).shares, 2 * D);
}

#[test]
fn negative_amounts_take_nothing_out() {
    let t = setup();
    t.lender.borrow(&t.user, &(10 * D), &(100 * D));
    for (shares, dollars) in [(-D, 0), (0, -D), (-D, -D)] {
        let r = t.lender.try_borrow(&t.user, &shares, &dollars);
        assert_eq!(r.unwrap_err(), Ok(Error::TooMuch.into()));
    }
}

/// A second loan adds to the first, and both count against the limit together.
#[test]
fn loans_add_up() {
    let t = setup();
    t.lender.borrow(&t.user, &(4 * D), &(500 * D));
    t.lender.borrow(&t.user, &(6 * D), &(1_000 * D));
    let l = t.lender.loan(&t.user);
    assert_eq!((l.shares, l.owed), (10 * D, 1_500 * D));
    let over = t.lender.try_borrow(&t.user, &0, &(500 * D + 1));
    assert_eq!(over.unwrap_err(), Ok(Error::TooMuch.into()));
    // $1,500 against ten shares at $200 is 75% exactly: not past the limit yet.
    t.guard.set(&Some(200 * 100_000_000));
    let r = t.lender.try_liquidate(&t.other, &t.user);
    assert_eq!(r.unwrap_err(), Ok(Error::Healthy.into()));
}

#[test]
fn liquidates_past_the_limit_and_never_without_a_price() {
    let t = setup();
    t.lender.borrow(&t.user, &(10 * D), &(2_000 * D));
    let liquidate = || t.lender.try_liquidate(&t.other, &t.user);
    assert_eq!(liquidate().unwrap_err(), Ok(Error::Healthy.into()));
    t.guard.set(&None);
    assert!(liquidate().is_err());
    t.guard.set(&Some(26_666_666_667)); // 75.0%, rounded to the borrower's side
    assert_eq!(liquidate().unwrap_err(), Ok(Error::Healthy.into()));
    t.guard.set(&Some(26_600_000_000));
    assert!(liquidate().is_ok());
    // $2,000 paid buys $2,100 of shares at $266: 7.8947368 of the ten. The rest is the borrower's.
    let took = 78_947_368;
    assert_eq!(
        (t.stock.balance(&t.other), t.dollar.balance(&t.other)),
        (took, 8_000 * D)
    );
    let left = Loan {
        shares: 10 * D - took,
        owed: 0,
    };
    assert_eq!(t.lender.loan(&t.user), left);
    // Nothing is owed, so nobody can liquidate what is left, and the borrower takes it home.
    assert_eq!(liquidate().unwrap_err(), Ok(Error::Healthy.into()));
    let before = t.stock.balance(&t.user);
    t.lender.repay(&t.user);
    assert_eq!(t.stock.balance(&t.user), before + left.shares);
    assert_eq!(t.lender.loan(&t.user), Loan::default());
}

/// A loan worth less than what is owed and the bonus: the payer gets every share, and no more.
#[test]
fn a_loan_under_water_gives_the_payer_all_of_it() {
    let t = setup();
    t.lender.borrow(&t.user, &(10 * D), &(2_000 * D));
    t.guard.set(&Some(205 * 100_000_000)); // ten shares are worth $2,050, under $2,100
    t.lender.liquidate(&t.other, &t.user);
    assert_eq!(t.stock.balance(&t.other), 10 * D);
    assert_eq!(t.lender.loan(&t.user), Loan::default());
}

#[test]
fn everyone_signs_for_themselves() {
    let t = setup();
    let (e, l) = (&t.env, &t.lender);
    let borrow: Vec<Val> = (t.user.clone(), 10 * D, 100 * D).into_val(e);
    e.set_auths(&[]);
    assert!(l.try_borrow(&t.user, &(10 * D), &(100 * D)).is_err());
    e.mock_auths(&[MockAuth {
        address: &t.other,
        invoke: &MockAuthInvoke {
            contract: &l.address,
            fn_name: "borrow",
            args: borrow,
            sub_invokes: &[],
        },
    }]);
    assert!(l.try_borrow(&t.user, &(10 * D), &(100 * D)).is_err());
    e.mock_all_auths();
    l.borrow(&t.user, &(10 * D), &(2_000 * D));
    t.guard.set(&Some(100_000_000));
    e.set_auths(&[]);
    assert!(l.try_repay(&t.user).is_err());
    assert!(l.try_liquidate(&t.other, &t.user).is_err());
}

#[test]
fn terms_nobody_could_close_a_loan_on_are_refused() {
    let env = Env::default();
    let any = Address::generate(&env);
    let terms = |borrow, liquidate, bonus| Terms {
        guard: any.clone(),
        ticker: symbol_short!("NVDA"),
        stock: any.clone(),
        dollar: any.clone(),
        borrow,
        liquidate,
        bonus,
    };
    let refused = |t: Terms| {
        let made = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            env.register(Lender, (t,));
        }));
        made.is_err()
    };
    // A negative bonus would take from the payer; one under -100 makes every liquidation fail.
    assert!(refused(terms(78, 80, -1)));
    assert!(refused(terms(78, 80, 101)));
    // A loan that could be liquidated the moment it is taken, or only when it is under water.
    assert!(refused(terms(81, 80, 5)));
    assert!(refused(terms(78, 101, 5)));
    assert!(refused(terms(0, 80, 5)));
    assert!(!refused(terms(78, 80, 0)));
    assert!(!refused(terms(78, 80, 100)));
}

#[test]
fn a_loan_that_is_written_is_kept_for_a_month() {
    use soroban_sdk::testutils::{storage::Persistent as _, Ledger as _};
    let t = setup();
    t.lender.borrow(&t.user, &(2 * D), &(100 * D));
    let left = |t: &T| {
        let user = t.user.clone();
        t.env.as_contract(&t.lender.address, || {
            t.env.storage().persistent().get_ttl(&user)
        })
    };
    assert_eq!(left(&t), MONTH);
    // Three weeks on, more collateral: a month again from then.
    t.env
        .ledger()
        .with_mut(|l| l.sequence_number += MONTH * 2 / 3);
    assert_eq!(left(&t), MONTH / 3);
    t.lender.borrow(&t.user, &D, &0);
    assert_eq!(left(&t), MONTH);
}
