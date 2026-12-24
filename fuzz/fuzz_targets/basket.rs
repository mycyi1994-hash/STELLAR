//! MyBasket over four real single-stock vaults, under any sequence of mixes set, renamed and
//! forgotten, buys, sales with any amounts, cancels, orders placed on a vault directly, fills,
//! pauses, price moves and waits across closures. After every step: the contract holds no dollar
//! and no token; no dollar is created or lost; the mix it keeps is the one last set. A buy places
//! an order on every one of the mix's vaults for exactly that stock's share of the dollars, or
//! changes nothing. A sale places each order for exactly the amount named or leaves that stock as
//! it was. A cancel answers how many orders it took back. No call dies on anything but a refusal.
#![no_main]
use arbitrary::Arbitrary;
use libfuzzer_sys::fuzz_target;
use orbit7_basket::{Error, MyBasket, MyBasketClient, Part, MAX_NAME, WHOLE};
use orbit7_clock::MarketClock;
use orbit7_guard::{DollarRule, GuardConfig, PriceGuard};
use orbit7_index::{Config, IndexVault, IndexVaultClient, PRICE_SCALE};
use orbit7_test_feed::{Post, TestFeed, TestFeedClient};
use soroban_sdk::{
    symbol_short, testutils::Address as _, testutils::Ledger, token, vec, Address, Env,
    InvokeError, String, Symbol, Vec,
};

const OPEN_TS: u64 = 1_797_346_800; // Tuesday 15 Dec 2026, 10:00 New York
const D: i128 = 10_000_000;
const P: i128 = PRICE_SCALE;
const USERS: usize = 2;
const VAULTS: usize = 4;

#[derive(Arbitrary, Debug)]
enum Step {
    /// A mix of the first `n` vaults from `from` on, by these weights. Some are not mixes at all:
    /// one stock, a stock twice, shares that do not add up.
    Set {
        who: u8,
        from: u8,
        n: u8,
        weights: [u8; VAULTS],
        twist: u8,
        name: u8,
    },
    Rename {
        who: u8,
        name: u8,
    },
    Clear {
        who: u8,
    },
    Buy {
        who: u8,
        usd: u16,
    },
    /// Each stock's amount is this percent of what the account holds of it; `twist` makes the
    /// list one short, one long, or one amount negative.
    Sell {
        who: u8,
        pct: [u8; VAULTS],
        twist: u8,
    },
    Cancel {
        who: u8,
    },
    /// An order placed on one vault directly, as any holder may.
    Direct {
        who: u8,
        vault: u8,
        usd: u16,
    },
    Fill {
        vault: u8,
        max: u8,
    },
    Pause {
        vault: u8,
        on: bool,
    },
    Move {
        pct: i8,
    },
    Wait {
        mins: u16,
        confirm: bool,
    },
}

struct W {
    env: Env,
    primary: TestFeedClient<'static>,
    check: TestFeedClient<'static>,
    syms: Vec<Symbol>,
    prices: [i128; VAULTS],
    round: u64,
}

impl W {
    fn now(&self) -> u64 {
        self.env.ledger().timestamp()
    }
    fn posts(&self, round: u64) -> Vec<Post> {
        let mut v = Vec::new(&self.env);
        for (i, s) in self.syms.iter().enumerate() {
            v.push_back(Post {
                asset: s,
                price: self.prices[i],
                source_time: round - 1,
                round: round as u128,
            });
        }
        v
    }
    fn push(&mut self) {
        self.round = self.round.max(self.now() - 1) + 1;
        self.confirm();
    }
    fn confirm(&self) {
        self.primary.post(&self.posts(self.round));
        self.check.post(&self.posts(self.round));
    }
}

fn refusal(e: Error) -> soroban_sdk::Error {
    e.into()
}

/// A refusal is one a contract raised on purpose, and never an overflow.
fn refused<T: core::fmt::Debug>(what: &str, r: &Result<T, Result<soroban_sdk::Error, InvokeError>>) {
    match r {
        Err(Err(InvokeError::Abort)) => panic!("{what} aborted"),
        Err(Ok(e)) if *e == refusal(Error::Overflow) => panic!("{what} overflowed"),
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
    env.ledger().set_timestamp(OPEN_TS);
    let admin = Address::generate(&env);
    let syms = vec![
        &env,
        symbol_short!("AAPL"),
        symbol_short!("MSFT"),
        symbol_short!("NVDA"),
        symbol_short!("AMZN"),
    ];
    let dollar = env.register_stellar_asset_contract_v2(admin.clone());
    let usd_id = dollar.address();
    let sac = token::StellarAssetClient::new(&env, &usd_id);
    let usd = token::TokenClient::new(&env, &usd_id);
    let feed = || env.register(TestFeed, ());
    let (primary_id, check_id) = (feed(), feed());
    let guard = env.register(
        PriceGuard,
        (GuardConfig {
            clock: env.register(MarketClock, ()),
            primary: primary_id.clone(),
            check: check_id.clone(),
            witness: None,
            witness_alone: true,
            max_gap_bps: 100,
            max_spread_bps: 200,
            max_age: 300,
            signed_max_age: 93_600,
            witness_max_age: 3_600,
            max_still: 43_200,
            dollar: DollarRule::Unchecked,
            watchers: soroban_sdk::Vec::new(&env),
        },),
    );
    let mut w = W {
        primary: TestFeedClient::new(&env, &primary_id),
        check: TestFeedClient::new(&env, &check_id),
        env: env.clone(),
        syms: syms.clone(),
        prices: [358 * P, 495 * P, 150 * P, 254 * P],
        round: 0,
    };
    w.push();
    // One vault a stock, each with its own pool, as the single-stock tokens are deployed.
    let lp = Address::generate(&env);
    sac.mint(&lp, &(VAULTS as i128 * 5_000 * D));
    let vaults: std::vec::Vec<IndexVaultClient> = syms
        .iter()
        .map(|s| {
            let id = env.register(
                IndexVault,
                (Config {
                    admin: admin.clone(),
                    usd: usd_id.clone(),
                    guard: guard.clone(),
                    components: vec![&env, s.clone()],
                    launch_nav: 100 * P,
                    fee_bps: 30,
                    fill_delay: 20,
                    max_trade: 1_000 * D,
                    cap_bps: 8_000,
                    rebalance_interval: 30 * 86_400,
                    name: String::from_str(&env, "Orbit7 stock"),
                    symbol: String::from_str(&env, "sSTOCK"),
                },),
            );
            let v = IndexVaultClient::new(&env, &id);
            v.start();
            v.lp_deposit(&lp, &(5_000 * D));
            v
        })
        .collect();
    let list = Vec::from_iter(&env, vaults.iter().map(|v| v.address.clone()));
    let basket_id = env.register(MyBasket, (list,));
    let basket = MyBasketClient::new(&env, &basket_id);
    let users: std::vec::Vec<Address> = (0..USERS).map(|_| Address::generate(&env)).collect();
    for u in &users {
        sac.mint(u, &(5_000 * D));
    }
    let minted = VAULTS as i128 * 5_000 * D + USERS as i128 * 5_000 * D;

    // The mix each account last set, as the run remembers it: its name's length and its parts.
    let mut mixes: [Option<(u32, std::vec::Vec<(usize, u32)>)>; USERS] = [None, None];
    let name = |n: u8| String::from_str(&env, &"basket of one's own, a long name"[..n as usize % 33]);
    let orders = |u: &Address| -> std::vec::Vec<Option<(bool, i128)>> {
        vaults
            .iter()
            .map(|v| v.order(u).map(|o| (o.buy, o.amount)))
            .collect()
    };
    let tokens = |u: &Address| -> std::vec::Vec<i128> { vaults.iter().map(|v| v.balance(u)).collect() };

    for step in steps {
        let who = |i: u8| i as usize % USERS;
        match step {
            Step::Set {
                who: i,
                from,
                n,
                weights,
                twist,
                name: len,
            } => {
                let (i, n) = (who(i), 1 + n as usize % VAULTS);
                let mut parts: std::vec::Vec<(usize, u32)> = (0..n)
                    .map(|k| ((from as usize + k) % VAULTS, 1 + weights[k] as u32))
                    .collect();
                // Shares that add up to the whole: by the weights, what rounding leaves to the first.
                let sum: u32 = parts.iter().map(|p| p.1).sum();
                for p in parts.iter_mut() {
                    p.1 = p.1 * WHOLE / sum;
                }
                let used: u32 = parts.iter().map(|p| p.1).sum();
                parts[0].1 += WHOLE - used;
                // One time in four something is wrong with it.
                match twist % 12 {
                    0 => parts[0].1 -= 1,
                    1 if n > 1 => parts[1].0 = parts[0].0,
                    2 => parts.truncate(1),
                    _ => {}
                }
                let good = n >= 2
                    && twist % 12 > 2
                    && parts.iter().all(|p| p.1 > 0)
                    && len as u32 % 33 >= 1
                    && len as u32 % 33 <= MAX_NAME;
                let list = Vec::from_iter(
                    &env,
                    parts.iter().map(|p| Part {
                        vault: vaults[p.0].address.clone(),
                        bps: p.1,
                    }),
                );
                let r = basket.try_set(&users[i], &name(len), &list);
                refused("set", &r);
                assert_eq!(r.is_ok(), good, "set: {parts:?}, a name of {} bytes", len % 33);
                if good {
                    mixes[i] = Some((len as u32 % 33, parts));
                }
            }
            Step::Rename { who: i, name: len } => {
                let i = who(i);
                let r = basket.try_rename(&users[i], &name(len));
                refused("rename", &r);
                let good = mixes[i].is_some() && len % 33 >= 1;
                assert_eq!(r.is_ok(), good, "rename");
                if good {
                    mixes[i].as_mut().unwrap().0 = len as u32 % 33;
                }
            }
            Step::Clear { who: i } => {
                let i = who(i);
                let r = basket.try_clear(&users[i]);
                refused("clear", &r);
                assert_eq!(r.is_ok(), mixes[i].is_some(), "clear");
                mixes[i] = None;
            }
            Step::Buy { who: i, usd: dollars } => {
                let i = who(i);
                let u = &users[i];
                let amount = dollars as i128 * D / 20;
                let (had, cash) = (orders(u), usd.balance(u));
                let r = basket.try_buy(u, &amount);
                refused("buy", &r);
                match (&r, &mixes[i]) {
                    (Ok(Ok(got)), Some((_, parts))) => {
                        // Each stock's share of the dollars, rounded down; what is left to the first.
                        let mut want: std::vec::Vec<i128> = parts
                            .iter()
                            .map(|p| amount * p.1 as i128 / WHOLE as i128)
                            .collect();
                        want[0] += amount - want.iter().sum::<i128>();
                        assert_eq!(std::vec::Vec::from_iter(got.iter()), want, "what went to each");
                        let now = orders(u);
                        for (p, a) in parts.iter().zip(want.iter()) {
                            assert_eq!(had[p.0], None);
                            assert_eq!(now[p.0], Some((true, *a)), "a vault's order");
                        }
                        assert_eq!(cash - usd.balance(u), amount, "dollars for the buy");
                    }
                    (Ok(_), None) => panic!("a buy with no mix"),
                    _ => {
                        // A buy of nothing is refused as that, before the mix is looked for.
                        if amount <= 0 {
                            assert_eq!(r, Err(Ok(refusal(Error::InvalidAmount))));
                        } else if mixes[i].is_none() {
                            assert_eq!(r, Err(Ok(refusal(Error::NoMix))));
                        }
                        // All or nothing: a refused buy placed no order and took no dollar.
                        assert_eq!(orders(u), had, "a refused buy left orders");
                        assert_eq!(usd.balance(u), cash, "a refused buy took dollars");
                    }
                }
            }
            Step::Sell { who: i, pct, twist } => {
                let i = who(i);
                let u = &users[i];
                let (had, held) = (orders(u), tokens(u));
                let parts = mixes[i].as_ref().map(|m| m.1.clone()).unwrap_or_default();
                let mut amounts: std::vec::Vec<i128> = parts
                    .iter()
                    .enumerate()
                    .map(|(k, p)| held[p.0] * (pct[k] as i128 % 101) / 100)
                    .collect();
                let mut well = true;
                match twist % 16 {
                    0 => {
                        amounts.pop();
                        well = parts.is_empty();
                    }
                    1 => {
                        amounts.push(1);
                        well = false;
                    }
                    2 if !amounts.is_empty() => {
                        amounts[0] = -1;
                        well = false;
                    }
                    _ => {}
                }
                let r = basket.try_sell(u, &Vec::from_iter(&env, amounts.iter().copied()));
                refused("sell", &r);
                match &r {
                    Ok(Ok(sold)) => {
                        assert!(well && mixes[i].is_some(), "a sale that should have been refused");
                        let (now, left) = (orders(u), tokens(u));
                        let mut placed = 0;
                        for (k, p) in parts.iter().enumerate() {
                            let s = sold.get(k as u32).unwrap();
                            if s > 0 {
                                // Exactly the amount named, on that stock's vault, out of the account.
                                placed += 1;
                                assert_eq!(s, amounts[k]);
                                assert_eq!(now[p.0], Some((false, s)), "a vault's order");
                                assert_eq!(held[p.0] - left[p.0], s, "tokens for the sale");
                            } else {
                                assert_eq!(now[p.0], had[p.0], "a stock left out changed");
                                assert_eq!(left[p.0], held[p.0]);
                            }
                        }
                        assert!(placed > 0, "a sale of nothing answered");
                    }
                    _ => {
                        if mixes[i].is_none() {
                            assert_eq!(r, Err(Ok(refusal(Error::NoMix))));
                        } else if !well {
                            assert_eq!(r, Err(Ok(refusal(Error::InvalidAmount))));
                        } else {
                            assert_eq!(r, Err(Ok(refusal(Error::NothingToSell))));
                        }
                        assert_eq!(orders(u), had, "a refused sale left orders");
                        assert_eq!(tokens(u), held, "a refused sale took tokens");
                    }
                }
            }
            Step::Cancel { who: i } => {
                let u = &users[who(i)];
                let had = orders(u);
                let r = basket.try_cancel(u);
                // A vault that keeps its order is left out; the call itself never fails.
                let n = match r {
                    Ok(Ok(n)) => n,
                    other => panic!("cancel: {other:?}"),
                };
                let now = orders(u);
                let gone = had.iter().zip(now.iter()).filter(|(a, b)| a.is_some() && b.is_none()).count();
                assert_eq!(n as usize, gone, "orders taken back");
                for (a, b) in had.iter().zip(now.iter()) {
                    assert!(b.is_none() || a == b, "a cancel changed an order it kept");
                }
            }
            Step::Direct {
                who: i,
                vault,
                usd: dollars,
            } => {
                let _ = vaults[vault as usize % VAULTS].try_place_buy(&users[who(i)], &(dollars as i128 * D / 50));
            }
            Step::Fill { vault, max } => {
                let r = vaults[vault as usize % VAULTS].try_settle(&(max as u32 % 12));
                assert!(r.is_ok(), "a vault's settle failed: {r:?}");
            }
            Step::Pause { vault, on } => vaults[vault as usize % VAULTS].set_paused(&on),
            Step::Move { pct } => {
                let pct = (pct as i128).clamp(-60, 60);
                for p in w.prices.iter_mut() {
                    *p = (*p * (100 + pct) / 100).max(P / 100);
                }
                w.env.ledger().set_timestamp(w.now() + 1);
                w.push();
            }
            Step::Wait { mins, confirm } => {
                w.env
                    .ledger()
                    .set_timestamp(w.now() + 60 * (mins as u64 % 6_000) + 1);
                if confirm {
                    w.confirm();
                }
            }
        }

        // Nothing is ever held by the contract: no dollar, and no token of any stock.
        assert_eq!(usd.balance(&basket_id), 0, "dollars in the contract");
        let mut total = usd.balance(&lp);
        for v in &vaults {
            assert_eq!(v.balance(&basket_id), 0, "tokens in the contract");
            assert_eq!(v.order(&basket_id), None);
            total += usd.balance(&v.address);
        }
        // No dollar created or lost.
        total += users.iter().map(|u| usd.balance(u)).sum::<i128>();
        assert_eq!(total, minted, "dollars");
        // The mix kept is the one last set.
        for (u, m) in users.iter().zip(mixes.iter()) {
            let kept = basket.mix(u).map(|x| {
                (
                    x.name.len(),
                    x.parts
                        .iter()
                        .map(|p| {
                            let at = vaults.iter().position(|v| v.address == p.vault).unwrap();
                            (at, p.bps)
                        })
                        .collect::<std::vec::Vec<_>>(),
                )
            });
            assert_eq!(&kept, m, "the mix kept");
        }
    }
});
