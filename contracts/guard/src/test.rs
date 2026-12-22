extern crate std;
use super::*;
use orbit7_clock::MarketClock;
use orbit7_oracle::{Post, PriceRelay, PriceRelayClient};
use soroban_sdk::{
    symbol_short,
    testutils::{Address as _, Ledger, MockAuth, MockAuthInvoke},
    vec, Env, IntoVal, String,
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
    backup: PriceRelayClient<'static>,
    check: PriceRelayClient<'static>,
    guard: PriceGuardClient<'static>,
    dollar: PriceRelayClient<'static>,
    admin: Address,
    /// The relayer of each relay: primary, backup, check.
    relayers: [Address; 3],
    syms: Vec<Symbol>,
    round: u128,
}

fn cfg(
    env: &Env,
    primary: &Address,
    backup: &Address,
    check: &Address,
    relayers: &[Address; 3],
    dollar: &Address,
) -> GuardConfig {
    GuardConfig {
        clock: env.register(MarketClock, ()),
        primary: primary.clone(),
        backup: backup.clone(),
        check: check.clone(),
        max_gap_bps: 300,
        max_age: 300,
        primary_max_age: 93_600,
        backup_max_age: 3_600,
        check_max_age: 3_600,
        pins: RelayPins::Pinned(Pins {
            primary_relayer: relayers[0].clone(),
            backup_relayer: relayers[1].clone(),
            check_relayer: relayers[2].clone(),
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
        // One key per relay, as the guard requires when it pins them.
        let relayers = [
            Address::generate(&env),
            Address::generate(&env),
            Address::generate(&env),
        ];
        let syms = vec![&env, symbol_short!("AAPL"), symbol_short!("NVDA")];
        let relay = |name: &str, relayer: &Address, assets: &Vec<Symbol>| {
            env.register(
                PriceRelay,
                (
                    admin.clone(),
                    relayer.clone(),
                    String::from_str(&env, name),
                    assets.clone(),
                    2_000u32,
                ),
            )
        };
        let (p, b, c) = (
            relay("primary", &relayers[0], &syms),
            relay("backup", &relayers[1], &syms),
            relay("check", &relayers[2], &syms),
        );
        let d = relay("dollar", &admin, &vec![&env, symbol_short!("USDC")]);
        let guard = env.register(PriceGuard, (cfg(&env, &p, &b, &c, &relayers, &d),));
        let t = T {
            primary: PriceRelayClient::new(&env, &p),
            backup: PriceRelayClient::new(&env, &b),
            check: PriceRelayClient::new(&env, &c),
            guard: PriceGuardClient::new(&env, &guard),
            dollar: PriceRelayClient::new(&env, &d),
            admin,
            relayers,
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

    /// A new round on all three relays, set one second ago.
    fn post(&mut self, primary: [i128; 2], backup: [i128; 2], check: [i128; 2]) {
        self.round += 1;
        let t = self.now() - 1;
        self.primary.post(&self.posts(primary, t, self.round));
        self.backup.post(&self.posts(backup, t, self.round));
        self.check.post(&self.posts(check, t, self.round));
    }

    /// The same prices on all three relays.
    fn agree(&mut self, prices: [i128; 2]) {
        self.post(prices, prices, prices);
    }

    /// A new round on one relay, set one second ago.
    fn post_one(&mut self, relay: u32, prices: [i128; 2]) {
        self.round += 1;
        let t = self.now() - 1;
        let posts = self.posts(prices, t, self.round);
        match relay {
            PRIMARY => self.primary.post(&posts),
            BACKUP => self.backup.post(&posts),
            _ => self.check.post(&posts),
        };
    }

    /// (price source, agreeing source, fresh mask) for NVDA.
    fn nvda_pick(&self) -> (u32, u32, u32) {
        let p = self.guard.sources(&self.syms).get(1).unwrap();
        (p.price, p.check, p.fresh)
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

const ALL: u32 = 0b111;

#[test]
fn passes_live_agreeing_prices() {
    let mut t = T::new();
    t.post([358 * P, 150 * P], [358 * P, 151 * P], [358 * P, 149 * P]);
    let v = t.guard.verdict(&t.syms);
    assert_eq!(v.reason, 0);
    assert_eq!(v.prices, vec![&t.env, 358 * P, 150 * P]);
    assert_eq!(v.checks, vec![&t.env, 358 * P, 151 * P]);
    assert_eq!(v.gaps, vec![&t.env, 0, 66]);
    assert_eq!(v.max_gap_bps, 66);
    assert_eq!((v.market.state, v.market.stretch_open), (0, STRETCH_OPEN));
    assert_eq!(v.primary_confirmed, OPEN_TS);
    assert_eq!(t.nvda_pick(), (PRIMARY, BACKUP, ALL));
    assert_eq!(
        t.guard.checked_prices(&t.syms),
        vec![&t.env, 358 * P, 150 * P]
    );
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
fn verdict_and_sources_is_both_reads_in_one() {
    let mut t = T::new();
    t.post(
        [358 * P, 150 * P],
        [358 * P, 157_50000000],
        [358 * P, 157 * P],
    );
    let (v, picks) = t.guard.verdict_and_sources(&t.syms);
    assert_eq!(v, t.guard.verdict(&t.syms));
    assert_eq!(picks, t.guard.sources(&t.syms));
    assert_eq!(picks.get(1).unwrap().price, CHECK);
}

#[test]
fn a_wrong_primary_is_outvoted_by_the_other_two() {
    let mut t = T::new();
    // NVDA's primary is 5% low; backup and check agree, and the price is the middle one of three.
    t.post(
        [358 * P, 150 * P],
        [358 * P, 157_50000000],
        [358 * P, 157 * P],
    );
    let v = t.guard.verdict(&t.syms);
    assert_eq!(v.reason, 0);
    assert_eq!(v.prices, vec![&t.env, 358 * P, 157 * P]);
    assert_eq!(v.checks, vec![&t.env, 358 * P, 157_50000000]);
    assert_eq!(t.nvda_pick(), (CHECK, BACKUP, ALL));
    // A 5% move on the primary alone never reaches a consumer.
    assert_eq!(t.guard.lastprice(&nvda()).unwrap().price, 157 * P);
}

/// Every way three votes can be ordered prices at the middle one, and the source that agrees is
/// the nearer of the other two.
#[test]
fn three_votes_price_at_the_median() {
    let (lo, mid, hi) = (149 * P, 150 * P, 152 * P);
    for (posts, pick) in [
        ([lo, mid, hi], (BACKUP, PRIMARY)),
        ([lo, hi, mid], (CHECK, PRIMARY)),
        ([mid, lo, hi], (PRIMARY, BACKUP)),
        ([mid, hi, lo], (PRIMARY, CHECK)),
        ([hi, lo, mid], (CHECK, BACKUP)),
        ([hi, mid, lo], (BACKUP, CHECK)),
    ] {
        let mut t = T::new();
        t.post(
            [358 * P, posts[0]],
            [358 * P, posts[1]],
            [358 * P, posts[2]],
        );
        assert_eq!(t.reason(), 0);
        assert_eq!(t.guard.lastprice(&nvda()).unwrap().price, mid);
        assert_eq!(t.nvda_pick(), (pick.0, pick.1, ALL));
    }
}

/// One key posting just inside the gap, on either side, never moves the price past the two honest
/// sources: buying low and selling high against the pool earns nothing.
#[test]
fn one_key_cannot_bias_three_votes_past_the_honest_two() {
    for relay in [PRIMARY, BACKUP, CHECK] {
        for posted in [146 * P, 149 * P, 151 * P, 154 * P] {
            let mut t = T::new();
            t.agree([358 * P, 150 * P]);
            t.wait(1);
            t.post_one(relay, [358 * P, posted]);
            assert_eq!(t.reason(), 0);
            assert_eq!(t.guard.lastprice(&nvda()).unwrap().price, 150 * P);
        }
    }
}

#[test]
fn refuses_a_primary_round_older_than_its_limit() {
    let mut t = T::new();
    t.agree([358 * P, 150 * P]);
    let old = t.now();
    // The relayer keeps confirming a primary round that no longer changes; the others move on.
    let confirm = |t: &mut T| {
        t.primary.post(&t.posts([358 * P, 150 * P], old - 1, 1));
        t.post_one(BACKUP, [358 * P, 150 * P]);
        t.post_one(CHECK, [358 * P, 150 * P]);
        t.set_dollar(P);
    };
    // 25 hours later, Wednesday 11:00 New York, it still votes.
    t.wait(25 * 3_600);
    confirm(&mut t);
    assert_eq!(t.nvda_pick().2, ALL);
    // Past 26 hours it does not, and the other two price without it.
    t.wait(3_600 + 1);
    confirm(&mut t);
    assert_eq!(t.reason(), 0);
    assert_eq!(t.nvda_pick(), (BACKUP, CHECK, 0b110));
}

#[test]
fn refuses_when_no_two_sources_agree() {
    let mut t = T::new();
    // NVDA 150 / 157.5 / 165: every pair is more than 3% apart. AAPL alone still passes.
    t.post(
        [358 * P, 150 * P],
        [358 * P, 157_50000000],
        [358 * P, 165 * P],
    );
    let v = t.guard.verdict(&t.syms);
    assert_eq!((v.reason, v.max_gap_bps), (9, 476));
    assert_eq!(t.nvda_pick(), (PRIMARY, BACKUP, ALL));
    assert_eq!(
        t.guard.try_checked_prices(&t.syms).unwrap_err(),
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
    let far = [358 * P, 110 * P];
    // 300 bps of the larger price: 3% exactly. The check is far off, so only that pair can agree.
    t.post([358 * P, 97 * P], [358 * P, 100 * P], far);
    assert_eq!(t.guard.verdict(&t.syms).max_gap_bps, 300);
    assert_eq!(t.reason(), 0);
    t.wait(1);
    t.post([358 * P, 97 * P - 1], [358 * P, 100 * P], far);
    assert_eq!(t.reason(), 0); // 300.000001 bps rounds down to 300
    t.wait(1);
    t.post([358 * P, 96_99000000], [358 * P, 100 * P], far);
    assert_eq!(t.reason(), 9);
}

#[test]
fn the_primary_down_in_regular_hours_backup_and_check_price() {
    let mut t = T::new();
    t.agree([358 * P, 150 * P]);
    // Five minutes later only backup and check are confirmed.
    t.wait(301);
    t.set_dollar(P);
    t.post_one(BACKUP, [358 * P, 151 * P]);
    t.post_one(CHECK, [358 * P, 150 * P]);
    let v = t.guard.verdict(&t.syms);
    assert_eq!(v.reason, 0);
    assert_eq!(v.prices.get(1), Some(151 * P));
    assert_eq!(t.nvda_pick(), (BACKUP, CHECK, 0b110));
}

#[test]
fn outside_regular_hours_primary_and_backup_must_both_agree() {
    let mut t = T::new();
    // Tuesday 19:00 New York: after-hours. The check feed holds the 16:00 price and does not vote.
    t.wait(9 * 3600);
    t.set_dollar(P);
    t.post([358 * P, 103 * P], [358 * P, 100 * P], [358 * P, 103 * P]);
    assert_eq!(t.reason(), 0);
    assert_eq!(t.nvda_pick(), (PRIMARY, BACKUP, 0b011));
    // A 20% after-hours move is fine while both markets carry it.
    t.wait(1);
    t.agree([358 * P, 120 * P]);
    assert_eq!(t.reason(), 0);
    // A 5% gap is refused even though the check agrees with the primary.
    t.wait(1);
    t.post([358 * P, 105 * P], [358 * P, 100 * P], [358 * P, 105 * P]);
    assert_eq!(t.reason(), 9);
    // The primary down: one vote left, so the price waits.
    t.wait(301);
    t.set_dollar(P);
    t.post_one(BACKUP, [358 * P, 105 * P]);
    assert_eq!(t.reason(), 5);
    assert_eq!(t.nvda_pick().2, 0b010);
    // Wednesday 09:30 New York: regular hours, backup and check vote again.
    t.wait(14 * 3600 + 1800 - 302);
    t.set_dollar(P);
    t.post_one(BACKUP, [358 * P, 105 * P]);
    t.post_one(CHECK, [358 * P, 104 * P]);
    assert_eq!(t.reason(), 0);
    assert_eq!(t.nvda_pick(), (BACKUP, CHECK, 0b110));
}

// Monday 21 Dec 2026 09:30 New York (14:30 UTC): the regular session opens.
const MON_0930: u64 = 1_797_863_400;

/// Review PoC: Chainlink's Arbitrum equity feeds re-stamp the last close with a fresh round on
/// their 24-hour heartbeat, weekends included. At 09:30 on Monday after an 8% gap down, a leaked
/// primary key re-posts Friday's close: the backup disagrees, but the check still carries Friday's
/// close under a fresh time and agreed with the primary, so the primary priced. A check round from
/// before today's 09:30 open now sits out.
#[test]
fn a_heartbeat_of_fridays_close_does_not_vote_on_monday_morning() {
    let mut t = T::new();
    t.agree([358 * P, 150 * P]);
    let friday = [358 * P, 150 * P];
    // 8% lower.
    let gapped = [329_36000000, 138 * P];
    // Monday 09:00: the check feed's heartbeat round, still at Friday's close.
    t.env.ledger().set_timestamp(MON_0930 - 1_800);
    t.post_one(CHECK, friday);
    let heartbeat = t.posts(friday, MON_0930 - 1_801, t.round);
    // 09:30:05: the backup trades 8% lower; the leaked primary key posts Friday's close; the check
    // relayer confirms its round is still the newest.
    t.env.ledger().set_timestamp(MON_0930 + 5);
    t.set_dollar(P);
    t.post_one(BACKUP, gapped);
    t.post_one(PRIMARY, friday);
    t.check.post(&heartbeat);
    let v = t.guard.verdict(&t.syms);
    assert_eq!(v.reason, 9);
    assert_eq!(t.nvda_pick().2, 0b011);
    assert_eq!(
        t.guard.try_checked_prices(&t.syms).unwrap_err(),
        err(Error::PriceMismatch)
    );
    // 09:31: the first check round of the session carries the real price and outvotes the primary.
    t.wait(55);
    t.post_one(CHECK, gapped);
    let v = t.guard.verdict(&t.syms);
    assert_eq!(v.reason, 0);
    assert_eq!(v.prices, vec![&t.env, 329_36000000, 138 * P]);
    assert_eq!(t.nvda_pick(), (BACKUP, CHECK, ALL));
}

/// The check votes from a round set at today's 09:30 open, not a second earlier.
#[test]
fn the_check_votes_only_with_a_round_from_todays_regular_session() {
    let mut t = T::new();
    t.agree([358 * P, 150 * P]);
    // Wednesday 16 Dec: the primary is down; backup and check could price alone.
    let wed_0930 = OPEN_TS + 84_600;
    t.env.ledger().set_timestamp(wed_0930 - 1);
    t.post_one(CHECK, [358 * P, 150 * P]); // set 09:29:58
    let before_open = t.posts([358 * P, 150 * P], wed_0930 - 2, t.round);
    t.env.ledger().set_timestamp(wed_0930 + 1);
    t.set_dollar(P);
    t.post_one(BACKUP, [358 * P, 150 * P]);
    t.check.post(&before_open);
    assert_eq!(t.reason(), 5);
    assert_eq!(t.nvda_pick().2, 0b010);
    // A round set at 09:30:00 exactly votes.
    t.wait(1);
    t.round += 1;
    t.check
        .post(&t.posts([358 * P, 150 * P], wed_0930, t.round));
    assert_eq!(t.reason(), 0);
    assert_eq!(t.nvda_pick(), (BACKUP, CHECK, 0b110));
    // On an early-close day the session still opens at 09:30: Thursday 24 Dec, 10:00.
    let thu_1000 = OPEN_TS + 9 * 86_400;
    t.env.ledger().set_timestamp(thu_1000);
    t.set_dollar(P);
    t.post_one(BACKUP, [358 * P, 150 * P]);
    t.post_one(CHECK, [358 * P, 150 * P]);
    assert_eq!(t.nvda_pick(), (BACKUP, CHECK, 0b110));
}

#[test]
fn refuses_a_backup_round_older_than_its_limit() {
    let mut t = T::new();
    t.wait(9 * 3600);
    t.set_dollar(P);
    t.agree([358 * P, 150 * P]);
    let r = t.round;
    // An hour of heartbeats on the backup without a trade, while the primary keeps moving.
    t.wait(3_599);
    t.set_dollar(P);
    t.post_one(PRIMARY, [358 * P, 150 * P]);
    t.backup
        .post(&t.posts([358 * P, 150 * P], OPEN_TS + 9 * 3600 - 1, r));
    assert_eq!(t.reason(), 0); // exactly an hour old
    t.wait(2);
    t.post_one(PRIMARY, [358 * P, 150 * P]);
    t.backup
        .post(&t.posts([358 * P, 150 * P], OPEN_TS + 9 * 3600 - 1, r));
    assert_eq!(t.reason(), 5);
}

#[test]
fn refuses_with_only_one_confirmed_source() {
    let mut t = T::new();
    t.agree([358 * P, 150 * P]);
    // Five minutes pass; only the primary relay is confirmed again (a heartbeat of the same round).
    t.wait(301);
    t.primary
        .post(&t.posts([358 * P, 150 * P], OPEN_TS - 1, t.round));
    assert_eq!(t.reason(), 5);
    assert_eq!(
        t.guard.try_checked_prices(&t.syms).unwrap_err(),
        err(Error::StalePrice)
    );
    assert_eq!(t.guard.lastprice(&nvda()), None);
    // The backup is confirmed too: live again.
    t.backup
        .post(&t.posts([358 * P, 150 * P], OPEN_TS - 1, t.round));
    assert_eq!(t.reason(), 0);
}

#[test]
fn refuses_a_check_round_older_than_its_limit() {
    let mut t = T::new();
    t.agree([358 * P, 150 * P]);
    let r = t.round;
    // Two hours later the primary is down; the check relay only heartbeats its old round.
    t.wait(7_200);
    t.set_dollar(P);
    t.post_one(BACKUP, [358 * P, 150 * P]);
    t.check.post(&t.posts([358 * P, 150 * P], OPEN_TS - 1, r));
    assert_eq!(t.reason(), 5);
}

#[test]
fn a_relay_without_a_quote_is_a_missing_vote() {
    let mut t = T::new();
    t.agree([358 * P, 150 * P]);
    // A guard whose backup relay never posted these stocks still prices from primary and check.
    let mut c = t.guard.config();
    c.backup = t.env.register(
        PriceRelay,
        (
            t.admin.clone(),
            t.relayers[1].clone(),
            String::from_str(&t.env, "empty"),
            t.syms.clone(),
            2_000u32,
        ),
    );
    let g = PriceGuardClient::new(&t.env, &t.env.register(PriceGuard, (c,)));
    assert_eq!(g.verdict(&t.syms).reason, 0);
    assert_eq!(g.sources(&t.syms).get(1).unwrap().check, CHECK);
}

#[test]
fn a_rotated_relay_loses_its_vote_and_two_stop_every_price() {
    let mut t = T::new();
    t.agree([358 * P, 150 * P]);
    assert_eq!(t.reason(), 0);
    let other = Address::generate(&t.env);
    t.check.set_relayer(&other);
    assert_eq!((t.reason(), t.nvda_pick()), (0, (PRIMARY, BACKUP, 0b011)));
    // A raised move limit counts the same way.
    t.backup.set_max_move_bps(&3_000);
    assert_eq!(t.reason(), 20);
    assert_eq!(
        t.guard.try_checked_prices(&t.syms).unwrap_err(),
        err(Error::RelayChanged)
    );
    t.check.set_relayer(&t.relayers[2]);
    assert_eq!(t.reason(), 0);
    t.backup.set_max_move_bps(&2_000);
    assert_eq!(t.nvda_pick().2, ALL);
}

#[test]
fn refuses_when_usdc_leaves_its_peg() {
    let mut t = T::new();
    t.agree([358 * P, 150 * P]);
    // 2% exactly passes; $0.97 is refused.
    t.wait(1);
    t.set_dollar(98_000_000);
    assert_eq!(t.reason(), 0);
    t.wait(1);
    t.set_dollar(97_000_000);
    assert_eq!(t.reason(), 19);
    assert_eq!(t.guard.dollar().unwrap().depeg_bps, 300);
    assert_eq!(
        t.guard.try_checked_prices(&t.syms).unwrap_err(),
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
    t.agree([358 * P, 150 * P]);
    assert_eq!(t.reason(), 5);
    t.set_dollar(P);
    assert_eq!(t.reason(), 0);
}

#[test]
fn refuses_while_the_market_is_closed_and_prices_from_before_the_reopening() {
    let mut t = T::new();
    t.agree([358 * P, 150 * P]);
    let heartbeat = |t: &T| {
        let posts = t.posts([358 * P, 150 * P], OPEN_TS - 1, t.round);
        t.primary.post(&posts);
        t.backup.post(&posts);
        t.check.post(&posts);
    };
    t.env.ledger().set_timestamp(SAT_TS);
    heartbeat(&t);
    let v = t.guard.verdict(&t.syms);
    assert_eq!((v.reason, v.market.state), (4, 1));
    assert_eq!(v.market.next_open, REOPEN_TS);
    assert_eq!(
        t.guard.try_checked_prices(&t.syms).unwrap_err(),
        err(Error::MarketClosed)
    );
    assert_eq!(t.guard.lastprice(&nvda()), None);
    // After the reopening, Friday's price is confirmed again but still refused: it is not from
    // this session.
    t.env.ledger().set_timestamp(REOPEN_TS + 60);
    heartbeat(&t);
    assert_eq!(t.reason(), 5);
    // The first round of the new session passes, with a dollar price from this session too.
    t.wait(1);
    t.set_dollar(P);
    t.agree([359 * P, 151 * P]);
    assert_eq!(t.reason(), 0);
}

#[test]
fn a_guard_without_pins_or_dollar_check_ignores_both() {
    let mut t = T::new();
    t.agree([358 * P, 150 * P]);
    let mut c = t.guard.config();
    c.pins = RelayPins::Unpinned;
    c.dollar = DollarRule::Unchecked;
    let plain = PriceGuardClient::new(&t.env, &t.env.register(PriceGuard, (c,)));
    t.check.set_relayer(&Address::generate(&t.env));
    t.backup.set_relayer(&Address::generate(&t.env));
    t.wait(1);
    t.set_dollar(85_000_000);
    assert_eq!(t.reason(), 20);
    assert_eq!(plain.verdict(&t.syms).reason, 0);
    assert_eq!(plain.dollar(), None);
}

#[test]
fn only_tickers_are_priced() {
    let mut t = T::new();
    t.agree([358 * P, 150 * P]);
    let a = Asset::Stellar(Address::generate(&t.env));
    assert_eq!(t.guard.lastprice(&a), None);
    assert_eq!(t.guard.price(&a, &(OPEN_TS - 1)), None);
    assert_eq!(t.guard.prices(&a, &5), None);
}

/// SEP-40 asks for `price` and `prices` too. The guard keeps no history, so they answer from the
/// current price, and only while it passes.
#[test]
fn sep40_price_and_prices_answer_from_the_current_price() {
    let mut t = T::new();
    t.agree([358 * P, 150 * P]);
    let now = PriceData {
        price: 150 * P,
        timestamp: OPEN_TS - 1,
    };
    assert_eq!(t.guard.prices(&nvda(), &5), Some(vec![&t.env, now.clone()]));
    assert_eq!(t.guard.prices(&nvda(), &0), None);
    assert_eq!(t.guard.price(&nvda(), &(OPEN_TS - 1)), Some(now));
    assert_eq!(t.guard.price(&nvda(), &(OPEN_TS - 1 - 300)), None);
    t.env.ledger().set_timestamp(SAT_TS);
    assert_eq!(t.guard.prices(&nvda(), &5), None);
    assert_eq!(t.guard.price(&nvda(), &(OPEN_TS - 1)), None);
}

fn bad_cfg(change: impl Fn(&mut GuardConfig, &Address)) {
    let env = Env::default();
    let a = Address::generate(&env);
    let (p, b, c) = (
        Address::generate(&env),
        Address::generate(&env),
        Address::generate(&env),
    );
    let relayers = [
        Address::generate(&env),
        Address::generate(&env),
        Address::generate(&env),
    ];
    let mut cfg = cfg(&env, &p, &b, &c, &relayers, &a);
    change(&mut cfg, &p);
    env.register(PriceGuard, (cfg,));
}

#[test]
#[should_panic(expected = "Error(Contract, #1)")]
fn a_relay_cannot_back_up_itself() {
    bad_cfg(|c, p| c.backup = p.clone());
}

#[test]
#[should_panic(expected = "Error(Contract, #1)")]
fn a_relay_cannot_check_itself() {
    bad_cfg(|c, p| c.check = p.clone());
}

#[test]
#[should_panic(expected = "Error(Contract, #1)")]
fn backup_and_check_must_differ() {
    bad_cfg(|c, _| c.check = c.backup.clone());
}

#[test]
#[should_panic(expected = "Error(Contract, #1)")]
fn a_zero_gap_limit_is_refused() {
    bad_cfg(|c, _| c.max_gap_bps = 0);
}

#[test]
#[should_panic(expected = "Error(Contract, #1)")]
fn a_zero_backup_age_is_refused() {
    bad_cfg(|c, _| c.backup_max_age = 0);
}

#[test]
#[should_panic(expected = "Error(Contract, #1)")]
fn a_zero_depeg_limit_is_refused() {
    bad_cfg(|c, _| {
        if let DollarRule::Checked(d) = &mut c.dollar {
            d.max_depeg_bps = 0;
        }
    });
}

/// The pins of a pinned config, to change one field.
fn pins(c: &mut GuardConfig) -> &mut Pins {
    match &mut c.pins {
        RelayPins::Pinned(p) => p,
        RelayPins::Unpinned => panic!("pinned config expected"),
    }
}

#[test]
fn bad_cfg_accepts_three_distinct_relayers() {
    // The base config of `bad_cfg` deploys: the refusals below come from the one change each.
    bad_cfg(|_, _| {});
}

#[test]
#[should_panic(expected = "Error(Contract, #1)")]
fn primary_and_backup_need_different_relayer_keys() {
    bad_cfg(|c, _| {
        let p = pins(c);
        p.backup_relayer = p.primary_relayer.clone();
    });
}

#[test]
#[should_panic(expected = "Error(Contract, #1)")]
fn primary_and_check_need_different_relayer_keys() {
    bad_cfg(|c, _| {
        let p = pins(c);
        p.check_relayer = p.primary_relayer.clone();
    });
}

#[test]
#[should_panic(expected = "Error(Contract, #1)")]
fn backup_and_check_need_different_relayer_keys() {
    bad_cfg(|c, _| {
        let p = pins(c);
        p.check_relayer = p.backup_relayer.clone();
    });
}

#[test]
fn an_unpinned_guard_needs_no_relayer_keys() {
    // Without pins nothing is compared, so there is nothing to keep distinct.
    let env = Env::default();
    let a = Address::generate(&env);
    let mut c = cfg(
        &env,
        &Address::generate(&env),
        &Address::generate(&env),
        &Address::generate(&env),
        &[a.clone(), a.clone(), a.clone()],
        &a,
    );
    c.pins = RelayPins::Unpinned;
    env.register(PriceGuard, (c,));
}

#[test]
fn each_relay_is_compared_with_its_own_pin() {
    let mut t = T::new();
    t.agree([358 * P, 150 * P]);
    assert_eq!(t.nvda_pick().2, ALL);
    // The relayers of primary and check swapped: each is a pinned key, but not its relay's.
    t.primary.set_relayer(&t.relayers[2]);
    t.check.set_relayer(&t.relayers[0]);
    assert_eq!(t.reason(), 20);
    assert_eq!(t.nvda_pick().2, 0b010);
    t.primary.set_relayer(&t.relayers[0]);
    t.check.set_relayer(&t.relayers[2]);
    assert_eq!((t.reason(), t.nvda_pick().2), (0, ALL));
}

#[test]
fn a_rotated_relay_loses_only_its_own_vote() {
    let mut t = T::new();
    t.agree([358 * P, 150 * P]);
    // The backup relay handed to the primary's key: one key would now post two relays, so the
    // backup loses its vote. Primary and check still vote and price.
    t.backup.set_relayer(&t.relayers[0]);
    assert_eq!(t.reason(), 0);
    assert_eq!(t.nvda_pick(), (PRIMARY, CHECK, 0b101));
    // The same for a key nobody pinned: only that relay's vote goes.
    t.backup.set_relayer(&Address::generate(&t.env));
    assert_eq!(t.nvda_pick(), (PRIMARY, CHECK, 0b101));
    // Outside regular hours the check does not vote, so one rotated relay is enough to stop.
    t.wait(9 * 3600);
    t.set_dollar(P);
    t.agree([358 * P, 150 * P]);
    assert_eq!(t.reason(), 20);
    t.backup.set_relayer(&t.relayers[1]);
    assert_eq!((t.reason(), t.nvda_pick()), (0, (PRIMARY, BACKUP, 0b011)));
}

#[test]
fn one_compromised_key_cannot_price_alone() {
    let mut t = T::new();
    t.agree([358 * P, 150 * P]);
    // The primary key posts NVDA 10% high. Backup and check agree with each other: the stolen
    // key's price is outvoted and never used.
    t.wait(1);
    t.post_one(PRIMARY, [358 * P, 165 * P]);
    t.post_one(BACKUP, [358 * P, 150 * P]);
    t.post_one(CHECK, [358 * P, 150 * P]);
    assert_eq!(t.reason(), 0);
    assert_eq!(t.nvda_pick(), (BACKUP, CHECK, ALL));
    assert_eq!(t.guard.lastprice(&nvda()).unwrap().price, 150 * P);
    // The other two relays go quiet: the stolen key is the only vote left, and one vote never
    // prices.
    t.wait(301);
    t.set_dollar(P);
    t.post_one(PRIMARY, [358 * P, 165 * P]);
    assert_eq!(t.reason(), 5);
    assert_eq!(t.nvda_pick().2, 0b001);
    assert_eq!(t.guard.lastprice(&nvda()), None);
    // Its key cannot post to another relay: each relay takes posts from its own relayer only.
    let posts = t.posts([358 * P, 165 * P], t.now() - 1, t.round + 1);
    let signed_by = |key: &Address| {
        t.env.mock_auths(&[MockAuth {
            address: key,
            invoke: &MockAuthInvoke {
                contract: &t.backup.address,
                fn_name: "post",
                args: (posts.clone(),).into_val(&t.env),
                sub_invokes: &[],
            },
        }]);
    };
    signed_by(&t.relayers[0]);
    assert!(t.backup.try_post(&posts).is_err());
    // The same post signed by the backup's own key is accepted: the refusal above was the key.
    signed_by(&t.relayers[1]);
    assert!(t.backup.try_post(&posts).is_ok());
    t.env.mock_all_auths();
    // While only two sources vote, a price inside the gap does count: the residual is a bias of at
    // most `max_gap_bps` when its relay is the first of the two. Tuesday 17:00 New York.
    t.env.ledger().set_timestamp(OPEN_TS + 7 * 3_600);
    t.set_dollar(P);
    t.agree([358 * P, 150 * P]);
    t.wait(1);
    t.post_one(PRIMARY, [358 * P, 154 * P]);
    assert_eq!(t.reason(), 0);
    let pick = t.nvda_pick();
    assert_eq!((pick.0, pick.1), (PRIMARY, BACKUP));
    assert!(t.guard.verdict(&t.syms).gaps.get(1).unwrap() <= 300);
}

/// Review PoC: the primary's key alone pumped NVDA into the range where the guard's gap no
/// longer fits an i128, and every `verdict`, `prices` and `lastprice` then failed with `Overflow`
/// although backup and check were fresh and agreed. A relay now changes a price once per ledger
/// and never above `MAX_PRICE`, and the other two sources keep pricing.
#[test]
fn one_key_pumping_its_relay_cannot_halt_the_guard() {
    let mut t = T::new();
    t.agree([358 * P, 150 * P]);
    let mut price = 150 * P;
    let mut ledgers = 0;
    // +20% (the relays' limit) in every ledger, until the primary's relay refuses.
    while ledgers < 1_000 {
        t.wait(5);
        t.round += 1;
        let next = price * 12 / 10;
        let pump = vec![
            &t.env,
            Post {
                asset: symbol_short!("NVDA"),
                price: next,
                source_time: t.now() - 1,
                round: t.round,
            },
        ];
        if t.primary.try_post(&pump).is_err() {
            break;
        }
        price = next;
        ledgers += 1;
    }
    assert!(
        price <= orbit7_oracle::MAX_PRICE && ledgers > 50,
        "{price} {ledgers}"
    );
    // The honest relays stay fresh and agree.
    t.post_one(BACKUP, [358 * P, 150 * P]);
    t.post_one(CHECK, [358 * P, 150 * P]);
    let v = t.guard.verdict(&t.syms);
    assert_eq!(v.reason, 0);
    assert_eq!(v.prices, vec![&t.env, 358 * P, 150 * P]);
    assert_eq!(t.nvda_pick(), (BACKUP, CHECK, ALL));
    assert_eq!(t.guard.checked_prices(&t.syms), v.prices);
    assert_eq!(t.guard.lastprice(&nvda()).unwrap().price, 150 * P);
}

/// A relay that serves whatever quotes it was given, including prices a real relay refuses
/// (above `orbit7_oracle::MAX_PRICE`): the guard must stand on its own against any input.
#[soroban_sdk::contract]
struct RawRelay;

#[soroban_sdk::contractimpl]
impl RawRelay {
    /// `prices`: AAPL's and NVDA's.
    pub fn __constructor(env: Env, relayer: Address, prices: Vec<i128>) {
        env.storage().instance().set(&0u32, &relayer);
        env.storage().instance().set(&1u32, &prices);
    }

    pub fn quotes(env: Env, assets: Vec<Symbol>) -> Vec<Quote> {
        let prices: Vec<i128> = env.storage().instance().get(&1u32).unwrap();
        let now = env.ledger().timestamp();
        let mut out = Vec::new(&env);
        for a in assets.iter() {
            out.push_back(Quote {
                price: prices.get((a == symbol_short!("NVDA")) as u32).unwrap(),
                source_time: now - 1,
                round: 1,
                checked_at: now,
            });
        }
        out
    }

    pub fn assets(env: Env) -> Vec<Asset> {
        vec![&env, Asset::Other(symbol_short!("AAPL"))]
    }

    pub fn relayer(env: Env) -> Address {
        env.storage().instance().get(&0u32).unwrap()
    }

    pub fn max_move_bps(_env: Env) -> u32 {
        2_000
    }
}

/// A guard over three `RawRelay`s holding these prices for AAPL and NVDA, in regular hours.
fn raw_guard(t: &T, prices: [[i128; 2]; 3]) -> PriceGuardClient<'static> {
    let mut c = t.guard.config();
    let relays = prices.map(|p| {
        t.env.register(
            RawRelay,
            (Address::generate(&t.env), vec![&t.env, p[0], p[1]]),
        )
    });
    c.primary = relays[0].clone();
    c.backup = relays[1].clone();
    c.check = relays[2].clone();
    c.pins = RelayPins::Unpinned;
    PriceGuardClient::new(&t.env, &t.env.register(PriceGuard, (c,)))
}

/// Found by fuzzing (`fuzz/fuzz_targets/gap.rs`): a gap too large to compute in i128. Such a
/// pair simply does not agree: it never stops the guard, so the other pairs still vote.
/// (It used to fail every read with `Overflow`; see `one_key_pumping_its_relay_cannot_halt_the_guard`.)
#[test]
fn a_gap_too_large_to_compute_is_a_disagreement() {
    // Of the larger price, so the same both ways round.
    assert_eq!(crate::gap_bps(100 * P, 97 * P), 300);
    assert_eq!(crate::gap_bps(97 * P, 100 * P), 300);
    assert_eq!(crate::gap_bps(i128::MAX / 2, 1), u32::MAX);
    assert_eq!(crate::gap_bps(0, 0), u32::MAX);
    assert_eq!(checked_gap_bps(i128::MAX / 2, 1), None);
    assert_eq!(checked_gap_bps(i128::MIN, 1), None);
    let t = T::new();
    let huge = [[i128::MAX / 2, 150 * P], [1, 150 * P], [1, 150 * P]];
    let g = raw_guard(&t, huge);
    // Regular hours: backup and check agree on AAPL and price it; the primary is outvoted.
    let v = g.verdict(&t.syms);
    assert_eq!(v.reason, 0);
    assert_eq!(v.prices, vec![&t.env, 1, 150 * P]);
    assert_eq!(g.sources(&t.syms).get(0).unwrap().price, BACKUP);
    assert_eq!(g.checked_prices(&t.syms), v.prices);
    let aapl = Asset::Other(symbol_short!("AAPL"));
    assert_eq!(g.lastprice(&aapl).unwrap().price, 1);
    assert_eq!(g.lastprice(&nvda()).unwrap().price, 150 * P);
    // After hours only primary and backup vote: no pair agrees, so AAPL is held, not a failure.
    t.wait(9 * 3600);
    t.set_dollar(P);
    let g = raw_guard(&t, huge);
    let v = g.verdict(&t.syms);
    assert_eq!((v.reason, v.max_gap_bps), (9, u32::MAX));
    assert_eq!(
        g.try_checked_prices(&t.syms).unwrap_err(),
        err(Error::PriceMismatch)
    );
    assert_eq!(g.lastprice(&aapl), None);
    assert_eq!(g.lastprice(&nvda()).unwrap().price, 150 * P);
}

/// A SEP-40 dollar oracle with a fixed price and any number of decimals.
#[soroban_sdk::contract]
struct OddDollar;

#[soroban_sdk::contractimpl]
impl OddDollar {
    pub fn __constructor(env: Env, decimals: u32) {
        env.storage().instance().set(&0u32, &decimals);
    }

    pub fn lastprice(env: Env, _asset: Asset) -> Option<PriceData> {
        Some(PriceData {
            price: 100_000_000,
            timestamp: env.ledger().timestamp(),
        })
    }

    pub fn decimals(env: Env) -> u32 {
        env.storage().instance().get(&0u32).unwrap()
    }
}

/// A dollar oracle that fails, or answers a price that cannot be scaled, holds every price
/// (`StalePrice`). It never makes the guard itself fail.
#[test]
fn a_broken_dollar_oracle_holds_prices_and_never_fails_the_guard() {
    let mut t = T::new();
    t.agree([358 * P, 150 * P]);
    let with_dollar = |oracle: Address| {
        let mut c = t.guard.config();
        if let DollarRule::Checked(d) = &mut c.dollar {
            d.oracle = oracle;
        }
        PriceGuardClient::new(&t.env, &t.env.register(PriceGuard, (c,)))
    };
    // A contract with no `lastprice` at all.
    let g = with_dollar(t.env.register(MarketClock, ()));
    assert_eq!(g.verdict(&t.syms).reason, 5);
    assert_eq!(
        g.try_checked_prices(&t.syms).unwrap_err(),
        err(Error::StalePrice)
    );
    assert_eq!(g.lastprice(&nvda()), None);
    assert_eq!(g.dollar().unwrap().depeg_bps, u32::MAX);
    // 60 decimals: the price does not fit once scaled.
    let g = with_dollar(t.env.register(OddDollar, (60u32,)));
    assert_eq!(g.verdict(&t.syms).reason, 5);
    assert_eq!(g.dollar().unwrap().price, 0);
    // 8 decimals: the same oracle is fine.
    let g = with_dollar(t.env.register(OddDollar, (8u32,)));
    assert_eq!(g.verdict(&t.syms).reason, 0);
}

/// A huge gap that can still be computed is close to 100% and is refused as a mismatch.
#[test]
fn a_huge_but_computable_gap_is_refused() {
    let t = T::new();
    let g = raw_guard(
        &t,
        [
            [100_000_000_000_000 * P, 150 * P],
            [1, 150 * P],
            [2, 150 * P],
        ],
    );
    let v = g.verdict(&t.syms);
    assert_eq!((v.reason, v.max_gap_bps), (9, 9_999));
    assert_eq!(
        g.try_checked_prices(&t.syms).unwrap_err(),
        err(Error::PriceMismatch)
    );
}

/// Review PoC: the gap used to be a share of the other source's price, so two sources that agreed
/// at the limit stopped agreeing when a third, wrong one made the other of them the median.
#[test]
fn a_wrong_third_source_cannot_break_a_pair_that_agrees() {
    for wrong in [1, 50, 90, 116, 1_000_000] {
        for (x, y) in [(100, 97), (97, 100)] {
            for nvda in [[wrong, x, y], [x, wrong, y], [x, y, wrong]] {
                let mut t = T::new();
                let [a, b, c] = nvda.map(|p| [358 * P, p * P]);
                t.post(a, b, c);
                assert_eq!(t.reason(), 0, "{nvda:?}");
            }
        }
    }
}
