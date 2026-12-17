use super::*;
use soroban_sdk::{
    symbol_short,
    testutils::{Address as _, Events as _, Ledger},
    vec, Event as _,
};

#[contract]
struct Example;

#[contractimpl]
impl Example {
    pub fn set(e: Env, age: u64, shares: i128) {
        e.storage().instance().set(&symbol_short!("age"), &age);
        e.storage()
            .instance()
            .set(&symbol_short!("shares"), &shares);
    }
    pub fn pool(e: Env) -> Pool {
        Pool {
            assets: 100 * ONE,
            liability: 50 * ONE,
            lp_equity: 50 * ONE,
            supply: e
                .storage()
                .instance()
                .get(&symbol_short!("shares"))
                .unwrap(),
            lp_supply: 20 * ONE,
            exposure_bps: 5000,
            pending_usd: 0,
            open_orders: 0,
            paused: false,
            last_rebalance: 0,
        }
    }
    pub fn nav_info(e: Env) -> NavInfo {
        let age: u64 = e.storage().instance().get(&symbol_short!("age")).unwrap();
        let now = e.ledger().timestamp();
        NavInfo {
            nav: 100 * PRICE,
            oldest_source_time: now - age,
            oldest_check: now - age,
            max_gap_bps: 25,
            stretch_open: now - 1000,
            live: true,
            blocked_by: 0,
            state: 0,
            next_open: 0,
            closes_at: now + 100,
            tradable: true,
        }
    }
    pub fn components(e: Env) -> Vec<Component> {
        let leg = |symbol, price| Component {
            symbol,
            units: UNITS,
            price,
            check_price: price,
            gap_bps: 0,
            value: price,
            weight_bps: 5000,
            source_time: e.ledger().timestamp(),
        };
        vec![
            &e,
            leg(symbol_short!("NVDA"), 60 * PRICE),
            leg(symbol_short!("MSFT"), 40 * PRICE),
        ]
    }
    pub fn lp_balance(_e: Env, _who: Address) -> i128 {
        10 * ONE
    }
}

struct T {
    e: Env,
    h: HedgeClient<'static>,
    v: ExampleClient<'static>,
    cfg: Config,
}
impl T {
    fn new(day: i128) -> Self {
        let e = Env::default();
        e.mock_all_auths();
        let n = e
            .crypto()
            .sha256(&Bytes::from_slice(&e, b"Test SDF Network ; September 2015"))
            .to_array();
        e.ledger().set_network_id(n);
        e.ledger().set_timestamp(DAY + 10000);
        let v = ExampleClient::new(&e, &e.register(Example, ()));
        v.set(&0, &(2 * ONE));
        let admin = Address::generate(&e);
        let asset = || {
            e.register_stellar_asset_contract_v2(admin.clone())
                .address()
        };
        let cfg = Config {
            owner: Address::generate(&e),
            lp: Address::generate(&e),
            vault: v.address.clone(),
            quote: asset(),
            markets: vec![
                &e,
                Market {
                    symbol: symbol_short!("NVDA"),
                    asset: asset(),
                },
                Market {
                    symbol: symbol_short!("MSFT"),
                    asset: asset(),
                },
            ],
            coverage_bps: 5000,
            max_order: 60 * ONE,
            max_day: day,
        };
        let h = HedgeClient::new(&e, &e.register(Hedge, (cfg.clone(),)));
        for l in cfg.markets.iter() {
            token::StellarAssetClient::new(&e, &l.asset).mint(&h.address, &(10 * ONE));
        }
        token::StellarAssetClient::new(&e, &cfg.quote).mint(&cfg.owner, &(500 * ONE));
        T { e, h, v, cfg }
    }
    fn step(&self, dt: u64) {
        self.e
            .ledger()
            .set_timestamp(self.e.ledger().timestamp() + dt);
    }
    fn cash(&self) -> i128 {
        token::Client::new(&self.e, &self.cfg.quote).balance(&self.cfg.owner)
    }
}

#[test]
fn open_adjust_exit_at_lp_fraction() {
    let t = T::new(500 * ONE);
    assert!(t.h.state().halted);
    assert_eq!(
        t.h.try_preview(),
        Err(Ok(soroban_sdk::Error::from_contract_error(
            Error::Halted as u32
        )))
    );
    t.h.set_halted(&false);
    let q = t.h.preview();
    assert_eq!(q.legs.first().unwrap().target, ONE / 2);
    assert_eq!(q.turnover, 50_0500000);
    let buy = t.h.execute(&q);
    assert_eq!(buy, q);
    assert_eq!(t.cash(), 449_9500000);
    assert_eq!(
        t.h.try_execute(&q),
        Err(Ok(soroban_sdk::Error::from_contract_error(
            Error::Replay as u32
        )))
    );
    let idle = t.h.preview();
    assert_eq!(idle.turnover, 0);
    assert_eq!(
        t.h.try_execute(&idle),
        Err(Ok(soroban_sdk::Error::from_contract_error(
            Error::Cooldown as u32
        )))
    );
    t.step(15);
    assert_eq!(
        t.h.try_execute(&idle),
        Err(Ok(soroban_sdk::Error::from_contract_error(
            Error::NoChange as u32
        )))
    );
    t.v.set(&0, &ONE);
    let adjust = t.h.preview();
    assert_eq!(adjust.legs.first().unwrap().target, ONE / 4);
    assert!(t.h.execute(&adjust).cash < 0);
    t.step(15);
    t.v.set(&0, &0);
    let sell = t.h.preview();
    assert_eq!(t.h.execute(&sell).cash, -24_9750000);
    assert_eq!(t.cash(), 499_9000000);
    assert_eq!(t.h.state().turnover, 100 * ONE);
    assert_eq!(t.h.preview().turnover, 0);
    t.h.set_halted(&true);
    assert_eq!(
        t.h.try_preview(),
        Err(Ok(soroban_sdk::Error::from_contract_error(
            Error::Halted as u32
        )))
    );
}

#[test]
fn guard_expiry_drift_and_nonce_prevent_execution() {
    let t = T::new(500 * ONE);
    t.h.set_halted(&false);
    let q = t.h.preview();
    t.v.set(&181, &ONE);
    assert_eq!(
        t.h.try_execute(&q),
        Err(Ok(soroban_sdk::Error::from_contract_error(
            Error::Guard as u32
        )))
    );
    t.v.set(&0, &ONE);
    assert_eq!(
        t.h.try_execute(&q),
        Err(Ok(soroban_sdk::Error::from_contract_error(
            Error::Requote as u32
        )))
    );
    t.v.set(&0, &(2 * ONE));
    let mut changed = q.clone();
    let mut leg = changed.legs.first().unwrap();
    leg.price += PRICE;
    changed.legs.set(0, leg);
    assert_eq!(
        t.h.try_execute(&changed),
        Err(Ok(soroban_sdk::Error::from_contract_error(
            Error::Requote as u32
        )))
    );
    t.step(91);
    assert_eq!(
        t.h.try_execute(&q),
        Err(Ok(soroban_sdk::Error::from_contract_error(
            Error::Expired as u32
        )))
    );
    let fresh = t.h.preview();
    t.h.set_halted(&true);
    t.h.set_halted(&false);
    assert_eq!(
        t.h.try_execute(&fresh),
        Err(Ok(soroban_sdk::Error::from_contract_error(
            Error::Replay as u32
        )))
    );
    assert_eq!(t.cash(), 500 * ONE);
}

#[test]
fn cap_applies_to_gross_turnover_and_resets_at_utc_midnight() {
    let t = T::new(80 * ONE);
    t.h.set_halted(&false);
    t.v.set(&0, &(3 * ONE));
    assert_eq!(
        t.h.try_preview(),
        Err(Ok(soroban_sdk::Error::from_contract_error(
            Error::Limit as u32
        )))
    );
    t.v.set(&0, &(2 * ONE));
    t.h.execute(&t.h.preview());
    t.v.set(&0, &0);
    t.step(20);
    assert_eq!(
        t.h.try_preview(),
        Err(Ok(soroban_sdk::Error::from_contract_error(
            Error::Limit as u32
        )))
    );
    t.step(DAY);
    t.h.execute(&t.h.preview());
    assert_eq!(t.h.state().turnover, 49_9500000);
}

#[test]
fn failing_last_leg_rolls_back_cash_first_leg_and_nonce() {
    let t = T::new(100 * ONE);
    t.h.set_halted(&false);
    let first = t.cfg.markets.first().unwrap().asset;
    let last = t.cfg.markets.last().unwrap().asset;
    token::Client::new(&t.e, &last).transfer(&t.h.address, Address::generate(&t.e), &(10 * ONE));
    let before = t.h.state();
    assert!(t.h.try_execute(&t.h.preview()).is_err());
    assert_eq!(token::Client::new(&t.e, &first).balance(&t.cfg.owner), 0);
    assert_eq!(t.h.state(), before);
    assert_eq!(t.cash(), 500 * ONE);
}

#[test]
fn only_owner_can_change_the_halt_switch_or_submit() {
    let t = T::new(100 * ONE);
    t.h.set_halted(&false);
    let q = t.h.preview();
    t.e.set_auths(&[]);
    assert!(t.h.try_set_halted(&true).is_err());
    assert!(t.h.try_execute(&q).is_err());
}

/// Runs `f`, which must abort with contract error `code`.
fn aborts(code: u32, f: impl FnOnce()) {
    extern crate std;
    let p = std::panic::catch_unwind(std::panic::AssertUnwindSafe(f)).unwrap_err();
    let msg = p.downcast_ref::<std::string::String>().unwrap();
    let want = std::format!("HostError: Error(Contract, #{code})");
    assert!(msg.starts_with(&want), "{msg}");
}

#[test]
fn checked_arithmetic_is_exact_and_fails_with_a_contract_error() {
    let e = Env::default();
    assert_eq!(add(&e, -7, 3), -4);
    assert_eq!(sub(&e, -7, 3), -10);
    assert_eq!(neg(&e, -7), 7);
    assert_eq!(mul(&e, -7, 3), -21);
    assert_eq!(add_u64(&e, 7, 3), 10);
    assert_eq!((day(DAY - 1), day(DAY)), (0, 1));
    let overflow = Error::Overflow as u32;
    aborts(overflow, || {
        add(&e, i128::MAX, 1);
    });
    aborts(overflow, || {
        sub(&e, i128::MIN, 1);
    });
    aborts(overflow, || {
        neg(&e, i128::MIN);
    });
    aborts(overflow, || {
        add_u64(&e, u64::MAX, 1);
    });
    aborts(Error::Arithmetic as u32, || {
        mul(&e, i128::MAX, 2);
    });
}

#[test]
fn halt_switch_and_trades_emit_events() {
    let t = T::new(500 * ONE);
    t.h.set_halted(&false);
    let halt = HaltSet {
        owner: t.cfg.owner.clone(),
        halted: false,
        nonce: 1,
    };
    assert_eq!(
        t.e.events().all().filter_by_contract(&t.h.address),
        [halt.to_xdr(&t.e, &t.h.address)]
    );
    let q = t.h.preview();
    t.h.execute(&q);
    let hedged = Hedged {
        owner: t.cfg.owner.clone(),
        nonce: 1,
        gross: q.turnover,
        cash: q.cash,
    };
    assert_eq!(
        t.e.events().all().filter_by_contract(&t.h.address),
        [hedged.to_xdr(&t.e, &t.h.address)]
    );
    t.h.set_halted(&true);
    assert_eq!(t.h.state().nonce, 3);
}

fn lone_market(e: &Env) -> Config {
    Config {
        owner: Address::generate(e),
        lp: Address::generate(e),
        vault: Address::generate(e),
        quote: Address::generate(e),
        markets: vec![
            e,
            Market {
                symbol: symbol_short!("NVDA"),
                asset: Address::generate(e),
            },
        ],
        coverage_bps: 5000,
        max_order: 60 * ONE,
        max_day: 100 * ONE,
    }
}

#[test]
#[should_panic(expected = "Error(Contract, #401)")]
fn testnet_only() {
    let e = Env::default();
    e.register(Hedge, (lone_market(&e),));
}

#[test]
#[should_panic(expected = "Error(Contract, #402)")]
fn needs_two_to_seven_markets() {
    let e = Env::default();
    let n = e
        .crypto()
        .sha256(&Bytes::from_slice(&e, b"Test SDF Network ; September 2015"))
        .to_array();
    e.ledger().set_network_id(n);
    e.register(Hedge, (lone_market(&e),));
}
