extern crate std;

use super::*;
use soroban_sdk::{testutils::Address as _, testutils::Ledger, vec};

/// A vault whose `nav_info` the test sets.
#[contract]
struct FakeVault;

#[contractimpl]
impl FakeVault {
    pub fn set(env: Env, info: NavInfo) {
        env.storage().instance().set(&0u32, &info);
    }
    pub fn nav_info(env: Env) -> NavInfo {
        env.storage().instance().get(&0u32).unwrap()
    }
    pub fn set_pays(env: Env, usd_per_share: i128) {
        env.storage().instance().set(&1u32, &usd_per_share);
    }
    /// Make `quote_sell` fail.
    pub fn set_fails(env: Env, fails: bool) {
        env.storage().instance().set(&2u32, &fails);
    }
    /// Dollars for one sMAG7 (all NavFeed asks for): NAV less a 0.30% fee, unless the test set
    /// what the pool pays.
    pub fn quote_sell(env: Env, shares: i128) -> i128 {
        assert_eq!(shares, ONE_SHARE);
        if env.storage().instance().get(&2u32).unwrap_or(false) {
            panic_with_error!(&env, Error::InvalidConfig);
        }
        let nav: NavInfo = env.storage().instance().get(&0u32).unwrap();
        env.storage()
            .instance()
            .get(&1u32)
            .unwrap_or(nav.nav / 10 - nav.nav / 10 * 30 / 10_000)
    }
}

fn info(live: bool, nav: i128, blocked_by: u32) -> NavInfo {
    NavInfo {
        nav,
        oldest_source_time: 1_000,
        oldest_check: 1_010,
        max_gap_bps: 40,
        stretch_open: 900,
        live,
        blocked_by,
        state: if blocked_by == 4 { 1 } else { 0 },
        next_open: 0,
        closes_at: 5_000,
        tradable: live,
    }
}

/// A guard that passes AAPL at $150 and NVDA at $200, or answers what the test set: a reason, or a
/// failure (mode 1).
#[contract]
struct FakeGuard;

#[contractimpl]
impl FakeGuard {
    pub fn set(env: Env, reason: u32, fails: bool) {
        env.storage().instance().set(&0u32, &(reason, fails));
    }
    /// The split the guard has applied, for every stock. None makes `scales` fail.
    pub fn set_split(env: Env, split: Option<Split>) {
        env.storage().instance().set(&1u32, &split);
    }
    pub fn scales(env: Env, _asset: Symbol) -> Scales {
        let one = Split { n: 1, d: 1 };
        match env.storage().instance().get(&1u32).unwrap_or(Some(one)) {
            Some(check) => Scales {
                check,
                witness: one,
            },
            None => panic_with_error!(&env, Error::InvalidConfig),
        }
    }
    pub fn verdict(env: Env, assets: Vec<Symbol>) -> Verdict {
        let (reason, fails) = env.storage().instance().get(&0u32).unwrap_or((0u32, false));
        if fails {
            panic_with_error!(&env, Error::InvalidConfig);
        }
        assert_eq!(assets.len(), 1);
        let aapl = assets.get(0) == Some(Symbol::new(&env, "AAPL"));
        Verdict {
            reason,
            prices: vec![&env, if aapl { 150 * ONE } else { 200 * ONE }],
            checks: vec![&env, 150 * ONE],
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
                regular_open: 0,
                last_regular_open: 0,
            },
        }
    }
}

struct T {
    env: Env,
    vault: Address,
    guard: Address,
    aapl: Address,
    nvda: Address,
    usdc: Address,
    feed: NavFeedClient<'static>,
}

fn stock(env: &Env, token: &Address, ticker: &str) -> Stock {
    Stock {
        token: token.clone(),
        ticker: Symbol::new(env, ticker),
        shares: Shares::One,
        unit: Unit::Token,
    }
}

/// A feed for `vault` and dollars only.
fn feed_for(t: &T, vault: &Address) -> NavFeedClient<'static> {
    let args = (
        Some(vault.clone()),
        vec![&t.env, t.usdc.clone()],
        t.guard.clone(),
        Vec::<Stock>::new(&t.env),
    );
    NavFeedClient::new(&t.env, &t.env.register(NavFeed, args))
}

fn setup(i: NavInfo) -> T {
    let env = Env::default();
    env.ledger().set_timestamp(1_020);
    let vault = env.register(FakeVault, ());
    FakeVaultClient::new(&env, &vault).set(&i);
    let usdc = Address::generate(&env);
    let guard = env.register(FakeGuard, ());
    let (aapl, nvda) = (Address::generate(&env), Address::generate(&env));
    let stocks = vec![&env, stock(&env, &aapl, "AAPL"), stock(&env, &nvda, "NVDA")];
    let feed_id = env.register(
        NavFeed,
        (
            Some(vault.clone()),
            vec![&env, usdc.clone()],
            guard.clone(),
            stocks,
        ),
    );
    let feed = NavFeedClient::new(&env, &feed_id);
    T {
        env,
        vault,
        guard,
        aapl,
        nvda,
        usdc,
        feed,
    }
}

#[test]
fn prices_smag7_at_what_the_vault_pays_with_the_oldest_confirmation() {
    // NAV 101.25, fee 0.30%: one sMAG7 fetches $100.94625.
    let t = setup(info(true, 10_125_000_000, 0));
    assert_eq!(
        t.feed.lastprice(&Asset::Stellar(t.vault.clone())),
        Some(PriceData {
            price: 10_094_625_000,
            timestamp: 1_010
        })
    );
}

#[test]
fn a_short_pool_is_valued_at_what_it_pays_not_at_nav() {
    let t = setup(info(true, 100 * ONE, 0));
    FakeVaultClient::new(&t.env, &t.vault).set_pays(&(80 * ONE_SHARE));
    assert_eq!(
        t.feed
            .lastprice(&Asset::Stellar(t.vault.clone()))
            .map(|p| p.price),
        Some(80 * ONE)
    );
    // A pool with nothing left gives no price.
    FakeVaultClient::new(&t.env, &t.vault).set_pays(&0);
    assert_eq!(t.feed.lastprice(&Asset::Stellar(t.vault.clone())), None);
}

#[test]
fn no_price_while_the_guard_refuses() {
    for code in [4u32, 5, 9] {
        let t = setup(info(false, 10_125_000_000, code));
        assert_eq!(
            t.feed.lastprice(&Asset::Stellar(t.vault.clone())),
            None,
            "blocked by {code}"
        );
    }
}

#[test]
fn no_price_for_a_non_positive_nav() {
    let t = setup(info(true, 0, 0));
    assert_eq!(t.feed.lastprice(&Asset::Stellar(t.vault.clone())), None);
}

#[test]
fn a_price_too_large_to_scale_is_no_price() {
    let t = setup(info(true, 100 * ONE, 0));
    FakeVaultClient::new(&t.env, &t.vault).set_pays(&i128::MAX);
    assert_eq!(t.feed.lastprice(&Asset::Stellar(t.vault.clone())), None);
}

/// A vault whose reads fail (a broken guard behind it) gives a lender no price; the feed itself
/// never fails, so a lending pool can still act on its other reserves.
#[test]
fn a_failing_vault_is_no_price() {
    let t = setup(info(true, 100 * ONE, 0));
    // `nav_info` fails: no storage behind a fresh contract of the fake.
    let broken = t.env.register(FakeVault, ());
    let feed = feed_for(&t, &broken);
    assert_eq!(feed.lastprice(&Asset::Stellar(broken)), None);
    assert_eq!(
        feed.lastprice(&Asset::Stellar(t.usdc.clone()))
            .unwrap()
            .price,
        ONE
    );
    // `quote_sell` fails although `nav_info` answers live.
    let failing_quote = t.env.register(FakeVault, ());
    FakeVaultClient::new(&t.env, &failing_quote).set(&info(true, 100 * ONE, 0));
    FakeVaultClient::new(&t.env, &failing_quote).set_fails(&true);
    let feed = feed_for(&t, &failing_quote);
    assert_eq!(feed.lastprice(&Asset::Stellar(failing_quote)), None);
}

#[test]
fn dollars_are_one_and_everything_else_is_unknown() {
    let t = setup(info(true, 100 * ONE, 0));
    assert_eq!(
        t.feed.lastprice(&Asset::Stellar(t.usdc.clone())),
        Some(PriceData {
            price: ONE,
            timestamp: 1_020
        })
    );
    assert_eq!(
        t.feed.lastprice(&Asset::Stellar(Address::generate(&t.env))),
        None
    );
    assert_eq!(
        t.feed.lastprice(&Asset::Other(Symbol::new(&t.env, "AAPL"))),
        None
    );
}

#[test]
fn describes_itself() {
    let t = setup(info(true, 100 * ONE, 0));
    assert_eq!(t.feed.decimals(), 8);
    assert_eq!(t.feed.resolution(), 30);
    assert_eq!(t.feed.base(), Asset::Other(Symbol::new(&t.env, "USD")));
    assert_eq!(
        t.feed.assets(),
        vec![
            &t.env,
            Asset::Stellar(t.vault.clone()),
            Asset::Stellar(t.usdc.clone()),
            Asset::Stellar(t.aapl.clone()),
            Asset::Stellar(t.nvda.clone())
        ]
    );
}

/// A lender lists a stock token by its address and gets the guard's price for its ticker, stamped
/// with the time its sources last confirmed it.
#[test]
fn a_stock_token_is_priced_by_its_ticker() {
    let t = setup(info(true, 100 * ONE, 0));
    let price = |a: &Address| t.feed.lastprice(&Asset::Stellar(a.clone()));
    assert_eq!(
        price(&t.aapl),
        Some(PriceData {
            price: 150 * ONE,
            timestamp: 1_012
        })
    );
    assert_eq!(price(&t.nvda).unwrap().price, 200 * ONE);
}

#[test]
fn a_stock_token_has_no_price_while_the_guard_refuses_or_fails() {
    let t = setup(info(true, 100 * ONE, 0));
    let guard = FakeGuardClient::new(&t.env, &t.guard);
    for code in [4u32, 5, 9, 19, 24] {
        guard.set(&code, &false);
        assert_eq!(t.feed.lastprice(&Asset::Stellar(t.aapl.clone())), None);
    }
    guard.set(&0, &true);
    assert_eq!(t.feed.lastprice(&Asset::Stellar(t.aapl.clone())), None);
    // The lender's other reserves keep their prices.
    assert!(t.feed.lastprice(&Asset::Stellar(t.usdc.clone())).is_some());
}

/// A stock token that knows how many shares its holders have: a SEP-56 vault, or an issuer's token.
#[contract]
struct FakeRatio;

#[contractimpl]
impl FakeRatio {
    pub fn set(env: Env, shares_per_token: i128) {
        env.storage().instance().set(&0u32, &shares_per_token);
    }
    pub fn convert_to_assets(env: Env, shares: i128) -> i128 {
        let ratio: i128 = env.storage().instance().get(&0u32).unwrap();
        shares * ratio / ONE_SHARE
    }
}

/// Dividends paid in shares, and a split, raise what one token is worth. A ratio out of bounds, or
/// none at all, is no price: a broken or hostile token contract cannot invent collateral.
#[test]
fn a_token_that_stands_for_more_than_a_share_is_priced_by_its_ratio() {
    let t = setup(info(true, 100 * ONE, 0));
    let token = t.env.register(FakeRatio, ());
    let ratio = FakeRatioClient::new(&t.env, &token);
    let listed = Stock {
        shares: Shares::Reported(Reported {
            by: token.clone(),
            min: ONE_SHARE,
            max: 3 * ONE_SHARE,
        }),
        ..stock(&t.env, &token, "AAPL")
    };
    let args = (
        None::<Address>,
        Vec::<Address>::new(&t.env),
        t.guard.clone(),
        vec![&t.env, listed],
    );
    let feed = NavFeedClient::new(&t.env, &t.env.register(NavFeed, args));
    let price = || {
        feed.lastprice(&Asset::Stellar(token.clone()))
            .map(|p| p.price)
    };
    // No answer yet.
    assert_eq!(price(), None);
    ratio.set(&ONE_SHARE);
    assert_eq!(price(), Some(150 * ONE));
    ratio.set(&10_042_000); // 0.42% of dividends reinvested
    assert_eq!(price(), Some(15_063_000_000));
    ratio.set(&(3 * ONE_SHARE));
    assert_eq!(price(), Some(450 * ONE));
    for bad in [3 * ONE_SHARE + 1, ONE_SHARE - 1, 0, -ONE_SHARE] {
        ratio.set(&bad);
        assert_eq!(price(), None, "{bad}");
    }
}

#[test]
fn limits_that_hold_nothing_are_refused() {
    for (min, max) in [(0, 1), (-1, 1), (2, 1)] {
        let deployed = std::panic::catch_unwind(|| {
            register_with(|t| {
                let shares = Shares::Reported(Reported {
                    by: t.guard.clone(),
                    min,
                    max,
                });
                vec![
                    &t.env,
                    Stock {
                        shares,
                        ..stock(&t.env, &t.aapl, "AAPL")
                    },
                ]
            })
        });
        assert!(deployed.is_err());
    }
}

/// SEP-40 asks for `price` and `prices` too: they answer from the current price.
#[test]
fn sep40_price_and_prices_answer_from_the_current_price() {
    let t = setup(info(true, 100 * ONE, 0));
    let aapl = Asset::Stellar(t.aapl.clone());
    let now = t.feed.lastprice(&aapl).unwrap();
    assert_eq!(t.feed.prices(&aapl, &3), Some(vec![&t.env, now.clone()]));
    assert_eq!(t.feed.prices(&aapl, &0), None);
    assert_eq!(t.feed.price(&aapl, &1_012), Some(now));
    assert_eq!(t.feed.price(&aapl, &900), None);
    FakeGuardClient::new(&t.env, &t.guard).set(&4, &false);
    assert_eq!(t.feed.prices(&aapl, &3), None);
    assert_eq!(t.feed.price(&aapl, &1_012), None);
}

/// A lender that does not take sMAG7 needs no vault.
#[test]
fn a_feed_without_a_vault_prices_stocks_only() {
    let t = setup(info(true, 100 * ONE, 0));
    let args = (
        None::<Address>,
        vec![&t.env, t.usdc.clone()],
        t.guard.clone(),
        vec![&t.env, stock(&t.env, &t.aapl, "AAPL")],
    );
    let feed = NavFeedClient::new(&t.env, &t.env.register(NavFeed, args));
    assert_eq!(feed.vault(), None);
    assert_eq!(feed.assets().len(), 2);
    assert!(feed.lastprice(&Asset::Stellar(t.aapl.clone())).is_some());
    assert_eq!(feed.lastprice(&Asset::Stellar(t.vault.clone())), None);
}

fn register_with(pick: impl Fn(&T) -> Vec<Stock>) {
    let t = setup(info(true, 100 * ONE, 0));
    let args = (
        Some(t.vault.clone()),
        vec![&t.env, t.usdc.clone()],
        t.guard.clone(),
        pick(&t),
    );
    t.env.register(NavFeed, args);
}

#[test]
#[should_panic(expected = "Error(Contract, #1)")]
fn a_token_listed_twice_is_refused() {
    register_with(|t| {
        vec![
            &t.env,
            stock(&t.env, &t.aapl, "AAPL"),
            stock(&t.env, &t.aapl, "NVDA"),
        ]
    });
}

#[test]
#[should_panic(expected = "Error(Contract, #1)")]
fn a_dollar_is_not_a_stock() {
    register_with(|t| vec![&t.env, stock(&t.env, &t.usdc, "AAPL")]);
}

#[test]
#[should_panic(expected = "Error(Contract, #1)")]
fn the_vault_is_not_a_stock() {
    register_with(|t| vec![&t.env, stock(&t.env, &t.vault, "AAPL")]);
}

/// After a split the guard's price stays a token's that kept its value. A token that keeps its
/// count is worth that; one whose count split with the share is worth it divided by the split.
/// Here the guard's ratio and the token's count change in the same step. On chain they do not,
/// and between the two this price is off by the split (SECURITY.md).
#[test]
fn a_token_counted_in_shares_is_priced_by_the_split_the_guard_applied() {
    let t = setup(info(true, 100 * ONE, 0));
    let guard = FakeGuardClient::new(&t.env, &t.guard);
    let share = Address::generate(&t.env);
    let listed = Stock {
        unit: Unit::Share,
        ..stock(&t.env, &share, "AAPL")
    };
    let args = (
        None::<Address>,
        Vec::<Address>::new(&t.env),
        t.guard.clone(),
        vec![&t.env, listed, stock(&t.env, &t.aapl, "AAPL")],
    );
    let feed = NavFeedClient::new(&t.env, &t.env.register(NavFeed, args));
    let price = |token: &Address| {
        feed.lastprice(&Asset::Stellar(token.clone()))
            .map(|p| p.price)
    };
    // No split yet: both are $150.
    assert_eq!(
        (price(&share), price(&t.aapl)),
        (Some(150 * ONE), Some(150 * ONE))
    );
    for (n, d, per_share) in [
        (4, 1, 3_750_000_000),    // four for one
        (3, 2, 10_000_000_000),   // three for two
        (1, 10, 150_000_000_000), // one for ten
        (20, 1, 750_000_000),
    ] {
        guard.set_split(&Some(Split { n, d }));
        assert_eq!(price(&share), Some(per_share), "{n} for {d}");
        // The token that keeps its count never moves.
        assert_eq!(price(&t.aapl), Some(150 * ONE));
    }
    // A ratio that cannot be, or a guard that will not say: no price for the share, and the other
    // token is not asked about.
    guard.set_split(&Some(Split { n: 0, d: 1 }));
    assert_eq!((price(&share), price(&t.aapl)), (None, Some(150 * ONE)));
    guard.set_split(&None);
    assert_eq!((price(&share), price(&t.aapl)), (None, Some(150 * ONE)));
}

/// A token whose own contract reports today's shares (SEP-56) after a four-for-one split: four
/// shares, each a quarter of the guard's price. The price does not move.
#[test]
fn a_reported_ratio_that_counts_the_split_cancels_it() {
    let t = setup(info(true, 100 * ONE, 0));
    let token = t.env.register(FakeRatio, ());
    let listed = Stock {
        shares: Shares::Reported(Reported {
            by: token.clone(),
            min: ONE_SHARE,
            max: 25 * ONE_SHARE,
        }),
        unit: Unit::Share,
        ..stock(&t.env, &token, "AAPL")
    };
    let args = (
        None::<Address>,
        Vec::<Address>::new(&t.env),
        t.guard.clone(),
        vec![&t.env, listed],
    );
    let feed = NavFeedClient::new(&t.env, &t.env.register(NavFeed, args));
    let price = || {
        feed.lastprice(&Asset::Stellar(token.clone()))
            .map(|p| p.price)
    };
    FakeRatioClient::new(&t.env, &token).set(&ONE_SHARE);
    assert_eq!(price(), Some(150 * ONE));
    FakeRatioClient::new(&t.env, &token).set(&(4 * ONE_SHARE));
    FakeGuardClient::new(&t.env, &t.guard).set_split(&Some(Split { n: 4, d: 1 }));
    assert_eq!(price(), Some(150 * ONE));
}
