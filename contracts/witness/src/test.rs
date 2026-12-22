extern crate std;
use super::*;
use soroban_sdk::{
    symbol_short,
    testutils::{Address as _, Events as _, Ledger, MockAuth, MockAuthInvoke},
    vec, IntoVal,
};

const NOW: u64 = 1_797_346_800;
const P: i128 = 100_000_000;
/// A thousand dollars an hour.
const FLOOR: i128 = 1_000 * P;

fn setup() -> (Env, WitnessClient<'static>, Address) {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(NOW);
    let poster = Address::generate(&env);
    let assets = vec![&env, symbol_short!("NVDA"), symbol_short!("AAPL")];
    let source = String::from_str(&env, "a market");
    let id = env.register(Witness, (poster.clone(), source, assets, FLOOR));
    (env.clone(), WitnessClient::new(&env, &id), poster)
}

fn trade(env: &Env, price: i128, source_time: u64) -> Vec<Post> {
    vec![
        env,
        Post {
            asset: symbol_short!("NVDA"),
            price,
            source_time,
            round: source_time as u128,
            volume: FLOOR,
        },
    ]
}

/// The same with `usd` dollars traded in the hour.
fn thin(env: &Env, price: i128, source_time: u64, usd: i128) -> Vec<Post> {
    let p = trade(env, price, source_time).get(0).unwrap();
    vec![env, Post { volume: usd, ..p }]
}

fn why(
    r: Result<
        Result<(), soroban_sdk::ConversionError>,
        Result<soroban_sdk::Error, soroban_sdk::InvokeError>,
    >,
) -> Error {
    Error::try_from(r.unwrap_err().unwrap()).unwrap()
}

#[test]
fn keeps_the_newest_trade_and_when_the_market_last_moved() {
    let (env, c, _) = setup();
    let nvda = vec![&env, symbol_short!("NVDA")];
    c.post(&trade(&env, 150 * P, NOW - 60), &env.ledger().timestamp());
    assert_eq!(
        (c.quotes(&nvda).get(0).unwrap().checked_at, c.moved_at()),
        (NOW, 0)
    );
    // The same trade again: still the newest.
    env.ledger().set_timestamp(NOW + 30);
    c.post(&trade(&env, 150 * P, NOW - 60), &env.ledger().timestamp());
    assert!(env.events().all().events().is_empty());
    let q = c.quotes(&nvda).get(0).unwrap();
    assert_eq!(
        (q.price, q.source_time, q.checked_at),
        (150 * P, NOW - 60, NOW + 30)
    );
    // A later trade at the same price is no move; one at another price is.
    c.post(&trade(&env, 150 * P, NOW), &env.ledger().timestamp());
    assert_eq!(c.moved_at(), 0);
    c.post(&trade(&env, 151 * P, NOW + 10), &env.ledger().timestamp());
    assert_eq!(c.moved_at(), NOW + 10);
    assert_eq!(env.events().all().events().len(), 0); // events of the last call: the read
                                                      // A stock it carries but has no price for yet answers with a price of 0, so that asking for
                                                      // both still gets NVDA's. One it does not carry is refused.
    let both = c.quotes(&vec![&env, symbol_short!("AAPL"), symbol_short!("NVDA")]);
    let prices = [both.get(0).unwrap(), both.get(1).unwrap()].map(|q| (q.price, q.checked_at));
    assert_eq!(prices, [(0, 0), (151 * P, NOW + 30)]);
    assert!(c.try_quotes(&vec![&env, symbol_short!("ORCL")]).is_err());
}

/// A market nobody trades has no opinion. Under the floor a post changes no price and confirms
/// none, so the last one goes stale; what was traded is on record either way.
#[test]
fn a_stock_that_barely_trades_keeps_its_last_price_unconfirmed() {
    let (env, c, _) = setup();
    let nvda = vec![&env, symbol_short!("NVDA")];
    let quote = || {
        let q = c.quotes(&nvda).get(0).unwrap();
        (q.price, q.source_time, q.checked_at)
    };
    let traded = || c.volume(&symbol_short!("NVDA"));
    assert_eq!((c.floor(), traded()), (FLOOR, None));
    // Before any price: no price, though the trade was real.
    c.post(&thin(&env, 150 * P, NOW - 60, FLOOR - 1), &NOW);
    assert_eq!((quote(), c.moved_at()), ((0, 0, 0), 0));
    let said = |usd, until| Some(Volume { usd, until });
    assert_eq!(traded(), said(FLOOR - 1, NOW));
    assert!(env.events().all().events().is_empty());
    // Exactly the floor counts.
    c.post(&thin(&env, 150 * P, NOW - 60, FLOOR), &NOW);
    assert_eq!(quote(), (150 * P, NOW - 60, NOW));
    // Thin again: a newer trade at another price moves nothing, and the old price is not confirmed.
    env.ledger().set_timestamp(NOW + 400);
    c.post(&thin(&env, 90 * P, NOW + 390, 0), &(NOW + 360));
    assert_eq!((quote(), c.moved_at()), ((150 * P, NOW - 60, NOW), 0));
    assert_eq!(traded(), said(0, NOW + 360));
    // Trading again, that trade counts like any other.
    c.post(&thin(&env, 90 * P, NOW + 390, 5 * FLOOR), &(NOW + 360));
    assert_eq!(
        (quote(), c.moved_at()),
        ((90 * P, NOW + 390, NOW + 400), NOW + 390)
    );
    // Dollars of an hour that ended too long ago say nothing about now.
    env.ledger().set_timestamp(NOW + 1_000);
    c.post(
        &thin(&env, 91 * P, NOW + 900, 5 * FLOOR),
        &(NOW + 1_000 - MAX_LAG - 1),
    );
    assert_eq!(quote().0, 90 * P);
    c.post(
        &thin(&env, 91 * P, NOW + 900, 5 * FLOOR),
        &(NOW + 1_000 - MAX_LAG),
    );
    assert_eq!(quote(), (91 * P, NOW + 900, NOW + 1_000));
    // Without a floor every post counts.
    let free = env.register(
        Witness,
        (
            c.poster(),
            c.source(),
            vec![&env, symbol_short!("NVDA")],
            0i128,
        ),
    );
    let free = WitnessClient::new(&env, &free);
    free.post(&thin(&env, 150 * P, NOW, 0), &(NOW + 1_000));
    assert_eq!(free.quotes(&nvda).get(0).unwrap().price, 150 * P);
}

/// The market's last move is that of the stock that moved last, whichever is posted last. What is
/// stored outlives the month, and each new trade leaves an event.
#[test]
fn keeps_every_stock_and_says_so() {
    use soroban_sdk::{testutils::storage::Persistent as _, Event as _};
    let (env, c, _) = setup();
    let of = |asset: Symbol, price, time| {
        let mut p = trade(&env, price, time).get(0).unwrap();
        p.asset = asset;
        p
    };
    let (nvda, aapl) = (symbol_short!("NVDA"), symbol_short!("AAPL"));
    let both = |a: i128, at: u64, b: i128, bt: u64| {
        c.post(
            &vec![&env, of(nvda.clone(), a, at), of(aapl.clone(), b, bt)],
            &NOW,
        );
    };
    both(150 * P, NOW - 90, 300 * P, NOW - 90);
    let want = |asset: &Symbol, price| {
        let seen = Seen {
            asset: asset.clone(),
            price,
            source_time: NOW - 90,
        };
        seen.to_xdr(&env, &c.address)
    };
    assert_eq!(
        env.events().all().filter_by_contract(&c.address).events(),
        [want(&nvda, 150 * P), want(&aapl, 300 * P)]
    );
    both(151 * P, NOW - 20, 301 * P, NOW - 50);
    assert_eq!(c.moved_at(), NOW - 20);
    let read = || env.storage().persistent().get_ttl(&Key::Quote(aapl));
    assert_eq!(env.as_contract(&c.address, read), TTL_EXTEND);
}

#[test]
fn refuses_what_cannot_be_a_newer_trade() {
    let (env, c, _) = setup();
    c.post(&trade(&env, 150 * P, NOW - 60), &env.ledger().timestamp());
    assert_eq!(
        why(c.try_post(&trade(&env, 151 * P, NOW - 60), &NOW)),
        Error::NotNewer
    );
    assert_eq!(
        why(c.try_post(&trade(&env, 150 * P, NOW - 61), &NOW)),
        Error::NotNewer
    );
    assert_eq!(
        why(c.try_post(&trade(&env, 150 * P, NOW + 1), &NOW)),
        Error::FromTheFuture
    );
    assert_eq!(why(c.try_post(&trade(&env, 0, NOW), &NOW)), Error::BadPrice);
    assert_eq!(
        why(c.try_post(&trade(&env, MAX_PRICE + 1, NOW), &NOW)),
        Error::BadPrice
    );
    let mut unknown = trade(&env, P, NOW);
    unknown.set(
        0,
        Post {
            asset: symbol_short!("ORCL"),
            ..unknown.get(0).unwrap()
        },
    );
    assert_eq!(why(c.try_post(&unknown, &NOW)), Error::UnknownAsset);
    assert_eq!(
        why(c.try_post(&thin(&env, P, NOW, -1), &NOW)),
        Error::BadPrice
    );
    // An hour that has not ended.
    assert_eq!(
        why(c.try_post(&trade(&env, 150 * P, NOW), &(NOW + 1))),
        Error::FromTheFuture
    );
}

/// `volume` is the record of what a price was confirmed on. A stock given twice in one call, with
/// enough dollars and then with none, would move its price and leave a record under the floor.
#[test]
fn a_stock_is_given_once_in_a_call() {
    let (env, c, _) = setup();
    let nvda = symbol_short!("NVDA");
    let deep = trade(&env, 150 * P, NOW - 60).get(0).unwrap();
    let thin = Post {
        volume: 0,
        price: 90 * P,
        ..deep.clone()
    };
    for twice in [
        vec![&env, deep.clone(), thin.clone()],
        vec![&env, thin, deep.clone()],
        vec![&env, deep.clone(), deep.clone()],
    ] {
        assert_eq!(why(c.try_post(&twice, &NOW)), Error::Twice);
    }
    assert_eq!(c.volume(&nvda), None);
    c.post(&vec![&env, deep], &NOW);
    let q = c.quotes(&vec![&env, nvda.clone()]).get(0).unwrap();
    assert_eq!((q.price, q.checked_at), (150 * P, NOW));
    assert!(c.volume(&nvda).unwrap().usd >= c.floor());
}

#[test]
fn only_the_poster_posts() {
    let (env, c, poster) = setup();
    let posts = trade(&env, 150 * P, NOW);
    let signed_by = |who: &Address| {
        env.mock_auths(&[MockAuth {
            address: who,
            invoke: &MockAuthInvoke {
                contract: &c.address,
                fn_name: "post",
                args: (posts.clone(), NOW).into_val(&env),
                sub_invokes: &[],
            },
        }]);
    };
    env.set_auths(&[]);
    assert!(c.try_post(&posts, &NOW).is_err());
    signed_by(&Address::generate(&env));
    assert!(c.try_post(&posts, &NOW).is_err());
    signed_by(&poster);
    assert!(c.try_post(&posts, &NOW).is_ok());
}

#[test]
fn describes_itself() {
    let (env, c, poster) = setup();
    assert_eq!((c.poster(), c.decimals()), (poster, 8));
    assert_eq!(c.source(), String::from_str(&env, "a market"));
    assert_eq!(c.assets().get(1), Some(Asset::Other(symbol_short!("AAPL"))));
}

#[test]
#[should_panic(expected = "Error(Contract, #1)")]
fn a_witness_of_nothing_cannot_be_deployed() {
    let env = Env::default();
    let nothing: Vec<Symbol> = Vec::new(&env);
    env.register(
        Witness,
        (
            Address::generate(&env),
            String::from_str(&env, "x"),
            nothing,
            0i128,
        ),
    );
}

#[test]
#[should_panic(expected = "Error(Contract, #1)")]
fn a_floor_below_nothing_cannot_be_deployed() {
    let env = Env::default();
    env.register(
        Witness,
        (
            Address::generate(&env),
            String::from_str(&env, "x"),
            vec![&env, symbol_short!("NVDA")],
            -1i128,
        ),
    );
}
