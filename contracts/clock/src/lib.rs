//! MarketClock: whether US equity prices are live, as a contract any Soroban protocol can call.
//!
//! Tokenized stocks and anything priced from them need to know when the price is real. The rules
//! (NYSE trading days, the 24/5 Sunday-to-Friday feed session, US daylight saving, early closes)
//! live in the pure `orbit7-session` crate and are checked day by day against the NYSE calendar for
//! 2026 to 2035. This contract has no storage, no admin and no upgrade path: it reads the ledger
//! time and applies the rules.
//!
//! ```ignore
//! let clock = MarketClockClient::new(&env, &clock_id);
//! if !clock.is_open() { panic!("market closed") }
//! let s = clock.status(); // state, stretch_open, closes_at, next_open
//! ```
#![no_std]

use orbit7_session as session;
use soroban_sdk::{contract, contractimpl, contracttype, Env};

/// The market at a moment. `state`: 0 open, 1 weekend, 2 holiday, 3 after an early close,
/// 4 outside the verified years (2026 to 2035), which counts as closed.
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct MarketStatus {
    pub state: u32,
    /// While open: when the current unbroken stretch began. A price older than this was set
    /// before the last weekend, holiday or early close.
    pub stretch_open: u64,
    /// While open: when the current stretch ends.
    pub closes_at: u64,
    /// While closed: when the next session starts (0 if beyond 2035).
    pub next_open: u64,
    /// In regular NYSE hours (09:30 to 16:00 New York, 13:00 on an early close): when they began
    /// today. 0 outside them.
    pub regular_open: u64,
    /// While open: when regular hours last began in this stretch, today or on an earlier day. 0 before
    /// the first time. A 24/5 feed that has not moved since then is not trading.
    pub last_regular_open: u64,
}

fn to_status(t: u64) -> MarketStatus {
    let s = session::status(t);
    MarketStatus {
        state: s.state as u32,
        stretch_open: s.stretch_open,
        closes_at: s.closes_at,
        next_open: s.next_open,
        regular_open: session::regular_open(t).unwrap_or(0),
        last_regular_open: session::last_regular_open(t).unwrap_or(0),
    }
}

#[contract]
pub struct MarketClock;

#[contractimpl]
impl MarketClock {
    /// Whether the US equity feeds are live at the current ledger time.
    pub fn is_open(env: Env) -> bool {
        session::is_open(env.ledger().timestamp())
    }

    /// The market at the current ledger time.
    pub fn status(env: Env) -> MarketStatus {
        // Whoever asks in a transaction keeps the clock alive.
        env.storage().instance().extend_ttl(100_000, 500_000);
        to_status(env.ledger().timestamp())
    }

    /// The market at a unix time. Outside 2026 to 2035 the answer is `OutOfRange`.
    pub fn status_at(_env: Env, t: u64) -> MarketStatus {
        to_status(t)
    }

    /// Whether a New York calendar date is an NYSE trading day (false outside 2026 to 2035).
    pub fn is_trading_day(_env: Env, year: u32, month: u32, day: u32) -> bool {
        if !(session::FIRST_YEAR..=session::LAST_YEAR).contains(&(year as u64))
            || !(1..=12).contains(&month)
            || !(1..=31).contains(&day)
        {
            return false;
        }
        let (y, m) = (year as u64, month as u64);
        let next = if m == 12 {
            session::date(y + 1, 1, 1)
        } else {
            session::date(y, m + 1, 1)
        };
        let d = session::date(y, m, day as u64);
        // 30 February is not a day of March.
        d < next && session::is_trading_day(d)
    }
}

#[cfg(test)]
mod test {
    use super::*;
    use soroban_sdk::{testutils::Ledger, Env};

    #[test]
    fn answers_from_the_ledger_time() {
        let env = Env::default();
        let id = env.register(MarketClock, ());
        let c = MarketClockClient::new(&env, &id);
        // Tuesday 15 Dec 2026 15:00 UTC = 10:00 New York.
        env.ledger().set_timestamp(1_797_346_800);
        assert!(c.is_open());
        let s = c.status();
        assert_eq!(s.state, 0);
        assert_eq!(s.stretch_open, 1_797_210_000); // Sunday 13 Dec 20:00 New York
        assert_eq!(s.regular_open, 1_797_345_000); // Tuesday 09:30 New York
        assert_eq!(s.last_regular_open, 1_797_345_000);
        // A second before it. Monday's was the last.
        let s = c.status_at(&1_797_344_999);
        assert_eq!((s.regular_open, s.last_regular_open), (0, 1_797_258_600));
        // Saturday 19 Dec 2026 15:00 UTC.
        env.ledger().set_timestamp(1_797_692_400);
        assert!(!c.is_open());
        assert_eq!(c.status().state, 1);
        assert_eq!(c.status().next_open, 1_797_814_800); // Sunday 20 Dec 20:00 New York
        assert_eq!(c.status_at(&1_797_346_800).state, 0);
        // Any time gets an answer, however far out.
        assert_eq!(c.status_at(&10u64.pow(15)).state, 4);
        assert_eq!(c.status_at(&u64::MAX).state, 4);
        assert!(c.is_trading_day(&2026, &12, &24));
        assert!(!c.is_trading_day(&2026, &12, &25));
        assert!(!c.is_trading_day(&2036, &1, &2));
        assert!(!c.is_trading_day(&2026, &13, &1));
        // Dates that do not exist, though the day they would run into is a trading day.
        for (m, d) in [(2, 30), (2, 31), (4, 31), (6, 31)] {
            assert!(!c.is_trading_day(&2026, &m, &d));
        }
        assert!(!c.is_trading_day(&2027, &2, &29));
        assert!(c.is_trading_day(&2028, &2, &29));
        assert!(c.is_trading_day(&2026, &12, &31));
    }
}
