//! Moments from the replay behind the measured limits, through the contract.
//!
//! `tools/limits.mjs` replays the guard's rule over every open minute since August to measure how
//! often there is a price. Its rule is TypeScript. That number is worth something only if the
//! TypeScript and the contract give the same answer, so the replay keeps a sample of its moments, a
//! few of every kind (`tools/data/corpus.json`: what each source held, the calendar, the answer).
//! Here every one of them goes through the guard as deployed and must come out the same.
extern crate std;
use super::*;
use orbit7_test_feed::{Post, TestFeed, TestFeedClient};
use serde_json::Value;
use soroban_sdk::{contract, contractimpl, symbol_short, testutils::Ledger, vec, Env};

/// A clock that says what it was told.
#[contract]
struct Hours;

#[contractimpl]
impl Hours {
    pub fn set(env: Env, status: MarketStatus) {
        env.storage()
            .instance()
            .set(&symbol_short!("status"), &status);
    }

    pub fn status(env: Env) -> MarketStatus {
        env.storage()
            .instance()
            .get(&symbol_short!("status"))
            .unwrap()
    }
}

fn n(v: &Value) -> u64 {
    v.as_u64().unwrap_or_else(|| panic!("not a number: {v}"))
}

#[test]
fn the_replay_and_the_contract_give_the_same_answers() {
    let corpus: Value =
        serde_json::from_str(include_str!("../../../tools/data/corpus.json")).unwrap();
    let limits = &corpus["limits"];
    let env = Env::default();
    env.cost_estimate().budget().reset_unlimited();
    let sources = [0, 1, 2].map(|_| TestFeedClient::new(&env, &env.register(TestFeed, ())));
    let clock = HoursClient::new(&env, &env.register(Hours, ()));
    let cfg = GuardConfig {
        clock: clock.address.clone(),
        primary: sources[PRIMARY as usize].address.clone(),
        check: sources[CHECK as usize].address.clone(),
        witness: Some(sources[WITNESS as usize].address.clone()),
        witness_alone: true,
        max_gap_bps: n(&limits["gap"]) as u32,
        max_spread_bps: n(&limits["spread"]) as u32,
        // The replay leaves our posters' outages out: every signed price was confirmed that minute, and
        // Binance's when its stock last traded the floor within the hour.
        max_age: 300,
        signed_max_age: n(&limits["signed"]),
        witness_max_age: n(&limits["witness"]),
        max_still: n(&limits["still"]),
        dollar: DollarRule::Unchecked,
        watchers: Vec::new(&env),
    };
    let guard = PriceGuardClient::new(&env, &env.register(PriceGuard, (cfg,)));
    let stock = symbol_short!("STOCK");
    let cases = corpus["cases"].as_array().unwrap();
    let mut kinds = std::collections::BTreeMap::new();
    for c in cases {
        let t = n(&c["t"]);
        env.ledger().set_timestamp(t);
        clock.set(&MarketStatus {
            state: 0,
            stretch_open: n(&c["stretch_open"]),
            closes_at: t + 60,
            next_open: 0,
            regular_open: n(&c["regular_open"]),
            last_regular_open: n(&c["last_regular_open"]),
        });
        for (s, source) in sources.iter().enumerate() {
            let q = &c["quotes"][s];
            // A source that had no price yet holds an empty one.
            let (source_time, price, confirmed) = match q.is_null() {
                true => (0, 0, t),
                false => (n(&q[0]), n(&q[1]) as i128, n(&q[2])),
            };
            env.ledger().set_timestamp(confirmed);
            source.post(&vec![
                &env,
                Post {
                    asset: stock.clone(),
                    price,
                    source_time,
                    round: 1,
                },
            ]);
            source.set_moved(&n(&c["moved"][s]));
        }
        env.ledger().set_timestamp(t);
        let v = guard.verdict(&vec![&env, stock.clone()]);
        let price = match v.reason {
            0 => v.prices.get(0).unwrap(),
            _ => 0,
        };
        let want = (n(&c["reason"]) as u32, n(&c["price"]) as i128);
        assert_eq!((v.reason, price), want, "the replay says otherwise: {c}");
        *kinds.entry(want.0).or_insert(0u32) += 1;
    }
    // A sample worth the name: hundreds of moments, with prices and every refusal the replay counts.
    assert!(cases.len() >= 200, "{} cases", cases.len());
    for reason in [0, 5, 9, 24] {
        assert!(kinds.get(&reason).is_some_and(|k| *k >= 3), "{kinds:?}");
    }
}
