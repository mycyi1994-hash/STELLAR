//! The past moments of `replays/moments.json`, with the reports Chainlink's nodes signed then,
//! through the contracts as they are deployed.
extern crate std;
use super::*;
use orbit7_clock::MarketClock;
use orbit7_guard::{DollarRule, GuardConfig, PriceGuard};
use orbit7_lender::{Lender, LenderClient, Terms};
use orbit7_signed::{Feed as SignedStock, Nodes, SignedFeed};
use orbit7_stage::Stage as StageContract;
use serde_json::Value;
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token::{StellarAssetClient, TokenClient},
    vec, String,
};
use std::vec::Vec as List;

const NOW: u64 = 1_797_692_400; // a Saturday: the replay does not depend on when it is run
const D: i128 = 10_000_000;

fn moments() -> Value {
    serde_json::from_str(include_str!("../../../replays/moments.json")).unwrap()
}

fn hex(s: &Value) -> List<u8> {
    let s = s.as_str().unwrap();
    (0..s.len() / 2)
        .map(|i| u8::from_str_radix(&s[2 * i..2 * i + 2], 16).unwrap())
        .collect()
}

fn fixed<const N: usize>(env: &Env, s: &Value) -> BytesN<N> {
    BytesN::from_array(env, &hex(s).try_into().unwrap())
}

fn list<const N: usize>(env: &Env, s: &Value) -> Vec<BytesN<N>> {
    Vec::from_iter(env, s.as_array().unwrap().iter().map(|x| fixed(env, x)))
}

fn number(v: &Value) -> i128 {
    v.as_str().unwrap().parse().unwrap()
}

struct T {
    env: Env,
    replay: ReplayClient<'static>,
    guard: Address,
    /// Where the replay puts the primary feed's prices.
    stage: Address,
    data: Value,
}

fn setup() -> T {
    let env = Env::default();
    env.mock_all_auths();
    env.cost_estimate().budget().reset_unlimited();
    env.ledger().set_timestamp(NOW);
    let data = moments();
    let signed = |source: &str| {
        let feeds = data["nodes"][source].as_object().unwrap().iter();
        let feeds = feeds.map(|(symbol, n)| SignedStock {
            asset: Symbol::new(&env, symbol),
            nodes: Nodes {
                chain: n["chain"].as_u64().unwrap(),
                aggregator: fixed(&env, &n["aggregator"]),
                count: n["count"].as_u64().unwrap(),
                digest: fixed(&env, &n["digest"]),
                signers: list(&env, &n["signers"]),
                need: n["need"].as_u64().unwrap() as u32,
            },
        });
        let args = (
            String::from_str(&env, source),
            Vec::from_iter(&env, feeds),
            vec![&env, Address::generate(&env)],
        );
        env.register(SignedFeed, args)
    };
    let stage = || env.register(StageContract, ());
    let (clock, primary, check, witness) = (stage(), stage(), stage(), stage());
    let guard = env.register(
        PriceGuard,
        (GuardConfig {
            clock: clock.clone(),
            primary: primary.clone(),
            check: check.clone(),
            witness: Some(witness.clone()),
            witness_alone: true,
            max_gap_bps: 100,
            max_spread_bps: 200,
            max_age: 300,
            signed_max_age: 93_600,
            witness_max_age: 3_600,
            max_still: 43_200,
            dollar: DollarRule::Unchecked,
            watchers: Vec::new(&env),
        },),
    );
    let cast = Cast {
        clock: env.register(MarketClock, ()),
        primary_feed: signed("index"),
        check_feed: signed("check"),
        clock_stage: clock,
        primary_stage: primary.clone(),
        check_stage: check,
        witness_stage: witness,
        guard: guard.clone(),
    };
    T {
        replay: ReplayClient::new(&env, &env.register(Replay, (cast,))),
        env,
        guard,
        stage: primary,
        data,
    }
}

impl T {
    fn report(&self, name: &Value) -> Report {
        let r = &self.data["reports"][name.as_str().unwrap()];
        Report {
            asset: Symbol::new(&self.env, r["asset"].as_str().unwrap()),
            context: fixed(&self.env, &r["context"]),
            report: Bytes::from_slice(&self.env, &hex(&r["report"])),
            signatures: list(&self.env, &r["signatures"]),
        }
    }

    /// Show the guard a moment of an event. Returns its verdict and the signed price of then.
    fn play(&self, event: &str, moment: &str) -> (Verdict, i128) {
        let events = self.data["events"].as_array().unwrap();
        let e = events.iter().find(|e| e["id"] == event).unwrap();
        let moments = e["moments"].as_array().unwrap();
        let m = moments.iter().find(|m| m["name"] == moment).unwrap();
        let asset = Symbol::new(&self.env, e["symbol"].as_str().unwrap());
        let seen = Seen {
            asset: asset.clone(),
            price: number(&m["witness"]["price"]),
            time: m["witness"]["time"].as_u64().unwrap(),
        };
        let shown = self.replay.play(
            &m["at"].as_u64().unwrap(),
            &vec![&self.env, self.report(&m["primary"])],
            &vec![&self.env, self.report(&m["check"])],
            &vec![&self.env, seen],
            &vec![&self.env, asset],
        );
        let shown = shown.unwrap();
        (shown.verdict, shown.primary.get(0).unwrap().price)
    }
}

/// The stages repeat what the replay last put on them. Nobody else can put a price there, so the
/// guard that reads them never holds one a stranger chose.
#[test]
fn only_the_replay_puts_moments_on_its_stages() {
    let t = setup();
    t.env.mock_all_auths();
    t.play("tsla-false-drop", "before");
    let stage = orbit7_stage::StageClient::new(&t.env, &t.stage);
    let scene = orbit7_stage::Scene {
        market: stage.status(),
        quotes: soroban_sdk::Map::new(&t.env),
        moved_at: 0,
    };
    let stranger = Address::generate(&t.env);
    assert!(stage.try_put(&stranger, &scene).is_err());
    t.env.set_auths(&[]);
    assert!(stage.try_put(&t.replay.address, &scene).is_err());
}

/// 11 September: Chainlink's Coinbase feed said $258.46 for AMZN, 2.7% above where it traded.
/// 21 October: $367.63 for TSLA, 3.4% below. The guard refuses both, and prices again after.
#[test]
fn refuses_the_wrong_prices_chainlink_signed_and_only_those() {
    let t = setup();
    for event in ["amzn-false-jump", "tsla-false-drop"] {
        let (v, signed) = t.play(event, "before");
        assert_eq!((v.reason, v.prices.get(0)), (0, Some(signed)), "{event}");
        let (v, _) = t.play(event, "wrong");
        assert_eq!(v.reason, 9, "{event}");
        assert!(v.max_gap_bps > 250, "{event}: {}", v.max_gap_bps);
        let (v, signed) = t.play(event, "after");
        assert_eq!((v.reason, v.prices.get(0)), (0, Some(signed)), "{event}");
    }
}

/// 29 October: AMZN fell 6.7% after its results. Both sources saw it, so there is a price.
#[test]
fn a_real_fall_is_a_price() {
    let t = setup();
    let (before, _) = t.play("amzn-real-drop", "before");
    let (after, _) = t.play("amzn-real-drop", "dropped");
    assert_eq!((before.reason, after.reason), (0, 0));
    let fall = 10_000 - after.prices.get(0).unwrap() * 10_000 / before.prices.get(0).unwrap();
    assert_eq!(fall, 667);
}

#[test]
fn a_weekend_has_no_price_whatever_was_signed_on_friday() {
    let t = setup();
    let (v, _) = t.play("tsla-weekend", "closed");
    assert_eq!((v.reason, v.market.state), (4, 1));
}

/// A loan through both events. The wrong price does not liquidate it; the real fall does.
#[test]
fn a_loan_survives_the_wrong_price_and_not_the_real_one() {
    let t = setup();
    let e = &t.env;
    let token = || {
        e.register_stellar_asset_contract_v2(Address::generate(e))
            .address()
    };
    let (user, keeper) = (Address::generate(e), Address::generate(e));
    let dollar = token();
    StellarAssetClient::new(e, &dollar).mint(&keeper, &(100_000 * D));
    let lender = |ticker: &str, stock: &Address| {
        let terms = Terms {
            guard: t.guard.clone(),
            ticker: Symbol::new(e, ticker),
            stock: stock.clone(),
            dollar: dollar.clone(),
            borrow: 78,
            liquidate: 80,
            bonus: 5,
        };
        let id = e.register(Lender, (terms,));
        StellarAssetClient::new(e, &dollar).mint(&id, &(100_000 * D));
        StellarAssetClient::new(e, stock).mint(&user, &(10 * D));
        LenderClient::new(e, &id)
    };

    let tsla = lender("TSLA", &token());
    let (_, price) = t.play("tsla-false-drop", "before");
    let owed = price / 10 * 10 * 78 / 100; // 78% of ten shares, in dollars of 7 decimals
    tsla.borrow(&user, &(10 * D), &owed);
    // At the wrong price the loan would be 80.4% of its collateral, past the limit.
    let (_, wrong) = t.play("tsla-false-drop", "wrong");
    assert!(owed * 100 > wrong * 80);
    let r = tsla.try_liquidate(&keeper, &user).unwrap_err();
    assert_eq!(r, Ok(soroban_sdk::Error::from_contract_error(9)));
    // When there is a price again, the loan is healthy.
    t.play("tsla-false-drop", "after");
    let r = tsla.try_liquidate(&keeper, &user).unwrap_err();
    assert_eq!(r, Ok(orbit7_lender::Error::Healthy.into()));
    tsla.repay(&user);

    let shares = token();
    let amzn = lender("AMZN", &shares);
    let (_, price) = t.play("amzn-real-drop", "before");
    let owed = price / 10 * 10 * 78 / 100;
    amzn.borrow(&user, &(10 * D), &owed);
    let (_, dropped) = t.play("amzn-real-drop", "dropped");
    amzn.liquidate(&keeper, &user);
    // The keeper pays the loan and gets shares worth it and 5% more at the price after the fall.
    // What is left is still the borrower's.
    let took = (10 * D * owed * 105 / (dropped / 10 * 10 * 100)).min(10 * D);
    assert_eq!(TokenClient::new(e, &shares).balance(&keeper), took);
    assert_eq!(amzn.loan(&user).shares, 10 * D - took);
    assert_eq!(amzn.loan(&user).owed, 0);
}

/// The replay shows nothing that was not signed.
#[test]
fn a_changed_report_cannot_be_played() {
    let t = setup();
    let name = &t.data["events"][0]["moments"][1]["primary"];
    let mut forged = t.report(name);
    forged.report.set(400, forged.report.get(400).unwrap() ^ 1);
    let tsla = vec![&t.env, forged.asset.clone()];
    let none = Vec::new(&t.env);
    let r = t
        .replay
        .try_play(&NOW, &vec![&t.env, forged], &none, &Vec::new(&t.env), &tsla);
    assert!(r.is_err());
}
