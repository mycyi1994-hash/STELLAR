#![cfg(test)]
extern crate std;

use super::*;
use soroban_sdk::{testutils::Address as _, vec};

/// A feed that answers what it was told: a price, none, or a failure, at a scale that can change.
#[contract]
struct MockFeed;

#[contracttype]
enum Say {
    Price(Address),
    Decimals,
    Fails,
}

#[contractimpl]
impl MockFeed {
    pub fn __constructor(env: Env, decimals: u32) {
        env.storage().instance().set(&Say::Decimals, &decimals);
    }

    /// `price` 0 is no price.
    pub fn set(env: Env, token: Address, price: i128, timestamp: u64) {
        env.storage()
            .instance()
            .set(&Say::Price(token), &PriceData { price, timestamp });
    }

    pub fn set_decimals(env: Env, decimals: u32) {
        env.storage().instance().set(&Say::Decimals, &decimals);
    }

    pub fn fail(env: Env, fails: bool) {
        env.storage().instance().set(&Say::Fails, &fails);
    }

    pub fn lastprice(env: Env, asset: Asset) -> Option<PriceData> {
        if env.storage().instance().get(&Say::Fails).unwrap_or(false) {
            panic!("the feed is broken");
        }
        let Asset::Stellar(token) = asset else {
            return None;
        };
        let p: PriceData = env.storage().instance().get(&Say::Price(token))?;
        (p.price != 0).then_some(p)
    }

    pub fn decimals(env: Env) -> u32 {
        env.storage().instance().get(&Say::Decimals).unwrap()
    }

    pub fn resolution(_env: Env) -> u32 {
        30
    }
}

/// A contract that is no feed at all.
#[contract]
struct NotAFeed;

#[contractimpl]
impl NotAFeed {
    pub fn hello(_env: Env) -> u32 {
        1
    }
}

const P: i128 = 100_000_000;

struct T {
    env: Env,
    a: MockFeedClient<'static>,
    b: MockFeedClient<'static>,
    x: Address,
    y: Address,
    router: FeedRouterClient<'static>,
}

fn feed(env: &Env, decimals: u32) -> MockFeedClient<'static> {
    MockFeedClient::new(env, &env.register(MockFeed, (decimals,)))
}

fn setup() -> T {
    let env = Env::default();
    let (a, b) = (feed(&env, 8), feed(&env, 8));
    let (x, y) = (Address::generate(&env), Address::generate(&env));
    let routes = vec![
        &env,
        Route {
            token: x.clone(),
            feed: a.address.clone(),
        },
        Route {
            token: y.clone(),
            feed: b.address.clone(),
        },
    ];
    let router = FeedRouterClient::new(&env, &env.register(FeedRouter, (routes,)));
    T {
        env,
        a,
        b,
        x,
        y,
        router,
    }
}

fn stellar(a: &Address) -> Asset {
    Asset::Stellar(a.clone())
}

#[test]
fn each_token_is_asked_of_its_own_feed() {
    let t = setup();
    t.a.set(&t.x, &(100 * P), &1_000);
    t.b.set(&t.y, &(250 * P), &1_030);
    // The other feed has a price for the same token: it is not the one that is asked.
    t.b.set(&t.x, &(999 * P), &1_030);
    let px = t.router.lastprice(&stellar(&t.x)).unwrap();
    assert_eq!((px.price, px.timestamp), (100 * P, 1_000));
    let py = t.router.lastprice(&stellar(&t.y)).unwrap();
    assert_eq!((py.price, py.timestamp), (250 * P, 1_030));
    assert_eq!(t.router.decimals(), 8);
    assert_eq!(t.router.resolution(), 30);
    assert_eq!(t.router.base(), Asset::Other(Symbol::new(&t.env, "USD")));
    assert_eq!(
        t.router.assets(),
        vec![&t.env, stellar(&t.x), stellar(&t.y)]
    );
    assert_eq!(t.router.routes().len(), 2);
}

#[test]
fn what_a_feed_cannot_price_is_no_price_and_never_a_failure() {
    let t = setup();
    t.b.set(&t.y, &(250 * P), &1_030);
    // The feed has no price for its token.
    assert_eq!(t.router.lastprice(&stellar(&t.x)), None);
    // A price that is not positive.
    t.a.set(&t.x, &-5, &1_000);
    assert_eq!(t.router.lastprice(&stellar(&t.x)), None);
    // A token that is not listed, and an asset that is not a token.
    let other = Address::generate(&t.env);
    assert_eq!(t.router.lastprice(&stellar(&other)), None);
    assert_eq!(
        t.router
            .lastprice(&Asset::Other(Symbol::new(&t.env, "AAPL"))),
        None
    );
    // The feed fails: its token has no price, the other feed's still has.
    t.a.set(&t.x, &(100 * P), &1_000);
    t.a.fail(&true);
    assert_eq!(t.router.lastprice(&stellar(&t.x)), None);
    assert!(t.router.lastprice(&stellar(&t.y)).is_some());
    t.a.fail(&false);
    assert!(t.router.lastprice(&stellar(&t.x)).is_some());
    // The feed starts answering at another scale: a price a hundred times off is no price.
    t.a.set_decimals(&6);
    assert_eq!(t.router.lastprice(&stellar(&t.x)), None);
    assert_eq!(t.router.decimals(), 8);
}

#[test]
fn the_router_keeps_no_history() {
    let t = setup();
    t.a.set(&t.x, &(100 * P), &1_000);
    // The same thirty seconds: the current price. Another period: none.
    assert!(t.router.price(&stellar(&t.x), &1_010).is_some());
    assert_eq!(t.router.price(&stellar(&t.x), &1_020), None);
    assert_eq!(t.router.price(&stellar(&t.y), &1_010), None);
    assert_eq!(t.router.prices(&stellar(&t.x), &3).unwrap().len(), 1);
    assert_eq!(t.router.prices(&stellar(&t.x), &0), None);
    assert_eq!(t.router.prices(&stellar(&t.y), &3), None);
}

#[test]
fn a_list_that_cannot_work_is_refused() {
    let env = Env::default();
    let ok = feed(&env, 8);
    let six = feed(&env, 6);
    let none = env.register(NotAFeed, ());
    let (x, y) = (Address::generate(&env), Address::generate(&env));
    let route = |token: &Address, feed: &Address| Route {
        token: token.clone(),
        feed: feed.clone(),
    };
    let refused = |routes: Vec<Route>| {
        let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            env.register(FeedRouter, (routes,));
        }));
        assert!(r.is_err());
    };
    // No token.
    refused(Vec::new(&env));
    // A token listed twice.
    refused(vec![&env, route(&x, &ok.address), route(&x, &ok.address)]);
    // Feeds at two scales.
    refused(vec![&env, route(&x, &ok.address), route(&y, &six.address)]);
    // A contract that is no feed, and an address that is no contract.
    refused(vec![&env, route(&x, &none)]);
    refused(vec![&env, route(&x, &y)]);
    // More tokens than every question should read.
    let mut many = Vec::new(&env);
    for _ in 0..=MAX_ROUTES {
        many.push_back(route(&Address::generate(&env), &ok.address));
    }
    refused(many);
    // The most it takes.
    let mut most = Vec::new(&env);
    for _ in 0..MAX_ROUTES {
        most.push_back(route(&Address::generate(&env), &ok.address));
    }
    let full = FeedRouterClient::new(&env, &env.register(FeedRouter, (most,)));
    assert_eq!(full.routes().len(), MAX_ROUTES);
}
