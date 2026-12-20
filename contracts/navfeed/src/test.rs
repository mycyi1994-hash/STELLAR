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
            panic_with_error!(&env, Error::Overflow);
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

struct T {
    env: Env,
    vault: Address,
    usdc: Address,
    feed: NavFeedClient<'static>,
}

fn setup(i: NavInfo) -> T {
    let env = Env::default();
    env.ledger().set_timestamp(1_020);
    let vault = env.register(FakeVault, ());
    FakeVaultClient::new(&env, &vault).set(&i);
    let usdc = Address::generate(&env);
    let feed_id = env.register(NavFeed, (vault.clone(), vec![&env, usdc.clone()]));
    let feed = NavFeedClient::new(&env, &feed_id);
    T {
        env,
        vault,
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
    let feed = NavFeedClient::new(
        &t.env,
        &t.env
            .register(NavFeed, (broken.clone(), vec![&t.env, t.usdc.clone()])),
    );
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
    let feed = NavFeedClient::new(
        &t.env,
        &t.env.register(
            NavFeed,
            (failing_quote.clone(), vec![&t.env, t.usdc.clone()]),
        ),
    );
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
            Asset::Stellar(t.usdc.clone())
        ]
    );
}
