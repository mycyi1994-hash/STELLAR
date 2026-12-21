//! The vault under any sequence of orders, cancels, transfers, settles, price moves, source
//! splits, waits across closures and LP moves. After every step: no dollar is created or lost,
//! escrowed dollars and sMAG7 equal the open orders exactly, the supply adds up, and no call dies
//! on anything but a contract error other than Overflow (no overflow, no unwrap of nothing).
//! `settle` never fails because of an account that cannot be paid: one user can lose the right to
//! hold the dollar at any time, and one is a classic account without a trustline. An open order
//! can be cancelled unless the guard passes (`OrderReady`) or its owner cannot take the dollars.
#![no_main]
use arbitrary::Arbitrary;
use libfuzzer_sys::fuzz_target;
use orbit7_clock::MarketClock;
use orbit7_guard::{DollarRule, GuardConfig, PriceGuard, RelayPins};
use orbit7_index::{Config, Error, IndexVault, IndexVaultClient, PRICE_SCALE};
use orbit7_oracle::{Post, PriceRelay, PriceRelayClient};
use soroban_sdk::{
    symbol_short, testutils::Address as _, testutils::IssuerFlags, testutils::Ledger, token, vec,
    Address, Env, InvokeError, String, Symbol, Vec,
};

const OPEN_TS: u64 = 1_797_346_800; // Tuesday 15 Dec 2026, 10:00 New York
const D: i128 = 10_000_000;
const P: i128 = PRICE_SCALE;
const USERS: usize = 4;

#[derive(Arbitrary, Debug)]
enum Step {
    Buy {
        who: u8,
        usd: u16,
    },
    Sell {
        who: u8,
        pct: u8,
    },
    Cancel {
        who: u8,
    },
    Send {
        from: u8,
        to: u8,
        pct: u8,
    },
    Settle {
        max: u8,
    },
    /// Every price on both sources moves by this many percent (clamped to 15%, under the relay's 20% limit).
    Move {
        pct: i8,
    },
    /// One stock's check price moves away from its main price.
    Split {
        asset: u8,
        bps: u16,
    },
    /// The check source catches up with the main one.
    Agree,
    /// Time passes (up to about four days: across a weekend or a holiday), then both relays confirm.
    Wait {
        mins: u16,
        confirm: bool,
    },
    LpIn {
        usd: u16,
    },
    LpOut {
        pct: u8,
    },
    /// The dollar's issuer freezes or unfreezes a user.
    Freeze {
        who: u8,
        frozen: bool,
    },
    /// The admin announces a split, or withdraws the announcement.
    Announce {
        asset: u8,
        num: u8,
        den: u8,
        cancel: bool,
    },
}

struct W {
    env: Env,
    usd: token::TokenClient<'static>,
    relay: PriceRelayClient<'static>,
    check: PriceRelayClient<'static>,
    vault: IndexVaultClient<'static>,
    syms: Vec<Symbol>,
    prices: [i128; 7],
    checks: [i128; 7],
    round: u64,
    check_round: u64,
}

impl W {
    fn now(&self) -> u64 {
        self.env.ledger().timestamp()
    }
    fn posts(&self, p: &[i128; 7], round: u64) -> Vec<Post> {
        let mut v = Vec::new(&self.env);
        for (i, s) in self.syms.iter().enumerate() {
            v.push_back(Post {
                asset: s,
                price: p[i],
                source_time: round - 1,
                round: round as u128,
            });
        }
        v
    }
    fn push(&mut self) {
        self.round = self.round.max(self.now() - 1) + 1;
        self.relay.post(&self.posts(&self.prices, self.round));
    }
    fn push_check(&mut self) {
        self.check_round = self.check_round.max(self.now() - 1) + 1;
        self.check.post(&self.posts(&self.checks, self.check_round));
    }
    fn confirm(&self) {
        self.relay.post(&self.posts(&self.prices, self.round));
        self.check.post(&self.posts(&self.checks, self.check_round));
    }
}

/// A call may fail only with an error a contract raised on purpose.
// The vault's own error or the host's view of it, Error(Contract, #90).
fn is_overflow(debug: &str) -> bool {
    debug == "Overflow" || debug.contains("Contract, #90)")
}

fn ok_or_refused<T, E: core::fmt::Debug, C>(r: Result<T, Result<E, InvokeError>>, _c: C) {
    match r {
        Err(Err(InvokeError::Abort)) => {
            panic!("a call aborted instead of failing with a contract error")
        }
        // Error::Overflow is a clean revert, but no reachable input should hit it.
        Err(Ok(e)) if is_overflow(&std::format!("{e:?}")) => panic!("a call overflowed: {e:?}"),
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
        symbol_short!("META"),
        symbol_short!("TSLA"),
        symbol_short!("GOOGL"),
    ];
    let usd = env.register_stellar_asset_contract_v2(admin.clone());
    usd.issuer().set_flag(IssuerFlags::RevocableFlag);
    let usd_id = usd.address();
    let sac = token::StellarAssetClient::new(&env, &usd_id);
    let relay = |name: &str| {
        env.register(
            PriceRelay,
            (
                admin.clone(),
                admin.clone(),
                String::from_str(&env, name),
                syms.clone(),
                2_000u32,
            ),
        )
    };
    let (relay_id, backup_id, check_id) = (relay("index"), relay("backup"), relay("check"));
    let guard = env.register(
        PriceGuard,
        (GuardConfig {
            clock: env.register(MarketClock, ()),
            primary: relay_id.clone(),
            backup: backup_id,
            check: check_id.clone(),
            max_gap_bps: 100,
            max_age: 300,
            primary_max_age: 93_600,
            backup_max_age: 3_600,
            check_max_age: 2 * 86_400,
            pins: RelayPins::Unpinned,
            dollar: DollarRule::Unchecked,
        },),
    );
    let vault_id = env.register(
        IndexVault,
        (Config {
            admin: admin.clone(),
            usd: usd_id.clone(),
            guard,
            components: syms.clone(),
            launch_nav: 100 * P,
            fee_bps: 30,
            fill_delay: 20,
            max_trade: 1_000 * D,
            cap_bps: 8_000,
            rebalance_interval: 30 * 86_400,
        },),
    );
    let prices = [
        358 * P,
        495 * P,
        150 * P,
        254 * P,
        629 * P,
        399 * P,
        276 * P,
    ];
    let mut w = W {
        usd: token::TokenClient::new(&env, &usd_id),
        relay: PriceRelayClient::new(&env, &relay_id),
        check: PriceRelayClient::new(&env, &check_id),
        vault: IndexVaultClient::new(&env, &vault_id),
        env: env.clone(),
        syms,
        prices,
        checks: prices,
        round: 0,
        check_round: 0,
    };
    w.push();
    w.push_check();
    w.vault.start();
    let lp = Address::generate(&env);
    sac.mint(&lp, &(20_000 * D));
    w.vault.lp_deposit(&lp, &(10_000 * D));
    let users: std::vec::Vec<Address> = (0..USERS).map(|_| Address::generate(&env)).collect();
    for u in &users {
        sac.mint(u, &(3_000 * D));
    }
    // A classic account that never opened a trustline to the dollar: it can hold sMAG7 that users
    // send it and sell them, and nothing can be paid to it.
    let mut users = users;
    users.push(Address::from_str(
        &env,
        "GADQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQOZPI",
    ));
    let minted = 20_000 * D + USERS as i128 * 3_000 * D;

    for step in steps {
        let user = |i: u8| &users[i as usize % users.len()];
        match step {
            Step::Buy { who, usd } => ok_or_refused(
                w.vault.try_place_buy(user(who), &(usd as i128 * D / 50)),
                (),
            ),
            Step::Sell { who, pct } => {
                let b = w.vault.balance(user(who));
                ok_or_refused(
                    w.vault
                        .try_place_sell(user(who), &(b * (pct as i128 % 101) / 100)),
                    (),
                );
            }
            Step::Cancel { who } => {
                let open = w.vault.order(user(who));
                let payable = who as usize % users.len() < USERS && sac.authorized(user(who));
                let r = w.vault.try_cancel(user(who));
                // An open order goes back to its owner, unless it is about to fill or the owner
                // cannot take the dollars.
                if open.is_some_and(|o| payable || !o.buy) {
                    let ready: soroban_sdk::Error = Error::OrderReady.into();
                    let ok = match &r {
                        Ok(_) => true,
                        Err(Ok(e)) => *e == ready,
                        Err(Err(_)) => false,
                    };
                    assert!(ok, "cancel of an open order failed: {r:?}");
                }
                ok_or_refused(r, ())
            }
            Step::Send { from, to, pct } => {
                let b = w.vault.balance(user(from));
                ok_or_refused(
                    w.vault
                        .try_transfer(user(from), user(to), &(b * (pct as i128 % 101) / 100)),
                    (),
                );
            }
            Step::Settle { max } => {
                // An empty queue, a refusing guard: 0 filled. Never an error.
                let r = w.vault.try_settle(&(max as u32 % 12));
                assert!(r.is_ok(), "settle failed: {r:?}");
            }
            Step::Freeze { who, frozen } => {
                sac.set_authorized(&users[who as usize % USERS], &!frozen)
            }
            Step::Announce {
                asset,
                num,
                den,
                cancel,
            } => {
                if cancel {
                    ok_or_refused(w.vault.try_cancel_split(), ());
                } else {
                    let s = w.syms.get(asset as u32 % 7).unwrap();
                    let at = w.now() + 86_400;
                    ok_or_refused(
                        w.vault
                            .try_schedule_split(&s, &(num as u32), &(den as u32), &at),
                        (),
                    );
                }
            }
            Step::Move { pct } => {
                // Both sources move by the same percent and keep any split between them: setting
                // the check to the new main price could move it past the relay's 20% post limit.
                let pct = (pct as i128).clamp(-15, 15);
                for p in w.prices.iter_mut().chain(w.checks.iter_mut()) {
                    *p = (*p * (100 + pct) / 100).max(P / 100);
                }
                w.env.ledger().set_timestamp(w.now() + 1);
                w.push();
                w.push_check();
            }
            Step::Split { asset, bps } => {
                let i = asset as usize % 7;
                w.checks[i] = w.prices[i] * (10_000 + (bps as i128 % 1_500)) / 10_000;
                w.env.ledger().set_timestamp(w.now() + 1);
                w.push_check();
            }
            Step::Agree => {
                w.checks = w.prices;
                w.env.ledger().set_timestamp(w.now() + 1);
                w.push_check();
            }
            Step::Wait { mins, confirm } => {
                w.env
                    .ledger()
                    .set_timestamp(w.now() + 60 * (mins as u64 % 6_000) + 1);
                if confirm {
                    w.confirm();
                }
            }
            Step::LpIn { usd } => {
                ok_or_refused(w.vault.try_lp_deposit(&lp, &(usd as i128 * D / 10)), ())
            }
            Step::LpOut { pct } => {
                let b = w.vault.lp_balance(&lp);
                ok_or_refused(
                    w.vault
                        .try_lp_withdraw(&lp, &(b * (pct as i128 % 101) / 100)),
                    (),
                );
            }
        }

        // No dollar created or lost.
        let mut total = w.usd.balance(&vault_id) + w.usd.balance(&lp);
        let (mut pending, mut held, mut open) = (0, 0, 0u32);
        let mut supply = w.vault.balance(&vault_id);
        for u in &users {
            if *u != users[USERS] {
                total += w.usd.balance(u);
            }
            supply += w.vault.balance(u);
            if let Some(o) = w.vault.order(u) {
                open += 1;
                if o.buy {
                    pending += o.amount;
                } else {
                    held += o.amount;
                }
            }
        }
        assert_eq!(total, minted, "dollars");
        let pool = w.vault.pool();
        assert_eq!(pool.pending_usd, pending, "escrowed dollars");
        assert_eq!(w.vault.balance(&vault_id), held, "escrowed sMAG7");
        assert_eq!(pool.supply, supply, "supply");
        assert_eq!(pool.open_orders, open, "open orders");
        assert!(w.usd.balance(&vault_id) >= pending, "vault short of escrow");
        assert!(pool.supply >= 0 && pool.lp_supply >= 0);
    }
});
