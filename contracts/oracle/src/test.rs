extern crate std;
use super::*;
use soroban_sdk::{
    symbol_short,
    testutils::{storage::Instance as _, Address as _, Ledger},
    vec, Env,
};

/// Stand-ins for the three oracles. Each answers as the contract on Stellar testnet does, as far
/// as `OracleSource` reads it, and says whatever a test tells it to.
pub(crate) mod mock {
    pub mod chainlink {
        use crate::Round;
        use soroban_sdk::{contract, contracterror, contractimpl, BytesN, Env};

        #[contracterror]
        #[derive(Copy, Clone, Debug, Eq, PartialEq)]
        #[repr(u32)]
        pub enum ProxyReadError {
            NoDataPresent = 50,
            InvalidDecimals = 51,
        }

        #[contract]
        pub struct Proxy;

        #[contractimpl]
        impl Proxy {
            /// Keep `round` as the feed's latest. Its answer has 18 decimals.
            pub fn set(env: Env, data_id: BytesN<32>, round: Round) {
                env.storage().persistent().set(&data_id, &round);
            }

            pub fn forget(env: Env, data_id: BytesN<32>) {
                env.storage().persistent().remove(&data_id);
            }

            /// Answers at 18 decimals only, so a test fails if the source asks for anything else.
            pub fn latest_round(
                env: Env,
                data_id: BytesN<32>,
                decimals: u32,
            ) -> Result<Round, ProxyReadError> {
                if decimals != 18 {
                    return Err(ProxyReadError::InvalidDecimals);
                }
                env.storage()
                    .persistent()
                    .get(&data_id)
                    .ok_or(ProxyReadError::NoDataPresent)
            }
        }
    }

    pub mod redstone {
        use crate::RedStonePrice;
        use soroban_sdk::{contract, contractimpl, Env, String};

        #[contract]
        pub struct Adapter;

        #[contractimpl]
        impl Adapter {
            pub fn set(env: Env, feed_id: String, data: RedStonePrice) {
                env.storage().persistent().set(&feed_id, &data);
            }

            pub fn forget(env: Env, feed_id: String) {
                env.storage().persistent().remove(&feed_id);
            }

            /// Fails on a feed it has no price for, as the live adapter does.
            pub fn read_price_data_for_feed(env: Env, feed_id: String) -> RedStonePrice {
                env.storage().persistent().get(&feed_id).unwrap()
            }
        }
    }

    pub mod sep40 {
        use crate::{Asset, Sep40Price};
        use soroban_sdk::{contract, contractimpl, symbol_short, Env, Symbol};

        #[contract]
        pub struct Oracle;

        #[contractimpl]
        impl Oracle {
            pub fn set_decimals(env: Env, decimals: u32) {
                env.storage()
                    .instance()
                    .set(&symbol_short!("decimals"), &decimals);
            }

            pub fn set(env: Env, asset: Symbol, data: Sep40Price) {
                env.storage().persistent().set(&asset, &data);
            }

            pub fn forget(env: Env, asset: Symbol) {
                env.storage().persistent().remove(&asset);
            }

            /// None for an asset it has no price for, as Reflector answers.
            pub fn lastprice(env: Env, asset: Asset) -> Option<Sep40Price> {
                match asset {
                    Asset::Other(s) => env.storage().persistent().get(&s),
                    Asset::Stellar(_) => None,
                }
            }

            /// Fails until a test has set them.
            pub fn decimals(env: Env) -> u32 {
                env.storage()
                    .instance()
                    .get(&symbol_short!("decimals"))
                    .unwrap()
            }
        }
    }

    /// A contract that answers every question with the wrong kind of value.
    pub mod wrong {
        use crate::Asset;
        use soroban_sdk::{contract, contractimpl, BytesN, Env, String};

        #[contract]
        pub struct Wrong;

        #[contractimpl]
        impl Wrong {
            pub fn latest_round(_env: Env, _data_id: BytesN<32>, _decimals: u32) -> u32 {
                7
            }

            pub fn read_price_data_for_feed(_env: Env, _feed_id: String) -> u32 {
                7
            }

            pub fn lastprice(_env: Env, _asset: Asset) -> u32 {
                7
            }

            pub fn decimals(_env: Env) -> u32 {
                8
            }
        }
    }
}

use mock::chainlink::{Proxy, ProxyClient};
use mock::redstone::{Adapter, AdapterClient};
use mock::sep40::{Oracle, OracleClient};
use mock::wrong::Wrong;

// Tuesday 22 Dec 2026 08:00 UTC.
pub(crate) const NOW: u64 = 1_797_926_400;
/// One dollar with `DECIMALS`.
pub(crate) const P: i128 = 100_000_000;

pub(crate) fn env() -> Env {
    let env = Env::default();
    env.ledger().set_timestamp(NOW);
    env
}

pub(crate) fn sym(env: &Env, s: &str) -> Symbol {
    Symbol::new(env, s)
}

pub(crate) fn text(env: &Env, s: &str) -> String {
    String::from_str(env, s)
}

/// A Chainlink data id that stands for `ticker` in these tests.
pub(crate) fn data_id(env: &Env, ticker: &str) -> BytesN<32> {
    let mut id = [0u8; 32];
    id[..ticker.len()].copy_from_slice(ticker.as_bytes());
    BytesN::from_array(env, &id)
}

pub(crate) fn chainlink_feeds(env: &Env, tickers: &[&str]) -> Vec<Feed> {
    let mut out = Vec::new(env);
    for t in tickers {
        out.push_back(Feed {
            asset: sym(env, t),
            lookup: Lookup::Chainlink(data_id(env, t)),
        });
    }
    out
}

pub(crate) fn redstone_feeds(env: &Env, tickers: &[&str]) -> Vec<Feed> {
    let mut out = Vec::new(env);
    for t in tickers {
        out.push_back(Feed {
            asset: sym(env, t),
            lookup: Lookup::RedStone(text(env, t)),
        });
    }
    out
}

pub(crate) fn sep40_feeds(env: &Env, tickers: &[&str]) -> Vec<Feed> {
    let mut out = Vec::new(env);
    for t in tickers {
        out.push_back(Feed {
            asset: sym(env, t),
            lookup: Lookup::Sep40(sym(env, t)),
        });
    }
    out
}

/// The age after which the sources of these tests give no price: the guard's limit for a signed one.
pub(crate) const MAX_AGE: u64 = 26 * 3_600;

pub(crate) fn source(env: &Env, oracle: &Address, feeds: Vec<Feed>) -> OracleSourceClient<'static> {
    source_until(env, oracle, feeds, MAX_AGE)
}

/// A source that gives no price older than `max_age`.
pub(crate) fn source_until(
    env: &Env,
    oracle: &Address,
    feeds: Vec<Feed>,
    max_age: u64,
) -> OracleSourceClient<'static> {
    let name = text(env, "An oracle");
    OracleSourceClient::new(
        env,
        &env.register(OracleSource, (name, oracle.clone(), feeds, max_age)),
    )
}

/// `whole * 10^zeros` as a 256-bit number.
fn i256(env: &Env, whole: i128, zeros: u32) -> I256 {
    I256::from_i128(env, whole).mul(&I256::from_i128(env, 10).pow(zeros))
}

/// The quote of one ticker.
fn one(s: &OracleSourceClient, ticker: &str) -> Quote {
    s.quotes(&vec![&s.env, sym(&s.env, ticker)]).get(0).unwrap()
}

fn good(price: i128, source_time: u64, round: u128) -> Quote {
    Quote {
        price,
        source_time,
        round,
        checked_at: NOW,
    }
}

// ---- Chainlink ------------------------------------------------------------------------------

struct Cl {
    env: Env,
    proxy: ProxyClient<'static>,
    source: OracleSourceClient<'static>,
}

impl Cl {
    fn new() -> Cl {
        let env = env();
        let proxy = ProxyClient::new(&env, &env.register(Proxy, ()));
        let source = source(&env, &proxy.address, chainlink_feeds(&env, &["BTC", "XLM"]));
        Cl { env, proxy, source }
    }

    fn set(&self, ticker: &str, answer: I256, round_id: u64, timestamp: u64) {
        self.proxy.set(
            &data_id(&self.env, ticker),
            &Round {
                answer,
                round_id,
                timestamp,
            },
        );
    }
}

#[test]
fn chainlink_answers_come_down_from_18_decimals_to_8() {
    let t = Cl::new();
    // The two answers the proxy on testnet gave on 22 Dec 2026.
    let btc = I256::from_i128(&t.env, 44_678_412_741_785_940_000_000);
    let xlm = I256::from_i128(&t.env, 110_239_799_342_592_800);
    t.set("BTC", btc, 2_642, NOW - 2_523);
    t.set("XLM", xlm, 4_654, NOW - 5_523);
    assert_eq!(
        t.source
            .quotes(&vec![&t.env, sym(&t.env, "XLM"), sym(&t.env, "BTC")]),
        vec![
            &t.env,
            good(11_023_979, NOW - 5_523, 4_654),
            good(4_467_841_274_178, NOW - 2_523, 2_642),
        ]
    );
}

#[test]
fn chainlink_answer_that_does_not_fit_is_no_price() {
    let t = Cl::new();
    // The largest answer that still fits once it has 8 decimals, and the next one up.
    let most = I256::from_i128(&t.env, i128::MAX).mul(&i256(&t.env, 1, 10));
    t.set("BTC", most.clone(), 1, NOW);
    assert_eq!(one(&t.source, "BTC"), good(i128::MAX, NOW, 1));
    t.set("BTC", most.add(&i256(&t.env, 1, 10)), 2, NOW);
    assert_eq!(one(&t.source, "BTC"), EMPTY);
    t.set("BTC", I256::max_value(&t.env), 3, NOW);
    assert_eq!(one(&t.source, "BTC"), EMPTY);
    t.set("BTC", I256::min_value(&t.env), 4, NOW);
    assert_eq!(one(&t.source, "BTC"), EMPTY);
}

#[test]
fn chainlink_answer_that_is_not_positive_is_no_price() {
    let t = Cl::new();
    t.set("BTC", i256(&t.env, 0, 0), 1, NOW);
    assert_eq!(one(&t.source, "BTC"), EMPTY);
    t.set("BTC", i256(&t.env, -44_678, 18), 2, NOW);
    assert_eq!(one(&t.source, "BTC"), EMPTY);
    // Less than the smallest price 8 decimals can show.
    t.set("BTC", i256(&t.env, 9_999_999_999, 0), 3, NOW);
    assert_eq!(one(&t.source, "BTC"), EMPTY);
    t.set("BTC", i256(&t.env, 1, 10), 4, NOW);
    assert_eq!(one(&t.source, "BTC"), good(1, NOW, 4));
}

#[test]
fn chainlink_feed_with_no_data_is_no_price_and_the_others_still_answer() {
    let t = Cl::new();
    t.set("XLM", i256(&t.env, 11, 16), 9, NOW - 60);
    // The proxy fails on BTC with its own error 50. The source does not.
    assert!(t
        .proxy
        .try_latest_round(&data_id(&t.env, "BTC"), &18)
        .is_err());
    assert_eq!(
        t.source
            .quotes(&vec![&t.env, sym(&t.env, "BTC"), sym(&t.env, "XLM")]),
        vec![&t.env, EMPTY, good(11 * P / 100, NOW - 60, 9)]
    );
}

#[test]
fn chainlink_answer_from_the_future_is_no_price() {
    let t = Cl::new();
    t.set("BTC", i256(&t.env, 44_678, 18), 1, NOW + 1);
    assert_eq!(one(&t.source, "BTC"), EMPTY);
    t.set("BTC", i256(&t.env, 44_678, 18), 1, NOW);
    assert_eq!(one(&t.source, "BTC"), good(44_678 * P, NOW, 1));
}

// ---- RedStone -------------------------------------------------------------------------------

struct Rs {
    env: Env,
    adapter: AdapterClient<'static>,
    source: OracleSourceClient<'static>,
}

impl Rs {
    fn new() -> Rs {
        let env = env();
        let adapter = AdapterClient::new(&env, &env.register(Adapter, ()));
        let source = source(
            &env,
            &adapter.address,
            redstone_feeds(&env, &["BTC", "XLM"]),
        );
        Rs {
            env,
            adapter,
            source,
        }
    }

    /// The adapter holds `price`, signed at `millis`.
    fn set(&self, ticker: &str, price: U256, millis: u64) {
        self.adapter.set(
            &text(&self.env, ticker),
            &RedStonePrice {
                package_timestamp: millis,
                price,
                write_timestamp: millis + 7_000,
            },
        );
    }
}

#[test]
fn redstone_prices_keep_their_8_decimals_and_times_become_seconds() {
    let t = Rs::new();
    // What the adapter on testnet held for BTC on 22 Dec 2026, with a time that is not a whole
    // second.
    let millis = (NOW - 2_542) * 1_000 + 999;
    t.set("BTC", U256::from_u128(&t.env, 4_472_340_843_020), millis);
    assert_eq!(
        one(&t.source, "BTC"),
        good(4_472_340_843_020, NOW - 2_542, millis as u128)
    );
}

#[test]
fn redstone_price_that_does_not_fit_or_is_zero_is_no_price() {
    let t = Rs::new();
    let millis = NOW * 1_000;
    t.set("BTC", U256::from_u128(&t.env, i128::MAX as u128), millis);
    assert_eq!(one(&t.source, "BTC"), good(i128::MAX, NOW, millis as u128));
    t.set(
        "BTC",
        U256::from_u128(&t.env, i128::MAX as u128 + 1),
        millis,
    );
    assert_eq!(one(&t.source, "BTC"), EMPTY);
    t.set("BTC", U256::from_u128(&t.env, u128::MAX), millis);
    assert_eq!(one(&t.source, "BTC"), EMPTY);
    t.set("BTC", U256::from_u32(&t.env, 1).shl(200), millis);
    assert_eq!(one(&t.source, "BTC"), EMPTY);
    t.set("BTC", U256::from_u32(&t.env, 0), millis);
    assert_eq!(one(&t.source, "BTC"), EMPTY);
}

#[test]
fn redstone_feed_the_adapter_fails_on_is_no_price() {
    let t = Rs::new();
    t.set("XLM", U256::from_u128(&t.env, 11_017_646), NOW * 1_000);
    assert!(t
        .adapter
        .try_read_price_data_for_feed(&text(&t.env, "BTC"))
        .is_err());
    assert_eq!(one(&t.source, "BTC"), EMPTY);
    assert_eq!(
        one(&t.source, "XLM"),
        good(11_017_646, NOW, NOW as u128 * 1_000)
    );
}

#[test]
fn redstone_price_from_the_future_is_no_price() {
    let t = Rs::new();
    let price = U256::from_u128(&t.env, 11_017_646);
    t.set("XLM", price.clone(), (NOW + 1) * 1_000);
    assert_eq!(one(&t.source, "XLM"), EMPTY);
    // Later in this second is not the future: ledger time has whole seconds only.
    t.set("XLM", price, NOW * 1_000 + 999);
    assert_eq!(one(&t.source, "XLM").source_time, NOW);
}

// ---- SEP-40 ---------------------------------------------------------------------------------

struct Rf {
    env: Env,
    oracle: OracleClient<'static>,
    source: OracleSourceClient<'static>,
}

impl Rf {
    /// A SEP-40 oracle that says its prices have `decimals`, or fails when asked if None.
    fn new(decimals: Option<u32>) -> Rf {
        let env = env();
        let oracle = OracleClient::new(&env, &env.register(Oracle, ()));
        if let Some(d) = decimals {
            oracle.set_decimals(&d);
        }
        let source = source(&env, &oracle.address, sep40_feeds(&env, &["BTC", "XLM"]));
        Rf {
            env,
            oracle,
            source,
        }
    }

    fn set(&self, ticker: &str, price: i128, timestamp: u64) {
        self.oracle
            .set(&sym(&self.env, ticker), &Sep40Price { price, timestamp });
    }
}

#[test]
fn sep40_prices_are_brought_to_8_decimals_from_more_and_from_fewer() {
    // Reflector on testnet: 14 decimals. Its BTC and XLM on 22 Dec 2026.
    let t = Rf::new(Some(14));
    t.set("BTC", 4_478_505_412_714_703_243, NOW - 212);
    t.set("XLM", 11_032_361_699_509, NOW - 212);
    assert_eq!(
        one(&t.source, "BTC"),
        good(4_478_505_412_714, NOW - 212, (NOW - 212) as u128)
    );
    assert_eq!(one(&t.source, "XLM").price, 11_032_361);

    let t = Rf::new(Some(8));
    t.set("BTC", 4_478_505_412_714, NOW);
    assert_eq!(one(&t.source, "BTC").price, 4_478_505_412_714);

    let t = Rf::new(Some(6));
    t.set("BTC", 44_785_054_127, NOW);
    assert_eq!(one(&t.source, "BTC").price, 4_478_505_412_700);

    let t = Rf::new(Some(0));
    t.set("BTC", 44_785, NOW);
    assert_eq!(one(&t.source, "BTC").price, 44_785 * P);
}

#[test]
fn sep40_price_that_cannot_be_scaled_is_no_price() {
    // More dollars than fit once the price has 8 decimals.
    let t = Rf::new(Some(6));
    t.set("BTC", i128::MAX / 100, NOW);
    assert_eq!(one(&t.source, "BTC").price, i128::MAX / 100 * 100);
    t.set("BTC", i128::MAX / 100 + 1, NOW);
    assert_eq!(one(&t.source, "BTC"), EMPTY);

    // Decimals no price could have: ten to that power does not fit.
    let t = Rf::new(Some(47));
    t.set("BTC", i128::MAX, NOW);
    assert_eq!(one(&t.source, "BTC"), EMPTY);
    let t = Rf::new(Some(46));
    t.set("BTC", i128::MAX, NOW);
    assert_eq!(one(&t.source, "BTC").price, 1);
    let t = Rf::new(Some(u32::MAX));
    t.set("BTC", i128::MAX, NOW);
    assert_eq!(one(&t.source, "BTC"), EMPTY);
}

#[test]
fn sep40_oracle_without_a_price_or_with_one_that_is_not_positive_is_no_price() {
    let t = Rf::new(Some(14));
    // Never set: the oracle answers None.
    assert_eq!(t.oracle.lastprice(&Asset::Other(sym(&t.env, "BTC"))), None);
    assert_eq!(one(&t.source, "BTC"), EMPTY);
    t.set("BTC", 0, NOW);
    assert_eq!(one(&t.source, "BTC"), EMPTY);
    t.set("BTC", -4_478_505_412_714_703_243, NOW);
    assert_eq!(one(&t.source, "BTC"), EMPTY);
    // Positive, and nothing once it has 8 decimals.
    t.set("BTC", 999_999, NOW);
    assert_eq!(one(&t.source, "BTC"), EMPTY);
    t.set("BTC", 1_000_000, NOW);
    assert_eq!(one(&t.source, "BTC"), good(1, NOW, NOW as u128));
}

#[test]
fn sep40_oracle_that_does_not_say_its_decimals_has_no_prices() {
    let t = Rf::new(None);
    assert!(t.oracle.try_decimals().is_err());
    t.set("BTC", 4_478_505_412_714_703_243, NOW);
    assert_eq!(one(&t.source, "BTC"), EMPTY);
    assert_eq!(t.source.moved_at(), 0);
    t.oracle.set_decimals(&14);
    assert_eq!(one(&t.source, "BTC").price, 4_478_505_412_714);
    assert_eq!(t.source.moved_at(), NOW);
}

#[test]
fn sep40_price_from_the_future_is_no_price() {
    let t = Rf::new(Some(14));
    t.set("BTC", 4_478_505_412_714_703_243, NOW + 1);
    assert_eq!(one(&t.source, "BTC"), EMPTY);
}

// ---- Whatever the oracle ----------------------------------------------------------------------

#[test]
fn a_ticker_the_source_does_not_list_is_refused() {
    let t = Rf::new(Some(14));
    t.set("BTC", 4_478_505_412_714_703_243, NOW);
    // The oracle may well have it. This source was not deployed with it.
    t.set("ETH", 145_019_319_653_824_639, NOW);
    let ask = |tickers: &[&str]| {
        let mut list = Vec::new(&t.env);
        for s in tickers {
            list.push_back(sym(&t.env, s));
        }
        t.source.try_quotes(&list)
    };
    let why = |tickers: &[&str]| Error::try_from(ask(tickers).unwrap_err().unwrap()).unwrap();
    assert_eq!(why(&["ETH"]), Error::UnknownAsset);
    assert_eq!(why(&["BTC", "ETH"]), Error::UnknownAsset);
    assert_eq!(Error::UnknownAsset as u32, 2);
    // Listed and without a price is another matter: XLM answers, empty.
    assert_eq!(
        ask(&["BTC", "XLM", "BTC"]).unwrap().unwrap(),
        vec![
            &t.env,
            good(4_478_505_412_714, NOW, NOW as u128),
            EMPTY,
            good(4_478_505_412_714, NOW, NOW as u128),
        ]
    );
    assert_eq!(ask(&[]).unwrap().unwrap(), Vec::new(&t.env));
}

#[test]
fn moved_at_is_the_newest_time_among_the_feeds() {
    let t = Cl::new();
    assert_eq!(t.source.moved_at(), 0);
    t.set("BTC", i256(&t.env, 44_678, 18), 1, NOW - 2_523);
    assert_eq!(t.source.moved_at(), NOW - 2_523);
    t.set("XLM", i256(&t.env, 11, 16), 1, NOW - 5_523);
    assert_eq!(t.source.moved_at(), NOW - 2_523);
    t.set("XLM", i256(&t.env, 11, 16), 2, NOW - 60);
    assert_eq!(t.source.moved_at(), NOW - 60);
    // A feed with no usable price has no time either.
    t.set("XLM", i256(&t.env, 11, 16), 3, NOW + 60);
    assert_eq!(t.source.moved_at(), NOW - 2_523);
    t.set("BTC", i256(&t.env, 0, 0), 2, NOW - 1);
    assert_eq!(t.source.moved_at(), 0);

    let t = Rs::new();
    t.set("BTC", U256::from_u32(&t.env, 1), (NOW - 30) * 1_000);
    t.set("XLM", U256::from_u32(&t.env, 1), (NOW - 20) * 1_000 + 500);
    assert_eq!(t.source.moved_at(), NOW - 20);

    let t = Rf::new(Some(14));
    t.set("BTC", 4_478_505_412_714_703_243, NOW - 300);
    assert_eq!(t.source.moved_at(), NOW - 300);
}

#[test]
fn an_oracle_that_is_not_there_or_answers_nonsense_gives_no_prices() {
    let env = env();
    let nobody = Address::generate(&env);
    let wrong = env.register(Wrong, ());
    for oracle in [nobody, wrong] {
        for feeds in [
            chainlink_feeds(&env, &["BTC", "XLM"]),
            redstone_feeds(&env, &["BTC", "XLM"]),
            sep40_feeds(&env, &["BTC", "XLM"]),
        ] {
            let s = source(&env, &oracle, feeds);
            assert_eq!(
                s.quotes(&vec![&env, sym(&env, "BTC"), sym(&env, "XLM")]),
                vec![&env, EMPTY, EMPTY]
            );
            assert_eq!(s.moved_at(), 0);
        }
    }
}

/// A price older than the limit is none, for each kind of oracle, and has no time either.
#[test]
fn a_price_older_than_the_limit_is_no_price() {
    let t = Cl::new();
    t.set("BTC", i256(&t.env, 44_678, 18), 1, NOW - MAX_AGE);
    t.set("XLM", i256(&t.env, 11, 16), 1, NOW - MAX_AGE - 1);
    assert_eq!(one(&t.source, "BTC").source_time, NOW - MAX_AGE);
    assert_eq!(one(&t.source, "XLM"), EMPTY);
    assert_eq!(t.source.moved_at(), NOW - MAX_AGE);
    t.env.ledger().set_timestamp(NOW + 1);
    assert_eq!(one(&t.source, "BTC"), EMPTY);
    assert_eq!(t.source.moved_at(), 0);

    let env = env();
    let adapter = AdapterClient::new(&env, &env.register(Adapter, ()));
    let oracle = OracleClient::new(&env, &env.register(Oracle, ()));
    oracle.set_decimals(&14);
    let rs = source(&env, &adapter.address, redstone_feeds(&env, &["BTC"]));
    let rf = source(&env, &oracle.address, sep40_feeds(&env, &["BTC"]));
    for (age, there) in [(MAX_AGE, true), (MAX_AGE + 1, false)] {
        let time = NOW - age;
        adapter.set(
            &text(&env, "BTC"),
            &RedStonePrice {
                package_timestamp: time * 1_000,
                price: U256::from_u32(&env, 7),
                write_timestamp: time * 1_000,
            },
        );
        oracle.set(
            &symbol_short!("BTC"),
            &Sep40Price {
                price: 7_000_000,
                timestamp: time,
            },
        );
        for s in [&rs, &rf] {
            assert_eq!(one(s, "BTC").price > 0, there);
            assert_eq!(s.moved_at(), if there { time } else { 0 });
        }
    }
}

#[test]
#[should_panic(expected = "Error(Contract, #1)")]
fn refuses_to_be_deployed_without_an_age_limit() {
    let env = env();
    let args = (
        text(&env, "An oracle"),
        Address::generate(&env),
        sep40_feeds(&env, &["BTC"]),
        0u64,
    );
    env.register(OracleSource, args);
}

#[test]
fn says_what_it_reads() {
    let env = env();
    let oracle = Address::generate(&env);
    let feeds = vec![
        &env,
        Feed {
            asset: symbol_short!("BTC"),
            lookup: Lookup::RedStone(text(&env, "BTC")),
        },
        // The ticker asked of this source need not be the oracle's own name for the feed.
        Feed {
            asset: symbol_short!("XLM"),
            lookup: Lookup::RedStone(text(&env, "XLM_FUNDAMENTAL")),
        },
    ];
    let s = source(&env, &oracle, feeds.clone());
    assert_eq!(s.source(), text(&env, "An oracle"));
    assert_eq!(s.oracle(), oracle);
    assert_eq!(s.feeds(), feeds);
    assert_eq!(s.max_age(), MAX_AGE);
    assert_eq!(
        s.assets(),
        vec![
            &env,
            Asset::Other(symbol_short!("BTC")),
            Asset::Other(symbol_short!("XLM")),
        ]
    );
    assert_eq!(s.decimals(), 8);
}

#[test]
fn reads_the_feed_it_was_given_not_the_ticker() {
    let env = env();
    let adapter = AdapterClient::new(&env, &env.register(Adapter, ()));
    let feeds = vec![
        &env,
        Feed {
            asset: symbol_short!("XLM"),
            lookup: Lookup::RedStone(text(&env, "XLM_FUNDAMENTAL")),
        },
    ];
    let s = source(&env, &adapter.address, feeds);
    let data = |price: u32| RedStonePrice {
        package_timestamp: NOW * 1_000,
        price: U256::from_u32(&env, price),
        write_timestamp: NOW * 1_000,
    };
    adapter.set(&text(&env, "XLM"), &data(1));
    assert_eq!(one(&s, "XLM"), EMPTY);
    adapter.set(&text(&env, "XLM_FUNDAMENTAL"), &data(11_017_646));
    assert_eq!(one(&s, "XLM").price, 11_017_646);
    adapter.forget(&text(&env, "XLM_FUNDAMENTAL"));
    assert_eq!(one(&s, "XLM"), EMPTY);
}

#[test]
#[should_panic(expected = "Error(Contract, #1)")]
fn refuses_to_be_deployed_with_no_feeds() {
    let env = env();
    source(&env, &Address::generate(&env), Vec::new(&env));
}

#[test]
#[should_panic(expected = "Error(Contract, #1)")]
fn refuses_a_ticker_listed_twice() {
    let env = env();
    source(
        &env,
        &Address::generate(&env),
        sep40_feeds(&env, &["BTC", "XLM", "BTC"]),
    );
}

#[test]
#[should_panic(expected = "Error(Contract, #1)")]
fn refuses_feeds_of_two_kinds_of_oracle() {
    let env = env();
    let mut feeds = chainlink_feeds(&env, &["BTC"]);
    feeds.append(&sep40_feeds(&env, &["XLM"]));
    source(&env, &Address::generate(&env), feeds);
}

#[test]
fn reading_prices_keeps_the_contract_alive() {
    let t = Rf::new(Some(14));
    let ttl = || {
        t.env
            .as_contract(&t.source.address, || t.env.storage().instance().get_ttl())
    };
    assert_eq!(ttl(), TTL_EXTEND);
    t.env
        .ledger()
        .set_sequence_number(TTL_EXTEND - TTL_THRESHOLD + 1);
    assert_eq!(ttl(), TTL_THRESHOLD - 1);
    t.source.quotes(&vec![&t.env, sym(&t.env, "BTC")]);
    assert_eq!(ttl(), TTL_EXTEND);
}
