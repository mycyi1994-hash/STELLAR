extern crate std;
use super::*;
use k256::ecdsa::{RecoveryId, Signature, SigningKey};
use soroban_sdk::{
    symbol_short,
    testutils::{Address as _, Events as _, Ledger, MockAuth, MockAuthInvoke},
    vec, IntoVal,
};
use std::{string::String as Text, vec::Vec as List};

const NOW: u64 = 1_797_346_800;
const P: i128 = 100_000_000;

// ---- what Chainlink's nodes really signed -----------------------------------------------------

fn moments() -> serde_json::Value {
    serde_json::from_str(include_str!("../../../replays/moments.json")).unwrap()
}

fn hex(s: &serde_json::Value) -> List<u8> {
    let s = s.as_str().unwrap();
    (0..s.len() / 2)
        .map(|i| u8::from_str_radix(&s[2 * i..2 * i + 2], 16).unwrap())
        .collect()
}

fn fixed<const N: usize>(env: &Env, s: &serde_json::Value) -> BytesN<N> {
    BytesN::from_array(env, &hex(s).try_into().unwrap())
}

fn list<const N: usize>(env: &Env, s: &serde_json::Value) -> Vec<BytesN<N>> {
    Vec::from_iter(env, s.as_array().unwrap().iter().map(|x| fixed(env, x)))
}

fn real_nodes(env: &Env, n: &serde_json::Value) -> Nodes {
    Nodes {
        chain: n["chain"].as_u64().unwrap(),
        aggregator: fixed(env, &n["aggregator"]),
        count: n["count"].as_u64().unwrap(),
        digest: fixed(env, &n["digest"]),
        signers: list(env, &n["signers"]),
        need: n["need"].as_u64().unwrap() as u32,
    }
}

fn real_report(env: &Env, r: &serde_json::Value) -> Report {
    Report {
        asset: Symbol::new(env, r["asset"].as_str().unwrap()),
        context: fixed(env, &r["context"]),
        report: Bytes::from_slice(env, &hex(&r["report"])),
        signatures: list(env, &r["signatures"]),
    }
}

/// A feed with the real node lists of TSLA and AMZN on one chain.
fn real_feed(env: &Env, source: &str) -> SignedFeedClient<'static> {
    env.ledger().set_timestamp(NOW);
    let m = moments();
    let mut feeds = Vec::new(env);
    for (symbol, n) in m["nodes"][source].as_object().unwrap() {
        feeds.push_back(Feed {
            asset: Symbol::new(env, symbol),
            nodes: real_nodes(env, n),
        });
    }
    let watchers = vec![env, Address::generate(env)];
    let id = env.register(SignedFeed, (String::from_str(env, source), feeds, watchers));
    SignedFeedClient::new(env, &id)
}

#[test]
fn accepts_what_chainlinks_nodes_signed_on_both_chains() {
    let m = moments();
    let mut seen = 0;
    for source in ["index", "check"] {
        let env = Env::default();
        let feed = real_feed(&env, source);
        for (name, r) in m["reports"].as_object().unwrap() {
            let report = real_report(&env, r);
            if !name.starts_with(source) {
                // The same stock, signed for the other chain's feed.
                let e = feed.try_post(&vec![&env, report]).unwrap_err();
                assert_eq!(e, Ok(Error::WrongFeed.into()), "{name}");
                continue;
            }
            let a = feed.verify(&report);
            let price: i128 = r["price"].as_str().unwrap().parse().unwrap();
            assert_eq!(
                (a.price, a.time),
                (price, r["time"].as_u64().unwrap()),
                "{name}"
            );
            assert!(a.low <= a.price && a.price <= a.high && a.round > 0);
            assert_eq!(a.signed_by.count_ones(), 4);
            feed.post(&vec![&env, report.clone()]);
            seen += 1;
        }
    }
    assert_eq!(seen, m["reports"].as_object().unwrap().len());
}

/// Change any one byte of a real report, its context or a signature: nobody signed that.
#[test]
fn refuses_a_real_report_with_any_byte_changed() {
    let env = Env::default();
    env.cost_estimate().budget().reset_unlimited();
    let feed = real_feed(&env, "index");
    let m = moments();
    let name = m["events"][0]["moments"][1]["primary"].as_str().unwrap();
    let good = real_report(&env, &m["reports"][name]);
    let refused = |bad: Report| {
        assert!(feed.try_verify(&bad).is_err());
        assert!(feed.try_post(&vec![&env, bad]).is_err());
    };
    for i in 0..good.report.len() {
        let mut bad = good.clone();
        bad.report.set(i, bad.report.get(i).unwrap() ^ 1);
        refused(bad);
    }
    for i in 0..96usize {
        let mut c = good.context.to_array();
        c[i] ^= 1;
        refused(Report {
            context: BytesN::from_array(&env, &c),
            ..good.clone()
        });
    }
    for s in 0..4u32 {
        for i in 0..65usize {
            let mut x = good.signatures.get(s).unwrap().to_array();
            x[i] ^= 1;
            let mut bad = good.clone();
            bad.signatures.set(s, BytesN::from_array(&env, &x));
            refused(bad);
        }
    }
    assert_eq!(feed.post(&vec![&env, good]), 1);
}

fn rotation() -> serde_json::Value {
    serde_json::from_str(include_str!("../../../replays/rotation.json")).unwrap()
}

/// The seven Arbitrum feeds as they were before 18 June 2026, when Chainlink replaced one node of each.
fn feed_in_june(env: &Env) -> SignedFeedClient<'static> {
    env.ledger().set_timestamp(NOW);
    let mut feeds = Vec::new(env);
    for (symbol, x) in rotation().as_object().unwrap() {
        feeds.push_back(Feed {
            asset: Symbol::new(env, symbol),
            nodes: real_nodes(env, &x["before"]),
        });
    }
    let watchers = vec![env, Address::generate(env)];
    let args = (String::from_str(env, "June"), feeds, watchers);
    SignedFeedClient::new(env, &env.register(SignedFeed, args))
}

/// What Chainlink's nodes published within the minute after the change is all it takes.
#[test]
fn takes_over_the_nodes_chainlink_replaced_in_june() {
    let env = Env::default();
    let feed = feed_in_june(&env);
    for (symbol, x) in rotation().as_object().unwrap() {
        let asset = Symbol::new(&env, symbol);
        let (config, report) = (
            Bytes::from_slice(&env, &hex(&x["config"])),
            real_report(&env, &x["report"]),
        );
        let e = feed.try_post(&vec![&env, report.clone()]).unwrap_err();
        assert_eq!(e, Ok(Error::WrongFeed.into()));
        // Nobody signs this call: the report is all the proof.
        feed.replace_nodes(&config, &report);
        assert!(env.auths().is_empty());
        let after = real_nodes(&env, &x["after"]);
        assert_ne!(after.signers, real_nodes(&env, &x["before"]).signers);
        assert_eq!(feed.nodes(&asset), after);
        let q = feed.quotes(&vec![&env, asset]).get(0).unwrap();
        let price: i128 = x["report"]["price"].as_str().unwrap().parse().unwrap();
        assert_eq!(
            (q.price, q.source_time),
            (price, x["report"]["time"].as_u64().unwrap())
        );
        // Once: it is not a later configuration any more.
        let again = feed.try_replace_nodes(&config, &report).unwrap_err();
        assert_eq!(again, Ok(Error::NotItsConfig.into()));
    }
}

#[test]
fn refuses_junes_change_with_anything_different() {
    let env = Env::default();
    env.cost_estimate().budget().reset_unlimited();
    let feed = feed_in_june(&env);
    let all = rotation();
    let of = |symbol: &str| {
        let x = &all[symbol];
        let config = Bytes::from_slice(&env, &hex(&x["config"]));
        (config, real_report(&env, &x["report"]))
    };
    let refused = |config: &Bytes, report: &Report| {
        let e = feed.try_replace_nodes(config, report).unwrap_err();
        Error::try_from(e.unwrap()).unwrap()
    };
    let (config, report) = of("TSLA");
    for i in (0..config.len()).step_by(5) {
        let mut bad = config.clone();
        bad.set(i, bad.get(i).unwrap() ^ 1);
        assert_eq!(refused(&bad, &report), Error::NotItsConfig, "byte {i}");
    }
    for n in [0, 31, 32, 96, 200, config.len() - 1] {
        let short = config.slice(0..n);
        assert_eq!(refused(&short, &report), Error::NotItsConfig, "{n} bytes");
    }
    // Another stock's change, given as this one's: the same nodes really signed it.
    let (amzn, signed) = of("AMZN");
    let as_tsla = Report {
        asset: symbol_short!("TSLA"),
        ..signed.clone()
    };
    assert_eq!(refused(&amzn, &as_tsla), Error::NotItsConfig);
    assert_eq!(refused(&config, &signed), Error::NotItsConfig);
    let mut three = report.clone();
    three.signatures.pop_back();
    assert_eq!(refused(&config, &three), Error::TooFewNodes);
    let orcl = Report {
        asset: symbol_short!("ORCL"),
        ..report.clone()
    };
    assert_eq!(refused(&config, &orcl), Error::UnknownAsset);
    feed.replace_nodes(&config, &report);
}

// ---- nodes made for the test ------------------------------------------------------------------

struct T {
    env: Env,
    feed: SignedFeedClient<'static>,
    watcher: Address,
    other: Address,
    keys: List<SigningKey>,
}

fn address_of(k: &SigningKey) -> [u8; 20] {
    let p = k.verifying_key().to_encoded_point(false);
    let e = Env::default();
    let h = e
        .crypto()
        .keccak256(&Bytes::from_slice(&e, &p.as_bytes()[1..]))
        .to_array();
    h[12..].try_into().unwrap()
}

fn keys(from: u8, n: u8) -> List<SigningKey> {
    (from..from + n)
        .map(|i| SigningKey::from_slice(&[i; 32]).unwrap())
        .collect()
}

fn nodes(env: &Env, digest: u8, keys: &[SigningKey], need: u32) -> Nodes {
    Nodes {
        chain: 1,
        aggregator: BytesN::from_array(env, &[digest; 20]),
        count: 1,
        digest: BytesN::from_array(env, &[digest; 32]),
        signers: Vec::from_iter(
            env,
            keys.iter().map(|k| BytesN::from_array(env, &address_of(k))),
        ),
        need,
    }
}

const TSLA_DIGEST: u8 = 1;
const NVDA_DIGEST: u8 = 2;

impl T {
    /// TSLA and NVDA, five nodes each, two signatures needed.
    fn new() -> T {
        let env = Env::default();
        env.ledger().set_timestamp(NOW);
        let keys = keys(1, 5);
        let feeds = vec![
            &env,
            Feed {
                asset: symbol_short!("TSLA"),
                nodes: nodes(&env, TSLA_DIGEST, &keys, 2),
            },
            Feed {
                asset: symbol_short!("NVDA"),
                nodes: nodes(&env, NVDA_DIGEST, &keys, 2),
            },
        ];
        let (watcher, other) = (Address::generate(&env), Address::generate(&env));
        let args = (
            String::from_str(&env, "test"),
            feeds,
            vec![&env, watcher.clone(), other.clone()],
        );
        T {
            feed: SignedFeedClient::new(&env, &env.register(SignedFeed, args)),
            env,
            watcher,
            other,
            keys,
        }
    }

    fn sign(&self, asset: &str, digest: u8, body: &[u8], signers: &[&SigningKey]) -> Report {
        self.sign_round(asset, digest, 7, body, signers)
    }

    fn sign_round(
        &self,
        asset: &str,
        digest: u8,
        round: u8,
        body: &[u8],
        signers: &[&SigningKey],
    ) -> Report {
        self.sign_under(asset, [digest; 32], round, body, signers)
    }

    fn sign_under(
        &self,
        asset: &str,
        digest: [u8; 32],
        round: u8,
        body: &[u8],
        signers: &[&SigningKey],
    ) -> Report {
        let mut context = [0u8; 96];
        context[..32].copy_from_slice(&digest);
        context[63] = round;
        let e = &self.env;
        let mut m: Bytes = e
            .crypto()
            .keccak256(&Bytes::from_slice(e, body))
            .to_bytes()
            .into();
        m.extend_from_array(&context);
        let hash = e.crypto().keccak256(&m).to_array();
        let sigs = signers.iter().map(|k| {
            let (s, v): (Signature, RecoveryId) = k.sign_prehash_recoverable(&hash).unwrap();
            let mut x = [0u8; 65];
            x[..64].copy_from_slice(&s.to_bytes());
            x[64] = v.to_byte();
            BytesN::from_array(e, &x)
        });
        Report {
            asset: Symbol::new(e, asset),
            context: BytesN::from_array(e, &context),
            report: Bytes::from_slice(e, body),
            signatures: Vec::from_iter(e, sigs),
        }
    }

    /// A TSLA report at `price`, by two nodes.
    fn tsla(&self, price: i128, time: u64) -> Report {
        let body = body(time, &[price - 1, price, price + 1]);
        self.sign("TSLA", TSLA_DIGEST, &body, &[&self.keys[0], &self.keys[3]])
    }

    fn post(&self, r: Report) -> Result<u32, Error> {
        match self.feed.try_post(&vec![&self.env, r]) {
            Ok(n) => Ok(n.unwrap()),
            Err(e) => Err(Error::try_from(e.unwrap()).unwrap()),
        }
    }

    fn quote(&self) -> Quote {
        self.feed
            .quotes(&vec![&self.env, symbol_short!("TSLA")])
            .get(0)
            .unwrap()
    }

    fn newest(&self, price: i128, source_time: u64) -> Vec<Newest> {
        vec![
            &self.env,
            Newest {
                asset: symbol_short!("TSLA"),
                price,
                source_time,
            },
        ]
    }
}

fn word32(x: i128) -> [u8; 32] {
    let mut w = [if x < 0 { 255 } else { 0 }; 32];
    w[16..].copy_from_slice(&x.to_be_bytes());
    w
}

fn body(time: u64, observations: &[i128]) -> List<u8> {
    let mut b = List::new();
    for w in [time as i128, 0, 128, 0, observations.len() as i128] {
        b.extend(word32(w));
    }
    for o in observations {
        b.extend(word32(*o));
    }
    b
}

#[test]
fn stores_the_median_and_ignores_reports_that_are_not_newer() {
    let t = T::new();
    assert_eq!(t.post(t.tsla(400 * P, NOW - 90)), Ok(1));
    let first = Quote {
        price: 400 * P,
        source_time: NOW - 90,
        round: 7,
        checked_at: NOW - 90,
    };
    assert_eq!(t.quote(), first);
    // The first price is not a move; a repeat and an older report change nothing.
    assert_eq!(t.feed.moved_at(), 0);
    assert_eq!(t.post(t.tsla(400 * P, NOW - 90)), Ok(0));
    assert_eq!(t.post(t.tsla(390 * P, NOW - 91)), Ok(0));
    assert_eq!(t.quote(), first);
    // The same price with a new time is not a move either: Chainlink's daily renewal.
    assert_eq!(t.post(t.tsla(400 * P, NOW - 60)), Ok(1));
    assert_eq!((t.quote().source_time, t.feed.moved_at()), (NOW - 60, 0));
    // Another price is. All that is known of the time is that it was after the last report.
    assert_eq!(t.post(t.tsla(401 * P, NOW - 30)), Ok(1));
    assert_eq!((t.quote().price, t.feed.moved_at()), (401 * P, NOW - 60));
}

/// The exchange stays shut on Tuesday and no calendar knew. Nobody had posted Monday's last report,
/// and on Tuesday Chainlink renews that price with a new time: a new price here, but no trade today.
#[test]
fn a_report_nobody_posted_yesterday_is_not_a_move_today() {
    let t = T::new();
    t.env.mock_all_auths();
    let monday = NOW - 18 * 3_600;
    t.post(t.tsla(400 * P, monday - 60)).unwrap();
    t.post(t.tsla(402 * P, NOW - 30)).unwrap();
    assert_eq!(t.feed.moved_at(), monday - 60);
    // A watcher's word that the old price was the newest a minute ago makes the next one a move now.
    t.feed
        .confirm(&t.watcher, &Vec::new(&t.env), &t.newest(402 * P, NOW - 30));
    t.env.ledger().set_timestamp(NOW + 60);
    t.post(t.tsla(403 * P, NOW + 50)).unwrap();
    assert_eq!(t.feed.moved_at(), NOW);
    // Never later than the report that shows it, and never backwards.
    t.feed
        .confirm(&t.watcher, &Vec::new(&t.env), &t.newest(403 * P, NOW + 50));
    t.post(t.tsla(404 * P, NOW + 55)).unwrap();
    assert_eq!(t.feed.moved_at(), NOW + 55);
    for (price, time) in [(180 * P, NOW + 10), (181 * P, NOW + 20)] {
        let signers = [&t.keys[0], &t.keys[1]];
        let r = t.sign("NVDA", NVDA_DIGEST, &body(time, &[price; 3]), &signers);
        assert_eq!(t.post(r), Ok(1));
        assert_eq!(t.feed.moved_at(), NOW + 55);
    }
}

/// 24 hours after a stock's last round Chainlink makes another, on a closed day too, and on Arbitrum
/// its price is often not the last round's. It is a new price, but it is not trading.
#[test]
fn a_daily_renewal_is_not_a_move_whatever_its_price() {
    let t = T::new();
    t.env.mock_all_auths();
    let confirm = |price, time| {
        t.feed
            .confirm(&t.watcher, &Vec::new(&t.env), &t.newest(price, time))
    };
    t.post(t.tsla(400 * P, NOW - 60)).unwrap();
    // Thanksgiving: the watcher confirms yesterday's round until its renewal comes.
    let renewal = NOW - 60 + 24 * 3_600;
    t.env.ledger().set_timestamp(renewal);
    assert_eq!(confirm(400 * P, NOW - 60), 1);
    assert_eq!(t.post(t.tsla(401 * P, renewal)), Ok(1));
    assert_eq!((t.quote().price, t.feed.moved_at()), (401 * P, 0));
}

/// Just outside that margin a change is a move: before it, on an ordinary day, and after it, when the
/// market reopens on a feed that renews nothing over the weekend.
#[test]
fn a_change_well_before_or_after_24_hours_is_a_move() {
    for (after, moves) in [
        (RENEWAL - RENEWAL_MARGIN - 1, true),
        (RENEWAL - RENEWAL_MARGIN, false),
        (RENEWAL + RENEWAL_MARGIN, false),
        (RENEWAL + RENEWAL_MARGIN + 1, true),
        (55 * 3_600, true),
    ] {
        let t = T::new();
        t.env.mock_all_auths();
        t.post(t.tsla(400 * P, NOW)).unwrap();
        // The watcher says so until a second before: the change is no older than that.
        let at = NOW + after;
        t.env.ledger().set_timestamp(at - 1);
        t.feed
            .confirm(&t.watcher, &Vec::new(&t.env), &t.newest(400 * P, NOW));
        t.env.ledger().set_timestamp(at);
        t.post(t.tsla(401 * P, at)).unwrap();
        assert_eq!(t.feed.moved_at(), if moves { at - 1 } else { 0 });
    }
}

/// What is stored outlives the month without anyone paying for it apart from those who use it.
#[test]
fn every_use_keeps_what_it_stores() {
    use soroban_sdk::testutils::storage::Persistent as _;
    let t = T::new();
    t.env.mock_all_auths();
    let tsla = symbol_short!("TSLA");
    let sequence = |n: u32| t.env.ledger().set_sequence_number(n);
    let left = |k: Key| {
        let read = || t.env.storage().persistent().get_ttl(&k);
        t.env.as_contract(&t.feed.address, read)
    };
    let (quote, nodes_of) = (|| Key::Quote(tsla.clone()), || Key::Nodes(tsla.clone()));
    t.post(t.tsla(400 * P, NOW - 90)).unwrap();
    assert_eq!((left(quote()), left(nodes_of())), (TTL_EXTEND, TTL_EXTEND));
    sequence(TTL_EXTEND - TTL_THRESHOLD + 1);
    let none = Vec::new(&t.env);
    t.feed
        .confirm(&t.watcher, &none, &t.newest(400 * P, NOW - 90));
    assert_eq!(left(quote()), TTL_EXTEND);
    t.post(t.tsla(401 * P, NOW - 80)).unwrap();
    assert_eq!(left(nodes_of()), TTL_EXTEND);
    let next = nodes(&t.env, 9, &t.keys, 2);
    t.feed.propose(&t.watcher, &tsla, &next);
    assert_eq!(left(Key::Next(tsla.clone())), TTL_EXTEND);
    use soroban_sdk::testutils::storage::Instance as _;
    let read = || t.env.storage().instance().get_ttl();
    assert_eq!(t.env.as_contract(&t.feed.address, read), TTL_EXTEND);
}

/// A change of nodes is announced, called off and made in the open.
#[test]
fn a_change_of_nodes_leaves_events() {
    use soroban_sdk::Event as _;
    let t = T::new();
    t.env.mock_all_auths();
    let tsla = symbol_short!("TSLA");
    let new_keys = keys(20, 3);
    let next = nodes(&t.env, 9, &new_keys, 2);
    let (asset, digest) = (tsla.clone(), next.digest.clone());
    let said = |want: soroban_sdk::xdr::ContractEvent| {
        let ev = t.env.events().all().filter_by_contract(&t.feed.address);
        assert!(ev.events().contains(&want), "{want:?}");
    };
    t.feed.propose(&t.watcher, &tsla, &next);
    let from = NOW + NODES_DELAY;
    let want = NodesProposed {
        asset: asset.clone(),
        digest: digest.clone(),
        from,
    };
    said(want.to_xdr(&t.env, &t.feed.address));
    t.feed.withdraw(&t.other, &tsla);
    let want = NodesWithdrawn {
        asset: asset.clone(),
        digest: digest.clone(),
    };
    said(want.to_xdr(&t.env, &t.feed.address));
    t.feed.propose(&t.watcher, &tsla, &next);
    t.env.ledger().set_timestamp(from);
    let b = body(from, &[400 * P; 3]);
    t.post(t.sign("TSLA", 9, &b, &[&new_keys[0], &new_keys[1]]))
        .unwrap();
    said(NodesChanged { asset, digest }.to_xdr(&t.env, &t.feed.address));
}

#[test]
fn of_two_rounds_in_one_second_the_later_counts() {
    let t = T::new();
    let round = |n: u8, price: i128| {
        let b = body(NOW - 5, &[price; 3]);
        t.sign_round("TSLA", TSLA_DIGEST, n, &b, &[&t.keys[0], &t.keys[1]])
    };
    assert_eq!(t.post(round(8, 400 * P)), Ok(1));
    assert_eq!(t.post(round(8, 401 * P)), Ok(0));
    assert_eq!(t.post(round(7, 402 * P)), Ok(0));
    assert_eq!(t.post(round(9, 403 * P)), Ok(1));
    assert_eq!((t.quote().price, t.quote().round), (403 * P, 9));
}

#[test]
fn needs_enough_different_nodes_of_this_feed() {
    let t = T::new();
    let b = body(NOW - 1, &[400 * P; 3]);
    let k = &t.keys;
    let stranger = keys(99, 1).remove(0);
    let by = |signers: &[&SigningKey]| t.post(t.sign("TSLA", TSLA_DIGEST, &b, signers));
    assert_eq!(by(&[]), Err(Error::TooFewNodes));
    assert_eq!(by(&[&k[0]]), Err(Error::TooFewNodes));
    assert_eq!(by(&[&k[0], &k[0]]), Err(Error::TooFewNodes));
    assert_eq!(by(&[&k[0], &stranger]), Err(Error::NotANode));
    assert_eq!(by(&[&k[0], &k[1], &stranger]), Err(Error::NotANode));
    let mut strange = t.sign("TSLA", TSLA_DIGEST, &b, &[&k[0], &k[1]]);
    let mut s = strange.signatures.get(1).unwrap().to_array();
    s[64] = 2; // a recovery id Ethereum does not know
    strange.signatures.set(1, BytesN::from_array(&t.env, &s));
    assert_eq!(t.post(strange), Err(Error::Malformed));
    assert_eq!(by(&[&k[4], &k[2], &k[0]]), Ok(1));
    let a = t
        .feed
        .verify(&t.sign("TSLA", TSLA_DIGEST, &b, &[&k[4], &k[2]]));
    assert_eq!(a.signed_by, 0b10100);
}

/// The nodes sign for both stocks, but each report names its feed in the signed bytes.
#[test]
fn a_report_for_one_stock_is_no_good_for_another() {
    let t = T::new();
    let r = t.tsla(400 * P, NOW - 1);
    let as_nvda = Report {
        asset: symbol_short!("NVDA"),
        ..r.clone()
    };
    assert_eq!(t.post(as_nvda), Err(Error::WrongFeed));
    let unknown = Report {
        asset: symbol_short!("ORCL"),
        ..r
    };
    assert_eq!(t.post(unknown), Err(Error::UnknownAsset));
    // And with its own digest written over the other's, the signatures are for something else.
    let b = body(NOW - 1, &[400 * P; 3]);
    let mut forged = t.sign("NVDA", NVDA_DIGEST, &b, &[&t.keys[0], &t.keys[1]]);
    forged.asset = symbol_short!("TSLA");
    let mut c = forged.context.to_array();
    c[..32].fill(TSLA_DIGEST);
    forged.context = BytesN::from_array(&t.env, &c);
    assert_eq!(t.post(forged), Err(Error::NotANode));
}

#[test]
fn refuses_signed_nonsense() {
    let t = T::new();
    let by_nodes = |b: &[u8]| t.post(t.sign("TSLA", TSLA_DIGEST, b, &[&t.keys[0], &t.keys[1]]));
    let one = body(NOW, &[400 * P; 3]);
    assert_eq!(by_nodes(&[]), Err(Error::Malformed));
    assert_eq!(by_nodes(&one[..one.len() - 1]), Err(Error::Malformed));
    assert_eq!(by_nodes(&[&one[..], &[0]].concat()), Err(Error::Malformed));
    assert_eq!(by_nodes(&body(NOW, &[])), Err(Error::Malformed));
    // Two of them could choose the median.
    assert_eq!(by_nodes(&body(NOW, &[P; 2])), Err(Error::Malformed));
    assert_eq!(by_nodes(&body(NOW, &[P; 32])), Err(Error::Malformed));
    // A number too large for a price must not lose its high half and become one.
    let mut huge = one.clone();
    huge[6 * 32] = 1;
    assert_eq!(by_nodes(&huge), Err(Error::Malformed));
    let mut elsewhere = one.clone();
    elsewhere[95] = 160; // observations not where they belong
    assert_eq!(by_nodes(&elsewhere), Err(Error::Malformed));
    assert_eq!(by_nodes(&body(NOW, &[-P; 3])), Err(Error::Malformed));
    assert_eq!(by_nodes(&body(NOW, &[0; 3])), Err(Error::BadPrice));
    assert_eq!(
        by_nodes(&body(NOW, &[MAX_PRICE + 1; 3])),
        Err(Error::BadPrice)
    );
    assert_eq!(by_nodes(&body(NOW + 1, &[P; 3])), Err(Error::FromTheFuture));
    assert_eq!(by_nodes(&body(NOW, &[MAX_PRICE; 3])), Ok(1));
}

#[test]
fn one_bad_report_refuses_the_whole_post() {
    let t = T::new();
    let mut bad = t.tsla(500 * P, NOW - 1);
    bad.asset = symbol_short!("NVDA");
    let both = vec![&t.env, t.tsla(400 * P, NOW - 1), bad];
    assert!(t.feed.try_post(&both).is_err());
    let none = t.feed.try_quotes(&vec![&t.env, symbol_short!("TSLA")]);
    assert_eq!(none.unwrap_err(), Ok(Error::UnknownAsset.into()));
}

/// One node of the few that may be wrong cannot stop the price, whatever it reports.
#[test]
fn one_nodes_nonsense_changes_only_the_lowest_and_highest() {
    let t = T::new();
    let by_nodes = |o: &[i128]| {
        let r = t.sign(
            "TSLA",
            TSLA_DIGEST,
            &body(NOW, o),
            &[&t.keys[0], &t.keys[1]],
        );
        let a = t.feed.verify(&r);
        (a.low, a.price, a.high)
    };
    assert_eq!(by_nodes(&[-1, P, P]), (0, P, P));
    assert_eq!(by_nodes(&[1, P, MAX_PRICE * 2]), (1, P, MAX_PRICE * 2));
}

/// A watcher keeps a price current. It cannot do that for a price that is not the stored one.
#[test]
fn a_watcher_confirms_only_the_stored_round() {
    let t = T::new();
    t.env.mock_all_auths();
    t.post(t.tsla(400 * P, NOW - 90)).unwrap();
    let confirm = |price, time| {
        let none = Vec::new(&t.env);
        t.feed.confirm(&t.watcher, &none, &t.newest(price, time))
    };
    assert_eq!(confirm(400 * P, NOW - 89), 0);
    assert_eq!(confirm(401 * P, NOW - 90), 0);
    assert_eq!(t.quote().checked_at, NOW - 90);
    assert_eq!(confirm(400 * P, NOW - 90), 1);
    assert_eq!((t.quote().checked_at, t.quote().price), (NOW, 400 * P));
    // A newer report starts again from its own time, not from the watcher's word on the old one.
    t.post(t.tsla(402 * P, NOW - 5)).unwrap();
    assert_eq!(t.quote().checked_at, NOW - 5);
    // Posting and confirming in one call.
    t.env.ledger().set_timestamp(NOW + 30);
    let r = vec![&t.env, t.tsla(403 * P, NOW + 20)];
    assert_eq!(
        t.feed.confirm(&t.watcher, &r, &t.newest(403 * P, NOW + 20)),
        1
    );
    assert_eq!((t.quote().price, t.quote().checked_at), (403 * P, NOW + 30));
    // A stock without a price yet is skipped.
    let mut n = t.newest(P, NOW);
    n.set(
        0,
        Newest {
            asset: symbol_short!("NVDA"),
            ..n.get(0).unwrap()
        },
    );
    assert_eq!(t.feed.confirm(&t.watcher, &Vec::new(&t.env), &n), 0);
}

#[test]
fn new_nodes_count_only_after_the_delay() {
    let t = T::new();
    t.env.mock_all_auths();
    let tsla = symbol_short!("TSLA");
    let new_keys = keys(20, 4);
    let next = nodes(&t.env, 9, &new_keys, 2);
    let by_new = |price, time| {
        t.sign(
            "TSLA",
            9,
            &body(time, &[price; 3]),
            &[&new_keys[0], &new_keys[1]],
        )
    };
    t.post(t.tsla(400 * P, NOW - 3)).unwrap();
    t.feed.propose(&t.watcher, &tsla, &next);
    let p = t.feed.next_nodes(&tsla).unwrap();
    assert_eq!((p.nodes.clone(), p.from), (next.clone(), NOW + NODES_DELAY));
    t.env.ledger().set_timestamp(NOW + NODES_DELAY - 1);
    assert_eq!(t.post(by_new(410 * P, NOW + 1)), Err(Error::WrongFeed));
    // What the old nodes signed before the announcement still counts, whenever it is posted, and
    // leaves the announcement standing.
    assert_eq!(t.post(t.tsla(401 * P, NOW - 2)), Ok(1));
    t.env.ledger().set_timestamp(NOW + NODES_DELAY);
    assert_eq!(t.post(t.tsla(402 * P, NOW - 1)), Ok(1));
    assert_eq!(
        t.feed.nodes(&tsla).digest,
        BytesN::from_array(&t.env, &[1; 32])
    );
    assert_eq!(t.feed.next_nodes(&tsla), Some(p));
    let from = NOW + NODES_DELAY;
    t.env.ledger().set_timestamp(from + 9);
    // Nor may the new nodes sign for a list nobody announced.
    let b = body(from + 4, &[410 * P; 3]);
    let other = t.sign("TSLA", 8, &b, &[&new_keys[0], &new_keys[1]]);
    assert_eq!(t.post(other), Err(Error::WrongFeed));
    // A report they made before that day changes nothing.
    assert_eq!(t.post(by_new(1, from - 1)), Err(Error::WrongFeed));
    assert_eq!(t.post(by_new(410 * P, from + 4)), Ok(1));
    assert_eq!(
        (t.feed.nodes(&tsla), t.feed.next_nodes(&tsla)),
        (next, None)
    );
    assert_eq!(t.post(t.tsla(403 * P, from + 5)), Err(Error::WrongFeed));
    assert_eq!(t.quote().price, 410 * P);
}

/// The configuration `n` as its digest is made: `abi.encode` of the nine fields, those the contract
/// does not read left empty. Returns it with `n`, its digest filled in.
fn configuration(env: &Env, n: &Nodes) -> (Bytes, Nodes) {
    let mut b = List::new();
    let mut address = [0u8; 32];
    address[12..].copy_from_slice(&n.aggregator.to_array());
    b.extend(word32(n.chain as i128));
    b.extend(address);
    b.extend(word32(n.count as i128));
    let signers = n.signers.len() as i128;
    let end = (9 + 1 + signers) * 32;
    let f = n.need as i128 - 1;
    for w in [9 * 32, end, f, end + 32, 2, end + 64, signers] {
        b.extend(word32(w));
    }
    for s in n.signers.iter() {
        let mut address = [0u8; 32];
        address[12..].copy_from_slice(&s.to_array());
        b.extend(address);
    }
    for _ in 0..3 {
        b.extend(word32(0));
    }
    let config = Bytes::from_slice(env, &b);
    let mut digest = env.crypto().keccak256(&config).to_array();
    (digest[0], digest[1]) = (0, 1);
    let digest = BytesN::from_array(env, &digest);
    (
        config,
        Nodes {
            digest,
            ..n.clone()
        },
    )
}

/// The present nodes decide: every other way to come by a later configuration is refused.
#[test]
fn only_the_present_nodes_can_hand_over() {
    let t = T::new();
    t.env.mock_all_auths();
    let tsla = symbol_short!("TSLA");
    let old = t.feed.nodes(&tsla);
    let new_keys = keys(20, 2);
    // Three of the five stay, two join.
    let list: List<SigningKey> = t.keys[..3].iter().chain(&new_keys).cloned().collect();
    let next = Nodes {
        aggregator: old.aggregator.clone(),
        count: 2,
        ..nodes(&t.env, 1, &list, 2)
    };
    let hand_over = |next: &Nodes, by: &[&SigningKey]| {
        let (config, n) = configuration(&t.env, next);
        let b = body(NOW - 1, &[410 * P; 3]);
        let r = t.sign_under("TSLA", n.digest.to_array(), 9, &b, by);
        match t.feed.try_replace_nodes(&config, &r) {
            Ok(_) => Ok(n),
            Err(e) => Err(Error::try_from(e.unwrap()).unwrap()),
        }
    };
    let (a, b, c) = (&t.keys[0], &t.keys[1], &t.keys[4]);
    let (x, y) = (&new_keys[0], &new_keys[1]);
    assert_eq!(hand_over(&next, &[x, y]), Err(Error::NotANode));
    assert_eq!(hand_over(&next, &[a, x]), Err(Error::NotANode));
    assert_eq!(hand_over(&next, &[a]), Err(Error::TooFewNodes));
    assert_eq!(hand_over(&next, &[a, a]), Err(Error::TooFewNodes));
    // Signed by two present nodes, one of which the new list does not have.
    assert_eq!(hand_over(&next, &[a, c]), Err(Error::NotANode));
    let change = |f: fn(&mut Nodes)| {
        let mut n = next.clone();
        f(&mut n);
        hand_over(&n, &[a, b])
    };
    for bad in [
        change(|n| n.count = 1),
        change(|n| n.count = 0),
        change(|n| n.chain = 2),
        change(|n| n.aggregator = BytesN::from_array(n.aggregator.env(), &[NVDA_DIGEST; 20])),
        change(|n| n.need = 6),
        change(|n| n.signers.set(4, n.signers.get(0).unwrap())),
        change(|n| {
            let (e, many) = (n.signers.env().clone(), keys(1, 32));
            n.signers = nodes(&e, 1, &many, 2).signers;
        }),
    ] {
        assert_eq!(bad, Err(Error::NotItsConfig));
    }
    assert_eq!(t.feed.nodes(&tsla), old);

    // Announced as well: the announcement is done with.
    t.feed
        .propose(&t.watcher, &tsla, &configuration(&t.env, &next).1);
    let n = hand_over(&next, &[a, b]).unwrap();
    use soroban_sdk::Event as _;
    let digest = n.digest.clone();
    let want = NodesChanged {
        asset: tsla.clone(),
        digest,
    };
    let ev = t.env.events().all().filter_by_contract(&t.feed.address);
    assert_eq!(
        ev.events().first(),
        Some(&want.to_xdr(&t.env, &t.feed.address))
    );
    assert_eq!((t.feed.nodes(&tsla), t.feed.next_nodes(&tsla)), (n, None));
    assert_eq!(t.quote().price, 410 * P);
    assert_eq!(t.post(t.tsla(400 * P, NOW)), Err(Error::WrongFeed));
}

/// Chainlink moved a stock to another contract, and just before the announced nodes count somebody
/// shows a change of nodes the old contract made before the announcement. What the old nodes signed
/// back then says nothing about now, so the move stands.
#[test]
fn a_change_at_the_old_contract_from_before_does_not_call_off_a_move() {
    let t = T::new();
    t.env.mock_all_auths();
    let tsla = symbol_short!("TSLA");
    let old = t.feed.nodes(&tsla);
    let moved = keys(66, 3);
    t.feed
        .propose(&t.watcher, &tsla, &nodes(&t.env, 9, &moved, 2));
    let p = t.feed.next_nodes(&tsla).unwrap();
    t.env.ledger().set_timestamp(p.from - 1);
    let list: List<SigningKey> = t.keys[..4].iter().chain(&keys(20, 1)).cloned().collect();
    let (config, n) = configuration(
        &t.env,
        &Nodes {
            aggregator: old.aggregator.clone(),
            count: 2,
            ..nodes(&t.env, 1, &list, 2)
        },
    );
    let b = body(NOW - 1, &[400 * P; 3]);
    let by = [&t.keys[0], &t.keys[1]];
    let r = t.sign_under("TSLA", n.digest.to_array(), 9, &b, &by);
    t.feed.replace_nodes(&config, &r);
    assert_eq!(t.feed.nodes(&tsla), n);
    assert_eq!(t.feed.next_nodes(&tsla), Some(p.clone()));
    t.env.ledger().set_timestamp(p.from + 10);
    let b = body(p.from, &[410 * P; 3]);
    assert_eq!(
        t.post(t.sign("TSLA", 9, &b, &[&moved[0], &moved[1]])),
        Ok(1)
    );
    assert_eq!(t.feed.nodes(&tsla), p.nodes);
}

/// An announced list that Chainlink has since replaced again: the present nodes hand over to the later
/// one with a report made after the announcement, which calls it off. A report from the days the
/// announced list was in use must not bring it back.
#[test]
fn a_report_from_before_does_not_bring_back_a_retired_list() {
    let t = T::new();
    t.env.mock_all_auths();
    let tsla = symbol_short!("TSLA");
    let old = t.feed.nodes(&tsla);
    let at = |count, list: &[SigningKey]| {
        let n = Nodes {
            aggregator: old.aggregator.clone(),
            count,
            ..nodes(&t.env, 1, list, 2)
        };
        configuration(&t.env, &n)
    };
    let retired = keys(40, 5);
    let ((_, second), (config, third)) = (at(2, &retired), at(3, &t.keys));
    let report = |n: &Nodes, time, by: &[SigningKey]| {
        let b = body(time, &[400 * P; 3]);
        t.sign_under("TSLA", n.digest.to_array(), 9, &b, &[&by[0], &by[1]])
    };
    let stale = report(&second, NOW - 1, &retired);
    t.feed.propose(&t.watcher, &tsla, &second);
    let from = t.feed.next_nodes(&tsla).unwrap().from;
    t.env.ledger().set_timestamp(from);
    t.feed
        .replace_nodes(&config, &report(&third, from - 2, &t.keys));
    assert_eq!(t.feed.next_nodes(&tsla), None);
    assert_eq!(t.post(stale), Err(Error::WrongFeed));
    assert_eq!(t.feed.nodes(&tsla), third);
    assert_eq!(t.post(report(&third, from - 1, &t.keys)), Ok(1));
}

/// Watchers cannot name nodes over a feed that is alive. One report its own nodes made after the
/// announcement, posted by anyone, calls it off: nobody has to hold a key or be asked.
#[test]
fn the_present_nodes_call_off_an_announcement_by_signing() {
    use soroban_sdk::Event as _;
    let t = T::new();
    let (tsla, nvda) = (symbol_short!("TSLA"), symbol_short!("NVDA"));
    let bad = keys(66, 3);
    let (mine, nvdas) = (nodes(&t.env, 9, &bad, 2), nodes(&t.env, 8, &bad, 2));
    let by_bad = |time| {
        let b = body(time, &[P; 3]);
        t.sign("TSLA", 9, &b, &[&bad[0], &bad[1]])
    };
    let announce = |asset: &Symbol, n: &Nodes| {
        t.env.mock_all_auths();
        t.feed.propose(&t.watcher, asset, n);
        t.env.set_auths(&[]);
    };
    t.post(t.tsla(400 * P, NOW - 5)).unwrap();
    announce(&tsla, &mine);
    announce(&nvda, &nvdas);
    let from = t.feed.next_nodes(&tsla).unwrap().from;
    // A report from before the announcement is no sign of life after it.
    t.env.ledger().set_timestamp(NOW + 60);
    assert_eq!(t.post(t.tsla(401 * P, NOW - 1)), Ok(1));
    assert!(t.feed.next_nodes(&tsla).is_some());
    // Nor is one of the very second it was made in: that one may have been stored before it.
    assert_eq!(t.post(t.tsla(4015 * P / 10, NOW)), Ok(1));
    assert!(t.feed.next_nodes(&tsla).is_some());
    // One made after it is. Nobody signed this call.
    assert_eq!(t.post(t.tsla(402 * P, NOW + 1)), Ok(1));
    let off = NodesWithdrawn {
        asset: tsla.clone(),
        digest: mine.digest.clone(),
    };
    let ev = t.env.events().all().filter_by_contract(&t.feed.address);
    assert!(ev.events().contains(&off.to_xdr(&t.env, &t.feed.address)));
    assert_eq!(t.feed.next_nodes(&tsla), None);
    // The other stock's announcement is its own nodes' business.
    assert!(t.feed.next_nodes(&nvda).is_some());
    // Announced again, it takes a report made since. The one that called off the last announcement,
    // shown again, does nothing.
    announce(&tsla, &mine);
    t.env.ledger().set_timestamp(NOW + 61);
    assert_eq!(t.post(t.tsla(402 * P, NOW + 1)), Ok(0));
    assert!(t.feed.next_nodes(&tsla).is_some());
    assert_eq!(t.post(t.tsla(403 * P, NOW + 61)), Ok(1));
    assert_eq!(t.feed.next_nodes(&tsla), None);
    // Called off, the false nodes never count, however long they wait.
    t.env.ledger().set_timestamp(from + NODES_DELAY);
    assert_eq!(t.post(by_bad(from + NODES_DELAY)), Err(Error::WrongFeed));
    assert_eq!(t.quote().price, 403 * P);
}

/// A change of nodes the present ones sign after an announcement calls it off like any other report
/// of theirs.
#[test]
fn a_hand_over_after_an_announcement_calls_it_off() {
    let t = T::new();
    t.env.mock_all_auths();
    let tsla = symbol_short!("TSLA");
    let old = t.feed.nodes(&tsla);
    t.feed
        .propose(&t.watcher, &tsla, &nodes(&t.env, 9, &keys(66, 3), 2));
    t.env.ledger().set_timestamp(NOW + 100);
    let list: List<SigningKey> = t.keys[..4].iter().chain(&keys(20, 1)).cloned().collect();
    let (config, n) = configuration(
        &t.env,
        &Nodes {
            aggregator: old.aggregator.clone(),
            count: 2,
            ..nodes(&t.env, 1, &list, 2)
        },
    );
    let b = body(NOW + 50, &[400 * P; 3]);
    let by = [&t.keys[0], &t.keys[1]];
    t.feed.replace_nodes(
        &config,
        &t.sign_under("TSLA", n.digest.to_array(), 9, &b, &by),
    );
    assert_eq!((t.feed.nodes(&tsla), t.feed.next_nodes(&tsla)), (n, None));
}

/// The price of that rule. Whoever holds enough of the present nodes' keys can call off every list
/// the watchers announce, so a feed whose node keys are stolen cannot be taken back here: what reads
/// it has to move to a new feed. (Before, the watchers' list won after a week; but then our two keys
/// could name nodes over a feed that was alive.)
#[test]
fn stolen_node_keys_keep_the_watchers_list_out() {
    let t = T::new();
    t.env.mock_all_auths();
    let tsla = symbol_short!("TSLA");
    let fresh = keys(66, 3);
    let next = nodes(&t.env, 9, &fresh, 2);
    t.feed.propose(&t.watcher, &tsla, &next);
    let from = t.feed.next_nodes(&tsla).unwrap().from;
    t.env.ledger().set_timestamp(from + 10);
    assert_eq!(t.post(t.tsla(P, from + 10)), Ok(1));
    assert_eq!(t.feed.next_nodes(&tsla), None);
    let b = body(from + 5, &[410 * P; 3]);
    let true_nodes = t.sign("TSLA", 9, &b, &[&fresh[0], &fresh[1]]);
    assert_eq!(t.post(true_nodes), Err(Error::WrongFeed));
    assert_eq!(t.quote().price, P);
}

#[test]
fn one_watcher_can_stop_a_node_list_another_announced() {
    let t = T::new();
    t.env.mock_all_auths();
    let tsla = symbol_short!("TSLA");
    let bad = keys(66, 3);
    let mine = nodes(&t.env, 6, &bad, 1);
    t.feed.propose(&t.watcher, &tsla, &mine);
    // It cannot be swapped for another while it waits, which would hide the change.
    let again = t
        .feed
        .try_propose(&t.watcher, &tsla, &nodes(&t.env, 7, &bad, 1));
    assert_eq!(again.unwrap_err(), Ok(Error::AlreadyProposed.into()));
    t.feed.withdraw(&t.other, &tsla);
    assert_eq!(t.feed.next_nodes(&tsla), None);
    let twice = t.feed.try_withdraw(&t.other, &tsla);
    assert_eq!(twice.unwrap_err(), Ok(Error::NotProposed.into()));
    t.env.ledger().set_timestamp(NOW + NODES_DELAY);
    let r = t.sign("TSLA", 6, &body(NOW, &[P]), &[&bad[0]]);
    assert_eq!(t.post(r), Err(Error::WrongFeed));
    let orcl = t
        .feed
        .try_propose(&t.watcher, &symbol_short!("ORCL"), &mine);
    assert_eq!(orcl.unwrap_err(), Ok(Error::UnknownAsset.into()));
    let refused = |n: &Nodes| {
        let e = t.feed.try_propose(&t.watcher, &tsla, n).unwrap_err();
        assert_eq!(e, Ok(Error::InvalidConfig.into()));
    };
    refused(&Nodes { need: 0, ..mine });
    // The other stock's list, now or announced, would let its reports price this one; the list in
    // use would be announced and never count.
    let nvda = symbol_short!("NVDA");
    refused(&t.feed.nodes(&nvda));
    refused(&Nodes {
        need: 1,
        ..t.feed.nodes(&tsla)
    });
    let nvdas = nodes(&t.env, 8, &bad, 2);
    t.feed.propose(&t.watcher, &nvda, &nvdas);
    refused(&nvdas);
}

/// Every call that takes somebody's word: refused without their signature, with another watcher's,
/// and from someone who is no watcher at all.
#[test]
fn a_watchers_calls_need_that_watchers_signature() {
    let t = T::new();
    let tsla = symbol_short!("TSLA");
    let (e, feed) = (&t.env, &t.feed);
    t.post(t.tsla(400 * P, NOW - 1)).unwrap();
    let next = nodes(e, 9, &t.keys, 2);
    let newest = t.newest(400 * P, NOW - 1);
    let none: Vec<Report> = Vec::new(e);
    let calls: [(&str, Vec<Val>); 3] = [
        (
            "confirm",
            (t.watcher.clone(), none.clone(), newest.clone()).into_val(e),
        ),
        (
            "propose",
            (t.watcher.clone(), tsla.clone(), next.clone()).into_val(e),
        ),
        ("withdraw", (t.watcher.clone(), tsla.clone()).into_val(e)),
    ];
    let run = |name: &str| match name {
        "confirm" => feed.try_confirm(&t.watcher, &none, &newest).is_ok(),
        "propose" => feed.try_propose(&t.watcher, &tsla, &next).is_ok(),
        _ => feed.try_withdraw(&t.watcher, &tsla).is_ok(),
    };
    for (name, args) in calls {
        let signed_by = |who: &Address| {
            e.mock_auths(&[MockAuth {
                address: who,
                invoke: &MockAuthInvoke {
                    contract: &feed.address,
                    fn_name: name,
                    args: args.clone(),
                    sub_invokes: &[],
                },
            }]);
        };
        e.set_auths(&[]);
        assert!(!run(name), "{name} ran unsigned");
        signed_by(&t.other);
        assert!(!run(name), "{name} ran with another's signature");
        signed_by(&t.watcher);
        assert!(run(name), "{name} refused its own watcher");
    }
    // A signature is not enough: the signer has to be a watcher.
    e.mock_all_auths();
    let nobody = Address::generate(e);
    let refused = Ok(Error::NotWatcher.into());
    assert_eq!(
        feed.try_confirm(&nobody, &none, &newest).unwrap_err(),
        refused
    );
    assert_eq!(
        feed.try_propose(&nobody, &tsla, &next).unwrap_err(),
        refused
    );
    assert_eq!(feed.try_withdraw(&nobody, &tsla).unwrap_err(), refused);
}

#[test]
fn a_feed_that_could_be_fooled_cannot_be_deployed() {
    let refused = |change: fn(&Env, &mut Vec<Feed>, &mut Vec<Address>)| {
        let r = std::panic::catch_unwind(|| {
            let env = Env::default();
            let feed = |asset, digest| Feed {
                asset,
                nodes: nodes(&env, digest, &keys(1, 4), 2),
            };
            let mut feeds = vec![
                &env,
                feed(symbol_short!("TSLA"), 1),
                feed(symbol_short!("NVDA"), 2),
            ];
            let mut watchers = vec![&env, Address::generate(&env)];
            change(&env, &mut feeds, &mut watchers);
            env.register(SignedFeed, (String::from_str(&env, "x"), feeds, watchers));
        });
        let e = r.expect_err("deployed");
        let text = e.downcast_ref::<Text>().unwrap();
        assert!(text.contains("Error(Contract, #1)"), "{text}");
    };
    fn first(feeds: &mut Vec<Feed>, change: impl Fn(&mut Nodes)) {
        let mut f = feeds.get(0).unwrap();
        change(&mut f.nodes);
        feeds.set(0, f);
    }
    refused(|e, f, _| *f = Vec::new(e));
    refused(|e, _, w| *w = Vec::new(e));
    refused(|_, f, _| f.push_back(f.get(0).unwrap()));
    // The same stock again, with another list.
    refused(|_, f, _| {
        let asset = f.get(1).unwrap().asset;
        f.set(
            0,
            Feed {
                asset,
                ..f.get(0).unwrap()
            },
        );
    });
    refused(|_, f, _| first(f, |n| n.need = 0));
    refused(|_, f, _| first(f, |n| n.need = 5));
    refused(|e, f, _| {
        let many = nodes(e, 1, &keys(1, 32), 2).signers;
        first(f, move |n| n.signers = many.clone());
    });
    // One node listed twice could sign twice.
    refused(|_, f, _| first(f, |n| n.signers.set(1, n.signers.get(0).unwrap())));
    // Two stocks with one digest would take each other's reports.
    refused(|_, f, _| {
        let digest = f.get(1).unwrap().nodes.digest;
        first(f, move |n| n.digest = digest.clone());
    });
}

#[test]
fn describes_itself_and_says_who_signed() {
    let t = T::new();
    t.post(t.tsla(400 * P, NOW - 1)).unwrap();
    let ev = t.env.events().all().filter_by_contract(&t.feed.address);
    let want = Priced {
        asset: symbol_short!("TSLA"),
        price: 400 * P,
        source_time: NOW - 1,
        round: 7,
        signed_by: 0b1001,
    };
    use soroban_sdk::Event as _;
    assert_eq!(
        ev.events().first(),
        Some(&want.to_xdr(&t.env, &t.feed.address))
    );
    assert_eq!(t.feed.decimals(), 8);
    assert_eq!(t.feed.source(), String::from_str(&t.env, "test"));
    assert_eq!(
        t.feed.watchers(),
        vec![&t.env, t.watcher.clone(), t.other.clone()]
    );
    assert_eq!(
        t.feed.assets(),
        vec![
            &t.env,
            Asset::Other(symbol_short!("TSLA")),
            Asset::Other(symbol_short!("NVDA"))
        ]
    );
    assert_eq!(t.feed.nodes(&symbol_short!("NVDA")).need, 2);
}

/// A report that was stored here before the watchers announced, in the same second, was not signed
/// after the announcement. Shown again it leaves the announcement alone.
#[test]
fn a_report_stored_before_the_announcement_does_not_call_it_off() {
    let t = T::new();
    let tsla = symbol_short!("TSLA");
    assert_eq!(t.post(t.tsla(400 * P, NOW)), Ok(1));
    t.env.mock_all_auths();
    t.feed
        .propose(&t.watcher, &tsla, &nodes(&t.env, 9, &keys(66, 3), 2));
    t.env.set_auths(&[]);
    assert_eq!(t.post(t.tsla(400 * P, NOW)), Ok(0));
    assert!(t.feed.next_nodes(&tsla).is_some());
}

/// A report of the announced nodes whose time has come and one of the present nodes do not go
/// through together, in either order: the call is refused whole. Alone, the present nodes' report
/// ends the announcement, once, and the false nodes never count.
#[test]
fn adopting_and_calling_off_do_not_mix_in_one_call() {
    let t = T::new();
    t.env.mock_all_auths();
    let tsla = symbol_short!("TSLA");
    let bad = keys(66, 3);
    t.feed
        .propose(&t.watcher, &tsla, &nodes(&t.env, 9, &bad, 2));
    t.env.set_auths(&[]);
    let p = t.feed.next_nodes(&tsla).unwrap();
    t.env.ledger().set_timestamp(p.from + 10);
    let by_bad = t.sign("TSLA", 9, &body(p.from + 5, &[P; 3]), &[&bad[0], &bad[1]]);
    let by_own = t.tsla(400 * P, p.from + 6);
    let nvda = {
        let b = body(p.from + 6, &[P; 3]);
        t.sign("NVDA", NVDA_DIGEST, &b, &[&t.keys[0], &t.keys[3]])
    };
    for pair in [
        vec![&t.env, by_bad.clone(), by_own.clone()],
        vec![&t.env, by_own.clone(), by_bad.clone()],
        vec![&t.env, by_own.clone(), nvda.clone(), by_bad.clone()],
    ] {
        assert!(t.feed.try_post(&pair).is_err());
        assert_eq!(t.feed.next_nodes(&tsla), Some(p.clone()));
        assert_eq!(
            t.feed.nodes(&tsla).digest,
            BytesN::from_array(&t.env, &[1; 32])
        );
    }
    assert_eq!(t.feed.post(&vec![&t.env, by_own.clone(), nvda, by_own]), 2);
    assert_eq!(t.feed.next_nodes(&tsla), None);
    assert_eq!(t.post(by_bad), Err(Error::WrongFeed));
    assert_eq!(t.quote().price, 400 * P);
}
