extern crate std;
use super::*;
use orbit7_clock::MarketClock;
use orbit7_test_feed::{Post, TestFeed, TestFeedClient};
use soroban_sdk::{
    symbol_short,
    testutils::{Address as _, Ledger},
    vec, Env,
};

// Tuesday 15 Dec 2026 15:00 UTC = 10:00 New York, half an hour after the open.
const OPEN_TS: u64 = 1_797_346_800;
const REGULAR_OPEN: u64 = OPEN_TS - 1_800;
// The same day 09:00 UTC = 04:00 New York: feeds live, exchange not yet open.
const EARLY_TS: u64 = OPEN_TS - 6 * 3_600;
// Sunday 13 Dec 20:00 New York, when this week's feeds started.
const STRETCH_OPEN: u64 = 1_797_210_000;
// Saturday 19 Dec 2026 15:00 UTC, and Sunday 20 Dec 20:00 New York.
const SAT_TS: u64 = 1_797_692_400;
const REOPEN_TS: u64 = 1_797_814_800;
const P: i128 = 100_000_000;
const HOUR: u64 = 3_600;

struct T {
    env: Env,
    /// Primary, witness, check.
    sources: [TestFeedClient<'static>; 3],
    dollar: TestFeedClient<'static>,
    guard: PriceGuardClient<'static>,
    syms: Vec<Symbol>,
}

fn feed(env: &Env) -> TestFeedClient<'static> {
    TestFeedClient::new(env, &env.register(TestFeed, ()))
}

impl T {
    fn new() -> T {
        T::with(|_| {})
    }

    fn with(change: impl FnOnce(&mut GuardConfig)) -> T {
        let env = Env::default();
        env.cost_estimate().budget().reset_unlimited();
        env.ledger().set_timestamp(OPEN_TS);
        let sources = [feed(&env), feed(&env), feed(&env)];
        let dollar = feed(&env);
        let mut cfg = GuardConfig {
            clock: env.register(MarketClock, ()),
            primary: sources[0].address.clone(),
            check: sources[2].address.clone(),
            witness: Some(sources[1].address.clone()),
            witness_alone: true,
            max_gap_bps: 100,
            max_spread_bps: 200,
            max_age: 300,
            signed_max_age: 26 * HOUR,
            witness_max_age: HOUR,
            max_still: 12 * HOUR,
            dollar: DollarRule::Checked(DollarCheck {
                oracle: dollar.address.clone(),
                asset: symbol_short!("USDC"),
                max_depeg_bps: 200,
                max_age: HOUR,
            }),
            watchers: Vec::new(&env),
        };
        change(&mut cfg);
        let t = T {
            guard: PriceGuardClient::new(&env, &env.register(PriceGuard, (cfg,))),
            syms: vec![&env, symbol_short!("AAPL"), symbol_short!("NVDA")],
            env,
            sources,
            dollar,
        };
        t.usdc(P);
        t
    }

    fn at(&self, ts: u64) {
        self.env.ledger().set_timestamp(ts);
        self.usdc(P);
    }

    fn now(&self) -> u64 {
        self.env.ledger().timestamp()
    }

    fn usdc(&self, price: i128) {
        let source_time = self.now();
        self.dollar.post(&vec![
            &self.env,
            Post {
                asset: symbol_short!("USDC"),
                price,
                source_time,
                round: 1,
            },
        ]);
    }

    /// Source `s` says AAPL is $300 and NVDA is `nvda`, both set at `time` and confirmed now.
    fn say_at(&self, s: u32, nvda: i128, time: u64) {
        let post = |asset, price| Post {
            asset,
            price,
            source_time: time,
            round: 1,
        };
        self.sources[s as usize].post(&vec![
            &self.env,
            post(symbol_short!("AAPL"), 300 * P),
            post(symbol_short!("NVDA"), nvda),
        ]);
    }

    fn say(&self, s: u32, nvda: i128) {
        self.say_at(s, nvda, self.now() - 1);
    }

    fn all(&self, primary: i128, witness: i128, check: i128) {
        self.say(PRIMARY, primary);
        self.say(WITNESS, witness);
        self.say(CHECK, check);
    }

    fn reason(&self) -> u32 {
        self.guard.verdict(&self.syms).reason
    }

    /// NVDA's (price source, agreeing source, votes).
    fn pick(&self) -> (u32, u32, u32) {
        let p = self.guard.sources(&self.syms).get(1).unwrap();
        (p.price, p.check, p.fresh)
    }

    /// NVDA's price, or the reason there is none.
    fn nvda(&self) -> Result<i128, u32> {
        let v = self.guard.verdict(&self.syms);
        match v.reason {
            0 => Ok(v.prices.get(1).unwrap()),
            r => Err(r),
        }
    }
}

fn nvda() -> Asset {
    Asset::Other(symbol_short!("NVDA"))
}

const ALL: u32 = 0b111;
const STALE: u32 = Error::StalePrice as u32;
const MISMATCH: u32 = Error::PriceMismatch as u32;
const NOT_TRADING: u32 = Error::NotTrading as u32;

#[test]
fn a_price_that_passes_and_everything_the_guard_says_about_it() {
    let t = T::new();
    t.all(150 * P, 151 * P, 149 * P);
    let v = t.guard.verdict(&t.syms);
    assert_eq!(v.reason, 0);
    assert_eq!(v.prices, vec![&t.env, 300 * P, 150 * P]);
    assert_eq!(v.checks, vec![&t.env, 300 * P, 151 * P]);
    assert_eq!(v.gaps, vec![&t.env, 0, 66]);
    assert_eq!(v.max_gap_bps, 66);
    assert_eq!((v.market.state, v.market.stretch_open), (0, STRETCH_OPEN));
    assert_eq!(v.market.regular_open, REGULAR_OPEN);
    assert_eq!(
        (v.oldest_source, v.check_oldest_source),
        (OPEN_TS - 1, OPEN_TS - 1)
    );
    assert_eq!(
        (v.primary_confirmed, v.oldest_confirmed),
        (OPEN_TS, OPEN_TS)
    );
    assert_eq!(t.pick(), (PRIMARY, WITNESS, ALL));
    let both = t.guard.verdict_and_sources(&t.syms);
    assert_eq!(both, (v, t.guard.sources(&t.syms)));
    assert_eq!(t.guard.checked_prices(&t.syms), both.0.prices);
}

/// The rule the whole design rests on, over every combination of prices around a dollar and of
/// silent sources: whatever passes is a number a signed source gave, another source is within the
/// limit of it, none that votes is far from it, and the check feed's last price is not a split away.
#[test]
fn the_price_is_always_a_signed_one_that_another_source_confirms() {
    let t = T::new();
    let cfg = t.guard.config();
    let levels = [90, 985, 990, 995, 1_000, 1_005, 1_010, 1_015, 2_000].map(|x| x * P / 1_000);
    let quote = |price| {
        Some(Quote {
            price,
            source_time: OPEN_TS,
            round: 0,
            checked_at: OPEN_TS,
        })
    };
    let (mut passed, mut refused) = (0, 0);
    for a in levels {
        for w in levels {
            for c in levels {
                let q = [quote(a), quote(w), quote(c)];
                for mask in 0..8u32 {
                    let near = |x: i128, y: i128| gap_bps(x, y) <= cfg.max_gap_bps;
                    let on = |s: u32| mask & (1 << s) != 0;
                    let pair = (on(0) && on(1) && near(a, w))
                        || (on(0) && on(2) && near(a, c))
                        || (on(1) && on(2) && near(w, c));
                    let price = |s: u32| q[s as usize].as_ref().unwrap().price;
                    let voting = || (0..3u32).filter(|s| on(*s));
                    let (used, agreed, gap) = match vote(&cfg, &q, mask, OPEN_TS) {
                        Ok(v) => v,
                        Err(why) => {
                            // Refused although two sources agreed: only because another is far.
                            assert_eq!(why.is_some(), pair, "{a} {w} {c} with votes {mask:03b}");
                            if let Some((s, o, g)) = why {
                                assert_eq!(g, gap_bps(price(s), price(o)));
                                assert!(g > if on(o) { cfg.max_spread_bps } else { SPLIT_BPS });
                                assert!(on(s) && (on(o) || o != WITNESS));
                            }
                            refused += 1;
                            continue;
                        }
                    };
                    for s in voting() {
                        assert!(gap_bps(price(used), price(s)) <= cfg.max_spread_bps);
                    }
                    for signed in [a, c] {
                        assert!(gap_bps(price(used), signed) <= SPLIT_BPS);
                    }
                    assert_ne!(used, WITNESS);
                    assert!(on(used) && on(agreed) && used != agreed);
                    assert_eq!(gap, gap_bps(price(used), price(agreed)));
                    assert!(near(price(used), price(agreed)));
                    passed += 1;
                }
            }
        }
    }
    assert!(passed > 500 && refused > 500, "{passed} {refused}");
}

#[test]
fn one_wrong_source_never_gets_through() {
    let t = T::new();
    // A little off, and the other two settle it.
    for wrong in [148 * P, 152 * P] {
        // The primary is wrong: the check feed's price, confirmed by the witness.
        t.all(wrong, 150 * P, 150 * P + 1);
        assert_eq!(t.nvda(), Ok(150 * P + 1));
        assert_eq!(t.pick(), (CHECK, WITNESS, ALL));
        // The check feed is wrong.
        t.all(150 * P, 150 * P + 1, wrong);
        assert_eq!(t.nvda(), Ok(150 * P));
        // The witness is wrong.
        t.all(150 * P, wrong, 150 * P + 1);
        assert_eq!(t.nvda().map(|p| p / P), Ok(150));
        assert_ne!(t.pick().0, WITNESS);
    }
    // Far off, whichever it is: two that agree may both be standing still, so no price.
    for wrong in [1, 90 * P, 146 * P, 154 * P, 1_000 * P, MAX] {
        for s in [PRIMARY, WITNESS, CHECK] {
            t.all(150 * P, 150 * P, 150 * P);
            t.say(s, wrong);
            assert_eq!(t.nvda(), Err(MISMATCH), "source {s} says {wrong}");
        }
    }
}

/// Trading in one stock is halted while the exchange is open. Chainlink's nodes have no new trades to
/// report, so both signed prices stand still, confirmed and in perfect agreement. The rest of the
/// market moves, and so does the halted stock where nobody halts it.
#[test]
fn a_halted_stock_has_no_price() {
    let t = T::new();
    let halted = OPEN_TS;
    t.at(OPEN_TS + 2 * HOUR);
    for s in [PRIMARY, CHECK] {
        t.say_at(s, 150 * P, halted);
        t.sources[s as usize].set_moved(&(t.now() - 5));
    }
    t.say(WITNESS, 120 * P);
    assert_eq!(t.nvda(), Err(MISMATCH));
    let v = t.guard.verdict(&t.syms);
    // What it shows is the pair that is apart.
    assert_eq!(
        (v.prices.get(1), v.checks.get(1), v.gaps.get(1)),
        (Some(150 * P), Some(120 * P), Some(2_000))
    );
    assert_eq!(t.pick(), (PRIMARY, WITNESS, ALL));
    // The stocks that trade keep their price.
    let aapl = vec![&t.env, symbol_short!("AAPL")];
    assert_eq!(t.guard.checked_prices(&aapl), vec![&t.env, 300 * P]);
    // Exactly at the limit it still passes, one basis point on it does not.
    t.say(WITNESS, 147 * P);
    assert_eq!(t.nvda(), Ok(150 * P));
    t.say(WITNESS, 147 * P - P * 15 / 1_000);
    assert_eq!(t.nvda(), Err(MISMATCH));
    // With no witness there is nothing to see it by. That is what a witness that can only hold back
    // is for.
    for (change, want) in [
        ((|c| c.witness = None) as fn(&mut GuardConfig), Ok(150 * P)),
        (|c| c.witness_alone = false, Err(MISMATCH)),
    ] {
        let t = T::with(change);
        t.all(150 * P, 120 * P, 150 * P);
        assert_eq!(t.nvda(), want);
    }
}

/// Ten for one: the 24/5 feed prices a token whose worth stays, the exchange's feed the share. In the
/// evening only the first of them votes, and a witness that counts like it would agree.
#[test]
fn a_split_the_feeds_count_differently_stops_the_price() {
    let t = T::new();
    for witness in [150 * P, 15 * P] {
        t.all(150 * P, witness, 15 * P);
        assert_eq!(t.nvda(), Err(MISMATCH));
    }
    t.at(EARLY_TS);
    t.all(150 * P, 150 * P, 15 * P);
    assert_eq!(t.nvda(), Err(MISMATCH));
    assert_eq!(t.pick(), (PRIMARY, CHECK, 0b011));
    // Three for two, and one for four.
    for check in [100 * P, 600 * P] {
        t.say(CHECK, check);
        assert_eq!(t.nvda(), Err(MISMATCH));
    }
    // A fall of a quarter after the close is news, not a split.
    t.all(150 * P, 150 * P, 200 * P);
    assert_eq!(t.nvda(), Ok(150 * P));
    // A check feed that has no price at all says nothing about splits, nor does one from last week.
    t.say(CHECK, 0);
    assert_eq!(t.nvda(), Ok(150 * P));
    t.say_at(CHECK, 15 * P, t.now() - RESTING_AGE);
    assert_eq!(t.nvda(), Err(MISMATCH));
    t.say_at(CHECK, 15 * P, t.now() - RESTING_AGE - 1);
    assert_eq!(t.nvda(), Ok(150 * P));
}

/// The morning of the split: the exchange's feed and the witness move first, and agree on a tenth. A
/// loan on the token, which kept its worth, must not be sold off for it.
#[test]
fn a_split_the_primary_does_not_vote_on_yet_stops_the_price() {
    let t = T::new();
    t.all(150 * P, 15 * P, 15 * P);
    t.sources[PRIMARY as usize].set_moved(&(REGULAR_OPEN - 1));
    assert_eq!(t.nvda(), Err(MISMATCH));
    assert_eq!(t.pick(), (CHECK, PRIMARY, 0b110));
    // However long it has been silent.
    t.say_at(PRIMARY, 150 * P, t.now() - RESTING_AGE - 1);
    t.sources[PRIMARY as usize].set_moved(&(REGULAR_OPEN - 1));
    assert_eq!(t.nvda(), Err(MISMATCH));
    // Without a split the two are enough.
    t.all(150 * P, 151 * P, 151 * P);
    t.sources[PRIMARY as usize].set_moved(&(REGULAR_OPEN - 1));
    assert_eq!(t.nvda(), Ok(151 * P));
}

/// The price of that rule: after a real fall of more than 30% since the close there is no price in the
/// evening, and there is one as soon as the exchange's feed moves again.
#[test]
fn a_fall_of_a_third_after_the_close_has_a_price_at_the_open() {
    let t = T::new();
    t.at(EARLY_TS);
    t.all(69 * P, 69 * P, 100 * P);
    assert_eq!(t.nvda(), Err(MISMATCH));
    t.at(OPEN_TS);
    t.all(69 * P, 69 * P, 69 * P);
    assert_eq!(t.nvda(), Ok(69 * P));
}

/// A guard whose witness can hold back but not vouch: regular hours only, and no unsigned word can let
/// a price through.
#[test]
fn a_witness_that_only_holds_back() {
    let t = T::with(|c| c.witness_alone = false);
    t.all(150 * P, 150 * P, 151 * P);
    assert_eq!(t.nvda(), Ok(150 * P));
    assert_eq!(t.pick(), (PRIMARY, CHECK, ALL));
    // The signed ones a little apart: it cannot say which is right. They are what the verdict shows.
    for witness in [150 * P, 152 * P] {
        t.all(150 * P, witness, 152 * P);
        assert_eq!(t.nvda(), Err(MISMATCH));
        assert_eq!(t.pick(), (PRIMARY, CHECK, ALL));
        assert_eq!(t.guard.verdict(&t.syms).max_gap_bps, 131);
    }
    // Gone, it holds nothing back.
    t.all(150 * P, 100 * P, 150 * P);
    assert_eq!(t.nvda(), Err(MISMATCH));
    t.say_at(WITNESS, 100 * P, t.now() - 2 * HOUR);
    assert_eq!(t.nvda(), Ok(150 * P));
    // Before 09:30 one signed source is not two.
    t.at(EARLY_TS);
    t.all(150 * P, 150 * P, 150 * P);
    assert_eq!(t.nvda(), Err(STALE));
}
const MAX: i128 = i128::MAX;

/// With three votes the price is the middle one. A witness in the middle hands over to the signed
/// price nearest to it.
#[test]
fn a_witness_in_the_middle_is_not_the_price() {
    let t = T::new();
    t.all(10_100 * P, 10_030 * P, 10_000 * P);
    assert_eq!(t.nvda(), Ok(10_000 * P));
    assert_eq!(t.pick(), (CHECK, WITNESS, ALL));
    t.all(10_100 * P, 10_080 * P, 10_000 * P);
    assert_eq!(t.nvda(), Ok(10_100 * P));
    assert_eq!(t.pick(), (PRIMARY, WITNESS, ALL));
}

/// What the witness key can do at most: when the two signed prices disagree, say which is right.
#[test]
fn when_the_signed_sources_disagree_the_witness_settles_it_and_nobody_else_can() {
    let t = T::new();
    t.all(1_500 * P, 1_525 * P, 1_525 * P);
    assert_eq!(t.nvda(), Ok(1_525 * P));
    t.all(1_500 * P, 1_500 * P, 1_525 * P);
    assert_eq!(t.nvda(), Ok(1_500 * P));
    // Siding with neither, or gone: no price.
    t.all(1_500 * P, 1_550 * P, 1_525 * P);
    assert_eq!(t.nvda(), Err(MISMATCH));
    // Over 2% apart it settles nothing.
    t.all(1_500 * P, 1_535 * P, 1_535 * P);
    assert_eq!(t.nvda(), Err(MISMATCH));
    let t = T::with(|c| c.witness = None);
    t.all(1_500 * P, 1_525 * P, 1_525 * P);
    assert_eq!(t.nvda(), Err(MISMATCH));
}

#[test]
fn a_gap_exactly_at_the_limit_passes_and_one_step_more_does_not() {
    let t = T::new();
    t.all(100 * P, 99 * P, 99 * P);
    // The middle is the check's 99: its nearest is the witness, not the primary 1% away.
    assert_eq!(t.pick(), (CHECK, WITNESS, ALL));
    t.at(EARLY_TS);
    t.say(PRIMARY, 100 * P);
    t.say(WITNESS, 99 * P);
    assert_eq!(t.nvda(), Ok(100 * P));
    // A gap is a share of the larger price, rounded down to a basis point.
    t.say(WITNESS, 98_990_000 * 100);
    assert_eq!(t.nvda(), Err(MISMATCH));
}

#[test]
fn outside_regular_hours_the_primary_needs_the_witness() {
    let t = T::new();
    t.at(EARLY_TS);
    t.all(150 * P, 151 * P, 150 * P);
    // The check feed is confirmed and recent, but its market is shut.
    assert_eq!(t.pick(), (PRIMARY, WITNESS, 0b011));
    assert_eq!(t.nvda(), Ok(150 * P));
    t.say(WITNESS, 153 * P);
    assert_eq!(t.nvda(), Err(MISMATCH));
    // The witness gone quiet, then the primary: neither prices alone.
    t.say_at(WITNESS, 150 * P, EARLY_TS - HOUR - 1);
    assert_eq!(t.nvda(), Err(STALE));
    t.say(WITNESS, 150 * P);
    t.say_at(PRIMARY, 150 * P, STRETCH_OPEN - 1);
    assert_eq!(t.nvda(), Err(STALE));
}

/// A guard with no witness trusts signatures only, and so has prices in regular hours only.
#[test]
fn without_a_witness_two_signed_sources_price_regular_hours() {
    let t = T::with(|c| c.witness = None);
    t.all(150 * P, 999 * P, 151 * P);
    assert_eq!(t.nvda(), Ok(150 * P));
    assert_eq!(t.pick(), (PRIMARY, CHECK, 0b101));
    t.at(EARLY_TS);
    t.all(150 * P, 150 * P, 150 * P);
    assert_eq!(t.nvda(), Err(STALE));
}

/// The day the exchange stays shut and no calendar knew. Chainlink stamps yesterday's close with
/// today's time on both chains, someone confirms it, and Binance trades near it. Nothing moved.
#[test]
fn an_unannounced_closure_is_not_trading() {
    let t = T::new();
    t.all(150 * P, 150 * P, 150 * P);
    for s in [PRIMARY, CHECK] {
        t.sources[s as usize].set_moved(&(REGULAR_OPEN - 1));
    }
    assert_eq!(t.nvda(), Err(NOT_TRADING));
    assert_eq!(t.pick().2, 1 << WITNESS);
    assert_eq!(
        t.guard.try_checked_prices(&t.syms).unwrap_err(),
        Ok(Error::NotTrading.into())
    );
    // Any one stock of the feed moving is enough: the exchange is open.
    t.sources[CHECK as usize].set_moved(&REGULAR_OPEN);
    assert_eq!(t.nvda(), Ok(150 * P));
    assert_eq!(t.pick(), (CHECK, WITNESS, 0b110));
}

/// And it is no better at 16:00, when regular hours would have ended, or the next morning: the last
/// move is from before the exchange should have opened.
#[test]
fn an_unannounced_closure_lasts_until_something_moves() {
    let t = T::new();
    let before = REGULAR_OPEN - 90 * 60;
    for hours in [0, 3, 6] {
        t.at(REGULAR_OPEN + hours * HOUR + 1_799);
        t.all(150 * P, 150 * P, 150 * P);
        t.sources[PRIMARY as usize].set_moved(&before);
        t.sources[CHECK as usize].set_moved(&before);
        assert_eq!(t.nvda(), Err(NOT_TRADING), "{hours} h");
    }
    // 16:00, 19:59 and 20:01 New York. The check feed's day is over either way.
    let close = REGULAR_OPEN + 6 * HOUR + 1_800;
    for at in [close, close + 4 * HOUR - 60, close + 4 * HOUR + 60] {
        t.at(at);
        t.all(150 * P, 150 * P, 150 * P);
        t.sources[PRIMARY as usize].set_moved(&(at - HOUR).min(REGULAR_OPEN - 1));
        assert_eq!(t.nvda(), Err(NOT_TRADING), "{at}");
    }
    // The next session opens and the first price moves.
    t.say(PRIMARY, 150 * P);
    assert_eq!(t.nvda(), Ok(150 * P));
}

#[test]
fn a_session_starts_with_its_first_move() {
    let t = T::new();
    // One second before 09:30 the primary may still stand on a move from the night.
    t.at(REGULAR_OPEN - 1);
    t.all(150 * P, 150 * P, 150 * P);
    t.sources[PRIMARY as usize].set_moved(&(REGULAR_OPEN - 5 * HOUR));
    assert_eq!(t.nvda(), Ok(150 * P));
    // At 09:30 it has to move again.
    t.at(REGULAR_OPEN);
    assert_eq!(t.nvda(), Err(NOT_TRADING));
    t.at(REGULAR_OPEN + 40);
    t.say(PRIMARY, 150 * P);
    assert_eq!(t.nvda(), Ok(150 * P));
}

#[test]
fn a_feed_that_stands_still_for_too_long_is_not_trading() {
    let t = T::new();
    t.at(EARLY_TS);
    t.all(150 * P, 150 * P, 150 * P);
    t.sources[PRIMARY as usize].set_moved(&(EARLY_TS - 12 * HOUR));
    assert_eq!(t.nvda(), Ok(150 * P));
    t.sources[PRIMARY as usize].set_moved(&(EARLY_TS - 12 * HOUR - 1));
    assert_eq!(t.nvda(), Err(NOT_TRADING));
}

/// After a weekend each stock needs its own price from the new session, even once others moved.
#[test]
fn fridays_price_does_not_vote_on_sunday_night() {
    let t = T::new();
    t.at(REOPEN_TS + 60);
    t.say(WITNESS, 150 * P);
    t.say_at(PRIMARY, 150 * P, REOPEN_TS - 60);
    t.sources[PRIMARY as usize].set_moved(&(REOPEN_TS + 30));
    assert_eq!(t.nvda(), Err(STALE));
    t.say(PRIMARY, 150 * P);
    assert_eq!(t.nvda(), Ok(150 * P));
}

/// The check feed only writes a price that moved half a percent. Once it is trading, yesterday's
/// last price still holds.
#[test]
fn the_check_feeds_price_from_yesterday_votes_once_the_feed_trades() {
    let t = T::new();
    t.say_at(PRIMARY, 150 * P, STRETCH_OPEN - 1);
    t.say(WITNESS, 150 * P);
    t.say_at(CHECK, 150 * P, OPEN_TS - 20 * HOUR);
    t.sources[CHECK as usize].set_moved(&(REGULAR_OPEN + 30));
    assert_eq!(t.nvda(), Ok(150 * P));
    assert_eq!(t.pick(), (CHECK, WITNESS, 0b110));
}

#[test]
fn every_age_limit_holds_to_the_second() {
    // Confirmed 300 seconds ago counts; 301 does not.
    let t = T::new();
    t.all(150 * P, 150 * P, 150 * P);
    t.at(OPEN_TS + 300);
    assert_eq!(t.nvda(), Ok(150 * P));
    t.at(OPEN_TS + 301);
    assert_eq!(t.nvda(), Err(STALE));
    // A signed price 26 hours old, and the witness's trade an hour old.
    t.say(WITNESS, 150 * P);
    t.say_at(CHECK, 150 * P, t.now() - 26 * HOUR);
    t.sources[CHECK as usize].set_moved(&(t.now() - 1));
    assert_eq!(t.nvda(), Ok(150 * P));
    t.say_at(CHECK, 150 * P, t.now() - 26 * HOUR - 1);
    assert_eq!(t.nvda(), Err(STALE));
    t.say(CHECK, 150 * P);
    t.say_at(WITNESS, 150 * P, t.now() - HOUR);
    assert_eq!(t.nvda(), Ok(150 * P));
    t.say_at(WITNESS, 150 * P, t.now() - HOUR - 1);
    assert_eq!(t.nvda(), Err(STALE));
}

/// A source with no price for a stock, or no contract at all, is a missing vote.
#[test]
fn a_source_that_cannot_answer_is_a_missing_vote() {
    let t = T::new();
    t.say(PRIMARY, 150 * P);
    t.say(CHECK, 151 * P);
    assert_eq!(t.pick(), (PRIMARY, CHECK, 0b101));
    let t = T::with(|c| {
        let nobody = Address::generate(c.clock.env());
        c.witness = Some(nobody);
    });
    t.all(150 * P, 150 * P, 151 * P);
    assert_eq!(t.nvda(), Ok(150 * P));
    // None of the three: no price, and no failure.
    let v = T::new();
    let v = v.guard.verdict(&v.syms);
    assert_eq!(
        (v.reason, v.prices.get(1), v.max_gap_bps),
        (STALE, Some(0), u32::MAX)
    );
}

/// A source that answers with something that is no list of prices has no vote either.
#[contract]
struct Garbage;

#[contractimpl]
impl Garbage {
    pub fn quotes(_env: Env, assets: Vec<Symbol>) -> Vec<Symbol> {
        assets
    }
    pub fn moved_at(_env: Env) -> u64 {
        OPEN_TS
    }
}

#[test]
fn a_source_that_answers_nonsense_is_a_missing_vote() {
    let t = T::with(|c| {
        let env = c.clock.env().clone();
        c.witness = Some(env.register(Garbage, ()));
    });
    t.all(150 * P, 150 * P, 151 * P);
    assert_eq!((t.nvda(), t.pick().2), (Ok(150 * P), 0b101));
    let t = T::with(|c| {
        let env = c.clock.env().clone();
        c.primary = env.register(Garbage, ());
    });
    t.all(150 * P, 150 * P, 151 * P);
    assert_eq!((t.nvda(), t.pick().2), (Ok(151 * P), 0b110));
}

/// A source that answers for fewer stocks than it was asked about has no vote on any.
#[contract]
struct Short;

#[contractimpl]
impl Short {
    pub fn quotes(env: Env, assets: Vec<Symbol>) -> Vec<Quote> {
        assert_eq!(assets.len(), 2);
        let q = Quote {
            price: 300 * P,
            source_time: OPEN_TS - 1,
            round: 1,
            checked_at: OPEN_TS,
        };
        vec![&env, q]
    }
    pub fn moved_at(_env: Env) -> u64 {
        OPEN_TS
    }
}

#[test]
fn a_source_that_answers_for_some_stocks_votes_on_none() {
    let t = T::with(|c| {
        let env = c.clock.env().clone();
        c.witness = Some(env.register(Short, ()));
    });
    t.all(150 * P, 150 * P, 150 * P);
    let fresh = t.guard.sources(&t.syms).iter().map(|p| p.fresh);
    assert_eq!(std::vec::Vec::from_iter(fresh), [0b101, 0b101]);
}

/// A clock that does not say it is open is closed, whichever half of its answer says so.
#[contract]
struct OddClock;

#[contractimpl]
impl OddClock {
    pub fn __constructor(env: Env, state: u32, stretch_open: u64) {
        let s = MarketStatus {
            state,
            stretch_open,
            closes_at: OPEN_TS + HOUR,
            next_open: 0,
            regular_open: REGULAR_OPEN,
            last_regular_open: REGULAR_OPEN,
        };
        env.storage().instance().set(&symbol_short!("s"), &s);
    }
    pub fn status(env: Env) -> MarketStatus {
        env.storage().instance().get(&symbol_short!("s")).unwrap()
    }
}

#[test]
fn a_clock_has_to_say_open_and_since_when() {
    for (state, since, reason) in [
        (0u32, STRETCH_OPEN, 0),
        (1, STRETCH_OPEN, Error::MarketClosed as u32),
        (0, 0, Error::MarketClosed as u32),
    ] {
        let t = T::with(|c| {
            let env = c.clock.env().clone();
            c.clock = env.register(OddClock, (state, since));
        });
        t.all(150 * P, 150 * P, 150 * P);
        assert_eq!(t.reason(), reason, "{state} {since}");
    }
}

/// A dollar oracle that counts in another number of decimals, as Reflector does with 14.
#[contract]
struct FineDollar;

#[contractimpl]
impl FineDollar {
    pub fn __constructor(env: Env, price: i128, decimals: u32) {
        let s = env.storage().instance();
        s.set(&symbol_short!("p"), &price);
        s.set(&symbol_short!("d"), &decimals);
    }
    pub fn lastprice(env: Env, _asset: Asset) -> Option<PriceData> {
        Some(PriceData {
            price: env.storage().instance().get(&symbol_short!("p")).unwrap(),
            timestamp: env.ledger().timestamp(),
        })
    }
    pub fn decimals(env: Env) -> u32 {
        env.storage().instance().get(&symbol_short!("d")).unwrap()
    }
}

#[test]
fn a_dollar_is_a_dollar_in_any_decimals() {
    let off = Error::DollarOffPeg as u32;
    for (price, decimals, reason, read) in [
        (99_000_000_000_000i128, 14u32, 0, 99_000_000),
        (97_000_000_000_000, 14, off, 97_000_000),
        (100_000_000, 8, 0, 100_000_000),
        (99, 2, 0, 99_000_000),
        (97, 2, off, 97_000_000),
        (1, 0, 0, 100_000_000),
        // A scale nobody can use is no price, not a failure.
        (1, 60, STALE, 0),
        (i128::MAX, 2, STALE, 0),
    ] {
        let t = T::with(|c| {
            let env = c.clock.env().clone();
            let DollarRule::Checked(d) = &mut c.dollar else {
                unreachable!()
            };
            d.oracle = env.register(FineDollar, (price, decimals));
        });
        t.all(150 * P, 150 * P, 150 * P);
        assert_eq!(t.reason(), reason, "{price} with {decimals}");
        assert_eq!(t.guard.dollar().unwrap().price, read);
    }
}

/// Of a basket, a verdict's times are those of its oldest price, wherever it stands in the list.
#[test]
fn the_oldest_price_of_a_basket_counts_first_or_last() {
    let both = |reverse: bool| {
        let t = T::new();
        let say = |s: u32, asset: Symbol, time: u64| {
            t.sources[s as usize].post(&vec![
                &t.env,
                Post {
                    asset,
                    price: 150 * P,
                    source_time: time,
                    round: 1,
                },
            ]);
        };
        let (aapl, nvda) = (symbol_short!("AAPL"), symbol_short!("NVDA"));
        // Confirmed at -40, -30, -20 and -10 seconds, by source and stock.
        for (ago, s, asset) in [
            (40, CHECK, aapl.clone()),
            (30, PRIMARY, aapl.clone()),
            (20, CHECK, nvda.clone()),
            (10, PRIMARY, nvda.clone()),
        ] {
            t.at(OPEN_TS - ago);
            say(s, asset, OPEN_TS - 100 - ago);
        }
        t.at(OPEN_TS);
        let v = t.guard.verdict(&match reverse {
            true => vec![&t.env, nvda, aapl],
            false => vec![&t.env, aapl, nvda],
        });
        assert_eq!(v.reason, 0);
        (
            (v.oldest_source, v.check_oldest_source),
            (v.primary_confirmed, v.oldest_confirmed),
        )
    };
    let want = ((OPEN_TS - 130, OPEN_TS - 140), (OPEN_TS - 30, OPEN_TS - 40));
    assert_eq!((both(false), both(true)), (want, want));
}

/// Too few prices is said to be that, and not a market that stands still, when the only source
/// standing still is the witness.
#[test]
fn a_witness_standing_still_is_not_the_exchange_standing_still() {
    let t = T::new();
    t.at(EARLY_TS);
    t.say(WITNESS, 150 * P);
    t.sources[WITNESS as usize].set_moved(&(STRETCH_OPEN - 1));
    assert_eq!(t.reason(), STALE);
    t.say(PRIMARY, 150 * P);
    t.sources[PRIMARY as usize].set_moved(&(STRETCH_OPEN - 1));
    assert_eq!(t.reason(), NOT_TRADING);
}

/// A price from the second the week's session opened is this session's, a second before is not, for
/// the witness as for the signed feed.
#[test]
fn a_session_starts_to_the_second() {
    let t = T::new();
    t.at(REOPEN_TS + 60);
    let both = |primary: u64, witness: u64| {
        t.say_at(PRIMARY, 150 * P, primary);
        t.say_at(WITNESS, 150 * P, witness);
        for s in [PRIMARY, WITNESS] {
            t.sources[s as usize].set_moved(&REOPEN_TS);
        }
        t.pick().2
    };
    assert_eq!(both(REOPEN_TS, REOPEN_TS), 0b11);
    assert_eq!(both(REOPEN_TS - 1, REOPEN_TS), 0b10);
    assert_eq!(both(REOPEN_TS, REOPEN_TS - 1), 0b01);
}

#[test]
fn a_new_guard_stays_a_month_without_being_used() {
    use soroban_sdk::testutils::storage::Instance as _;
    let t = T::new();
    let read = || t.env.storage().instance().get_ttl();
    assert_eq!(t.env.as_contract(&t.guard.address, read), 500_000);
}

#[test]
fn one_bad_stock_stops_a_basket_but_not_the_others() {
    let t = T::new();
    t.all(150 * P, 160 * P, 170 * P);
    assert_eq!(t.reason(), MISMATCH);
    assert_eq!(t.guard.lastprice(&nvda()), None);
    let aapl = t.guard.lastprice(&Asset::Other(symbol_short!("AAPL")));
    assert_eq!(aapl.map(|p| p.price), Some(300 * P));
}

#[test]
fn a_closed_market_has_no_price() {
    let t = T::new();
    t.all(150 * P, 150 * P, 150 * P);
    t.at(SAT_TS);
    t.say(WITNESS, 150 * P);
    let v = t.guard.verdict(&t.syms);
    assert_eq!(
        (v.reason, v.market.state, v.market.next_open),
        (4, 1, REOPEN_TS)
    );
    assert_eq!(t.guard.lastprice(&nvda()), None);
    assert_eq!(
        t.guard.try_checked_prices(&t.syms).unwrap_err(),
        Ok(Error::MarketClosed.into())
    );
}

#[test]
fn a_dollar_off_its_peg_stops_every_price() {
    let t = T::new();
    t.all(150 * P, 150 * P, 150 * P);
    let reason = |price| {
        t.usdc(price);
        t.reason()
    };
    assert_eq!(reason(98_000_000), 0);
    assert_eq!(reason(97_990_000), Error::DollarOffPeg as u32);
    assert_eq!(reason(102_040_000), 0);
    assert_eq!(reason(102_060_000), Error::DollarOffPeg as u32);
    assert_eq!(t.guard.dollar().unwrap().depeg_bps, 201);
    // No price, or one that cannot be scaled, is a missing dollar price, never a failure.
    for bad in [0, -1] {
        assert_eq!(reason(bad), STALE);
    }
    t.usdc(P);
    t.env.ledger().set_timestamp(OPEN_TS + HOUR + 1);
    t.all(150 * P, 150 * P, 150 * P);
    assert_eq!(t.reason(), STALE);
}

#[test]
fn a_guard_without_a_dollar_check_ignores_the_dollar() {
    let t = T::with(|c| c.dollar = DollarRule::Unchecked);
    t.all(150 * P, 150 * P, 150 * P);
    t.usdc(50_000_000);
    assert_eq!((t.reason(), t.guard.dollar()), (0, None));
}

#[test]
fn sep40_answers_from_the_current_price() {
    let t = T::new();
    t.all(150 * P, 150 * P, 150 * P);
    let now = PriceData {
        price: 150 * P,
        timestamp: OPEN_TS - 1,
    };
    assert_eq!(t.guard.lastprice(&nvda()), Some(now.clone()));
    assert_eq!(t.guard.prices(&nvda(), &5), Some(vec![&t.env, now.clone()]));
    assert_eq!(t.guard.prices(&nvda(), &0), None);
    assert_eq!(t.guard.price(&nvda(), &(OPEN_TS - 1)), Some(now));
    assert_eq!(t.guard.price(&nvda(), &(OPEN_TS - 900)), None);
    let token = Asset::Stellar(Address::generate(&t.env));
    assert_eq!(t.guard.lastprice(&token), None);
    assert_eq!((t.guard.decimals(), t.guard.resolution()), (8, 300));
    assert_eq!(t.guard.base(), Asset::Other(symbol_short!("USD")));
    assert_eq!(t.guard.assets().len(), 0); // what the primary lists: the test feed lists nothing
}

/// A price so far off that the gap does not fit a number is a disagreement, not a failure.
#[test]
fn absurd_prices_are_disagreements() {
    let t = T::new();
    t.all(i128::MAX, 1, i128::MAX / 2);
    assert_eq!(t.nvda(), Err(MISMATCH));
    t.all(i128::MAX, 150 * P, 150 * P);
    assert_eq!(t.nvda(), Err(MISMATCH));
    t.all(0, -5, 150 * P);
    assert_eq!(t.nvda(), Err(STALE));
    assert_eq!(gap_bps(i128::MAX, 1), u32::MAX);
}

#[test]
fn a_guard_that_could_not_do_its_job_cannot_be_deployed() {
    type Change = fn(&mut GuardConfig);
    let bad: [(&str, Change); 16] = [
        (
            "watchers, and a spread that hides the split next to the true one",
            |c| {
                c.watchers.push_back(c.primary.clone());
                c.max_spread_bps = 250;
            },
        ),
        ("no gap", |c| c.max_gap_bps = 0),
        ("a gap wider than the spread", |c| c.max_gap_bps = 201),
        ("spread over 100%", |c| c.max_spread_bps = 10_001),
        ("no confirmation age", |c| c.max_age = 0),
        ("no signed age", |c| c.signed_max_age = 0),
        ("no witness age", |c| c.witness_max_age = 0),
        ("no still limit", |c| c.max_still = 0),
        ("primary checks itself", |c| c.check = c.primary.clone()),
        ("primary is the witness", |c| {
            c.witness = Some(c.primary.clone())
        }),
        ("check is the witness", |c| {
            c.witness = Some(c.check.clone())
        }),
        ("primary is both", |c| c.primary = c.check.clone()),
        ("no depeg limit", |c| dollar(c).max_depeg_bps = 0),
        ("depeg over 100%", |c| dollar(c).max_depeg_bps = 10_001),
        ("no dollar age", |c| dollar(c).max_age = 0),
        ("all of it", |c| {
            c.max_age = 0;
            c.max_still = 0;
        }),
    ];
    fn dollar(c: &mut GuardConfig) -> &mut DollarCheck {
        match &mut c.dollar {
            DollarRule::Checked(d) => d,
            DollarRule::Unchecked => unreachable!(),
        }
    }
    for (what, change) in bad {
        let r = std::panic::catch_unwind(|| T::with(change));
        let e = r.err().unwrap_or_else(|| panic!("deployed with {what}"));
        let text = e.downcast_ref::<std::string::String>().unwrap();
        assert!(text.contains("Error(Contract, #1)"), "{what}: {text}");
    }
    // Under 2.5% with watchers, and any spread without them.
    T::with(|c| {
        c.watchers.push_back(c.primary.clone());
        c.max_spread_bps = 249;
    });
    T::with(|c| c.max_spread_bps = 5_000);
    // Without a witness its age limit means nothing.
    T::with(|c| {
        c.witness = None;
        c.witness_max_age = 0;
    });
}

// ---- a stock split ------------------------------------------------------------------------------

/// A guard with two watchers.
fn watched() -> (T, Address, Address) {
    let t = T::with(|c| {
        let env = c.clock.env().clone();
        c.watchers = vec![&env, Address::generate(&env), Address::generate(&env)];
    });
    let w = t.guard.config().watchers;
    (t, w.get(0).unwrap(), w.get(1).unwrap())
}

fn times(n: u32, d: u32) -> Scales {
    let r = Ratio { n, d };
    Scales {
        check: r,
        witness: r,
    }
}

fn refused<T: core::fmt::Debug>(
    r: Result<T, Result<soroban_sdk::Error, soroban_sdk::InvokeError>>,
) -> Error {
    let code = match r.unwrap_err() {
        Ok(e) => e,
        Err(e) => panic!("{e:?}"),
    };
    [
        Error::InvalidConfig,
        Error::NotWatcher,
        Error::AlreadyAnnounced,
        Error::NotAnnounced,
        Error::TooEarly,
        Error::NotShown,
    ]
    .into_iter()
    .find(|e| soroban_sdk::Error::from(*e) == code)
    .unwrap()
}

/// Ten for one, announced a week ahead. From the split the stock has no price; once both signed feeds
/// show the ratio anyone puts it in force, and the price is the token's again, as if nothing happened.
#[test]
fn a_split_announced_and_shown_brings_the_price_back() {
    use soroban_sdk::{testutils::Events as _, Event as _};
    let (t, w, _) = watched();
    let nvda = symbol_short!("NVDA");
    t.all(150 * P, 150 * P, 150 * P);
    t.env.mock_all_auths();
    t.guard.announce_split(&w, &nvda, &times(10, 1));
    let from = OPEN_TS + SPLIT_DELAY;
    assert_eq!(
        t.guard.next_split(&nvda),
        Some(AnnouncedSplit {
            scales: times(10, 1),
            from
        })
    );
    t.env.set_auths(&[]);
    // Announced is not in force: nothing changes until the feeds show it.
    assert_eq!(t.nvda(), Ok(150 * P));
    assert_eq!(refused(t.guard.try_apply_split(&nvda)), Error::TooEarly);
    // Tuesday a week later, 10:00 New York: the share is a tenth, the token is not.
    t.at(from - 1);
    t.all(151 * P, 1510 * P / 100, 1505 * P / 100);
    assert_eq!(t.nvda(), Err(MISMATCH));
    assert_eq!(refused(t.guard.try_apply_split(&nvda)), Error::TooEarly);
    t.at(from);
    t.all(151 * P, 1510 * P / 100, 1505 * P / 100);
    assert_eq!(t.nvda(), Err(MISMATCH));
    // Nobody signs this call.
    t.guard.apply_split(&nvda);
    let applied = SplitApplied {
        asset: nvda.clone(),
        scales: times(10, 1),
    };
    let ev = t.env.events().all().filter_by_contract(&t.guard.address);
    assert!(ev
        .events()
        .contains(&applied.to_xdr(&t.env, &t.guard.address)));
    assert_eq!(
        (t.guard.scales(&nvda), t.guard.next_split(&nvda)),
        (times(10, 1), None)
    );
    // The price is the primary's, and the others are shown in its unit.
    let v = t.guard.verdict(&t.syms);
    assert_eq!((v.reason, v.prices.get(1)), (0, Some(151 * P)));
    assert_eq!(v.checks.get(1), Some(151 * P));
    assert_eq!(t.pick(), (PRIMARY, WITNESS, ALL));
    // The other stock was never touched.
    assert_eq!(t.guard.scales(&symbol_short!("AAPL")), times(1, 1));
    assert_eq!(v.prices.get(0), Some(300 * P));
    // In the evening the witness alone confirms the token's price, counted in tens.
    t.at(from + 12 * HOUR);
    t.say(PRIMARY, 152 * P);
    t.say(WITNESS, 1521 * P / 100);
    assert_eq!(t.nvda(), Ok(152 * P));
    // A witness that counts like the primary after all is against it now.
    t.say(WITNESS, 152 * P);
    assert_eq!(t.nvda(), Err(MISMATCH));
}

/// The watchers alone can do nothing: a ratio the two signed prices do not show is never applied,
/// whoever asks and however long it waits.
#[test]
fn watchers_cannot_set_a_ratio_the_signed_prices_do_not_show() {
    let (t, w, _) = watched();
    let nvda = symbol_short!("NVDA");
    t.env.mock_all_auths();
    t.guard.announce_split(&w, &nvda, &times(2, 1));
    let from = OPEN_TS + SPLIT_DELAY;
    t.at(from);
    let not_shown = |primary, witness, check| {
        t.all(primary, witness, check);
        assert_eq!(refused(t.guard.try_apply_split(&nvda)), Error::NotShown);
        assert_eq!(t.guard.scales(&nvda), times(1, 1));
    };
    // No split happened.
    not_shown(150 * P, 150 * P, 150 * P);
    // Another ratio happened.
    not_shown(150 * P, 15 * P, 15 * P);
    // The check shows it, but does not vote: before the open its price is yesterday's.
    t.at(from + 20 * HOUR);
    t.say(PRIMARY, 150 * P);
    t.say(WITNESS, 75 * P);
    assert_eq!(refused(t.guard.try_apply_split(&nvda)), Error::NotShown);
    // Shown, it goes in, a day late or not.
    t.at(from + 24 * HOUR);
    t.all(150 * P, 75 * P, 75 * P);
    t.guard.apply_split(&nvda);
    assert_eq!(t.nvda(), Ok(150 * P));
}

/// No split happens, and the stock opens half as high again. The primary has the morning's price;
/// the check still holds yesterday's close, which is its newest and votes, because another stock on
/// that feed has moved. Two prices from two days show nothing: only this session's count.
#[test]
fn yesterdays_close_against_this_mornings_open_shows_nothing() {
    let (t, w, _) = watched();
    let (aapl, nvda) = (symbol_short!("AAPL"), symbol_short!("NVDA"));
    let post = |s: u32, asset: &Symbol, price: i128, source_time: u64| {
        t.sources[s as usize].post(&vec![
            &t.env,
            Post {
                asset: asset.clone(),
                price,
                source_time,
                round: 1,
            },
        ]);
    };
    t.all(150 * P, 150 * P, 150 * P);
    t.env.mock_all_auths();
    t.guard.announce_split(&w, &nvda, &times(3, 2));
    t.env.set_auths(&[]);
    let from = OPEN_TS + SPLIT_DELAY;
    t.at(from);
    for src in [PRIMARY, CHECK] {
        post(src, &aapl, 300 * P, from - 1);
    }
    post(PRIMARY, &nvda, 225 * P, from - 1);
    post(CHECK, &nvda, 150 * P, from - 18 * HOUR);
    for a in [&aapl, &nvda] {
        post(WITNESS, a, 225 * P, from - 2 * HOUR);
    }
    // Both signed prices vote, and under three for two they agree to the cent.
    assert_eq!(t.pick().2 & 0b101, 0b101);
    assert_eq!(refused(t.guard.try_apply_split(&nvda)), Error::NotShown);
    assert_eq!(t.guard.scales(&nvda), times(1, 1));
    // Once the check prints this morning there is nothing left to mistake: 225 and 225.
    post(CHECK, &nvda, 225 * P, from - 1);
    assert_eq!(refused(t.guard.try_apply_split(&nvda)), Error::NotShown);
    assert_eq!(t.nvda(), Ok(225 * P));
}

/// The other way round: the check has this morning's price, the primary's newest is from before
/// the open. Only when both are from this session does a real split go in, and with no vote of
/// the witness its ratio stays.
#[test]
fn a_split_takes_both_signed_prices_of_this_session() {
    let (t, w, _) = watched();
    let nvda = symbol_short!("NVDA");
    t.env.mock_all_auths();
    t.guard.announce_split(&w, &nvda, &times(3, 2));
    let from = OPEN_TS + SPLIT_DELAY;
    t.at(from);
    // Another stock has moved on the primary since the open, so the primary votes on this one too.
    let post = |asset: Symbol, price: i128, source_time: u64| {
        t.sources[PRIMARY as usize].post(&vec![
            &t.env,
            Post {
                asset,
                price,
                source_time,
                round: 1,
            },
        ]);
    };
    post(symbol_short!("AAPL"), 300 * P, from - 1);
    post(nvda.clone(), 150 * P, from - HOUR);
    t.say(CHECK, 100 * P);
    t.say_at(WITNESS, 100 * P, from - 2 * HOUR);
    assert_eq!(t.pick().2, 0b101);
    assert_eq!(refused(t.guard.try_apply_split(&nvda)), Error::NotShown);
    t.say(PRIMARY, 150 * P);
    t.guard.apply_split(&nvda);
    let only_check = Scales {
        check: Ratio { n: 3, d: 2 },
        witness: Ratio { n: 1, d: 1 },
    };
    assert_eq!((t.guard.scales(&nvda), t.nvda()), (only_check, Ok(150 * P)));
}

/// A ratio changes by the step a split makes or not at all. Two prices within the limits agree
/// under 1 and under 1.02, so a small ratio would let the watchers lean a price, and one just off a
/// real split's (51/25 for two for one) would lean it on the split's day. A morning gap of a tenth
/// is no split.
#[test]
fn only_the_step_a_split_makes_can_be_announced() {
    let (t, w, _) = watched();
    let nvda = symbol_short!("NVDA");
    t.env.mock_all_auths();
    let pair = |check: (u32, u32), witness: (u32, u32)| Scales {
        check: Ratio {
            n: check.0,
            d: check.1,
        },
        witness: Ratio {
            n: witness.0,
            d: witness.1,
        },
    };
    for small in [
        times(1009, 1000),
        times(102, 100),
        times(11, 10),
        times(5, 4),
        times(10, 7),
        times(7, 10),
        // Far enough from 1, and no split: 2% off two for one, five for two, one over the most.
        times(51, 25),
        times(25, 51),
        times(5, 2),
        times(41, 2),
        times(MAX_SPLIT as u32 + 1, 1),
        times(1, MAX_SPLIT as u32 + 1),
        times(MAX_RATIO, 1),
        // The same number written another way is no change either.
        times(2, 2),
        // One ratio a split away does not carry a small step in the other.
        pair((2, 1), (11, 10)),
        pair((11, 10), (2, 1)),
    ] {
        let r = t.guard.try_announce_split(&w, &nvda, &small);
        assert_eq!(refused(r), Error::InvalidConfig, "{small:?}");
    }
    // Every whole number for one up to the most is a split, either way round, and three for two.
    let aapl = symbol_short!("AAPL");
    for k in 2..=MAX_SPLIT as u32 {
        for split in [times(k, 1), times(1, k), times(2 * k, 2)] {
            t.guard.announce_split(&w, &aapl, &split);
            t.guard.withdraw_split(&w, &aapl);
        }
    }
    t.guard.announce_split(&w, &aapl, &times(2, 3));
    t.guard.withdraw_split(&w, &aapl);
    // From a ratio in force the step counts, not the ratio.
    t.guard.announce_split(&w, &nvda, &times(3, 2));
    t.at(OPEN_TS + SPLIT_DELAY);
    t.all(150 * P, 100 * P, 100 * P);
    t.guard.apply_split(&nvda);
    // Two for one is a step from the ratio before, and that does not count: only the split next
    // to the last one would, and three for two has none.
    for small in [times(8, 5), times(7, 4), times(6, 4), times(2, 1)] {
        let r = t.guard.try_announce_split(&w, &nvda, &small);
        assert_eq!(refused(r), Error::InvalidConfig, "{small:?}");
    }
    t.guard.announce_split(&w, &nvda, &times(3, 1));
    // A ratio that stays is stored as it was, however it was written.
    assert_eq!(
        t.guard
            .try_announce_split(&w, &symbol_short!("AAPL"), &pair((2, 1), (3, 3))),
        Ok(Ok(()))
    );
    assert_eq!(
        t.guard.next_split(&symbol_short!("AAPL")).unwrap().scales,
        pair((2, 1), (1, 1))
    );
}

/// An announcement nobody used lapses a week after its day: it does not wait for a wrong print.
#[test]
fn an_announcement_lapses() {
    let (t, w, other) = watched();
    let nvda = symbol_short!("NVDA");
    t.env.mock_all_auths();
    t.guard.announce_split(&w, &nvda, &times(2, 1));
    let from = OPEN_TS + SPLIT_DELAY;
    // The last second of its time, a Tuesday at 10:00: still there, and nothing shows it.
    t.at(from + SPLIT_WINDOW);
    t.all(150 * P, 150 * P, 150 * P);
    assert!(t.guard.next_split(&nvda).is_some());
    assert_eq!(refused(t.guard.try_apply_split(&nvda)), Error::NotShown);
    // One second later the prices show it, and it is gone.
    t.at(from + SPLIT_WINDOW + 1);
    t.all(150 * P, 75 * P, 75 * P);
    assert_eq!(t.guard.next_split(&nvda), None);
    assert_eq!(refused(t.guard.try_apply_split(&nvda)), Error::NotAnnounced);
    assert_eq!(
        refused(t.guard.try_withdraw_split(&other, &nvda)),
        Error::NotAnnounced
    );
    assert_eq!(
        (t.guard.scales(&nvda), t.nvda()),
        (times(1, 1), Err(MISMATCH))
    );
    // A new one can be made, and waits its week like the first.
    t.guard.announce_split(&other, &nvda, &times(2, 1));
    assert_eq!(refused(t.guard.try_apply_split(&nvda)), Error::TooEarly);
    t.at(from + SPLIT_WINDOW + 1 + SPLIT_DELAY);
    t.all(150 * P, 75 * P, 75 * P);
    t.guard.apply_split(&nvda);
    assert_eq!(t.nvda(), Ok(150 * P));
}

/// Nobody knows ahead how the witness's market will count a split. One announcement names both
/// ratios, and each goes in when its own source shows it: the check's on the two signed prices, the
/// witness's only at a moment when the witness votes.
#[test]
fn each_ratio_goes_in_when_its_own_source_shows_it() {
    let (t, w, _) = watched();
    let nvda = symbol_short!("NVDA");
    let only_check = Scales {
        check: Ratio { n: 2, d: 1 },
        witness: Ratio { n: 1, d: 1 },
    };
    t.env.mock_all_auths();
    t.guard.announce_split(&w, &nvda, &times(2, 1));
    t.env.set_auths(&[]);
    let from = OPEN_TS + SPLIT_DELAY;
    t.at(from);
    // The witness's market keeps the token's value: its price is the primary's. The check's ratio
    // goes in, the witness's does not, and the announcement stays for it.
    t.all(150 * P, 150 * P, 75 * P);
    t.guard.apply_split(&nvda);
    assert_eq!(t.guard.scales(&nvda), only_check);
    assert_eq!(t.guard.next_split(&nvda).unwrap().scales, times(2, 1));
    assert_eq!((t.nvda(), t.pick()), (Ok(150 * P), (PRIMARY, WITNESS, ALL)));
    // Nothing more to apply while the witness says so.
    assert_eq!(refused(t.guard.try_apply_split(&nvda)), Error::NotShown);
    // A day later its market counts in halves after all: against every price until its ratio is in.
    t.at(from + 24 * HOUR);
    t.all(150 * P, 75 * P, 75 * P);
    assert_eq!(t.nvda(), Err(MISMATCH));
    t.guard.apply_split(&nvda);
    assert_eq!(
        (t.guard.scales(&nvda), t.guard.next_split(&nvda)),
        (times(2, 1), None)
    );
    assert_eq!((t.nvda(), t.pick()), (Ok(150 * P), (PRIMARY, WITNESS, ALL)));
}

/// The witness's ratio never changes on a moment the witness does not vote in, so a wrong one
/// cannot slip in beside the check's. And one that has become wrong can be put right alone.
#[test]
fn the_witness_ratio_takes_the_witness_vote() {
    let (t, w, _) = watched();
    let nvda = symbol_short!("NVDA");
    let only_check = Scales {
        check: Ratio { n: 2, d: 1 },
        witness: Ratio { n: 1, d: 1 },
    };
    t.env.mock_all_auths();
    t.guard.announce_split(&w, &nvda, &times(2, 1));
    let from = OPEN_TS + SPLIT_DELAY;
    t.at(from);
    // The split is there, and the witness's last trade is two hours old: it has no vote.
    t.say(PRIMARY, 150 * P);
    t.say(CHECK, 75 * P);
    t.say_at(WITNESS, 75 * P, from - 2 * HOUR);
    t.guard.apply_split(&nvda);
    assert_eq!(t.guard.scales(&nvda), only_check);
    // It trades again, in halves: now all three show its ratio.
    t.all(150 * P, 75 * P, 75 * P);
    t.guard.apply_split(&nvda);
    assert_eq!(
        (t.guard.scales(&nvda), t.nvda()),
        (times(2, 1), Ok(150 * P))
    );
    // Months later its market changes its mind and counts like the primary: against every price.
    t.all(150 * P, 150 * P, 75 * P);
    assert_eq!(t.nvda(), Err(MISMATCH));
    // The check's ratio stays, the witness's goes back to 1.
    t.guard.announce_split(&w, &nvda, &only_check);
    t.at(from + SPLIT_DELAY);
    // Not on the two signed prices alone: they say nothing about the witness.
    t.say(PRIMARY, 150 * P);
    t.say(CHECK, 75 * P);
    t.say_at(WITNESS, 150 * P, from + SPLIT_DELAY - 2 * HOUR);
    assert_eq!(refused(t.guard.try_apply_split(&nvda)), Error::NotShown);
    t.all(150 * P, 150 * P, 75 * P);
    t.guard.apply_split(&nvda);
    assert_eq!(
        (t.guard.scales(&nvda), t.guard.next_split(&nvda), t.nvda()),
        (only_check, None, Ok(150 * P))
    );
    // A guard without a witness has no ratio for one.
    let (plain, w, _) = {
        let t = T::with(|c| {
            let env = c.clock.env().clone();
            c.watchers = vec![&env, Address::generate(&env), Address::generate(&env)];
            c.witness = None;
            c.witness_max_age = 0;
        });
        let w = t.guard.config().watchers;
        (t, w.get(0).unwrap(), w.get(1).unwrap())
    };
    plain.env.mock_all_auths();
    let r = plain.guard.try_announce_split(&w, &nvda, &times(2, 1));
    assert_eq!(refused(r), Error::InvalidConfig);
    plain.guard.announce_split(&w, &nvda, &only_check);
}

/// A dollar off its peg, or a dollar oracle that says nothing, does not hold a split back: the
/// stock still has no price, but its ratio is right when the dollar returns.
#[test]
fn a_split_does_not_wait_for_the_dollar() {
    for dollar in [P * 9 / 10, 0] {
        let (t, w, _) = watched();
        let nvda = symbol_short!("NVDA");
        t.env.mock_all_auths();
        t.guard.announce_split(&w, &nvda, &times(2, 1));
        t.at(OPEN_TS + SPLIT_DELAY);
        t.all(150 * P, 75 * P, 75 * P);
        if dollar > 0 {
            t.usdc(dollar);
        } else {
            // Two hours on, the dollar oracle's last word is too old.
            t.at(OPEN_TS + SPLIT_DELAY + 2 * HOUR);
            t.all(150 * P, 75 * P, 75 * P);
            t.env.ledger().set_timestamp(t.now() + HOUR + 1);
            t.all(150 * P, 75 * P, 75 * P);
        }
        assert_ne!(t.reason(), 0);
        t.guard.apply_split(&nvda);
        assert_eq!(t.guard.scales(&nvda), times(2, 1));
        t.usdc(P);
        assert_eq!(t.nvda(), Ok(150 * P));
    }
}

/// An announcement of two for one, for both ratios, waits for the split. Before it, the witness
/// prints half for one post: a bad trade, or its key in other hands. Nobody can use that moment to
/// put the witness's ratio in alone, which would part it from the two signed prices for a week.
#[test]
fn the_witness_ratio_never_goes_in_before_the_checks() {
    let (t, w, _) = watched();
    let nvda = symbol_short!("NVDA");
    t.env.mock_all_auths();
    t.guard.announce_split(&w, &nvda, &times(2, 1));
    t.env.set_auths(&[]);
    t.at(OPEN_TS + SPLIT_DELAY);
    t.all(150 * P, 75 * P, 150 * P);
    assert_eq!(t.pick().2, ALL);
    assert_eq!(refused(t.guard.try_apply_split(&nvda)), Error::NotShown);
    assert_eq!(t.guard.scales(&nvda), times(1, 1));
    // The next post is right again, and so is the price.
    t.all(150 * P, 150 * P, 150 * P);
    assert_eq!(t.nvda(), Ok(150 * P));
    // The split comes, and the same announcement serves.
    t.all(150 * P, 75 * P, 75 * P);
    t.guard.apply_split(&nvda);
    assert_eq!(
        (t.guard.scales(&nvda), t.nvda()),
        (times(2, 1), Ok(150 * P))
    );
}

/// A source whose ratio changes has to come as near the primary under it as its vote asks: the
/// check within 1%, the witness within 2%. Passing is not enough: a price can pass while a source
/// stands further from the primary than that.
#[test]
fn a_new_ratio_brings_its_source_within_the_limit() {
    let (t, w, _) = watched();
    let nvda = symbol_short!("NVDA");
    t.env.mock_all_auths();
    t.guard.announce_split(&w, &nvda, &times(2, 1));
    t.at(OPEN_TS + SPLIT_DELAY);
    // Doubled, the check and the witness are 1.2% above the primary: they agree with each other,
    // the primary is within 2%, and the stock would pass at their price.
    t.all(150 * P, 759 * P / 10, 759 * P / 10);
    assert_eq!(refused(t.guard.try_apply_split(&nvda)), Error::NotShown);
    assert_eq!(t.guard.scales(&nvda), times(1, 1));
    // The check fits, and the witness has no vote: the check's ratio alone.
    t.say(CHECK, 757 * P / 10);
    t.say_at(WITNESS, 772 * P / 10, t.now() - 2 * HOUR);
    t.guard.apply_split(&nvda);
    let only_check = Scales {
        check: Ratio { n: 2, d: 1 },
        witness: Ratio { n: 1, d: 1 },
    };
    assert_eq!(t.guard.scales(&nvda), only_check);
    // The witness votes. Doubled it is 2% above the check, whose price is used, so the stock
    // would pass with its ratio; and 2.9% above the primary, so it does not fit.
    t.say(WITNESS, 772 * P / 10);
    assert_eq!(refused(t.guard.try_apply_split(&nvda)), Error::NotShown);
    // 1.9% above the primary fits. A witness may stand that far off for days, and a real split
    // must not wait for it: the verdict lets it vote there as well.
    t.say(WITNESS, 7645 * P / 100);
    t.guard.apply_split(&nvda);
    assert_eq!(t.guard.scales(&nvda), times(2, 1));
    assert_eq!(t.nvda(), Ok(1514 * P / 10));

    // The same for the check alone. The witness's market keeps the token's value and stands 1.2%
    // above the primary; so does the check, doubled. Those two agree and the stock would pass at
    // their price, 1.2% above the token's.
    let (t, w, _) = watched();
    t.env.mock_all_auths();
    t.guard.announce_split(&w, &nvda, &only_check);
    t.at(OPEN_TS + SPLIT_DELAY);
    t.all(150 * P, 1518 * P / 10, 759 * P / 10);
    assert_eq!(refused(t.guard.try_apply_split(&nvda)), Error::NotShown);
    t.say(CHECK, 752 * P / 10);
    t.guard.apply_split(&nvda);
    assert_eq!(
        (t.guard.scales(&nvda), t.nvda()),
        (only_check, Ok(1504 * P / 10))
    );

    // The limit itself fits: 100 against 99 is 1% exactly, and one cent more is not.
    let (t, w, _) = watched();
    t.env.mock_all_auths();
    t.guard.announce_split(&w, &nvda, &only_check);
    t.at(OPEN_TS + SPLIT_DELAY);
    t.all(99 * P, 99 * P, 5_001 * P / 100);
    assert_eq!(gap_bps(99 * P, 10_002 * P / 100), 101);
    assert_eq!(refused(t.guard.try_apply_split(&nvda)), Error::NotShown);
    t.say(CHECK, 50 * P);
    assert_eq!(gap_bps(99 * P, 100 * P), 100);
    t.guard.apply_split(&nvda);
    assert_eq!(t.guard.scales(&nvda), only_check);
}

/// On the day of a real twenty for one, the split next to it is not shown: nineteen leaves the
/// check 5% from the primary. And a witness 1.6% off, which votes on any other day, does not hold
/// the true one back.
#[test]
fn the_split_next_to_the_true_one_is_not_shown() {
    let nvda = symbol_short!("NVDA");
    for (announced, shown) in [(19, false), (21, false), (20, true)] {
        let (t, w, _) = watched();
        t.env.mock_all_auths();
        if announced > MAX_SPLIT as u32 {
            let r = t.guard.try_announce_split(&w, &nvda, &times(announced, 1));
            assert_eq!(refused(r), Error::InvalidConfig);
            continue;
        }
        t.guard.announce_split(&w, &nvda, &times(announced, 1));
        t.at(OPEN_TS + SPLIT_DELAY);
        // The share went from 150 to 7.50. The witness trades 1.6% over.
        t.all(150 * P, 762 * P / 100, 75 * P / 10);
        assert_eq!(t.guard.try_apply_split(&nvda).is_ok(), shown, "{announced}");
        if shown {
            assert_eq!(t.guard.scales(&nvda), times(20, 1));
            assert_eq!(t.nvda(), Ok(150 * P));
        }
    }
}

/// No split happens. A stock falls by a third between the morning and the afternoon, and the
/// check's morning price is still its newest here (nobody posted a later report, and a watcher
/// keeps confirming it). A morning price against an afternoon price shows nothing: both have to
/// be of the last hour.
#[test]
fn a_morning_price_against_the_afternoon_shows_nothing() {
    let (t, w, _) = watched();
    let (aapl, nvda) = (symbol_short!("AAPL"), symbol_short!("NVDA"));
    let two_thirds = Scales {
        check: Ratio { n: 2, d: 3 },
        witness: Ratio { n: 1, d: 1 },
    };
    t.env.mock_all_auths();
    t.guard.announce_split(&w, &nvda, &two_thirds);
    // 10:01 New York: the check prints 150. By 15:00 the stock is at 100 on the primary.
    let morning = OPEN_TS + SPLIT_DELAY + 60;
    let post = |s: u32, asset: &Symbol, price: i128, source_time: u64| {
        t.sources[s as usize].post(&vec![
            &t.env,
            Post {
                asset: asset.clone(),
                price,
                source_time,
                round: 1,
            },
        ]);
    };
    let at = |now: u64| {
        t.at(now);
        for src in [PRIMARY, CHECK] {
            post(src, &aapl, 300 * P, now - 1);
        }
        post(PRIMARY, &nvda, 100 * P, now - 1);
        post(CHECK, &nvda, 150 * P, morning);
        for a in [&aapl, &nvda] {
            post(WITNESS, a, 100 * P, now - 2 * HOUR);
        }
    };
    at(morning + 5 * HOUR);
    assert_eq!(t.pick().2, 0b101);
    assert_eq!(refused(t.guard.try_apply_split(&nvda)), Error::NotShown);
    // One second past the hour is too old, the hour itself is not.
    at(morning + SHOWN_AGE + 1);
    assert_eq!(refused(t.guard.try_apply_split(&nvda)), Error::NotShown);
    at(morning + SHOWN_AGE);
    t.guard.apply_split(&nvda);
    assert_eq!(t.guard.scales(&nvda), two_thirds);
}

/// A real twenty for one, announced with nineteen for the witness, at a moment when the witness
/// trades 3.5% over: nineteen fits it and goes in. Back at its price the witness is 5% off and the
/// stock has no price. Twenty is no split's step from nineteen, but it is the split next to it from
/// the ratio before, so the number can be put right.
#[test]
fn a_number_one_off_can_be_put_right() {
    let (t, w, _) = watched();
    let nvda = symbol_short!("NVDA");
    let both = |check: u32, witness: u32| Scales {
        check: Ratio { n: check, d: 1 },
        witness: Ratio { n: witness, d: 1 },
    };
    t.env.mock_all_auths();
    t.guard.announce_split(&w, &nvda, &both(20, 19));
    t.at(OPEN_TS + SPLIT_DELAY);
    t.all(150 * P, 77_625 * P / 10_000, 75 * P / 10);
    t.guard.apply_split(&nvda);
    assert_eq!(t.guard.scales(&nvda), both(20, 19));
    assert_eq!(t.guard.was(&nvda), times(1, 1));
    t.all(150 * P, 75 * P / 10, 75 * P / 10);
    assert_eq!(t.nvda(), Err(MISMATCH));

    // Only the split next to nineteen counts from the ratio before: eighteen or twenty. Not
    // seventeen, not two, not one for twenty; and twenty-one for the check is over the most.
    for not in [both(20, 17), both(20, 2), both(20, 21), both(21, 19)] {
        let r = t.guard.try_announce_split(&w, &nvda, &not);
        assert_eq!(refused(r), Error::InvalidConfig, "{not:?}");
    }
    let r = t.guard.try_announce_split(
        &w,
        &nvda,
        &Scales {
            check: Ratio { n: 20, d: 1 },
            witness: Ratio { n: 1, d: 20 },
        },
    );
    assert_eq!(refused(r), Error::InvalidConfig);
    t.guard.announce_split(&w, &nvda, &both(20, 18));
    t.guard.withdraw_split(&w, &nvda);
    t.guard.announce_split(&w, &nvda, &both(19, 20));
    t.guard.withdraw_split(&w, &nvda);
    t.guard.announce_split(&w, &nvda, &times(20, 1));
    t.at(OPEN_TS + 2 * SPLIT_DELAY);
    t.all(150 * P, 75 * P / 10, 75 * P / 10);
    t.guard.apply_split(&nvda);
    assert_eq!(
        (t.guard.scales(&nvda), t.nvda()),
        (times(20, 1), Ok(150 * P))
    );
    // The split next to it, from the ratio before, which stays the one before.
    assert_eq!(t.guard.was(&nvda), times(1, 1));

    // Nineteen can be announced again, and is not shown while the witness is at its price.
    t.guard.announce_split(&w, &nvda, &both(20, 19));
    t.at(OPEN_TS + 3 * SPLIT_DELAY);
    t.all(150 * P, 75 * P / 10, 75 * P / 10);
    assert_eq!(refused(t.guard.try_apply_split(&nvda)), Error::NotShown);
    t.guard.withdraw_split(&w, &nvda);

    // A second split is a step from the ratio in force, which then is the one before.
    t.guard.announce_split(&w, &nvda, &times(40, 1));
    t.at(OPEN_TS + 4 * SPLIT_DELAY);
    t.all(150 * P, 375 * P / 100, 375 * P / 100);
    t.guard.apply_split(&nvda);
    assert_eq!(
        (t.guard.scales(&nvda), t.guard.was(&nvda)),
        (times(40, 1), times(20, 1))
    );
    // Nineteen was a step from one, which is no longer the ratio before.
    for gone in [times(19, 1), times(1, 2), times(41, 1)] {
        let r = t.guard.try_announce_split(&w, &nvda, &gone);
        assert_eq!(refused(r), Error::InvalidConfig, "{gone:?}");
    }
    // The second split undone is a step like any other.
    t.guard.announce_split(&w, &nvda, &times(20, 1));
    t.at(OPEN_TS + 5 * SPLIT_DELAY);
    t.all(150 * P, 75 * P / 10, 75 * P / 10);
    t.guard.apply_split(&nvda);
    assert_eq!(
        (t.guard.scales(&nvda), t.guard.was(&nvda)),
        (times(20, 1), times(40, 1))
    );
}

/// The check's ratio and the witness's each have their own ratio before.
#[test]
fn each_ratio_has_its_own_ratio_before() {
    let (t, w, _) = watched();
    let nvda = symbol_short!("NVDA");
    let both = |check: u32, witness: u32| Scales {
        check: Ratio { n: check, d: 1 },
        witness: Ratio { n: witness, d: 1 },
    };
    t.env.mock_all_auths();
    // The check goes to 2 and then to 6; the witness's market counts the first split late, and
    // goes from 1 to 6 at once.
    for (i, scales) in [(1, both(2, 1)), (2, both(6, 6))] {
        t.guard.announce_split(&w, &nvda, &scales);
        t.at(OPEN_TS + i * SPLIT_DELAY);
        let under = |n: u32| 150 * P / n as i128;
        t.all(150 * P, under(scales.witness.n), under(scales.check.n));
        t.guard.apply_split(&nvda);
    }
    assert_eq!(
        (t.guard.scales(&nvda), t.guard.was(&nvda)),
        (both(6, 6), both(2, 1))
    );
    // For the check, 8 is four for one from 2, next to the three for one that made 6. For the
    // witness the split next to six for one is five or seven, from 1.
    t.guard.announce_split(&w, &nvda, &both(8, 6));
    t.guard.withdraw_split(&w, &nvda);
    t.guard.announce_split(&w, &nvda, &both(8, 7));
    t.guard.withdraw_split(&w, &nvda);
    for not in [both(6, 8), both(7, 6), both(5, 6)] {
        let r = t.guard.try_announce_split(&w, &nvda, &not);
        assert_eq!(refused(r), Error::InvalidConfig, "{not:?}");
    }
}

/// A real three for two, and long after it a real thirteen for one: the ratio is 39/2. Twenty for
/// one from the old ratio before is 2.6% from it and would fit a witness 1% off. An old ratio
/// before offers nothing but the split next to the last one, and three for two has none.
#[test]
fn an_old_ratio_before_offers_no_number_near_a_later_split() {
    let (t, w, _) = watched();
    let nvda = symbol_short!("NVDA");
    t.env.mock_all_auths();
    t.guard.announce_split(&w, &nvda, &times(3, 2));
    t.at(OPEN_TS + SPLIT_DELAY);
    t.all(150 * P, 100 * P, 100 * P);
    t.guard.apply_split(&nvda);
    let wrong = Scales {
        check: Ratio { n: 39, d: 2 },
        witness: Ratio { n: 20, d: 1 },
    };
    let r = t.guard.try_announce_split(&w, &nvda, &wrong);
    assert_eq!(refused(r), Error::InvalidConfig);
    t.guard.announce_split(&w, &nvda, &times(39, 2));
}

/// The split next to k for one is k - 1 or k + 1 for one, from two to the most, and so for one for
/// k. Three for two has none, and a ratio that never changed has none.
#[test]
fn the_split_next_to_another() {
    let r = |n: u32, d: u32| Ratio { n, d };
    let one = r(1, 1);
    for (new, old, before, is) in [
        (r(20, 1), r(19, 1), one, true),
        (r(18, 1), r(19, 1), one, true),
        (r(19, 1), r(20, 1), one, true),
        (r(21, 1), r(20, 1), one, false),
        (r(17, 1), r(19, 1), one, false),
        (r(19, 1), r(19, 1), one, false),
        (r(3, 1), r(2, 1), one, true),
        (r(1, 1), r(2, 1), one, false),
        (r(1, 3), r(1, 2), one, true),
        (r(1, 1), r(1, 2), one, false),
        (r(1, 19), r(1, 20), one, true),
        (r(1, 21), r(1, 20), one, false),
        (r(20, 1), r(1, 20), one, false),
        (r(2, 1), r(3, 2), one, false),
        (r(5, 2), r(3, 2), one, false),
        (r(2, 1), one, one, false),
        (r(1, 2), one, one, false),
        // Whole numbers on both sides, or none.
        (r(20, 3), r(19, 1), one, false),
        (r(3, 19), r(1, 20), one, false),
        (r(1, 2), r(2, 3), one, false),
        (r(1, 4), r(2, 3), one, false),
        (r(4, 1), r(3, 2), one, false),
        // From a ratio before that is not 1: 3/2 times 13 is 39/2, and times 14 is 21.
        (r(21, 1), r(39, 2), r(3, 2), true),
        (r(18, 1), r(39, 2), r(3, 2), true),
        (r(20, 1), r(39, 2), r(3, 2), false),
        (r(42, 2), r(78, 4), r(6, 4), true),
    ] {
        assert_eq!(next_to(new, old, before), is, "{new:?} {old:?} {before:?}");
    }
}

/// Whatever the watchers announce and whatever the prices show, in whatever order: each ratio in
/// force is the one before it or one split's step from it. So a ratio that can be announced is
/// never nearer than 5% to the one in force, and no row of announcements leans a price.
#[test]
fn nothing_that_can_be_announced_is_near_the_ratio_in_force() {
    let (t, w, _) = watched();
    let nvda = symbol_short!("NVDA");
    t.env.mock_all_auths();
    let mut seed = 7u64;
    let mut pick = |n: u64| {
        seed = seed
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        ((seed >> 33) % n) as u32
    };
    let gap = |a: Ratio, b: Ratio| gap_bps(a.n as i128 * b.d as i128, b.n as i128 * a.d as i128);
    let (mut announced, mut applied, mut at) = (0, 0, OPEN_TS);
    for _ in 0..400 {
        let now = t.guard.scales(&nvda);
        let was = t.guard.was(&nvda);
        for (n, b) in [(now.check, was.check), (now.witness, was.witness)] {
            assert!(same(n, b) || a_split(n, b), "{n:?} after {b:?}");
        }
        // Some step, a split's or not, from the ratio in force, the one before it, or from 1.
        let any = |pick: &mut dyn FnMut(u64) -> u32, now: Ratio, was: Ratio| {
            let from = [now, was, Ratio { n: 1, d: 1 }][pick(3) as usize];
            let by = match pick(8) {
                0 => (1, 1),
                1 => (3, 2),
                2 => (2, 3),
                3 => (20, 19),
                4 => (51, 25),
                5 => (1, 1 + pick(21)),
                _ => (1 + pick(21), 1),
            };
            let (n, d) = step(
                Ratio {
                    n: from.n * by.0,
                    d: from.d * by.1,
                },
                Ratio { n: 1, d: 1 },
            );
            Ratio {
                n: n as u32,
                d: d as u32,
            }
        };
        let asked = Scales {
            check: any(&mut pick, now.check, was.check),
            witness: any(&mut pick, now.witness, was.witness),
        };
        if t.guard.try_announce_split(&w, &nvda, &asked).is_err() {
            continue;
        }
        announced += 1;
        let next = t.guard.next_split(&nvda).unwrap().scales;
        for (new, old) in [(next.check, now.check), (next.witness, now.witness)] {
            assert!(
                same(new, old) || gap(new, old) >= 500,
                "{new:?} from {old:?}"
            );
        }
        // The prices show it, or it is called off.
        at += SPLIT_DELAY;
        t.at(at);
        if pick(3) == 0 {
            t.guard.withdraw_split(&w, &nvda);
            continue;
        }
        let under = |r: Ratio| 1_500 * P * r.d as i128 / r.n as i128;
        t.all(1_500 * P, under(next.witness), under(next.check));
        if t.guard.try_apply_split(&nvda).is_ok() {
            applied += 1;
        } else {
            t.guard.withdraw_split(&w, &nvda);
        }
    }
    assert!(announced > 50 && applied > 30, "{announced} {applied}");
}

/// The steps a split makes are 5% apart or more: nineteen and twenty for one are the nearest.
#[test]
fn two_steps_are_never_nearer_than_five_percent() {
    let one = Ratio { n: 1, d: 1 };
    let mut steps: std::vec::Vec<Ratio> = std::vec::Vec::new();
    for n in 1..=3 * MAX_SPLIT as u32 {
        for d in 1..=3 * MAX_SPLIT as u32 {
            let r = Ratio { n, d };
            if a_split(r, one) && !steps.iter().any(|s| same(*s, r)) {
                steps.push(r);
            }
        }
    }
    assert_eq!(steps.len(), 2 * (MAX_SPLIT as usize - 1) + 2);
    let mut nearest = u32::MAX;
    for a in &steps {
        for b in &steps {
            if !same(*a, *b) {
                nearest = nearest.min(gap_bps(
                    a.n as i128 * b.d as i128,
                    b.n as i128 * a.d as i128,
                ));
            }
        }
    }
    assert_eq!(nearest, 500);
}

/// Announcing and calling off are the watchers' alone, each with their own signature. One watcher
/// stops what the other announced.
#[test]
fn a_split_is_announced_and_called_off_by_watchers_only() {
    use soroban_sdk::{testutils::MockAuth, testutils::MockAuthInvoke, IntoVal};
    let (t, w, other) = watched();
    let nvda = symbol_short!("NVDA");
    let stranger = Address::generate(&t.env);
    let signed_by = |who: &Address, f: &str, args: soroban_sdk::Vec<soroban_sdk::Val>| {
        t.env.mock_auths(&[MockAuth {
            address: who,
            invoke: &MockAuthInvoke {
                contract: &t.guard.address,
                fn_name: f,
                args,
                sub_invokes: &[],
            },
        }]);
    };
    let announce = |by: &Address, signer: &Address| {
        signed_by(
            signer,
            "announce_split",
            (by, &nvda, times(4, 1)).into_val(&t.env),
        );
        t.guard.try_announce_split(by, &nvda, &times(4, 1))
    };
    let withdraw = |by: &Address, signer: &Address| {
        signed_by(signer, "withdraw_split", (by, &nvda).into_val(&t.env));
        t.guard.try_withdraw_split(by, &nvda)
    };
    // Not without the watcher's own signature, and not from anyone else with theirs.
    assert!(announce(&w, &stranger).is_err());
    assert!(announce(&w, &other).is_err());
    assert_eq!(refused(announce(&stranger, &stranger)), Error::NotWatcher);
    assert_eq!(refused(withdraw(&w, &w)), Error::NotAnnounced);
    announce(&w, &w).unwrap().unwrap();
    assert_eq!(refused(announce(&other, &other)), Error::AlreadyAnnounced);
    assert!(withdraw(&other, &stranger).is_err());
    assert_eq!(refused(withdraw(&stranger, &stranger)), Error::NotWatcher);
    withdraw(&other, &other).unwrap().unwrap();
    assert_eq!(t.guard.next_split(&nvda), None);
    t.at(OPEN_TS + SPLIT_DELAY);
    t.all(150 * P, 3750 * P / 100, 3750 * P / 100);
    assert_eq!(refused(t.guard.try_apply_split(&nvda)), Error::NotAnnounced);
    // Ratios that mean nothing, and the one already in force.
    t.env.mock_all_auths();
    for bad in [
        times(0, 1),
        times(1, 0),
        times(MAX_RATIO + 1, 1),
        times(1, 1),
    ] {
        let r = t.guard.try_announce_split(&w, &nvda, &bad);
        assert_eq!(refused(r), Error::InvalidConfig);
    }
    // A guard without watchers never changes a ratio.
    let plain = T::new();
    plain.env.mock_all_auths();
    let nobody = Address::generate(&plain.env);
    let r = plain.guard.try_announce_split(&nobody, &nvda, &times(4, 1));
    assert_eq!(refused(r), Error::NotWatcher);
}

/// A reverse split, and the way back to 1: the same two steps.
#[test]
fn a_ratio_can_be_a_fraction_and_can_return_to_one() {
    let (t, w, _) = watched();
    let nvda = symbol_short!("NVDA");
    t.env.mock_all_auths();
    t.guard.announce_split(&w, &nvda, &times(1, 5));
    t.at(OPEN_TS + SPLIT_DELAY);
    t.all(150 * P, 750 * P, 750 * P);
    t.guard.apply_split(&nvda);
    assert_eq!(t.nvda(), Ok(150 * P));
    t.guard.announce_split(&w, &nvda, &times(1, 1));
    t.at(OPEN_TS + 2 * SPLIT_DELAY);
    t.all(150 * P, 150 * P, 150 * P);
    t.guard.apply_split(&nvda);
    assert_eq!(
        (t.guard.scales(&nvda), t.nvda()),
        (times(1, 1), Ok(150 * P))
    );
    // A price that does not fit after the ratio is a missing vote, never a panic.
    t.guard.announce_split(&w, &nvda, &times(20, 1));
    t.at(OPEN_TS + 3 * SPLIT_DELAY);
    t.all(150 * P, i128::MAX / 2, i128::MAX / 2);
    assert_eq!(refused(t.guard.try_apply_split(&nvda)), Error::NotShown);
    assert_eq!(t.nvda(), Err(MISMATCH));
}

/// Every read of a price in a transaction keeps the guard alive.
#[test]
fn every_use_keeps_the_guard_alive() {
    use soroban_sdk::testutils::storage::Instance as _;
    let t = T::new();
    t.all(150 * P, 150 * P, 150 * P);
    let left = || {
        let read = || t.env.storage().instance().get_ttl();
        t.env.as_contract(&t.guard.address, read)
    };
    t.env.ledger().set_sequence_number(450_000);
    assert_eq!(left(), 50_000);
    t.guard.lastprice(&nvda());
    assert_eq!(left(), 500_000);
}

/// The split rule on 400 random days. A watcher announces any step a split makes. A week later
/// the stock has split by that step, by the one beside it (19 for 1 where 20 was announced), by
/// some other, or not at all, and the sources report it with noise: on half the days a little,
/// on the others up to 1.5% and 2.5%, past both limits. Then anyone applies. Whatever the mix:
/// a ratio that goes in is the split that happened, one that did not changes nothing, with
/// little noise the split announced always goes in, and a price is in the token's unit, from
/// the three sources, or there is none.
#[test]
fn on_random_days_a_ratio_goes_in_only_when_the_signed_prices_show_it() {
    // Every step `announce_split` takes: k for 1 and 1 for k up to twenty, and three for two.
    let mut steps = std::vec::Vec::new();
    for k in 2..=MAX_SPLIT as u32 {
        steps.extend([(k, 1), (1, k)]);
    }
    steps.extend([(3, 2), (2, 3)]);
    let beside = |(n, d): (u32, u32)| match (n, d) {
        (3, 2) => (2, 1),
        (2, 3) => (1, 2),
        (k, 1) if k < 20 => (k + 1, 1),
        (k, 1) => (k - 1, 1),
        (1, k) if k < 20 => (1, k + 1),
        (_, k) => (1, k - 1),
    };
    let mut seed = 0x9E37_79B9_7F4A_7C15_u64;
    let mut next = move || {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        seed
    };
    let (mut went_in, mut held, mut one_off, mut noisy) = (0, 0, 0, 0);
    for round in 0..400 {
        let (t, w, _) = watched();
        let nvda = symbol_short!("NVDA");
        t.all(150 * P, 150 * P, 150 * P);
        t.env.mock_all_auths();
        let announced = steps[(next() % steps.len() as u64) as usize];
        let real = match next() % 4 {
            0 => None,
            1 => Some(beside(announced)),
            2 => Some(steps[(next() % steps.len() as u64) as usize]),
            _ => Some(announced),
        };
        t.guard
            .announce_split(&w, &nvda, &times(announced.0, announced.1));
        t.env.set_auths(&[]);
        // A week later, in regular hours. The token's price is what it would have been anyway; a
        // share's has fallen by the split.
        t.at(OPEN_TS + SPLIT_DELAY + next() % 3_600);
        let token = 150 * P + (next() % 3_000) as i128 * P / 100;
        let share = real.map_or(token, |(n, d)| token * d as i128 / n as i128);
        // In hundredths of a percent: within 0.4% each, or the check within 1.5% (its limit is
        // 1%) and the witness within 2.5% (its limit is 2%).
        let quiet = next() % 2 == 0;
        let (check_off, witness_off) = if quiet {
            ((next() % 81) as i128 - 40, (next() % 81) as i128 - 40)
        } else {
            ((next() % 301) as i128 - 150, (next() % 501) as i128 - 250)
        };
        let off = |by: i128| share + share * by / 10_000;
        let (witness, check) = (off(witness_off), off(check_off));
        t.all(token, witness, check);
        let before = (t.guard.scales(&nvda), t.guard.next_split(&nvda));
        let applied = t.guard.try_apply_split(&nvda).is_ok();
        let what = (round, announced, real, check_off, witness_off);
        // A price in the token's unit: no further from the token's than a source was.
        let tokens = |p: i128| (p - token).abs() * 10_000 <= token * 251;
        if applied {
            went_in += 1;
            assert_eq!(real, Some(announced), "{what:?}");
            assert_eq!(t.guard.scales(&nvda), times(announced.0, announced.1));
            assert_eq!(t.guard.next_split(&nvda), None);
        } else {
            held += 1;
            assert!(!(quiet && real == Some(announced)), "{what:?}");
            assert_eq!((t.guard.scales(&nvda), t.guard.next_split(&nvda)), before);
            one_off += (real == Some(beside(announced))) as u32;
            noisy += (real == Some(announced)) as u32;
        }
        match (t.nvda(), applied, real) {
            (Ok(p), ..) => assert!(tokens(p), "{what:?}"),
            // A split with the old ratio still in force: the sources are a split apart.
            (Err(e), false, Some(_)) => assert_eq!(e, MISMATCH, "{what:?}"),
            // No split, or the right ratio, and a source past its limit.
            (Err(e), ..) => assert!(e == MISMATCH && !quiet, "{what:?}"),
        }
        // The other stock never moved.
        assert_eq!(t.guard.scales(&symbol_short!("AAPL")), times(1, 1));
    }
    // The run saw every case many times: a ratio going in, a split one beside the announced
    // one refused, and the announced one refused for the noise.
    assert!(
        went_in >= 40 && held >= 150 && one_off >= 50 && noisy >= 10,
        "{went_in} went in, {held} held, {one_off} one off, {noisy} too noisy"
    );
}

/// The check shows the split announced, but the witness is somewhere else altogether: the guard
/// would give no price, so no ratio goes in. Once the witness agrees again, the check's ratio
/// does. A dollar off its peg does not hold it back: the peg says nothing about a split.
#[test]
fn a_ratio_does_not_go_in_while_a_source_that_votes_disagrees() {
    let (t, w, _) = watched();
    let nvda = symbol_short!("NVDA");
    t.all(150 * P, 150 * P, 150 * P);
    t.env.mock_all_auths();
    t.guard.announce_split(&w, &nvda, &times(10, 1));
    t.env.set_auths(&[]);
    t.at(OPEN_TS + SPLIT_DELAY + 60);
    // The token is $150, a share is $15, and the witness says $100: neither.
    t.all(150 * P, 100 * P, 15 * P);
    assert!(t.guard.try_apply_split(&nvda).is_err());
    assert_eq!(t.guard.scales(&nvda), times(1, 1));
    assert!(t.guard.next_split(&nvda).is_some());
    // The witness is back at the token's price, in the unit it had.
    t.all(150 * P, 150 * P, 15 * P);
    t.usdc(P * 96 / 100);
    t.guard.apply_split(&nvda);
    let now = t.guard.scales(&nvda);
    assert_eq!(
        (now.check, now.witness),
        (Ratio { n: 10, d: 1 }, Ratio { n: 1, d: 1 })
    );
}
