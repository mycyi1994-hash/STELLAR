extern crate std;
use super::*;
use orbit7_navfeed::{
    Asset, MarketStatus, NavFeed, NavFeedClient, Reported, Scales, Shares, Split, Stock, Unit,
    Verdict, ONE,
};
use soroban_sdk::{
    testutils::{Address as _, MockAuth, MockAuthInvoke},
    vec, Address, Env, IntoVal, Symbol, Vec,
};

/// A guard that passes AAPL at $340 and has applied the split the test gave it (none at first).
#[contract]
struct Guard;

#[contractimpl]
impl Guard {
    pub fn set_split(env: Env, split: Split) {
        env.storage().instance().set(&0u32, &split);
    }
    pub fn scales(env: Env, _asset: Symbol) -> Scales {
        let one = Split { n: 1, d: 1 };
        Scales {
            check: env.storage().instance().get(&0u32).unwrap_or(one),
            witness: one,
        }
    }
    pub fn verdict(env: Env, _assets: Vec<Symbol>) -> Verdict {
        Verdict {
            reason: 0,
            prices: vec![&env, 340 * ONE],
            checks: vec![&env, 340 * ONE],
            gaps: vec![&env, 0],
            source_times: vec![&env, 700],
            max_gap_bps: 0,
            oldest_source: 700,
            primary_confirmed: 1_015,
            oldest_confirmed: 1_012,
            check_oldest_source: 700,
            market: MarketStatus {
                state: 0,
                stretch_open: 600,
                closes_at: 5_000,
                next_open: 0,
                regular_open: 600,
                last_regular_open: 600,
            },
        }
    }
}

struct T {
    admin: Address,
    ratio: TestRatioClient<'static>,
    guard: GuardClient<'static>,
    feed: NavFeedClient<'static>,
    token: Address,
}

/// The real `NavFeed` over a test token counted in today's shares, which this contract reports,
/// with the limits the testnet run uses: 0.9 to 1.2 shares in the guard's unit.
fn setup() -> T {
    let env = Env::default();
    env.mock_all_auths();
    let admin = Address::generate(&env);
    let ratio = TestRatioClient::new(&env, &env.register(TestRatio, (admin.clone(), ONE_SHARE)));
    let guard = GuardClient::new(&env, &env.register(Guard, ()));
    let token = Address::generate(&env);
    let stocks = vec![
        &env,
        Stock {
            token: token.clone(),
            ticker: Symbol::new(&env, "AAPL"),
            shares: Shares::Reported(Reported {
                by: ratio.address.clone(),
                min: 9_000_000,
                max: 12_000_000,
            }),
            unit: Unit::Share,
        },
    ];
    let none: Option<Address> = None;
    let dollars: Vec<Address> = Vec::new(&env);
    let feed = NavFeedClient::new(
        &env,
        &env.register(NavFeed, (none, dollars, guard.address.clone(), stocks)),
    );
    T {
        admin,
        ratio,
        guard,
        feed,
        token,
    }
}

impl T {
    fn price(&self) -> Option<i128> {
        self.feed
            .lastprice(&Asset::Stellar(self.token.clone()))
            .map(|p| p.price)
    }
}

#[test]
fn answers_for_any_number_of_tokens() {
    let t = setup();
    assert_eq!(t.ratio.per_token(), ONE_SHARE);
    assert_eq!(t.ratio.convert_to_assets(&ONE_SHARE), ONE_SHARE);
    t.ratio.set(&(10 * ONE_SHARE));
    assert_eq!(t.ratio.convert_to_assets(&ONE_SHARE), 10 * ONE_SHARE);
    assert_eq!(
        t.ratio.convert_to_assets(&(ONE_SHARE / 4)),
        10 * ONE_SHARE / 4
    );
    assert_eq!(t.ratio.admin(), t.admin);
}

/// The run on testnet, in the order it happens there and in the other: the token counts a ten
/// for one split before the guard does, or after it. While only one has, `NavFeed` has no price,
/// and once both have, a token is worth what it was.
#[test]
fn navfeed_has_no_price_while_only_the_token_or_only_the_guard_has_counted_a_split() {
    let ten = Split { n: 10, d: 1 };
    let one = Split { n: 1, d: 1 };

    let t = setup();
    assert_eq!(t.price(), Some(340 * ONE));
    t.ratio.set(&(10 * ONE_SHARE));
    assert_eq!(t.price(), None);
    t.guard.set_split(&ten);
    assert_eq!(t.price(), Some(340 * ONE));

    let t = setup();
    t.guard.set_split(&ten);
    assert_eq!(t.price(), None);
    t.ratio.set(&(10 * ONE_SHARE));
    assert_eq!(t.price(), Some(340 * ONE));

    // The split called off on the token's side alone, as the testnet run ends: back to no price,
    // and to the old one when the guard's ratio is what it was.
    t.ratio.set(&ONE_SHARE);
    assert_eq!(t.price(), None);
    t.guard.set_split(&one);
    assert_eq!(t.price(), Some(340 * ONE));
}

#[test]
fn only_the_admin_changes_the_number() {
    let env = Env::default();
    let admin = Address::generate(&env);
    let other = Address::generate(&env);
    let ratio = TestRatioClient::new(&env, &env.register(TestRatio, (admin.clone(), ONE_SHARE)));
    let as_signer = |who: &Address| {
        ratio
            .mock_auths(&[MockAuth {
                address: who,
                invoke: &MockAuthInvoke {
                    contract: &ratio.address,
                    fn_name: "set",
                    args: (2 * ONE_SHARE,).into_val(&env),
                    sub_invokes: &[],
                },
            }])
            .try_set(&(2 * ONE_SHARE))
    };
    assert!(as_signer(&other).is_err());
    assert_eq!(ratio.per_token(), ONE_SHARE);
    assert!(as_signer(&admin).is_ok());
    assert_eq!(ratio.per_token(), 2 * ONE_SHARE);
}

#[test]
fn a_token_stands_for_more_than_no_shares() {
    let env = Env::default();
    env.mock_all_auths();
    let admin = Address::generate(&env);
    let ratio = TestRatioClient::new(&env, &env.register(TestRatio, (admin, ONE_SHARE)));
    let refused = |e: Error| Err(Ok(soroban_sdk::Error::from(e)));
    assert_eq!(ratio.try_set(&0), refused(Error::NotPositive));
    assert_eq!(ratio.try_set(&-5), refused(Error::NotPositive));
    assert_eq!(ratio.per_token(), ONE_SHARE);
    assert_eq!(
        ratio.try_convert_to_assets(&i128::MAX),
        Err(Ok(soroban_sdk::Error::from(Error::TooLarge)))
    );
}

#[test]
#[should_panic(expected = "Error(Contract, #1)")]
fn refuses_to_be_deployed_standing_for_no_shares() {
    let env = Env::default();
    let admin = Address::generate(&env);
    env.register(TestRatio, (admin, 0i128));
}
