//! The real `PriceGuard` over three `OracleSource`s and the `AlwaysOpen` clock: Chainlink as the
//! primary, RedStone as the check, a SEP-40 oracle as the witness.
extern crate std;
use crate::test::mock::chainlink::{Proxy, ProxyClient};
use crate::test::mock::redstone::{Adapter, AdapterClient};
use crate::test::mock::sep40::{Oracle, OracleClient};
use crate::test::{chainlink_feeds, data_id, env, redstone_feeds, sep40_feeds, sym, text};
use crate::test::{source, source_until};
use crate::test::{MAX_AGE, NOW, P};
use crate::{RedStonePrice, Round, Sep40Price};
use orbit7_always::AlwaysOpen;
use orbit7_guard::{
    Asset, DollarRule, Error, GuardConfig, PriceGuard, PriceGuardClient, CHECK, PRIMARY, WITNESS,
};
use soroban_sdk::{vec, Env, Symbol, Vec, I256, U256};

const HOUR: u64 = 3_600;
const SIGNED_MAX_AGE: u64 = 26 * HOUR;
/// RedStone's adapter on testnet: RedStone writes a still price again every six hours, where
/// Chainlink does once a day (tools/oracles.mjs).
const REDSTONE_MAX_AGE: u64 = 7 * HOUR;
const WITNESS_MAX_AGE: u64 = HOUR;
const MAX_STILL: u64 = 12 * HOUR;
/// How old a price is unless a test says otherwise.
const FRESH: u64 = 60;
const XLM: i128 = 11 * P / 100;
/// Bit `1 << source` for each of the three.
const ALL: u32 = 0b111;

struct T {
    env: Env,
    chainlink: ProxyClient<'static>,
    redstone: AdapterClient<'static>,
    sep40: OracleClient<'static>,
    guard: PriceGuardClient<'static>,
    /// BTC, XLM.
    syms: Vec<Symbol>,
}

impl T {
    /// Three oracles that all say BTC is $44,750 and XLM is $0.11, a minute ago.
    fn new() -> T {
        T::with(MAX_AGE)
    }

    /// The same, with RedStone's adapter giving no price older than `redstone_max_age`.
    fn with(redstone_max_age: u64) -> T {
        let env = env();
        env.cost_estimate().budget().reset_unlimited();
        let chainlink = ProxyClient::new(&env, &env.register(Proxy, ()));
        let redstone = AdapterClient::new(&env, &env.register(Adapter, ()));
        let sep40 = OracleClient::new(&env, &env.register(Oracle, ()));
        // Reflector's decimals.
        sep40.set_decimals(&14);
        let tickers = ["BTC", "XLM"];
        let cfg = GuardConfig {
            clock: env.register(AlwaysOpen, ()),
            primary: source(&env, &chainlink.address, chainlink_feeds(&env, &tickers)).address,
            check: source_until(
                &env,
                &redstone.address,
                redstone_feeds(&env, &tickers),
                redstone_max_age,
            )
            .address,
            witness: Some(source(&env, &sep40.address, sep40_feeds(&env, &tickers)).address),
            witness_alone: true,
            max_gap_bps: 100,
            max_spread_bps: 200,
            max_age: 300,
            signed_max_age: SIGNED_MAX_AGE,
            witness_max_age: WITNESS_MAX_AGE,
            max_still: MAX_STILL,
            dollar: DollarRule::Unchecked,
            watchers: Vec::new(&env),
        };
        let t = T {
            guard: PriceGuardClient::new(&env, &env.register(PriceGuard, (cfg,))),
            syms: vec![&env, sym(&env, "BTC"), sym(&env, "XLM")],
            env,
            chainlink,
            redstone,
            sep40,
        };
        t.all(44_750, 44_750, 44_750);
        t
    }

    /// Source `s` says `ticker` costs `price` (8 decimals), `age` seconds ago, each in its own
    /// oracle's units.
    fn say_one(&self, s: u32, ticker: &str, price: i128, age: u64) {
        let time = NOW - age;
        match s {
            PRIMARY => self.chainlink.set(
                &data_id(&self.env, ticker),
                &Round {
                    answer: I256::from_i128(&self.env, price * 10_000_000_000),
                    round_id: time,
                    timestamp: time,
                },
            ),
            CHECK => self.redstone.set(
                &text(&self.env, ticker),
                &RedStonePrice {
                    package_timestamp: time * 1_000,
                    price: U256::from_u128(&self.env, price as u128),
                    write_timestamp: time * 1_000,
                },
            ),
            _ => self.sep40.set(
                &sym(&self.env, ticker),
                &Sep40Price {
                    price: price * 1_000_000,
                    timestamp: time,
                },
            ),
        }
    }

    /// Source `s` says BTC costs `btc` dollars, `age` seconds ago, and XLM $0.11 at the same time.
    fn say_at(&self, s: u32, btc: i128, age: u64) {
        self.say_one(s, "BTC", btc * P, age);
        self.say_one(s, "XLM", XLM, age);
    }

    fn say(&self, s: u32, btc: i128) {
        self.say_at(s, btc, FRESH);
    }

    fn all(&self, primary: i128, check: i128, witness: i128) {
        self.say(PRIMARY, primary);
        self.say(CHECK, check);
        self.say(WITNESS, witness);
    }

    /// Source `s`'s oracle no longer answers for `ticker`.
    fn lose(&self, s: u32, ticker: &str) {
        match s {
            PRIMARY => self.chainlink.forget(&data_id(&self.env, ticker)),
            CHECK => self.redstone.forget(&text(&self.env, ticker)),
            _ => self.sep40.forget(&sym(&self.env, ticker)),
        }
    }

    /// Source `s`'s oracle answers for nothing.
    fn silence(&self, s: u32) {
        self.lose(s, "BTC");
        self.lose(s, "XLM");
    }

    fn reason(&self) -> u32 {
        self.guard.verdict(&self.syms).reason
    }

    /// BTC's (price source, agreeing source, votes).
    fn pick(&self) -> (u32, u32, u32) {
        let p = self.guard.sources(&self.syms).get(0).unwrap();
        (p.price, p.check, p.fresh)
    }

    /// BTC's price in dollars, or the reason there is none.
    fn btc(&self) -> Result<i128, u32> {
        let v = self.guard.verdict(&self.syms);
        match v.reason {
            0 => Ok(v.prices.get(0).unwrap() / P),
            reason => Err(reason),
        }
    }

    /// The contract error a consumer gets instead of prices.
    fn refusal(&self) -> Error {
        Error::try_from(
            self.guard
                .try_checked_prices(&self.syms)
                .unwrap_err()
                .unwrap(),
        )
        .unwrap()
    }
}

#[test]
fn three_oracles_within_one_percent_pass_and_the_middle_one_is_the_price() {
    let t = T::new();
    // RedStone in the middle, Chainlink nearest to it.
    t.all(44_700, 44_750, 44_900);
    assert_eq!(t.btc(), Ok(44_750));
    assert_eq!(t.pick(), (CHECK, PRIMARY, ALL));
    // Chainlink in the middle.
    t.all(44_750, 44_700, 44_900);
    assert_eq!(t.btc(), Ok(44_750));
    assert_eq!(t.pick(), (PRIMARY, CHECK, ALL));

    // What a consumer reads: prices with 8 decimals, or the same through SEP-40.
    assert_eq!(
        t.guard.checked_prices(&t.syms),
        vec![&t.env, 44_750 * P, XLM]
    );
    let p = t
        .guard
        .lastprice(&Asset::Other(sym(&t.env, "BTC")))
        .unwrap();
    assert_eq!((p.price, p.timestamp), (44_750 * P, NOW - FRESH));
    assert_eq!(
        t.guard.assets(),
        vec![
            &t.env,
            Asset::Other(sym(&t.env, "BTC")),
            Asset::Other(sym(&t.env, "XLM")),
        ]
    );
}

#[test]
fn the_witness_in_the_middle_is_never_the_price() {
    let t = T::new();
    // The SEP-40 oracle is the middle one: the price is the signed one nearest to it.
    t.all(44_700, 44_900, 44_750);
    assert_eq!(t.btc(), Ok(44_700));
    assert_eq!(t.pick(), (PRIMARY, WITNESS, ALL));
    t.all(44_900, 44_700, 44_750);
    assert_eq!(t.btc(), Ok(44_700));
    assert_eq!(t.pick(), (CHECK, WITNESS, ALL));
}

#[test]
fn one_oracle_three_percent_away_stops_the_price() {
    for off in [PRIMARY, CHECK, WITNESS] {
        let t = T::new();
        t.all(44_750, 44_760, 44_755);
        assert_eq!(t.reason(), 0);
        // 3% above the other two.
        t.say(off, 46_100);
        assert_eq!(t.reason(), Error::PriceMismatch as u32);
        assert_eq!(t.reason(), 9);
        assert_eq!(t.refusal(), Error::PriceMismatch);
        assert_eq!(t.guard.lastprice(&Asset::Other(sym(&t.env, "BTC"))), None);
        // And 3% below.
        t.say(off, 43_400);
        assert_eq!(t.reason(), 9);
        // Back with the others, the price is back.
        t.say(off, 44_750);
        assert_eq!(t.reason(), 0);
    }
}

#[test]
fn one_silent_oracle_leaves_two_that_can_agree() {
    // Each oracle in turn answers for nothing: (silent, price source, agreeing source, votes).
    for (silent, price, agrees, votes) in [
        (PRIMARY, CHECK, WITNESS, ALL & !(1 << PRIMARY)),
        (CHECK, PRIMARY, WITNESS, ALL & !(1 << CHECK)),
        (WITNESS, PRIMARY, CHECK, ALL & !(1 << WITNESS)),
    ] {
        let t = T::new();
        t.all(44_750, 44_760, 44_740);
        t.silence(silent);
        assert_eq!(t.reason(), 0);
        assert_eq!(t.pick(), (price, agrees, votes));
        let said = [44_750, 44_740, 44_760][price as usize];
        assert_eq!(t.btc(), Ok(said));

        // The two that are left still have to agree.
        t.say(agrees, 46_100);
        assert_eq!(t.reason(), 9);
    }
}

#[test]
fn an_oracle_that_lost_one_feed_still_votes_on_the_others() {
    let t = T::new();
    t.lose(PRIMARY, "BTC");
    assert_eq!(t.reason(), 0);
    let picks = t.guard.sources(&t.syms);
    // BTC from the other two. XLM from all three.
    assert_eq!(picks.get(0).unwrap().fresh, ALL & !(1 << PRIMARY));
    assert_eq!(picks.get(0).unwrap().price, CHECK);
    assert_eq!(picks.get(1).unwrap().fresh, ALL);
    assert_eq!(picks.get(1).unwrap().price, PRIMARY);
}

#[test]
fn two_silent_oracles_leave_no_price() {
    for (a, b) in [(PRIMARY, CHECK), (PRIMARY, WITNESS), (CHECK, WITNESS)] {
        let t = T::new();
        t.silence(a);
        t.silence(b);
        assert_eq!(t.reason(), Error::StalePrice as u32);
        assert_eq!(t.reason(), 5);
        assert_eq!(t.refusal(), Error::StalePrice);
        assert_eq!(t.guard.lastprice(&Asset::Other(sym(&t.env, "BTC"))), None);
    }
    let t = T::new();
    for s in [PRIMARY, CHECK, WITNESS] {
        t.silence(s);
    }
    assert_eq!(t.reason(), 5);
    assert_eq!(t.pick().2, 0);
}

#[test]
fn a_signed_price_older_than_the_limit_does_not_vote() {
    for old in [PRIMARY, CHECK] {
        let t = T::new();
        // 2.5% above the other two: enough to stop the price if it votes. Its XLM is fresh, so the
        // oracle itself is alive.
        t.say_one(old, "BTC", 45_870 * P, SIGNED_MAX_AGE);
        assert_eq!(t.reason(), 9);
        assert_eq!(t.pick().2, ALL);
        // A second older, it has no vote, and the other two agree.
        t.say_one(old, "BTC", 45_870 * P, SIGNED_MAX_AGE + 1);
        assert_eq!(t.btc(), Ok(44_750));
        assert_eq!(t.pick().2, ALL & !(1 << old));
    }
}

/// One number in the guard covers both signed sources, and it is Chainlink's day. RedStone's own
/// adapter is deployed with the limit that goes with RedStone, so a RedStone price past seven
/// hours has no vote while Chainlink's of the same age still has one.
#[test]
fn each_signed_oracle_votes_for_as_long_as_its_own_adapter_allows() {
    let t = T::with(REDSTONE_MAX_AGE);
    // 2.5% above the other two: enough to stop the price if it votes.
    t.say_one(CHECK, "BTC", 45_870 * P, REDSTONE_MAX_AGE);
    assert_eq!(t.reason(), 9);
    assert_eq!(t.pick().2, ALL);
    // A second older, RedStone has no vote, and Chainlink and Reflector agree.
    t.say_one(CHECK, "BTC", 45_870 * P, REDSTONE_MAX_AGE + 1);
    assert_eq!(t.btc(), Ok(44_750));
    assert_eq!(t.pick(), (PRIMARY, WITNESS, ALL & !(1 << CHECK)));
    // Chainlink's price of that age still votes, and stops a price it is far from.
    t.say_one(CHECK, "BTC", 44_750 * P, FRESH);
    t.say_one(PRIMARY, "BTC", 45_870 * P, REDSTONE_MAX_AGE + 1);
    assert_eq!(t.reason(), 9);
    assert_eq!(t.pick().2, ALL);
    t.say_one(PRIMARY, "BTC", 45_870 * P, SIGNED_MAX_AGE + 1);
    assert_eq!(t.btc(), Ok(44_750));
    assert_eq!(t.pick().2, ALL & !(1 << PRIMARY));
}

#[test]
fn a_witness_price_older_than_its_limit_does_not_vote() {
    let t = T::new();
    t.say_at(WITNESS, 45_870, WITNESS_MAX_AGE);
    assert_eq!(t.reason(), 9);
    t.say_at(WITNESS, 45_870, WITNESS_MAX_AGE + 1);
    assert_eq!(t.btc(), Ok(44_750));
    assert_eq!(t.pick(), (PRIMARY, CHECK, ALL & !(1 << WITNESS)));
}

#[test]
fn an_oracle_in_which_nothing_was_written_for_too_long_does_not_vote() {
    let t = T::new();
    // Every price Chainlink has is 12 hours old: each within its age limit, the oracle standing
    // still. At the limit it votes and stops the price.
    t.say_at(PRIMARY, 45_870, MAX_STILL);
    assert_eq!(t.reason(), 9);
    t.say_at(PRIMARY, 45_870, MAX_STILL + 1);
    assert_eq!(t.btc(), Ok(44_750));
    assert_eq!(t.pick(), (CHECK, WITNESS, ALL & !(1 << PRIMARY)));
    // With one more oracle gone there is one vote, and the guard names the one that stands still.
    t.silence(WITNESS);
    assert_eq!(t.reason(), Error::NotTrading as u32);
    assert_eq!(t.refusal(), Error::NotTrading);
}

/// Chainlink's feed stopped 27 hours ago and its contract still answers with the last price. BTC
/// has since fallen by a third, and RedStone and Reflector agree on the new price. An oracle that
/// stopped has nothing to say, however far the market has gone: the guard would take a signed
/// feed's old price that far away for a stock split, and these assets have none.
#[test]
fn an_oracle_that_stopped_does_not_hold_the_other_two_back() {
    let t = T::new();
    t.say_at(PRIMARY, 44_750, SIGNED_MAX_AGE + HOUR);
    t.say(CHECK, 30_000);
    t.say(WITNESS, 30_000);
    assert_eq!(t.btc(), Ok(30_000));
    assert_eq!(t.pick(), (CHECK, WITNESS, ALL & !(1 << PRIMARY)));
    // Within its time it still stops a price that far from it: it may be the one that is right.
    t.say_at(PRIMARY, 44_750, SIGNED_MAX_AGE);
    assert_eq!(t.reason(), 9);
}
