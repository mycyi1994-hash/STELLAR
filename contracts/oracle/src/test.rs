extern crate std;
use super::*;
use soroban_sdk::{
    symbol_short,
    testutils::{Address as _, Events as _, Ledger},
    vec, Env, Event as _,
};

fn setup() -> (Env, PriceRelayClient<'static>, Address) {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(1_000_000);
    let admin = Address::generate(&env);
    let relayer = Address::generate(&env);
    let assets = vec![&env, symbol_short!("NVDA"), symbol_short!("AAPL")];
    let source = String::from_str(&env, "test feeds");
    let id = env.register(
        PriceRelay,
        (admin, relayer.clone(), source, assets, 2_000u32),
    );
    let c = PriceRelayClient::new(&env, &id);
    assert_eq!(c.source(), String::from_str(&env, "test feeds"));
    (env, c, relayer)
}

fn post(env: &Env, a: Symbol, price: i128, t: u64, round: u128) -> Vec<Post> {
    vec![
        env,
        Post {
            asset: a,
            price,
            source_time: t,
            round,
        },
    ]
}

#[test]
fn posts_and_reads_sep40() {
    let (env, c, relayer) = setup();
    c.post(&post(&env, symbol_short!("NVDA"), 150_00000000, 999_000, 1));
    assert_eq!(env.auths()[0].0, relayer);
    let p = c.lastprice(&Asset::Other(symbol_short!("NVDA"))).unwrap();
    assert_eq!(
        p,
        PriceData {
            price: 150_00000000,
            timestamp: 999_000
        }
    );
    assert_eq!(
        c.quote(&symbol_short!("NVDA")).unwrap().checked_at,
        1_000_000
    );
    assert!(c.lastprice(&Asset::Other(symbol_short!("AAPL"))).is_none());
    assert!(c
        .lastprice(&Asset::Stellar(Address::generate(&env)))
        .is_none());
    assert_eq!(c.decimals(), 8);
    assert_eq!(c.resolution(), 300);
    assert_eq!(c.base(), Asset::Other(Symbol::new(&env, "USD")));
    assert_eq!(c.assets().len(), 2);
    assert_eq!(
        c.try_quotes(&vec![&env, symbol_short!("NVDA"), symbol_short!("AAPL")]),
        Err(Ok(Error::UnknownAsset.into()))
    );
}

#[test]
#[should_panic(expected = "Error(Contract, #8)")]
fn refuses_a_zero_move_limit() {
    let env = Env::default();
    let admin = Address::generate(&env);
    let assets = vec![&env, symbol_short!("NVDA")];
    let source = String::from_str(&env, "test feeds");
    env.register(PriceRelay, (admin.clone(), admin, source, assets, 0u32));
}

#[test]
fn same_round_is_a_heartbeat() {
    let (env, c, _) = setup();
    c.post(&post(&env, symbol_short!("NVDA"), 150_00000000, 999_000, 1));
    env.ledger().set_timestamp(1_000_300);
    c.post(&post(&env, symbol_short!("NVDA"), 150_00000000, 999_000, 1));
    let q = c.quote(&symbol_short!("NVDA")).unwrap();
    assert_eq!(
        (q.round, q.source_time, q.checked_at),
        (1, 999_000, 1_000_300)
    );
    // A different price under the same round and time is not a heartbeat.
    assert!(c
        .try_post(&post(&env, symbol_short!("NVDA"), 151_00000000, 999_000, 1))
        .is_err());
}

#[test]
fn rejects_bad_posts() {
    let (env, c, _) = setup();
    c.post(&post(&env, symbol_short!("NVDA"), 100_00000000, 999_000, 1));
    let cases = [
        (
            post(&env, symbol_short!("MSFT"), 1, 999_100, 2),
            Error::UnknownAsset,
        ),
        (
            post(&env, symbol_short!("NVDA"), 0, 999_100, 2),
            Error::NonPositivePrice,
        ),
        (
            post(&env, symbol_short!("NVDA"), 101_00000000, 999_000, 2),
            Error::SourceTimeNotIncreasing,
        ),
        (
            post(&env, symbol_short!("NVDA"), 101_00000000, 1_000_001, 2),
            Error::SourceTimeInFuture,
        ),
        (
            post(&env, symbol_short!("NVDA"), 121_00000000, 999_100, 2),
            Error::MoveTooLarge,
        ),
        (
            post(&env, symbol_short!("NVDA"), 79_00000000, 999_100, 2),
            Error::MoveTooLarge,
        ),
    ];
    for (p, e) in cases {
        assert_eq!(c.try_post(&p), Err(Ok(e.into())));
    }
    // Exactly 20% is allowed.
    c.post(&post(&env, symbol_short!("NVDA"), 120_00000000, 999_100, 2));
    // A real 50% move is refused until the admin widens the limit.
    let jump = post(&env, symbol_short!("NVDA"), 180_00000000, 999_200, 3);
    assert_eq!(c.try_post(&jump), Err(Ok(Error::MoveTooLarge.into())));
    c.set_max_move_bps(&6_000);
    c.post(&jump);
    assert_eq!(c.max_move_bps(), 6_000);
    assert_eq!(
        c.try_set_max_move_bps(&0),
        Err(Ok(Error::InvalidConfig.into()))
    );
}

#[test]
fn only_relayer_posts_and_admin_rotates() {
    let env = Env::default();
    let admin = Address::generate(&env);
    let relayer = Address::generate(&env);
    let id = env.register(
        PriceRelay,
        (
            admin.clone(),
            relayer,
            String::from_str(&env, "test feeds"),
            vec![&env, symbol_short!("NVDA")],
            2_000u32,
        ),
    );
    let c = PriceRelayClient::new(&env, &id);
    assert!(c
        .try_post(&post(&env, symbol_short!("NVDA"), 1, 0, 1))
        .is_err());
    env.mock_all_auths();
    let next = Address::generate(&env);
    c.set_relayer(&next);
    assert_eq!(env.auths()[0].0, admin);
    assert_eq!(c.relayer(), next);
    assert_eq!(c.admin(), admin);
}

/// Runs `f`, which must abort with contract error `code`.
fn aborts(code: u32, f: impl FnOnce()) {
    let p = std::panic::catch_unwind(std::panic::AssertUnwindSafe(f)).unwrap_err();
    let msg = p.downcast_ref::<std::string::String>().unwrap();
    let want = std::format!("HostError: Error(Contract, #{code})");
    assert!(msg.starts_with(&want), "{msg}");
}

#[test]
fn checked_arithmetic_is_exact_and_fails_with_overflow() {
    let e = Env::default();
    assert_eq!(sub(&e, -7, 3), -10);
    assert_eq!(mul(&e, -7, 3), -21);
    let overflow = Error::Overflow as u32;
    aborts(overflow, || {
        sub(&e, i128::MIN, 1);
    });
    aborts(overflow, || {
        mul(&e, i128::MAX, 2);
    });
}

#[test]
fn a_move_too_large_to_compute_fails_with_overflow() {
    let (env, c, _) = setup();
    c.post(&post(&env, symbol_short!("NVDA"), 1, 999_000, 1));
    let absurd = post(&env, symbol_short!("NVDA"), i128::MAX, 999_100, 2);
    assert_eq!(c.try_post(&absurd), Err(Ok(Error::Overflow.into())));
    assert_eq!(c.quote(&symbol_short!("NVDA")).unwrap().price, 1);
}

#[test]
fn every_change_emits_an_event_and_a_heartbeat_none() {
    let (env, c, _) = setup();
    let nvda = symbol_short!("NVDA");
    c.post(&post(&env, nvda.clone(), 150_00000000, 999_000, 1));
    let posted = PricePosted {
        asset: nvda.clone(),
        price: 150_00000000,
        source_time: 999_000,
        round: 1,
    };
    assert_eq!(
        env.events().all().filter_by_contract(&c.address),
        [posted.to_xdr(&env, &c.address)]
    );
    c.post(&post(&env, nvda, 150_00000000, 999_000, 1));
    assert_eq!(env.events().all().filter_by_contract(&c.address), []);
    c.set_max_move_bps(&3_000);
    let max_move = MaxMoveSet {
        max_move_bps: 3_000,
    };
    assert_eq!(
        env.events().all().filter_by_contract(&c.address),
        [max_move.to_xdr(&env, &c.address)]
    );
    let next = Address::generate(&env);
    c.set_relayer(&next);
    let relayer = RelayerSet { relayer: next };
    assert_eq!(
        env.events().all().filter_by_contract(&c.address),
        [relayer.to_xdr(&env, &c.address)]
    );
}
