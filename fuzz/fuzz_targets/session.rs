//! MarketClock's calendar at any unix time: never panics, and what it reports is consistent with
//! itself one second either side of every boundary it names, regular hours (`regular_open`,
//! `last_regular_open`) included.
//!
//! Found by this target: `status` at a time millions of years out was slow, because the year was
//! found by counting up from an estimate that drifted by a day every 180 years, and the read
//! `status_at` ran out of budget there. Fixed: a time outside the verified years is answered before
//! the calendar is asked, and the year is found in constant time. Every u64 is an input now.
#![no_main]
use libfuzzer_sys::fuzz_target;
use orbit7_session::{is_regular, last_regular_open, regular_open, status, State};

fn s_open(t: u64) -> bool {
    status(t).state == State::Open
}

fuzz_target!(|t: u64| {
    // Bias half the inputs into the verified years, where the interesting answers are.
    let t = if t & 1 == 0 {
        1_767_225_600 + t % (10 * 366 * 86_400)
    } else if t & 2 == 0 {
        t >> 24
    } else {
        t
    };
    // Regular hours: today's 09:30 open is a regular instant, the second before it is not, and
    // regular hours always fall inside the 24/5 session.
    if let Some(open) = regular_open(t) {
        assert!(open <= t && t - open < 6 * 3_600 + 1_800, "{t}: {open}");
        assert_eq!(regular_open(open), Some(open), "{t}: {open}");
        assert_eq!(regular_open(open - 1), None, "{t}: {open}");
        assert!(is_regular(t) && s_open(t), "{t}");
        assert_eq!(last_regular_open(t), Some(open), "{t}");
    } else {
        assert!(!is_regular(t), "{t}");
    }
    let s = status(t);
    // The last 09:30 is one, lies in this stretch, and none followed it a day later.
    if let Some(open) = last_regular_open(t) {
        assert_eq!(regular_open(open), Some(open), "{t}: {open}");
        assert!(
            s.stretch_open <= open && open <= t && t - open < 86_400,
            "{t}: {open}"
        );
    } else if s.state == State::Open {
        assert!(t - s.stretch_open < 13 * 3_600 + 1_800, "{t}: {s:?}");
    }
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
