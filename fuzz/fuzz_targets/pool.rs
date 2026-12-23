//! BinPool under any sequence of deposits, withdrawals, trades either way, feed changes (a price,
//! none, a failure) and the market opening and closing. After every step: the books equal what the two tokens say the pool holds, every
//! bin is on the side its place allows, and no call dies on anything but a contract error other
//! than Overflow. A trade moves exactly what its answer says, or nothing. At the end everyone takes
//! everything out, and what is left is dust from rounding, never a debt.
#![no_main]
use arbitrary::Arbitrary;
use libfuzzer_sys::fuzz_target;
use orbit7_pool::{
    Asset, BinPool, BinPoolClient, Config, Error, MarketStatus, Offer, PriceData, Take,
};
use soroban_sdk::{
    contract, contractimpl, testutils::Address as _, token, vec, Address, Env, InvokeError, Vec,
};

const D: i128 = 10_000_000;
const USERS: usize = 3;

/// A feed that says what the run tells it to: a price, none (0), or a failure (below 0).
#[contract]
pub struct Feed;

#[contractimpl]
impl Feed {
    pub fn set(env: Env, price: i128) {
        env.storage().instance().set(&0u32, &price);
    }
    pub fn lastprice(env: Env, _asset: Asset) -> Option<PriceData> {
        let p: i128 = env.storage().instance().get(&0u32).unwrap_or(0);
        if p < 0 {
            panic!("the feed fails");
        }
        (p > 0).then(|| PriceData {
            price: p,
            timestamp: env.ledger().timestamp(),
        })
    }
    pub fn decimals(_env: Env) -> u32 {
        8
    }
}

/// A market clock that is open or closed as the run says.
#[contract]
pub struct Clock;

#[contractimpl]
impl Clock {
    pub fn set(env: Env, open: bool) {
        env.storage().instance().set(&0u32, &open);
    }
    pub fn status(env: Env) -> MarketStatus {
        let open: bool = env.storage().instance().get(&0u32).unwrap_or(false);
        MarketStatus {
            state: if open { 0 } else { 1 },
            stretch_open: 0,
            closes_at: 0,
            next_open: 0,
            regular_open: 0,
            last_regular_open: 0,
        }
    }
}

#[derive(Arbitrary, Debug)]
enum Step {
    /// Offer a bin near the active one the token, dollars, or both.
    Add {
        who: u8,
        away: i8,
        x: u16,
        y: u16,
    },
    /// Take part of one of the account's bins out.
    Remove {
        who: u8,
        which: u8,
        pct: u8,
    },
    Swap {
        who: u8,
        buy: bool,
        amount: u16,
    },
    /// The feed's price in cents; 0 is no price.
    Price {
        cents: u16,
    },
    FeedFails,
    Market {
        open: bool,
    },
}

/// A call may fail only with an error the contract raised on purpose, and never its Overflow (10).
fn ok_or_refused<T, E: core::fmt::Debug>(r: &Result<T, Result<E, InvokeError>>) {
    match r {
        Err(Err(InvokeError::Abort)) => {
            panic!("a call aborted instead of failing with a contract error")
        }
        Err(Ok(e)) => {
            let debug = std::format!("{e:?}");
            if debug == "Overflow" || debug.contains("Contract, #10)") {
                panic!("a call overflowed: {e:?}");
            }
        }
        _ => {}
    }
}

fuzz_target!(|steps: std::vec::Vec<Step>| {
    if steps.len() > 48 {
        return;
    }
    let env = Env::default();
    env.mock_all_auths();
    env.cost_estimate().budget().reset_unlimited();
    let admin = Address::generate(&env);
    let feed_id = env.register(Feed, ());
    let feed = FeedClient::new(&env, &feed_id);
    let clock_id = env.register(Clock, ());
    let clock = ClockClient::new(&env, &clock_id);
    // What the run last told the feed and the clock.
    let (mut price, mut open) = (0i128, false);
    let cfg = Config {
        clock: clock_id,
        token_x: env
            .register_stellar_asset_contract_v2(admin.clone())
            .address(),
        token_y: env.register_stellar_asset_contract_v2(admin).address(),
        feed: feed_id,
        bin_step_bps: 10,
        base_price: 100 * D,
        fee_bps: 10,
        closed_fee_bps: 30,
        band_bps: 200,
        capture_bps: 8_000,
    };
    let pool = BinPoolClient::new(&env, &env.register(BinPool, (cfg.clone(), 0i32)));
    let (x, y) = (
        token::Client::new(&env, &cfg.token_x),
        token::Client::new(&env, &cfg.token_y),
    );
    let users: std::vec::Vec<Address> = (0..USERS)
        .map(|_| {
            let u = Address::generate(&env);
            token::StellarAssetClient::new(&env, &cfg.token_x).mint(&u, &(100_000 * D));
            token::StellarAssetClient::new(&env, &cfg.token_y).mint(&u, &(10_000_000 * D));
            u
        })
        .collect();
    // A book round the price, so that trades have something to meet.
    let mut first: Vec<Offer> = Vec::new(&env);
    for i in 1..=20 {
        first.push_back(Offer {
            id: i,
            x: 3 * D,
            y: 0,
        });
        first.push_back(Offer {
            id: -i,
            x: 0,
            y: 300 * D,
        });
    }
    pool.add(&users[0], &first);

    let check = || {
        let info = pool.info();
        assert_eq!(info.x, x.balance(&pool.address));
        assert_eq!(info.y, y.balance(&pool.address));
        let (mut bx, mut by) = (0i128, 0i128);
        for b in pool.bins(&-100, &99).iter() {
            assert!(b.x >= 0 && b.y >= 0 && b.shares >= 0);
            assert!(b.id <= info.active || b.y == 0, "dollars above the price");
            assert!(b.id >= info.active || b.x == 0, "the token below the price");
            assert!(b.shares > 0 || (b.x == 0 && b.y == 0), "a bin nobody owns");
            bx += b.x;
            by += b.y;
        }
        assert_eq!((bx, by), (info.x, info.y), "bins out of the view hold some");
    };

    for s in steps {
        match s {
            Step::Add {
                who,
                away,
                x: ax,
                y: ay,
            } => {
                let u = &users[who as usize % USERS];
                let id = pool.info().active + (away % 24) as i32;
                let offers = vec![
                    &env,
                    Offer {
                        id,
                        x: ax as i128 * D / 100,
                        y: ay as i128 * D,
                    },
                ];
                ok_or_refused(&pool.try_add(u, &offers));
            }
            Step::Remove { who, which, pct } => {
                let u = &users[who as usize % USERS];
                let held = pool.position(u);
                if !held.is_empty() {
                    let h = held.get(which as u32 % held.len()).unwrap();
                    let shares = (h.shares * (pct as i128 % 100 + 1) / 100).max(1);
                    let takes = vec![&env, Take { id: h.id, shares }];
                    // What an account holds it can always take.
                    pool.remove(u, &takes);
                }
            }
            Step::Swap { who, buy, amount } => {
                let u = &users[who as usize % USERS];
                let amount_in = (amount as i128 + 1) * if buy { D } else { D / 100 };
                let before = (x.balance(u), y.balance(u));
                let r = pool.try_swap(u, &buy, &amount_in, &0);
                ok_or_refused(&r);
                let moved = (x.balance(u) - before.0, y.balance(u) - before.1);
                match r {
                    Ok(Ok(q)) => {
                        assert!(q.out > 0 && q.fee > 0);
                        // A trade with no price to measure it against happens only while the market is closed.
                        assert_eq!(q.anchored, price > 0);
                        assert!(
                            q.anchored || !open,
                            "a trade with no price in an open market"
                        );
                        let want = if buy {
                            (q.out, -amount_in)
                        } else {
                            (-amount_in, q.out)
                        };
                        assert_eq!(moved, want, "a trade moved other than it said");
                    }
                    Err(Ok(e)) => {
                        assert_eq!(moved, (0, 0), "a refused trade moved something");
                        let no_price =
                            e == soroban_sdk::Error::from_contract_error(Error::NoPrice as u32);
                        assert_eq!(no_price, price <= 0 && open, "{e:?}");
                    }
                    // ok_or_refused has stopped on anything else.
                    Ok(Err(_)) | Err(Err(_)) => unreachable!(),
                }
            }
            Step::Price { cents } => {
                price = cents as i128 * 1_000_000;
                feed.set(&price);
            }
            Step::FeedFails => {
                price = -1;
                feed.set(&price);
            }
            Step::Market { open: now } => {
                open = now;
                clock.set(&open);
            }
        }
        check();
    }

    for u in &users {
        let held = pool.position(u);
        if held.is_empty() {
            continue;
        }
        let mut all: Vec<Take> = Vec::new(&env);
        for h in held.iter() {
            all.push_back(Take {
                id: h.id,
                shares: h.shares,
            });
        }
        pool.remove(u, &all);
        assert!(pool.position(u).is_empty());
    }
    let info = pool.info();
    assert!((0..10_000).contains(&info.x) && (0..10_000).contains(&info.y));
    for b in pool.bins(&-100, &99).iter() {
        assert_eq!(b.shares, 0);
    }
});
