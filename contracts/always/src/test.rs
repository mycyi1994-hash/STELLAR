extern crate std;
use super::*;
use orbit7_guard::ClockClient;
use soroban_sdk::testutils::Ledger;

#[test]
fn is_open_whatever_the_time() {
    let env = Env::default();
    let c = AlwaysOpenClient::new(&env, &env.register(AlwaysOpen, ()));
    let open = MarketStatus {
        state: 0,
        stretch_open: 1,
        closes_at: u64::MAX,
        next_open: 0,
        regular_open: 1,
        last_regular_open: 1,
    };
    // A Tuesday afternoon, a Saturday night, Christmas Day, and the first ledger there could be.
    for now in [1_797_346_800, 1_797_735_600, 1_798_203_600, 0] {
        env.ledger().set_timestamp(now);
        assert_eq!(c.status(), open);
    }
}

#[test]
fn the_guard_reads_it_as_its_own_clock() {
    let env = Env::default();
    let id = env.register(AlwaysOpen, ());
    // The guard's own client and its own `MarketStatus`: the two structs have to match by name.
    let m = ClockClient::new(&env, &id).status();
    assert_eq!(m.state, 0);
    assert_eq!(
        (m.stretch_open, m.regular_open, m.last_regular_open),
        (OPENED, OPENED, OPENED)
    );
    assert_eq!((m.closes_at, m.next_open), (u64::MAX, 0));
}
