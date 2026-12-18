extern crate std;
use super::*;
use orbit7_clock::MarketClock;
use orbit7_oracle::{Post, PriceRelay, PriceRelayClient};
use soroban_sdk::{
    symbol_short,
    testutils::{Address as _, Ledger},
    vec, Env, String,
};

// Tuesday 15 Dec 2026 15:00 UTC = 10:00 New York: open since Sunday 13 Dec 20:00 New York.
const OPEN_TS: u64 = 1_797_346_800;
const STRETCH_OPEN: u64 = 1_797_210_000;
// Saturday 19 Dec 2026 15:00 UTC: weekend.
const SAT_TS: u64 = 1_797_692_400;
// Sunday 20 Dec 2026 20:00 New York: the feeds reopen.
const REOPEN_TS: u64 = 1_797_814_800;
const P: i128 = 100_000_000;

struct T {
    env: Env,
    primary: PriceRelayClient<'static>,
    check: PriceRelayClient<'static>,
    guard: PriceGuardClient<'static>,
    dollar: PriceRelayClient<'static>,
    admin: Address,
    syms: Vec<Symbol>,
    round: u128,
}

fn cfg(
    env: &Env,
    primary: &Address,
    check: &Address,
    relayer: &Address,
    dollar: &Address,
) -> GuardConfig {
    GuardConfig {
        clock: env.register(MarketClock, ()),
        primary: primary.clone(),
        check: check.clone(),
        max_gap_bps: 300,
        off_hours_gap_bps: 800,
        max_age: 300,
        check_max_age: 3_600,
        pins: RelayPins::Pinned(Pins {
            relayer: relayer.clone(),
            max_move_bps: 2_000,
        }),
        dollar: DollarRule::Checked(DollarCheck {
            oracle: dollar.clone(),
            asset: symbol_short!("USDC"),
            max_depeg_bps: 200,
            max_age: 3_600,
        }),
    }
}

impl T {
    fn new() -> T {
        let env = Env::default();
        env.mock_all_auths();
        env.cost_estimate().budget().reset_unlimited();
        env.ledger().set_timestamp(OPEN_TS);
        let admin = Address::generate(&env);
        let syms = vec![&env, symbol_short!("AAPL"), symbol_short!("NVDA")];
        let relay = |name: &str, assets: &Vec<Symbol>| {
            env.register(
                PriceRelay,
                (
                    admin.clone(),
                    admin.clone(),
                    String::from_str(&env, name),
                    assets.clone(),
                    2_000u32,
                ),
            )
        };
        let (p, c) = (relay("primary", &syms), relay("check", &syms));
        let d = relay("dollar", &vec![&env, symbol_short!("USDC")]);
        let guard = env.register(PriceGuard, (cfg(&env, &p, &c, &admin, &d),));
        let t = T {
            primary: PriceRelayClient::new(&env, &p),
            check: PriceRelayClient::new(&env, &c),
            guard: PriceGuardClient::new(&env, &guard),
            dollar: PriceRelayClient::new(&env, &d),
            admin,
            env,
            syms,
            round: 0,
        };
        t.set_dollar(P);
        t
    }

    /// USDC/USD on the dollar oracle (8 decimals), as of now.
    fn set_dollar(&self, price: i128) {
        let time = self.now();
        self.dollar.post(&vec![
            &self.env,
            Post {
                asset: symbol_short!("USDC"),
                price,
                source_time: time,
                round: time as u128,
            },
        ]);
    }

    fn now(&self) -> u64 {
        self.env.ledger().timestamp()
    }

    fn wait(&self, secs: u64) {
        self.env.ledger().set_timestamp(self.now() + secs);
    }

    fn posts(&self, prices: [i128; 2], source_time: u64, round: u128) -> Vec<Post> {
        let mut out = Vec::new(&self.env);
        for (i, s) in self.syms.iter().enumerate() {
            out.push_back(Post {
                asset: s,
                price: prices[i],
                source_time,
                round,
            });
        }
        out
    }

    /// A new round on both relays, set one second ago.
    fn post(&mut self, primary: [i128; 2], check: [i128; 2]) {
        self.round += 1;
        let t = self.now() - 1;
        self.primary.post(&self.posts(primary, t, self.round));
        self.check.post(&self.posts(check, t, self.round));
    }

    fn reason(&self) -> u32 {
        self.guard.verdict(&self.syms).reason
    }
}

fn err(e: Error) -> Result<soroban_sdk::Error, soroban_sdk::InvokeError> {
    Ok(e.into())
}

fn nvda() -> Asset {
    Asset::Other(symbol_short!("NVDA"))
}

#[test]
fn passes_live_agreeing_prices() {
    let mut t = T::new();
    t.post([358 * P, 150 * P], [358 * P, 151 * P]);
    let v = t.guard.verdict(&t.syms);
    assert_eq!(v.reason, 0);
    assert_eq!(v.prices, vec![&t.env, 358 * P, 150 * P]);
    assert_eq!(v.gaps, vec![&t.env, 0, 66]);
    assert_eq!(v.max_gap_bps, 66);
    assert_eq!((v.market.state, v.market.stretch_open), (0, STRETCH_OPEN));
    assert_eq!(v.primary_confirmed, OPEN_TS);
    assert_eq!(t.guard.prices(&t.syms), vec![&t.env, 358 * P, 150 * P]);
    assert_eq!(
        t.guard.lastprice(&nvda()),
        Some(PriceData {
            price: 150 * P,
            timestamp: OPEN_TS - 1
        })
    );
    assert_eq!(t.guard.decimals(), 8);
    assert_eq!(t.guard.resolution(), 300);
    assert_eq!(t.guard.config().max_gap_bps, 300);
    assert_eq!(t.guard.base(), Asset::Other(Symbol::new(&t.env, "USD")));
    assert_eq!(t.guard.assets().len(), 2);
    let d = t.guard.dollar().unwrap();
    assert_eq!((d.price, d.depeg_bps), (P, 0));
}

#[test]
fn refuses_when_usdc_leaves_its_peg() {
    let mut t = T::new();
    t.post([358 * P, 150 * P], [358 * P, 150 * P]);
    // 2% exactly passes; $0.97 is refused.
    t.wait(1);
    t.set_dollar(98_000_000);
    assert_eq!(t.reason(), 0);
    t.wait(1);
    t.set_dollar(97_000_000);
    assert_eq!(t.reason(), 19);
    assert_eq!(t.guard.dollar().unwrap().depeg_bps, 300);
    assert_eq!(
        t.guard.try_prices(&t.syms).unwrap_err(),
        err(Error::DollarOffPeg)
    );
    assert_eq!(t.guard.lastprice(&nvda()), None);
    // Above the peg counts the same way.
    t.wait(1);
    t.set_dollar(103_000_000);
    assert_eq!(t.reason(), 19);
    t.wait(1);
    t.set_dollar(100_100_000);
    assert_eq!(t.reason(), 0);
}

#[test]
fn refuses_without_a_recent_dollar_price() {
    let mut t = T::new();
    // An hour later the stock prices are fresh, but the dollar price is from the start.
    t.wait(3_601);
    t.post([358 * P, 150 * P], [358 * P, 150 * P]);
    assert_eq!(t.reason(), 5);
    t.set_dollar(P);
    assert_eq!(t.reason(), 0);
}

#[test]
fn refuses_once_a_relay_admin_rotates_the_relayer_or_its_move_limit() {
    let mut t = T::new();
    t.post([358 * P, 150 * P], [358 * P, 150 * P]);
    assert_eq!(t.reason(), 0);
    let other = Address::generate(&t.env);
    t.check.set_relayer(&other);
    assert_eq!(t.reason(), 20);
    assert_eq!(
        t.guard.try_prices(&t.syms).unwrap_err(),
        err(Error::RelayChanged)
    );
    // Putting the relayer back is not enough while a move limit differs.
    t.check.set_relayer(&t.admin);
    t.primary.set_max_move_bps(&3_000);
    assert_eq!(t.reason(), 20);
    t.primary.set_max_move_bps(&2_000);
    assert_eq!(t.reason(), 0);
}

#[test]
fn refuses_when_the_sources_disagree() {
    let mut t = T::new();
    // NVDA 5% apart: refused. AAPL alone still passes.
    t.post([358 * P, 150 * P], [358 * P, 157_50000000]);
    let v = t.guard.verdict(&t.syms);
    assert_eq!((v.reason, v.max_gap_bps), (9, 476));
    assert_eq!(
        t.guard.try_prices(&t.syms).unwrap_err(),
        err(Error::PriceMismatch)
    );
    assert_eq!(t.guard.lastprice(&nvda()), None);
    assert!(t
        .guard
        .lastprice(&Asset::Other(symbol_short!("AAPL")))
        .is_some());
    let aapl = vec![&t.env, symbol_short!("AAPL")];
    assert_eq!(t.guard.verdict(&aapl).reason, 0);
}

#[test]
fn a_gap_exactly_at_the_limit_passes() {
    let mut t = T::new();
    // 300 bps of the check price: 3% exactly.
    t.post([358 * P, 103 * P], [358 * P, 100 * P]);
    assert_eq!(t.guard.verdict(&t.syms).max_gap_bps, 300);
    assert_eq!(t.reason(), 0);
    t.wait(1);
    t.post([358 * P, 103 * P + 1], [358 * P, 100 * P]);
    assert_eq!(t.reason(), 0); // 300.000001 bps rounds down to 300
    t.wait(1);
    t.post([358 * P, 103_01000000], [358 * P, 100 * P]);
    assert_eq!(t.reason(), 9);
}

#[test]
fn outside_regular_hours_the_wider_off_hours_limit_applies() {
    let mut t = T::new();
    assert_eq!(t.guard.gap_limit(), 300);
    // Tuesday 19:00 New York: after-hours. The check feed holds the 16:00 price while the primary
    // keeps trading, so a 5% gap passes and a 9% gap does not.
    t.wait(9 * 3600);
    t.set_dollar(P);
    assert_eq!(t.guard.gap_limit(), 800);
    t.post([358 * P, 105 * P], [358 * P, 100 * P]);
    assert_eq!(t.reason(), 0);
    t.wait(1);
    t.post([358 * P, 108 * P], [358 * P, 100 * P]);
    assert_eq!(t.reason(), 0); // 8% exactly
    t.wait(1);
    t.post([358 * P, 109 * P], [358 * P, 100 * P]);
    assert_eq!(t.reason(), 9);
    // Wednesday 04:00 New York: pre-market, same limit.
    t.wait(9 * 3600 - 2);
    t.set_dollar(P);
    t.post([358 * P, 105 * P], [358 * P, 100 * P]);
    assert_eq!((t.guard.gap_limit(), t.reason()), (800, 0));
    // Wednesday 09:30 New York: regular hours, back to 3%.
    t.wait(5 * 3600 + 1800);
    t.set_dollar(P);
    t.post([358 * P, 105 * P], [358 * P, 100 * P]);
    assert_eq!((t.guard.gap_limit(), t.reason()), (300, 9));
}

#[test]
#[should_panic(expected = "Error(Contract, #1)")]
fn an_off_hours_limit_below_the_regular_limit_is_refused() {
    let env = Env::default();
    let a = Address::generate(&env);
    let mut c = cfg(
        &env,
        &Address::generate(&env),
        &Address::generate(&env),
        &a,
        &a,
    );
    c.off_hours_gap_bps = 299;
    env.register(PriceGuard, (c,));
}

#[test]
fn refuses_unconfirmed_prices() {
    let mut t = T::new();
    t.post([358 * P, 150 * P], [358 * P, 150 * P]);
    // Five minutes pass; only the primary relay is confirmed again (a heartbeat of the same round).
    t.wait(301);
    t.primary
        .post(&t.posts([358 * P, 150 * P], OPEN_TS - 1, t.round));
    assert_eq!(t.reason(), 5);
    assert_eq!(
        t.guard.try_prices(&t.syms).unwrap_err(),
        err(Error::StalePrice)
    );
    assert_eq!(t.guard.lastprice(&nvda()), None);
    // The check relay is confirmed too: live again.
    t.check
        .post(&t.posts([358 * P, 150 * P], OPEN_TS - 1, t.round));
    assert_eq!(t.reason(), 0);
}

#[test]
fn refuses_a_check_round_older_than_its_limit() {
    let mut t = T::new();
    t.post([358 * P, 150 * P], [358 * P, 150 * P]);
    // Two hours of heartbeats on the check relay without a new round.
    t.wait(7_200);
    let r = t.round;
    t.round += 1;
    t.primary
        .post(&t.posts([358 * P, 150 * P], t.now() - 1, t.round));
    t.check.post(&t.posts([358 * P, 150 * P], OPEN_TS - 1, r));
    assert_eq!(t.reason(), 5);
}

#[test]
fn refuses_while_the_market_is_closed_and_prices_from_before_the_reopening() {
    let mut t = T::new();
    t.post([358 * P, 150 * P], [358 * P, 150 * P]);
    t.env.ledger().set_timestamp(SAT_TS);
    t.primary
        .post(&t.posts([358 * P, 150 * P], OPEN_TS - 1, t.round));
    t.check
        .post(&t.posts([358 * P, 150 * P], OPEN_TS - 1, t.round));
    let v = t.guard.verdict(&t.syms);
    assert_eq!((v.reason, v.market.state), (4, 1));
    assert_eq!(v.market.next_open, REOPEN_TS);
    assert_eq!(
        t.guard.try_prices(&t.syms).unwrap_err(),
        err(Error::MarketClosed)
    );
    assert_eq!(t.guard.lastprice(&nvda()), None);
    // After the reopening, Friday's price is confirmed again but still refused: it is not from
    // this session.
    t.env.ledger().set_timestamp(REOPEN_TS + 60);
    t.primary
        .post(&t.posts([358 * P, 150 * P], OPEN_TS - 1, t.round));
    t.check
        .post(&t.posts([358 * P, 150 * P], OPEN_TS - 1, t.round));
    assert_eq!(t.reason(), 5);
    // The first round of the new session passes, with a dollar price from this session too.
    t.set_dollar(P);
    t.post([359 * P, 151 * P], [359 * P, 151 * P]);
    assert_eq!(t.reason(), 0);
}

#[test]
fn a_guard_without_pins_or_dollar_check_ignores_both() {
    let mut t = T::new();
    t.post([358 * P, 150 * P], [358 * P, 150 * P]);
    let mut c = t.guard.config();
    c.pins = RelayPins::Unpinned;
    c.dollar = DollarRule::Unchecked;
    let plain = PriceGuardClient::new(&t.env, &t.env.register(PriceGuard, (c,)));
    t.check.set_relayer(&Address::generate(&t.env));
    t.wait(1);
    t.set_dollar(85_000_000);
    assert_eq!(t.reason(), 20);
    assert_eq!(plain.verdict(&t.syms).reason, 0);
    assert_eq!(plain.dollar(), None);
}

#[test]
fn only_tickers_are_priced() {
    let mut t = T::new();
    t.post([358 * P, 150 * P], [358 * P, 150 * P]);
    let a = Asset::Stellar(Address::generate(&t.env));
    assert_eq!(t.guard.lastprice(&a), None);
}

#[test]
#[should_panic(expected = "Error(Contract, #1)")]
fn one_relay_cannot_check_itself() {
    let env = Env::default();
    let relay = Address::generate(&env);
    let a = Address::generate(&env);
    env.register(PriceGuard, (cfg(&env, &relay, &relay, &a, &a),));
}

#[test]
#[should_panic(expected = "Error(Contract, #1)")]
fn a_zero_gap_limit_is_refused() {
    let env = Env::default();
    let a = Address::generate(&env);
    let mut c = cfg(
        &env,
        &Address::generate(&env),
        &Address::generate(&env),
        &a,
        &a,
    );
    c.max_gap_bps = 0;
    env.register(PriceGuard, (c,));
}

#[test]
#[should_panic(expected = "Error(Contract, #1)")]
fn a_zero_depeg_limit_is_refused() {
    let env = Env::default();
    let a = Address::generate(&env);
    let mut c = cfg(
        &env,
        &Address::generate(&env),
        &Address::generate(&env),
        &a,
        &a,
    );
    if let DollarRule::Checked(d) = &mut c.dollar {
        d.max_depeg_bps = 0;
    }
    env.register(PriceGuard, (c,));
}

/// Found by fuzzing (`fuzz/fuzz_targets/gap.rs`): a gap too large to compute in i128. The guard
/// fails such a price with `Error::Overflow`, which refuses the fill; `gap_bps` saturates.
#[test]
fn a_gap_too_large_to_compute_panics_and_refuses() {
    assert_eq!(crate::gap_bps(103 * 100_000_000, 100 * 100_000_000), 300);
    assert_eq!(crate::gap_bps(i128::MAX / 2, 1), u32::MAX);
    assert_eq!(crate::gap_bps(1, 0), u32::MAX);
    assert_eq!(checked_gap_bps(i128::MAX / 2, 1), None);
    assert_eq!(checked_gap_bps(i128::MIN, 1), None);
    let mut t = T::new();
    t.post([i128::MAX / 2, 150 * P], [1, 150 * P]);
    assert_eq!(
        t.guard.try_verdict(&t.syms).unwrap_err(),
        err(Error::Overflow)
    );
    assert_eq!(
        t.guard.try_prices(&t.syms).unwrap_err(),
        err(Error::Overflow)
    );
    let aapl = Asset::Other(symbol_short!("AAPL"));
    assert_eq!(
        t.guard.try_lastprice(&aapl).unwrap_err(),
        err(Error::Overflow)
    );
    // The other stock is unaffected.
    assert_eq!(t.guard.lastprice(&nvda()).unwrap().price, 150 * P);
}

/// A gap that fits in i128 but not in u32 saturates and is refused as a mismatch.
#[test]
fn a_huge_but_computable_gap_saturates_and_refuses() {
    let mut t = T::new();
    t.post([100_000_000_000_000 * P, 150 * P], [1, 150 * P]);
    let v = t.guard.verdict(&t.syms);
    assert_eq!((v.reason, v.max_gap_bps), (9, u32::MAX));
    assert_eq!(
        t.guard.try_prices(&t.syms).unwrap_err(),
        err(Error::PriceMismatch)
    );
}
