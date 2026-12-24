//! AutoBuy on a real vault, under any sequence of standing orders started and stopped, runs naming
//! any accounts, fills and refunds by the vault, hand-outs, orders taken back, price moves, waits
//! across closures, accounts frozen by the dollar's issuer, and dollars and tokens sent to the
//! contract by anyone. After every step: no dollar is created or lost; AutoBuy holds exactly the
//! dollars it keeps for `claim`, those strangers sent it, and an order's dollars the vault gave
//! back and it has not returned yet; every standing order's record equals what was taken from its
//! account and handed to it; the list of standing orders has no gaps. Dollars the vault gave back
//! always go back to who paid them, whatever was sent to the contract in between, and an order
//! that is off the vault can always be closed. No call dies on anything but a refusal it names.
#![no_main]
use arbitrary::Arbitrary;
use libfuzzer_sys::fuzz_target;
use orbit7_auto::{AutoBuy, AutoBuyClient, Error, MAX_BATCH, MAX_PAGE, STUCK_AFTER};
use orbit7_clock::MarketClock;
use orbit7_guard::{DollarRule, GuardConfig, PriceGuard};
use orbit7_index::{Config, IndexVault, IndexVaultClient, PRICE_SCALE};
use orbit7_test_feed::{Post, TestFeed, TestFeedClient};
use soroban_sdk::{
    symbol_short, testutils::Address as _, testutils::IssuerFlags, testutils::Ledger, token, vec,
    Address, Env, InvokeError, Symbol, Vec,
};

const OPEN_TS: u64 = 1_797_346_800; // Tuesday 15 Dec 2026, 10:00 New York
const D: i128 = 10_000_000;
const P: i128 = PRICE_SCALE;
const USERS: usize = 4;
const UNTIL: u32 = 3_000_000;

#[derive(Arbitrary, Debug)]
enum Step {
    Start {
        who: u8,
        usd: u16,
        hours: u8,
        runs: u8,
        cap: u8,
    },
    Stop {
        who: u8,
    },
    /// Anyone names accounts: those whose bit is set, the first of them twice if `twice`.
    Run {
        mask: u8,
        twice: bool,
    },
    Settle,
    Cancel,
    Claim {
        who: u8,
    },
    /// The vault fills or refunds its ready orders.
    Fill {
        max: u8,
    },
    /// A user buys on the vault directly: it uses up the pool, and gives them tokens to send.
    Buy {
        who: u8,
        usd: u16,
    },
    SendToken {
        who: u8,
        pct: u8,
    },
    SendUsd {
        who: u8,
        cents: u16,
    },
    /// Every price on both sources moves by this many percent (clamped to 60%).
    Move {
        pct: i8,
    },
    /// Time passes (up to about four days: across a weekend or a holiday), then both feeds confirm.
    Wait {
        mins: u16,
        confirm: bool,
    },
    /// The dollar's issuer freezes or unfreezes a user.
    Freeze {
        who: u8,
        frozen: bool,
    },
    LpOut {
        pct: u8,
    },
    /// The vault's admin pauses it, or lets it go on: a paused vault gives a buy's dollars back.
    Pause {
        on: bool,
    },
}

struct W {
    env: Env,
    primary: TestFeedClient<'static>,
    check: TestFeedClient<'static>,
    syms: Vec<Symbol>,
    prices: [i128; 7],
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

/// A call answered, or refused with one of AutoBuy's own errors from `allowed`. Anything else (an
/// abort, an overflow, an error from underneath) is a finding.
fn only<T: core::fmt::Debug>(
    what: &str,
    r: &Result<T, Result<soroban_sdk::Error, InvokeError>>,
    allowed: &[Error],
) {
    match r {
        Ok(_) => {}
        Err(Ok(e)) if allowed.iter().any(|a| refusal(*a) == *e) => {}
        other => panic!("{what}: {other:?}"),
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
    let dollar = env.register_stellar_asset_contract_v2(admin.clone());
    dollar.issuer().set_flag(IssuerFlags::RevocableFlag);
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
            name: soroban_sdk::String::from_str(&env, "Orbit7 MAG7 Index"),
            symbol: soroban_sdk::String::from_str(&env, "sMAG7"),
        },),
    );
    let vault = IndexVaultClient::new(&env, &vault_id);
    let mut w = W {
        primary: TestFeedClient::new(&env, &primary_id),
        check: TestFeedClient::new(&env, &check_id),
        env: env.clone(),
        syms,
        prices: [
            358 * P,
            495 * P,
            150 * P,
            254 * P,
            629 * P,
            399 * P,
            276 * P,
        ],
        round: 0,
    };
    w.push();
    vault.start();
    let lp = Address::generate(&env);
    // A small pool: a few orders bring holders' claims near its limits.
    sac.mint(&lp, &(3_000 * D));
    vault.lp_deposit(&lp, &(3_000 * D));
    let auto_id = env.register(AutoBuy, (usd_id.clone(), vault_id.clone(), 7_000u32));
    let auto = AutoBuyClient::new(&env, &auto_id);
    let users: std::vec::Vec<Address> = (0..USERS).map(|_| Address::generate(&env)).collect();
    for u in &users {
        sac.mint(u, &(3_000 * D));
    }
    let minted = 3_000 * D + USERS as i128 * 3_000 * D;

    // What the run expects of the contract's books.
    let mut spent = [0i128; USERS];
    let mut bought = [0i128; USERS];
    // Dollars strangers sent the contract, and whether the vault gave the open order's dollars back.
    let mut stray: i128 = 0;
    let mut came_back = false;
    let index = |a: &Address| users.iter().position(|u| u == a).expect("a known account");
    let owed_sum = || users.iter().map(|u| auto.owed(u)).sum::<i128>();

    // Close the buys made together, by `settle` or by `cancel`, and check every account's part.
    let close = |cancel: bool, spent: &mut [i128; USERS], bought: &mut [i128; USERS], stray: &mut i128, came_back: &mut bool| {
        let batch = auto.batch();
        let open = vault.order(&auto_id);
        let before: std::vec::Vec<(i128, i128)> = users
            .iter()
            .map(|u| (usd.balance(u) + auto.owed(u), vault.balance(u)))
            .collect();
        let r = if cancel {
            auto.try_cancel()
        } else {
            auto.try_settle()
        };
        let Some(batch) = batch else {
            assert_eq!(r, Err(Ok(refusal(Error::NoBatch))), "nothing to close");
            return;
        };
        let got = match r {
            Ok(Ok(got)) => got,
            other => {
                if cancel {
                    // Too early, or the vault does not let go of the order (or has none): nothing changed.
                    assert!(!matches!(other, Err(Err(InvokeError::Abort))), "cancel aborted");
                } else {
                    // The only reason not to hand out: the order is still on the vault.
                    assert_eq!(other, Err(Ok(refusal(Error::NotFilled))), "settle");
                    assert!(open.is_some(), "an order off the vault could not be closed");
                }
                assert_eq!(auto.batch(), Some(batch), "a refused close changed the buys");
                return;
            }
        };
        assert!(cancel || open.is_none(), "handed out with the order still open");
        assert_eq!(auto.batch(), None);
        assert_eq!(vault.balance(&auto_id), batch.held, "tokens left behind");
        let mut handed = 0;
        let mut returned = 0u32;
        for p in batch.parts.iter() {
            let i = index(&p.owner);
            let back = usd.balance(&p.owner) + auto.owed(&p.owner) - before[i].0;
            let tokens = vault.balance(&p.owner) - before[i].1;
            assert!(back == 0 || back == p.usd, "a part got {back} of {} back", p.usd);
            assert!(tokens >= 0);
            if back == p.usd {
                returned += 1;
                spent[i] -= p.usd;
            }
            handed += tokens;
            bought[i] += tokens;
        }
        assert_eq!(handed, got, "tokens handed out");
        assert!(returned == 0 || returned == batch.parts.len(), "some parts returned, some not");
        let returned = returned > 0;
        if cancel || *came_back {
            assert!(returned, "the vault gave the dollars back and they were not returned");
        } else if returned {
            // The order filled, and a stranger's dollars covered it: they went to the accounts.
            *stray -= batch.total;
        }
        assert!(returned || got > 0, "closed with nothing to show");
        *came_back = false;
    };

    for step in steps {
        let user = |i: u8| &users[i as usize % USERS];
        match step {
            Step::Start {
                who,
                usd: dollars,
                hours,
                runs,
                cap,
            } => {
                let amount = (1 + dollars as i128 % 700) * D;
                let every = 3_600 * (1 + hours as u64 % 48);
                let runs = 1 + runs as u32 % 6;
                let max_nav = if cap == 0 { 0 } else { (60 + cap as i128 % 80) * P };
                let r = auto.try_start(user(who), &amount, &every, &runs, &max_nav, &UNTIL);
                only("start", &r, &[]);
                assert_eq!(usd.allowance(user(who), &auto_id), amount * runs as i128);
                assert_eq!(auto.plan(user(who)).unwrap().left, runs);
            }
            Step::Stop { who } => {
                let r = auto.try_stop(user(who));
                only("stop", &r, &[Error::NoPlan]);
                if r.is_ok() {
                    assert_eq!(usd.allowance(user(who), &auto_id), 0);
                    assert_eq!(auto.plan(user(who)).unwrap().left, 0);
                }
            }
            Step::Run { mask, twice } => {
                let mut named = Vec::new(&env);
                for (i, u) in users.iter().enumerate() {
                    if mask & (1 << i) != 0 {
                        named.push_back(u.clone());
                        if twice && named.len() == 1 {
                            named.push_back(u.clone());
                        }
                    }
                }
                let had = auto.batch();
                let before: std::vec::Vec<i128> = users.iter().map(|u| usd.balance(u)).collect();
                let r = auto.try_run(&named);
                only("run", &r, &[Error::BatchOpen]);
                let made = r.unwrap_or(Ok(0)).unwrap();
                if had.is_some() || made == 0 {
                    assert_eq!(auto.batch(), had, "a run that made no buy changed the buys");
                    for (u, b) in users.iter().zip(before.iter()) {
                        assert_eq!(usd.balance(u), *b, "dollars taken without a buy");
                    }
                } else {
                    let batch = auto.batch().expect("buys were made");
                    assert_eq!(batch.parts.len(), made);
                    assert!(made <= MAX_BATCH);
                    let mut total = 0;
                    for p in batch.parts.iter() {
                        let i = index(&p.owner);
                        assert_eq!(before[i] - usd.balance(&p.owner), p.usd, "taken for a buy");
                        spent[i] += p.usd;
                        total += p.usd;
                    }
                    assert_eq!(batch.total, total);
                    assert_eq!(vault.order(&auto_id).map(|o| o.amount), Some(total));
                    came_back = false;
                }
            }
            Step::Settle => close(false, &mut spent, &mut bought, &mut stray, &mut came_back),
            Step::Cancel => close(true, &mut spent, &mut bought, &mut stray, &mut came_back),
            Step::Claim { who } => {
                let (kept, payable) = (auto.owed(user(who)), sac.authorized(user(who)));
                let r = auto.try_claim(user(who));
                if kept == 0 {
                    assert_eq!(r, Err(Ok(refusal(Error::NothingOwed))));
                } else if payable {
                    assert_eq!(r, Ok(Ok(kept)), "kept dollars not paid to an account that can take them");
                    assert_eq!(auto.owed(user(who)), 0);
                } else {
                    assert!(r.is_err());
                    assert_eq!(auto.owed(user(who)), kept);
                }
            }
            Step::Fill { max } => {
                let open = vault.order(&auto_id);
                let before = usd.balance(&auto_id);
                let r = vault.try_settle(&(max as u32 % 12));
                assert!(r.is_ok(), "the vault's settle failed: {r:?}");
                if let Some(o) = open {
                    if vault.order(&auto_id).is_none() {
                        came_back = usd.balance(&auto_id) - before == o.amount;
                    }
                }
            }
            Step::Buy { who, usd: dollars } => {
                let _ = vault.try_place_buy(user(who), &(dollars as i128 * D / 50));
            }
            Step::SendToken { who, pct } => {
                let b = vault.balance(user(who));
                let _ = vault.try_transfer(user(who), &auto_id, &(b * (pct as i128 % 101) / 100));
            }
            Step::SendUsd { who, cents } => {
                let amount = cents as i128 * D / 100;
                if usd.try_transfer(user(who), &auto_id, &amount).is_ok() {
                    stray += amount;
                }
            }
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
            Step::Freeze { who, frozen } => sac.set_authorized(user(who), &!frozen),
            Step::LpOut { pct } => {
                let b = vault.lp_balance(&lp);
                let _ = vault.try_lp_withdraw(&lp, &(b * (pct as i128 % 101) / 100));
            }
            Step::Pause { on } => vault.set_paused(&on),
        }

        // No dollar created or lost.
        let held = usd.balance(&auto_id);
        let total = usd.balance(&vault_id)
            + usd.balance(&lp)
            + held
            + users.iter().map(|u| usd.balance(u)).sum::<i128>();
        assert_eq!(total, minted, "dollars");
        // AutoBuy holds what it keeps for `claim`, what strangers sent, and an order's dollars the
        // vault gave back that it has not returned yet. Nothing else, so nothing is stuck in it.
        let batch = auto.batch();
        let back = if came_back { batch.as_ref().map_or(0, |b| b.total) } else { 0 };
        assert_eq!(held, owed_sum() + stray + back, "dollars in the contract");
        if batch.is_none() {
            assert_eq!(vault.order(&auto_id), None, "an order with no buys behind it");
        }
        // Every standing order's record is what was taken and handed out; the list has no gaps.
        let mut on = 0u32;
        for (i, u) in users.iter().enumerate() {
            match auto.plan(u) {
                Some(plan) => {
                    assert_eq!(plan.spent, spent[i], "spent");
                    assert_eq!(plan.bought, bought[i], "bought");
                    if plan.left > 0 {
                        on += 1;
                        assert_eq!(auto.owners(&plan.slot, &1), vec![&env, u.clone()], "its place");
                    }
                }
                None => assert_eq!((spent[i], bought[i]), (0, 0)),
            }
        }
        assert_eq!(auto.count(), on, "standing orders on");
        assert_eq!(auto.owners(&0, &MAX_PAGE).len(), on);
    }

    // The end: everyone can be paid again, the vault closes what is open, and whatever buys are
    // still out are closed one way or the other. Nothing is left but what strangers sent.
    for u in &users {
        sac.set_authorized(u, &true);
    }
    if auto.batch().is_some() {
        if vault.order(&auto_id).is_some() {
            w.env.ledger().set_timestamp(w.now() + STUCK_AFTER + 86_400 * 5);
            let before = usd.balance(&auto_id);
            let amount = vault.order(&auto_id).unwrap().amount;
            w.push();
            w.env.ledger().set_timestamp(w.now() + 30);
            w.push();
            let _ = vault.try_settle(&10);
            if vault.order(&auto_id).is_none() {
                came_back = usd.balance(&auto_id) - before == amount;
            }
        }
        let cancel = vault.order(&auto_id).is_some();
        if cancel {
            // The vault lets go of an order it had fifteen minutes to fill and did not.
            w.env.ledger().set_timestamp(w.now() + 1_000);
        }
        close(cancel, &mut spent, &mut bought, &mut stray, &mut came_back);
        assert_eq!(auto.batch(), None, "the last buys could not be closed");
    }
    for u in &users {
        if auto.owed(u) > 0 {
            auto.claim(u);
        }
    }
    assert_eq!(usd.balance(&auto_id), stray, "dollars left in the contract");
});
