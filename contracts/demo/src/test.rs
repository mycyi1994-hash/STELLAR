extern crate std;
use super::*;
use orbit7_index::{Config, IndexVault, IndexVaultClient};
use soroban_sdk::{
    symbol_short,
    testutils::{Address as _, Ledger},
    token, vec,
};

const T0: u64 = 1_798_400_000;
const P: i128 = 100_000_000;
const D: i128 = 10_000_000;

fn setup() -> (Env, DemoPricesClient<'static>) {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(T0);
    let assets = vec![&env, symbol_short!("PLTR"), symbol_short!("AMD")];
    let by = Address::generate(&env);
    let id = env.register(
        DemoPrices,
        (
            vec![&env, by.clone()],
            assets,
            String::from_str(&env, "a market"),
            600u64,
        ),
    );
    let c = DemoPricesClient::new(&env, &id);
    (env, c)
}

#[test]
fn a_price_is_good_until_nobody_confirms_it() {
    let (env, c) = setup();
    let both = c.assets();
    assert_eq!(c.verdict(&both).reason, STALE); // nothing posted yet
    assert_eq!(
        c.post(
            &c.posters().get(0).unwrap(),
            &vec![&env, 200 * P, 470 * P],
            &vec![&env, T0 - 40, T0 - 5]
        ),
        2
    );
    let (v, picks) = c.verdict_and_sources(&both);
    assert_eq!((v.reason, v.prices), (0, vec![&env, 200 * P, 470 * P]));
    assert_eq!((v.oldest_source, v.primary_confirmed), (T0 - 40, T0));
    assert_eq!(v.market.state, 0);
    // No second source, and it says so.
    assert_eq!(v.checks, vec![&env, 0, 0]);
    assert_eq!(picks.get(0).unwrap().check, 3);
    env.ledger().set_timestamp(T0 + 600);
    assert_eq!(c.verdict(&both).reason, 0);
    env.ledger().set_timestamp(T0 + 601);
    assert_eq!(c.verdict(&both).reason, STALE);
}

#[test]
fn nothing_said_about_a_stock_keeps_its_price_and_lets_it_age() {
    let (env, c) = setup();
    c.post(
        &c.posters().get(0).unwrap(),
        &vec![&env, 200 * P, 470 * P],
        &vec![&env, T0, T0],
    );
    env.ledger().set_timestamp(T0 + 400);
    // No price for the first; an older trade for the second.
    assert_eq!(
        c.post(
            &c.posters().get(0).unwrap(),
            &vec![&env, 0, P],
            &vec![&env, 0, T0 - 1]
        ),
        0
    );
    let q = c.quotes(&c.assets());
    assert_eq!(
        q.get(0).unwrap(),
        Quote {
            price: 200 * P,
            source_time: T0,
            checked_at: T0
        }
    );
    assert_eq!(q.get(1).unwrap().price, 470 * P);
    // The same trade again is a confirmation.
    assert_eq!(
        c.post(
            &c.posters().get(0).unwrap(),
            &vec![&env, 200 * P, 0],
            &vec![&env, T0, 0]
        ),
        1
    );
    env.ledger().set_timestamp(T0 + 700);
    assert_eq!(c.verdict(&vec![&env, symbol_short!("PLTR")]).reason, 0);
    assert_eq!(c.verdict(&vec![&env, symbol_short!("AMD")]).reason, STALE);
}

#[test]
fn a_post_that_cannot_be_right_is_refused() {
    let (env, c) = setup();
    let ok = vec![&env, T0, T0];
    let fails = |p: Vec<i128>, t: Vec<u64>, e: Error| {
        assert_eq!(
            c.try_post(&c.posters().get(0).unwrap(), &p, &t),
            Err(Ok(e.into()))
        );
    };
    fails(vec![&env, 1], ok.clone(), Error::BadPrice);
    fails(vec![&env, 1, 1], vec![&env, T0], Error::BadPrice);
    fails(vec![&env, -1, 1], ok.clone(), Error::BadPrice);
    fails(vec![&env, MAX_PRICE + 1, 1], ok, Error::BadPrice);
    fails(
        vec![&env, 1, 1],
        vec![&env, T0 + 1, T0],
        Error::FromTheFuture,
    );
    assert_eq!(
        c.try_verdict(&vec![&env, symbol_short!("NOPE")]),
        Err(Ok(Error::UnknownAsset.into()))
    );
    assert!(c.try_verdict(&vec![&env]).is_err());
}

#[test]
fn someone_else_does_not_post() {
    let (env, c) = setup();
    assert_eq!(
        c.try_post(
            &Address::generate(&env),
            &vec![&env, P, P],
            &vec![&env, T0, T0]
        ),
        Err(Ok(Error::NotPoster.into()))
    );
}

#[test]
#[should_panic]
fn a_poster_signs() {
    let (env, c) = setup();
    env.set_auths(&[]);
    c.post(
        &c.posters().get(0).unwrap(),
        &vec![&env, P, P],
        &vec![&env, T0, T0],
    );
}

#[test]
#[should_panic]
fn a_stock_listed_twice_is_no_list() {
    let env = Env::default();
    let twice = vec![&env, symbol_short!("AMD"), symbol_short!("AMD")];
    env.register(
        DemoPrices,
        (
            vec![&env, Address::generate(&env)],
            twice,
            String::from_str(&env, "x"),
            600u64,
        ),
    );
}

/// The vault every other token of ours is, over these prices: bought, moved, sold.
#[test]
fn the_same_vault_trades_a_demo_token() {
    let (env, c) = setup();
    c.post(
        &c.posters().get(0).unwrap(),
        &vec![&env, 200 * P, 470 * P],
        &vec![&env, T0, T0],
    );
    let issuer = Address::generate(&env);
    let usd = env.register_stellar_asset_contract_v2(issuer).address();
    let mint = token::StellarAssetClient::new(&env, &usd);
    let (lp, user) = (Address::generate(&env), Address::generate(&env));
    mint.mint(&lp, &(1_000 * D));
    mint.mint(&user, &(100 * D));
    let vault = IndexVaultClient::new(
        &env,
        &env.register(
            IndexVault,
            (Config {
                admin: Address::generate(&env),
                usd: usd.clone(),
                guard: c.address.clone(),
                components: vec![&env, symbol_short!("PLTR")],
                launch_nav: 200 * P,
                fee_bps: 30,
                fill_delay: 20,
                max_trade: 1_000 * D,
                cap_bps: 8_000,
                rebalance_interval: 2_592_000,
                name: String::from_str(&env, "Orbit7 Demo Palantir"),
                symbol: String::from_str(&env, "sPLTR"),
            },),
        ),
    );
    vault.start();
    vault.lp_deposit(&lp, &(1_000 * D));
    vault.place_buy(&user, &(100 * D));
    // The price it was placed at does not fill it; one confirmed after the delay does.
    assert_eq!(vault.settle(&10), 0);
    env.ledger().set_timestamp(T0 + 30);
    c.post(
        &c.posters().get(0).unwrap(),
        &vec![&env, 220 * P, 0],
        &vec![&env, T0 + 29, 0],
    );
    assert_eq!(vault.settle(&10), 1);
    // $99.70 at $220: 0.4531 of a share.
    assert_eq!(vault.balance(&user), 4_531_818);
    // Nobody confirms a price for a while: nothing trades.
    env.ledger().set_timestamp(T0 + 631);
    assert_eq!(vault.nav_info().blocked_by, STALE);
    assert!(!vault.nav_info().live);
}
