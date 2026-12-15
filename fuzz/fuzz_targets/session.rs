//! MarketClock's calendar at any unix time: never panics, and what it reports is consistent with
//! itself one second either side of every boundary it names.
//!
//! Found by this target: `status` at a time millions of years out (above about 2^40 s) is slow,
//! because the year is found by counting up from an estimate that drifts by a day every 180
//! years. The clock contract only meets such a time through the read `status_at`, where it runs
//! out of budget and fails; `status` uses the ledger's time. Inputs above 2^40 s are skipped.
#![no_main]
use libfuzzer_sys::fuzz_target;
use orbit7_session::{status, State};

fuzz_target!(|t: u64| {
    // Bias half the inputs into the verified years, where the interesting answers are.
    let t = if t & 1 == 0 {
        1_767_225_600 + t % (10 * 366 * 86_400)
    } else {
        t >> 24
    };
    let s = status(t);
    match s.state {
        State::Open => {
            assert!(s.stretch_open <= t && t < s.closes_at, "{t}: {s:?}");
            assert_eq!(status(s.stretch_open).state, State::Open, "{t}: {s:?}");
            assert_ne!(status(s.stretch_open - 1).state, State::Open, "{t}: {s:?}");
            assert_eq!(status(s.closes_at - 1).state, State::Open, "{t}: {s:?}");
            assert_ne!(status(s.closes_at).state, State::Open, "{t}: {s:?}");
            assert_eq!(status(s.closes_at - 1).stretch_open, s.stretch_open);
        }
        State::OutOfRange => {
            assert_eq!((s.stretch_open, s.closes_at, s.next_open), (0, 0, 0));
        }
        _ => {
            if s.next_open != 0 {
                assert!(s.next_open > t, "{t}: {s:?}");
                assert_eq!(status(s.next_open).state, State::Open, "{t}: {s:?}");
                assert_eq!(status(s.next_open).stretch_open, s.next_open, "{t}: {s:?}");
                assert_ne!(status(s.next_open - 1).state, State::Open, "{t}: {s:?}");
                // Closed all the way there: the midpoint agrees on the next opening.
                let mid = t + (s.next_open - t) / 2;
                assert_eq!(status(mid).next_open, s.next_open, "{t}: {s:?}");
            }
        }
    }
});
