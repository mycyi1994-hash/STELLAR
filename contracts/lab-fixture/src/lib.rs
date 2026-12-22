//! Demo Lab ONLY. Each immutable fixture replays one synthetic instant. Never trust as an oracle.
//! The guard in a lab run uses a pair of these as its inputs. The actual clock library determines
//! the session. Relative ages are translated to the testnet ledger time for PriceGuard.
#![no_std]

use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, panic_with_error, symbol_short, Env,
    Symbol, Vec,
};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// A price outside (0, 10^12], a confirmation older than its source, a source older than a week,
    /// or no scene stored.
    InvalidScene = 1,
    Overflow = 90,
}

#[contracttype]
#[derive(Clone)]
pub struct Scene {
    pub instant: u64,
    pub marked_price: i128,
    pub confirm_age: u64,
    pub source_age: u64,
}

#[contracttype]
pub struct MarketStatus {
    pub state: u32,
    pub stretch_open: u64,
    pub closes_at: u64,
    pub next_open: u64,
}

#[contracttype]
pub struct Quote {
    pub price: i128,
    pub source_time: u64,
    pub checked_at: u64,
    pub round: u128,
}

#[contract]
pub struct LabFixture;

fn scene(env: &Env) -> Scene {
    env.storage()
        .instance()
        .get(&symbol_short!("Scene"))
        .unwrap_or_else(|| panic_with_error!(env, Error::InvalidScene))
}

#[contractimpl]
impl LabFixture {
    pub fn __constructor(env: Env, input: Scene) {
        if !(1..=1_000_000_000_000).contains(&input.marked_price)
            || input.confirm_age > input.source_age
            || input.source_age > 604_800
        {
            panic_with_error!(&env, Error::InvalidScene);
        }
        env.storage()
            .instance()
            .set(&symbol_short!("Scene"), &input);
    }

    pub fn status(env: Env) -> MarketStatus {
        let then = scene(&env).instant;
        let now = env.ledger().timestamp();
        let s = orbit7_session::status(then);
        let map_time = |t: u64| {
            if t == 0 {
                0
            } else {
                now.saturating_add(t).saturating_sub(then)
            }
        };
        MarketStatus {
            state: s.state as u32,
            stretch_open: map_time(s.stretch_open),
            closes_at: map_time(s.closes_at),
            next_open: map_time(s.next_open),
        }
    }

    pub fn quotes(env: Env, assets: Vec<Symbol>) -> Vec<Quote> {
        let s = scene(&env);
        let now = env.ledger().timestamp();
        let mut out = Vec::new(&env);
        for name in assets {
            let price = if name == symbol_short!("NVDA") {
                s.marked_price
            } else {
                10_000_000_000
            };
            out.push_back(Quote {
                price,
                checked_at: now.saturating_sub(s.confirm_age),
                source_time: now.saturating_sub(s.source_age),
                round: 1,
            });
        }
        out
    }
}

#[cfg(test)]
mod test {
    use super::*;
    use orbit7_guard::{DollarRule, GuardConfig, PriceGuard, PriceGuardClient, RelayPins};
    use soroban_sdk::{testutils::Ledger, vec};

    fn check(instant: u64, price: i128, confirm_age: u64, source_age: u64) -> u32 {
        let e = Env::default();
        // Real wall clock is a Saturday. All paths must still be demonstrable.
        e.ledger().set_timestamp(1_797_692_400);
        let fixture = |marked_price| {
            e.register(
                LabFixture,
                (Scene {
                    instant,
                    marked_price,
                    confirm_age,
                    source_age,
                },),
            )
        };
        let primary = fixture(10_000_000_000);
        let id = e.register(
            PriceGuard,
            (GuardConfig {
                clock: primary.clone(),
                primary,
                backup: fixture(price),
                check: fixture(price),
                max_gap_bps: 100,
                max_age: 300,
                primary_max_age: 172800,
                backup_max_age: 172800,
                check_max_age: 172800,
                pins: RelayPins::Unpinned,
                dollar: DollarRule::Unchecked,
            },),
        );
        PriceGuardClient::new(&e, &id)
            .verdict(&vec![&e, symbol_short!("AAPL"), symbol_short!("NVDA")])
            .reason
    }

    #[test]
    fn refuses_an_impossible_scene() {
        extern crate std;
        let scene = |marked_price, confirm_age, source_age| Scene {
            instant: 1_797_346_800,
            marked_price,
            confirm_age,
            source_age,
        };
        for bad in [
            scene(0, 0, 0),
            scene(1_000_000_000_001, 0, 0),
            scene(1, 2, 1),
            scene(1, 0, 604_801),
        ] {
            let p = std::panic::catch_unwind(|| {
                Env::default().register(LabFixture, (bad,));
            })
            .unwrap_err();
            let msg = p.downcast_ref::<std::string::String>().unwrap();
            assert!(msg.contains("Error(Contract, #1)"), "{msg}");
        }
        Env::default().register(LabFixture, (scene(1_000_000_000_000, 604_800, 604_800),));
    }

    #[test]
    fn scripted_times_reach_the_real_guard() {
        const SAME: i128 = 10_000_000_000;
        const OPEN: u64 = 1_797_346_800;
        assert_eq!(check(OPEN, SAME, 300, 300), 0);
        assert_eq!(check(OPEN, SAME, 301, 301), 5);
        assert_eq!(check(OPEN, 10_500_000_000, 1, 1), 9);
        assert_eq!(check(1_797_814_800 - 1, SAME, 0, 0), 4);
        assert_eq!(check(1_797_814_800, SAME, 0, 0), 0);
        assert_eq!(check(1_797_814_800, SAME, 0, 1), 5);
        assert_eq!(check(1_798_135_199, SAME, 0, 0), 0);
        assert_eq!(check(1_798_135_200, SAME, 0, 0), 4);
    }

    /// The `outvoted` lab scene: three fixtures replay Monday 21 Dec 2026 at 10:30 New York, with
    /// Arbitrum (the check) at $100 and Coinbase at `primary`, Binance at `backup`. Returns the
    /// guard's reason and NVDA's price. The check votes only while the LEDGER is in regular hours.
    fn vote(ledger: u64, primary: i128, backup: i128) -> (u32, i128) {
        const MONDAY: u64 = 1_797_867_000;
        let e = Env::default();
        e.ledger().set_timestamp(ledger);
        let fixture = |marked_price| {
            e.register(
                LabFixture,
                (Scene {
                    instant: MONDAY,
                    marked_price,
                    confirm_age: 0,
                    source_age: 0,
                },),
            )
        };
        let primary = fixture(primary);
        let id = e.register(
            PriceGuard,
            (GuardConfig {
                clock: primary.clone(),
                primary,
                backup: fixture(backup),
                check: fixture(10_000_000_000),
                max_gap_bps: 100,
                max_age: 300,
                primary_max_age: 172800,
                backup_max_age: 172800,
                check_max_age: 172800,
                pins: RelayPins::Unpinned,
                dollar: DollarRule::Unchecked,
            },),
        );
        let guard = PriceGuardClient::new(&e, &id);
        let assets = vec![&e, symbol_short!("AAPL"), symbol_short!("NVDA")];
        let v = guard.verdict(&assets);
        if v.reason == 0 {
            assert_eq!(guard.checked_prices(&assets), v.prices);
        } else {
            assert!(guard.try_checked_prices(&assets).is_err());
        }
        (v.reason, v.prices.get(1).unwrap())
    }

    #[test]
    fn one_wrong_source_is_outvoted_in_regular_hours() {
        const USD: i128 = 1_000_000; // one cent at 8 decimals
        const MONDAY: u64 = 1_797_867_000;
        const SATURDAY: u64 = 1_797_692_400;
        let p = |cents: i128| cents * USD;
        // Arbitrum stays at $100. With three votes the price is the middle one, whatever one wrong
        // source says.
        assert_eq!(vote(MONDAY, p(10_100), p(10_000)), (0, p(10_000)));
        assert_eq!(vote(MONDAY, p(8_500), p(10_000)), (0, p(10_000)));
        assert_eq!(vote(MONDAY, p(11_500), p(10_000)), (0, p(10_000)));
        assert_eq!(vote(MONDAY, p(9_950), p(10_050)), (0, p(10_000)));
        // Two wrong sources that disagree hold the price.
        assert_eq!(vote(MONDAY, p(11_000), p(9_000)).0, 9);
        assert_eq!(vote(MONDAY, p(9_700), p(10_300)).0, 9);
        // On a Saturday ledger the check sits out, whatever the fixtures replay: two votes, and the
        // price is the first one, within 1% of the larger.
        assert_eq!(vote(SATURDAY, p(10_100), p(10_000)), (0, p(10_100)));
        assert_eq!(vote(SATURDAY, p(10_103), p(10_000)).0, 9);
    }
}
