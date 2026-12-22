extern crate std;
use super::*;
use soroban_sdk::{
    symbol_short,
    testutils::{Address as _, Events as _, Ledger, MockAuth, MockAuthInvoke},
    vec, IntoVal,
};

const NOW: u64 = 1_797_346_800;
const P: i128 = 100_000_000;

fn setup() -> (Env, WitnessClient<'static>, Address) {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(NOW);
    let poster = Address::generate(&env);
    let assets = vec![&env, symbol_short!("NVDA"), symbol_short!("AAPL")];
    let source = String::from_str(&env, "a market");
    let id = env.register(Witness, (poster.clone(), source, assets));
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
        },
    ]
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
    c.post(&trade(&env, 150 * P, NOW - 60));
    assert_eq!(
        (c.quotes(&nvda).get(0).unwrap().checked_at, c.moved_at()),
        (NOW, 0)
    );
    // The same trade again: still the newest.
    env.ledger().set_timestamp(NOW + 30);
    c.post(&trade(&env, 150 * P, NOW - 60));
    assert!(env.events().all().events().is_empty());
    let q = c.quotes(&nvda).get(0).unwrap();
    assert_eq!(
        (q.price, q.source_time, q.checked_at),
        (150 * P, NOW - 60, NOW + 30)
    );
    // A later trade at the same price is no move; one at another price is.
    c.post(&trade(&env, 150 * P, NOW));
    assert_eq!(c.moved_at(), 0);
    c.post(&trade(&env, 151 * P, NOW + 10));
    assert_eq!(c.moved_at(), NOW + 10);
    assert_eq!(env.events().all().events().len(), 0); // events of the last call: the read
    assert!(c.try_quotes(&vec![&env, symbol_short!("AAPL")]).is_err());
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
        c.post(&vec![
            &env,
            of(nvda.clone(), a, at),
            of(aapl.clone(), b, bt),
        ]);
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
    c.post(&trade(&env, 150 * P, NOW - 60));
    assert_eq!(
        why(c.try_post(&trade(&env, 151 * P, NOW - 60))),
        Error::NotNewer
    );
    assert_eq!(
        why(c.try_post(&trade(&env, 150 * P, NOW - 61))),
        Error::NotNewer
    );
    assert_eq!(
        why(c.try_post(&trade(&env, 150 * P, NOW + 1))),
        Error::FromTheFuture
    );
    assert_eq!(why(c.try_post(&trade(&env, 0, NOW))), Error::BadPrice);
    assert_eq!(
        why(c.try_post(&trade(&env, MAX_PRICE + 1, NOW))),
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
    assert_eq!(why(c.try_post(&unknown)), Error::UnknownAsset);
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
                args: (posts.clone(),).into_val(&env),
                sub_invokes: &[],
            },
        }]);
    };
    env.set_auths(&[]);
    assert!(c.try_post(&posts).is_err());
    signed_by(&Address::generate(&env));
    assert!(c.try_post(&posts).is_err());
    signed_by(&poster);
    assert!(c.try_post(&posts).is_ok());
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
        ),
    );
}
