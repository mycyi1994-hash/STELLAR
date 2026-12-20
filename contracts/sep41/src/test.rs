//! The shared SEP-41 rules, through a minimal token built with `impl_sep41!`.
extern crate std;

use crate::TokenError;
use soroban_sdk::{
    contract, contractimpl,
    testutils::{Address as _, Ledger as _},
    Address, Env, String,
};

#[contract]
pub struct Tok;

#[contractimpl]
impl Tok {
    pub fn __constructor(env: Env) {
        crate::init_metadata(
            &env,
            String::from_str(&env, "Test token"),
            String::from_str(&env, "TT"),
            7,
        );
    }
    pub fn mint(env: Env, to: Address, amount: i128) {
        crate::mint(&env, &to, amount);
    }
    pub fn supply(env: Env) -> i128 {
        crate::total_supply(&env)
    }
}

crate::impl_sep41!(Tok);

fn setup() -> (Env, TokClient<'static>, Address, Address) {
    let env = Env::default();
    env.mock_all_auths();
    let id = env.register(Tok, ());
    let t = TokClient::new(&env, &id);
    let (a, b) = (Address::generate(&env), Address::generate(&env));
    t.mint(&a, &1_000);
    (env, t, a, b)
}

fn err(e: TokenError) -> Result<(), Result<soroban_sdk::Error, soroban_sdk::InvokeError>> {
    Err(Ok(e.into()))
}

#[test]
fn metadata_and_mint() {
    let (env, t, a, b) = setup();
    assert_eq!(t.name(), String::from_str(&env, "Test token"));
    assert_eq!(t.symbol(), String::from_str(&env, "TT"));
    assert_eq!(t.decimals(), 7);
    assert_eq!(
        (t.balance(&a), t.balance(&b), t.supply()),
        (1_000, 0, 1_000)
    );
}

#[test]
fn transfer_moves_balance_and_needs_the_sender() {
    let (env, t, a, b) = setup();
    t.transfer(&a, &b, &300);
    assert_eq!(env.auths()[0].0, a);
    assert_eq!(
        (t.balance(&a), t.balance(&b), t.supply()),
        (700, 300, 1_000)
    );
    assert_eq!(
        t.try_transfer(&a, &b, &701).map(|_| ()),
        err(TokenError::InsufficientBalance)
    );
    assert_eq!(
        t.try_transfer(&a, &b, &-1).map(|_| ()),
        err(TokenError::NegativeAmount)
    );
    assert_eq!((t.balance(&a), t.balance(&b)), (700, 300));
}

#[test]
fn transfer_without_the_senders_auth_fails() {
    let env = Env::default();
    let t = TokClient::new(&env, &env.register(Tok, ()));
    let (a, b) = (Address::generate(&env), Address::generate(&env));
    t.mint(&a, &10);
    assert!(t.try_transfer(&a, &b, &1).is_err());
    assert_eq!(t.balance(&a), 10);
}

#[test]
fn approve_then_transfer_from_spends_the_allowance() {
    let (env, t, a, b) = setup();
    let spender = Address::generate(&env);
    let until = env.ledger().sequence() + 100;
    t.approve(&a, &spender, &400, &until);
    assert_eq!(t.allowance(&a, &spender), 400);
    t.transfer_from(&spender, &a, &b, &150);
    assert_eq!(env.auths()[0].0, spender);
    assert_eq!(t.allowance(&a, &spender), 250);
    assert_eq!((t.balance(&a), t.balance(&b)), (850, 150));
    assert_eq!(
        t.try_transfer_from(&spender, &a, &b, &251).map(|_| ()),
        err(TokenError::InsufficientAllowance)
    );
    // Another spender has no allowance at all.
    assert_eq!(
        t.try_transfer_from(&b, &a, &b, &1).map(|_| ()),
        err(TokenError::InsufficientAllowance)
    );
    // A new approval replaces the old one; zero revokes it.
    t.approve(&a, &spender, &0, &0);
    assert_eq!(t.allowance(&a, &spender), 0);
}

#[test]
fn an_allowance_ends_after_its_ledger() {
    let (env, t, a, b) = setup();
    let spender = Address::generate(&env);
    let until = env.ledger().sequence() + 10;
    t.approve(&a, &spender, &100, &until);
    env.ledger().with_mut(|l| l.sequence_number = until);
    assert_eq!(
        t.allowance(&a, &spender),
        100,
        "still live on its last ledger"
    );
    env.ledger().with_mut(|l| l.sequence_number = until + 1);
    assert_eq!(t.allowance(&a, &spender), 0);
    assert_eq!(
        t.try_transfer_from(&spender, &a, &b, &1).map(|_| ()),
        err(TokenError::InsufficientAllowance)
    );
    // A non-zero approval that already ended is refused.
    let past = env.ledger().sequence() - 1;
    assert_eq!(
        t.try_approve(&a, &spender, &5, &past).map(|_| ()),
        err(TokenError::PastExpiration)
    );
}

#[test]
fn burn_and_burn_from_reduce_the_supply() {
    let (env, t, a, _) = setup();
    t.burn(&a, &100);
    assert_eq!((t.balance(&a), t.supply()), (900, 900));
    assert_eq!(
        t.try_burn(&a, &901).map(|_| ()),
        err(TokenError::InsufficientBalance)
    );
    let spender = Address::generate(&env);
    t.approve(&a, &spender, &50, &(env.ledger().sequence() + 10));
    t.burn_from(&spender, &a, &30);
    assert_eq!(
        (t.balance(&a), t.supply(), t.allowance(&a, &spender)),
        (870, 870, 20)
    );
    assert_eq!(
        t.try_burn_from(&spender, &a, &21).map(|_| ()),
        err(TokenError::InsufficientAllowance)
    );
}
