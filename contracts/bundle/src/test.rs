use super::*;
use soroban_sdk::{
    symbol_short,
    testutils::{Address as _, MockAuth, MockAuthInvoke},
    vec, IntoVal, TryFromVal,
};

/// A feed that takes one number out of a report, and a lender that needs it to be there.
#[contract]
struct Market;

#[contractimpl]
impl Market {
    pub fn post(env: Env, reports: Vec<Report>) -> u32 {
        for r in reports.iter() {
            let price = r.report.get(0).unwrap() as u32;
            assert_ne!(price, 0, "a forged report");
            env.storage().instance().set(&r.asset, &price);
        }
        reports.len()
    }
    pub fn price(env: Env, asset: Symbol) -> Option<u32> {
        env.storage().instance().get(&asset)
    }
    pub fn borrow(env: Env, user: Address, asset: Symbol) -> u32 {
        user.require_auth();
        let price: Option<u32> = env.storage().instance().get(&asset);
        price.unwrap()
    }
}

struct T {
    env: Env,
    bundle: BundleClient<'static>,
    market: MarketClient<'static>,
    user: Address,
    prices: Vec<Prices>,
    args: Vec<Val>,
}

fn setup() -> T {
    let env = Env::default();
    let market = env.register(Market, ());
    let user = Address::generate(&env);
    let report = Report {
        asset: symbol_short!("NVDA"),
        context: BytesN::from_array(&env, &[0; 96]),
        report: Bytes::from_array(&env, &[42]),
        signatures: Vec::new(&env),
    };
    let prices = vec![
        &env,
        Prices {
            feed: market.clone(),
            reports: vec![&env, report],
        },
    ];
    T {
        bundle: BundleClient::new(&env, &env.register(Bundle, ())),
        market: MarketClient::new(&env, &market),
        args: (user.clone(), symbol_short!("NVDA")).into_val(&env),
        user,
        prices,
        env,
    }
}

/// The borrower signs once, for the bundle with the lender's call inside it.
#[test]
fn the_price_is_there_when_the_call_needs_it() {
    let t = setup();
    let borrow = symbol_short!("borrow");
    let call = |prices: &Vec<Prices>| {
        let inner = MockAuthInvoke {
            contract: &t.market.address,
            fn_name: "borrow",
            args: t.args.clone(),
            sub_invokes: &[],
        };
        let lender = t.market.address.clone();
        t.env.mock_auths(&[MockAuth {
            address: &t.user,
            invoke: &MockAuthInvoke {
                contract: &t.bundle.address,
                fn_name: "call",
                args: (&t.user, prices, &lender, &borrow, &t.args).into_val(&t.env),
                sub_invokes: &[inner],
            },
        }]);
        t.bundle
            .try_call(&t.user, prices, &lender, &borrow, &t.args)
    };
    assert!(call(&Vec::new(&t.env)).is_err());
    let out = call(&t.prices).unwrap().unwrap();
    assert_eq!(u32::try_from_val(&t.env, &out), Ok(42));
}

/// Prices go to every feed named, and one that is refused stops the whole call: the lender must not
/// go on with an older price than the borrower meant.
#[test]
fn every_feed_takes_its_prices_or_nothing_happens() {
    let t = setup();
    t.env.mock_all_auths();
    let second = MarketClient::new(&t.env, &t.env.register(Market, ()));
    let first = t.prices.get(0).unwrap();
    let call = |report: u8| {
        let mut r = first.reports.get(0).unwrap();
        r.report = Bytes::from_array(&t.env, &[report]);
        let other = Prices {
            feed: second.address.clone(),
            reports: vec![&t.env, r],
        };
        let prices = vec![&t.env, first.clone(), other];
        let lender = &t.market.address;
        let borrow = symbol_short!("borrow");
        t.bundle
            .try_call(&t.user, &prices, lender, &borrow, &t.args)
            .is_ok()
    };
    let nvda = symbol_short!("NVDA");
    assert!(!call(0));
    assert_eq!((t.market.price(&nvda), second.price(&nvda)), (None, None));
    assert!(call(43));
    assert_eq!(
        (t.market.price(&nvda), second.price(&nvda)),
        (Some(42), Some(43))
    );
}

/// A signature for the bundle alone does not reach the lender, and then no price is left behind.
#[test]
fn a_call_the_user_did_not_sign_does_nothing() {
    let t = setup();
    let borrow = symbol_short!("borrow");
    let lender = &t.market.address;
    t.env.mock_auths(&[MockAuth {
        address: &t.user,
        invoke: &MockAuthInvoke {
            contract: &t.bundle.address,
            fn_name: "call",
            args: (&t.user, &t.prices, lender, &borrow, &t.args).into_val(&t.env),
            sub_invokes: &[],
        },
    }]);
    let r = t
        .bundle
        .try_call(&t.user, &t.prices, lender, &borrow, &t.args);
    assert!(r.is_err());
    assert_eq!(t.market.price(&symbol_short!("NVDA")), None);
}
