extern crate std;
use super::*;
use orbit7_clock::MarketClock;
use orbit7_guard::{DollarRule, GuardConfig, PriceGuard, PriceGuardClient, RelayPins};
use soroban_sdk::{
    symbol_short,
    testutils::{Address as _, Events as _, Ledger},
    vec, Event as _,
};

const TS: u64 = 1_797_346_800; // Tue, Dec 15, 2026 during NYSE hours.

fn cfg(env: &Env) -> Config {
    Config {
        signers: vec![
            env,
            Address::generate(env),
            Address::generate(env),
            Address::generate(env),
        ],
        symbols: vec![env, symbol_short!("AAPL"), symbol_short!("MSFT")],
        source: String::from_str(env, "test source"),
    }
}

fn setup() -> (Env, QuorumClient<'static>, Vec<Address>) {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(TS - 1);
    let config = cfg(&env);
    let id = env.register(Quorum, (config.clone(),));
    env.ledger().set_timestamp(TS);
    let c = QuorumClient::new(&env, &id);
    (env, c, config.signers)
}

fn batch(env: &Env, price: i128, round: u128) -> Vec<Post> {
    let source_time = TS - 10 + round as u64;
    vec![
        env,
        Post {
            asset: symbol_short!("AAPL"),
            price,
            round,
            source_time,
        },
        Post {
            asset: symbol_short!("MSFT"),
            price: 300,
            round,
            source_time,
        },
    ]
}

#[test]
fn two_identical_votes_with_outlier_and_new_heartbeat() {
    let (env, q, a) = setup();
    let apple = symbol_short!("AAPL");
    let ms = symbol_short!("MSFT");
    let p = batch(&env, 100, 1);
    assert_eq!(q.config().signers, a);
    assert_eq!(q.source(), String::from_str(&env, "test source"));
    assert_eq!(q.assets().len(), 2);
    assert!(!q.post(&a.get(0).unwrap(), &(TS - 1), &p));
    assert_eq!(env.auths()[0].0, a.get(0).unwrap());
    assert!(!q.post(&a.get(1).unwrap(), &TS, &batch(&env, 99, 1)));
    assert!(q.quote(&apple).is_none());
    assert!(q.try_quotes(&vec![&env, apple.clone()]).is_err());
    assert!(q.post(&a.get(2).unwrap(), &TS, &p));
    assert_eq!(q.quote(&apple).unwrap().checked_at, TS - 1);
    assert_eq!(q.quote(&apple).unwrap().price, 100);
    assert_eq!(q.health().participants, 5);
    assert_eq!(
        q.quotes(&vec![&env, ms, apple.clone()])
            .get(0)
            .unwrap()
            .price,
        300
    );
    assert!(q.try_quotes(&vec![&env, symbol_short!("XYZ")]).is_err());
    assert!(q.quote(&symbol_short!("XYZ")).is_none());

    env.ledger().set_timestamp(TS + 100);
    // No mixing with an expired matching vote, no refresh from one operator alone.
    assert!(!q.post(&a.get(0).unwrap(), &(TS + 90), &p));
    assert_eq!(q.quote(&apple).unwrap().checked_at, TS - 1);
    assert!(q.post(&a.get(1).unwrap(), &(TS + 100), &p));
    assert_eq!(q.quote(&apple).unwrap().checked_at, TS + 90);
    let h = q.health();
    assert_eq!(h.active_minutes, vec![&env, 2u64, 2, 1]);
    assert_eq!(h.confirmed_minutes, 2);
    assert_eq!(h.as_of, TS + 100);
}

#[test]
fn rejects_forged_auth_and_unregistered_or_replayed_submissions() {
    let env = Env::default();
    env.ledger().set_timestamp(TS - 1);
    let config = cfg(&env);
    let id = env.register(Quorum, (config.clone(),));
    env.ledger().set_timestamp(TS);
    let q = QuorumClient::new(&env, &id);
    let a = config.signers.get(0).unwrap();
    let p = batch(&env, 100, 1);
    assert!(q.try_post(&a, &TS, &p).is_err());
    env.mock_all_auths();
    assert_eq!(
        q.try_post(&Address::generate(&env), &TS, &p),
        Err(Ok(Error::UnknownSigner.into()))
    );
    for t in [0, TS + 1, TS - WINDOW - 1] {
        assert_eq!(q.try_post(&a, &t, &p), Err(Ok(Error::Expired.into())));
    }
    assert!(!q.post(&a, &(TS - 1), &p));
    assert_eq!(q.try_post(&a, &(TS - 1), &p), Err(Ok(Error::Replay.into())));
    assert!(!q.post(&a, &TS, &p));
    assert_eq!(q.health().confirmed_at, 0);
}

#[test]
fn requires_ordered_complete_monotone_batches_and_bounded_prices() {
    let (env, q, a) = setup();
    let bad = |p| {
        assert_eq!(
            q.try_post(&a.get(0).unwrap(), &TS, &p),
            Err(Ok(Error::BadSnapshot.into()))
        )
    };
    bad(vec![&env]);
    bad(batch(&env, 0, 1));
    bad(batch(&env, i128::MAX, 1));
    bad(batch(&env, 100, 0));
    bad(batch(&env, 100, 11));
    let mut p = batch(&env, 100, 2);
    p.set(0, p.get(1).unwrap());
    bad(p);

    for k in [0, 1] {
        q.post(&a.get(k).unwrap(), &(TS - 1), &batch(&env, 100, 2));
    }
    let signer = a.get(0).unwrap();
    for p in [batch(&env, 101, 2), batch(&env, 100, 1)] {
        assert_eq!(
            q.try_post(&signer, &TS, &p),
            Err(Ok(Error::InvalidRound.into()))
        );
    }
    // A move over 30% is recorded but two votes do not confirm it.
    assert!(!q.post(&signer, &TS, &batch(&env, 131, 3)));
    assert!(!q.post(&a.get(1).unwrap(), &TS, &batch(&env, 131, 3)));
    assert_eq!(q.quote(&symbol_short!("AAPL")).unwrap().price, 100);
    // The third signer agrees: a real gap, such as a split or an earnings move, goes through
    // instead of stopping the feed for good.
    assert!(q.post(&a.get(2).unwrap(), &TS, &batch(&env, 131, 3)));
    assert_eq!(q.quote(&symbol_short!("AAPL")).unwrap().price, 131);
    assert_eq!(q.health().participants, 0b111);
    // Within 30%, two votes are enough again.
    env.ledger().set_timestamp(TS + 1);
    assert!(!q.post(&signer, &(TS + 1), &batch(&env, 130, 4)));
    assert!(q.post(&a.get(1).unwrap(), &(TS + 1), &batch(&env, 130, 4)));
    assert_eq!(q.quote(&symbol_short!("AAPL")).unwrap().price, 130);
}

#[test]
fn real_guard_stops_on_outage_and_only_recovers_after_both_sources_reconfirm() {
    let (env, q, signers) = setup();
    env.cost_estimate().budget().reset_unlimited();
    let check = env.register(Quorum, (q.config(),));
    let c = QuorumClient::new(&env, &check);
    let clock = env.register(MarketClock, ());
    let guard_id = env.register(
        PriceGuard,
        (GuardConfig {
            clock,
            primary: q.address.clone(),
            backup: env.register(Quorum, (q.config(),)),
            check,
            max_gap_bps: 300,
            max_age: 300,
            primary_max_age: 93600,
            backup_max_age: 3600,
            check_max_age: 3600,
            pins: RelayPins::Unpinned,
            dollar: DollarRule::Unchecked,
        },),
    );
    let guard = PriceGuardClient::new(&env, &guard_id);
    let syms = q.config().symbols;
    let vote = |relay: &QuorumClient, key, price, round| {
        relay.post(
            &signers.get(key).unwrap(),
            &env.ledger().timestamp(),
            &batch(&env, price, round),
        );
    };
    assert_eq!(guard.assets().len(), 2);
    for key in [0, 2] {
        vote(&q, key, 101, 1);
        vote(&c, key, 100, 1);
    }
    assert_eq!(guard.checked_prices(&syms), vec![&env, 101i128, 300]);
    env.ledger().set_timestamp(TS + 301);
    vote(&q, 0, 102, 2);
    vote(&q, 1, 102, 2);
    vote(&c, 0, 100, 1);
    assert_eq!(guard.verdict(&syms).reason, 5);
    vote(&c, 2, 100, 1);
    assert_eq!(guard.verdict(&syms).reason, 0);
    env.ledger().set_timestamp(TS + 320);
    for key in [0, 1] {
        vote(&c, key, 110, 2);
    }
    assert_eq!(guard.verdict(&syms).reason, 9);
}

#[test]
#[should_panic]
fn rejects_duplicate_operators() {
    let e = Env::default();
    let mut c = cfg(&e);
    c.signers.set(2, c.signers.get(0).unwrap());
    e.register(Quorum, (c,));
}

#[test]
#[should_panic]
fn rejects_duplicate_symbols() {
    let e = Env::default();
    let mut c = cfg(&e);
    c.symbols.set(1, c.symbols.get(0).unwrap());
    e.register(Quorum, (c,));
}

#[test]
#[should_panic]
fn requires_three_signers() {
    let e = Env::default();
    let mut c = cfg(&e);
    c.signers.pop_back();
    e.register(Quorum, (c,));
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
    assert_eq!(add_u64(&e, 7, 3), 10);
    assert_eq!(sub(&e, -7, 3), -10);
    assert_eq!(mul(&e, -7, 3), -21);
    assert_eq!((bit(0), bit(2)), (1, 4));
    let overflow = Error::Overflow as u32;
    aborts(overflow, || {
        add_u64(&e, u64::MAX, 1);
    });
    aborts(overflow, || {
        sub(&e, i128::MIN, 1);
    });
    aborts(overflow, || {
        mul(&e, i128::MAX, 2);
    });
}

#[test]
fn a_vote_that_does_not_confirm_emits_voted_and_a_confirmation_only_confirmed() {
    let (env, q, a) = setup();
    let p = batch(&env, 100, 1);
    let first = a.get(0).unwrap();
    assert!(!q.post(&first, &(TS - 1), &p));
    let voted = Voted {
        signer: first,
        observed_at: TS - 1,
    };
    assert_eq!(
        env.events().all().filter_by_contract(&q.address),
        [voted.to_xdr(&env, &q.address)]
    );
    assert!(q.post(&a.get(1).unwrap(), &TS, &p));
    let emitted = env.events().all().filter_by_contract(&q.address);
    let confirmed = Confirmed {
        checked_at: TS - 1,
        participants: 0b011,
        quotes: q.quotes(&q.config().symbols),
    };
    assert_eq!(emitted, [confirmed.to_xdr(&env, &q.address)]);
}
