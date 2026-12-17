//! A testnet-only quote venue for a dedicated mock-stock wallet. An authenticated
//! rebalancer exchanges synthetic test dollars against pre-funded SEP-41 inventory.
//! This contract never calls a state-changing vault method or holds LP claims.
#![no_std]

use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype,
    panic_with_error, token, Address, Bytes, Env, Symbol, Vec,
};

const ONE: i128 = 10_000_000;
const BPS: i128 = 10_000;
const PRICE: i128 = 100_000_000;
const UNITS: i128 = 1_000_000_000_000;
const DAY: u64 = 86400;
const MAX_AGE: u64 = 180;
const SPREAD: i128 = 10;
const MAX_DRIFT: i128 = 50;
const INTERVAL: u64 = 15;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    Network = 401,
    Config = 402,
    Halted = 403,
    Guard = 404,
    Exposure = 405,
    Arithmetic = 406,
    Limit = 407,
    Requote = 408,
    NoChange = 409,
    Replay = 410,
    Cooldown = 411,
    Expired = 412,
    Liquidity = 413,
    Overflow = 90,
}

// Wire shapes of contracts/weighted. Only reads are available through this client.
#[contracttype]
#[derive(Clone)]
pub struct Pool {
    pub assets: i128,
    pub liability: i128,
    pub lp_equity: i128,
    pub supply: i128,
    pub lp_supply: i128,
    pub exposure_bps: i128,
    pub pending_usd: i128,
    pub open_orders: u32,
    pub paused: bool,
    pub last_rebalance: u64,
}
#[contracttype]
#[derive(Clone)]
pub struct NavInfo {
    pub nav: i128,
    pub oldest_source_time: u64,
    pub oldest_check: u64,
    pub max_gap_bps: u32,
    pub stretch_open: u64,
    pub live: bool,
    pub blocked_by: u32,
    pub state: u32,
    pub next_open: u64,
    pub closes_at: u64,
    pub tradable: bool,
}
#[contracttype]
#[derive(Clone)]
pub struct Component {
    pub symbol: Symbol,
    pub units: i128,
    pub price: i128,
    pub check_price: i128,
    pub gap_bps: u32,
    pub value: i128,
    pub weight_bps: u32,
    pub source_time: u64,
}
#[contractclient(name = "VaultClient")]
pub trait Vault {
    fn pool(env: Env) -> Pool;
    fn nav_info(env: Env) -> NavInfo;
    fn components(env: Env) -> Vec<Component>;
    fn lp_balance(env: Env, who: Address) -> i128;
}
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Market {
    pub symbol: Symbol,
    pub asset: Address,
}
#[contracttype]
#[derive(Clone)]
pub struct Config {
    pub owner: Address,
    pub lp: Address,
    pub vault: Address,
    pub quote: Address,
    pub markets: Vec<Market>,
    pub coverage_bps: u32,
    pub max_order: i128,
    pub max_day: i128,
}
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct State {
    pub halted: bool,
    pub nonce: u64,
    pub last: u64,
    pub turnover: i128,
}
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Leg {
    pub symbol: Symbol,
    pub asset: Address,
    pub price: i128,
    pub units: i128,
    pub before: i128,
    pub target: i128,
    /// Positive cash flow into the venue for a purchase, negative for a sale.
    pub pay: i128,
}
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Plan {
    pub nonce: u64,
    pub at: u64,
    pub lp_balance: i128,
    pub lp_supply: i128,
    pub supply: i128,
    pub turnover: i128,
    pub cash: i128,
    pub legs: Vec<Leg>,
}

#[contracttype]
enum Key {
    Config,
    State,
}

#[contractevent(topics=["hedged"],data_format="vec")]
pub struct Hedged {
    #[topic]
    pub owner: Address,
    #[topic]
    pub nonce: u64,
    pub gross: i128,
    pub cash: i128,
}

/// The owner switched the venue on or off. `nonce` is the new nonce, which voids older quotes.
#[contractevent(topics=["halt"],data_format="vec")]
pub struct HaltSet {
    #[topic]
    pub owner: Address,
    pub halted: bool,
    pub nonce: u64,
}

#[contract]
pub struct Hedge;

// Checked arithmetic. `mul` keeps its original `Arithmetic` code; the rest fail with `Overflow`.
fn mul(e: &Env, a: i128, b: i128) -> i128 {
    a.checked_mul(b)
        .unwrap_or_else(|| panic_with_error!(e, Error::Arithmetic))
}
fn add(e: &Env, a: i128, b: i128) -> i128 {
    a.checked_add(b)
        .unwrap_or_else(|| panic_with_error!(e, Error::Overflow))
}
fn sub(e: &Env, a: i128, b: i128) -> i128 {
    a.checked_sub(b)
        .unwrap_or_else(|| panic_with_error!(e, Error::Overflow))
}
fn neg(e: &Env, a: i128) -> i128 {
    a.checked_neg()
        .unwrap_or_else(|| panic_with_error!(e, Error::Overflow))
}
fn add_u64(e: &Env, a: u64, b: u64) -> u64 {
    a.checked_add(b)
        .unwrap_or_else(|| panic_with_error!(e, Error::Overflow))
}
/// UTC day number of a ledger time.
fn day(t: u64) -> u64 {
    t / DAY
}
fn save(e: &Env, s: &State) {
    e.storage().instance().set(&Key::State, s);
    e.storage().instance().extend_ttl(100_000, 500_000);
}

fn exposure(e: &Env, cfg: &Config, state: &State) -> Plan {
    if state.halted {
        panic_with_error!(e, Error::Halted);
    }
    let v = VaultClient::new(e, &cfg.vault);
    let now = e.ledger().timestamp();
    let n = v.nav_info();
    if !n.live
        || !n.tradable
        || n.state != 0
        || n.blocked_by != 0
        || n.max_gap_bps > 300
        || n.oldest_check > now
        || now - n.oldest_check > MAX_AGE
        || n.closes_at <= now
    {
        panic_with_error!(e, Error::Guard);
    }
    let p = v.pool();
    let lp = v.lp_balance(&cfg.lp);
    let components = v.components();
    if p.paused
        || p.supply < 0
        || p.lp_supply < 0
        || lp < 0
        || lp > p.lp_supply
        || (p.lp_supply == 0 && p.supply != 0)
        || components.len() != cfg.markets.len()
    {
        panic_with_error!(e, Error::Exposure);
    }
    // Floor the fractional index position before deriving the stock quantities.
    let shares = if lp == 0 {
        0
    } else {
        mul(e, p.supply, lp) / p.lp_supply
    };
    let covered = mul(e, shares, cfg.coverage_bps as i128) / BPS;
    let mut plan = Plan {
        nonce: state.nonce,
        at: now,
        lp_balance: lp,
        lp_supply: p.lp_supply,
        supply: p.supply,
        turnover: 0,
        cash: 0,
        legs: Vec::new(e),
    };
    for (i, market) in cfg.markets.iter().enumerate() {
        let c = components
            .get(i as u32)
            .unwrap_or_else(|| panic_with_error!(e, Error::Exposure));
        if c.symbol != market.symbol || c.units <= 0 || c.price <= 0 || c.price > 1_000_000 * PRICE
        {
            panic_with_error!(e, Error::Exposure);
        }
        let asset = token::Client::new(e, &market.asset);
        let before = asset.balance(&cfg.owner);
        let target = mul(e, covered, c.units) / UNITS;
        if before < 0 {
            panic_with_error!(e, Error::Exposure);
        }
        let delta = sub(e, target, before);
        let raw = mul(e, delta.abs(), c.price);
        // Charge the venue's spread on both sides. Round toward the venue.
        let pay = if delta > 0 {
            let nominal = add(e, sub(e, raw, 1) / PRICE, 1);
            add(e, sub(e, mul(e, nominal, BPS + SPREAD), 1) / BPS, 1)
        } else {
            neg(e, mul(e, raw / PRICE, BPS - SPREAD) / BPS)
        };
        if delta != 0 && pay == 0 {
            panic_with_error!(e, Error::Liquidity);
        }
        if pay.abs() > sub(e, cfg.max_order, plan.turnover) {
            panic_with_error!(e, Error::Limit);
        }
        plan.turnover = add(e, plan.turnover, pay.abs());
        plan.cash = add(e, plan.cash, pay);
        plan.legs.push_back(Leg {
            symbol: c.symbol,
            asset: market.asset,
            price: c.price,
            units: c.units,
            before,
            target,
            pay,
        });
    }
    let prior = if day(now) == day(state.last) {
        state.turnover
    } else {
        0
    };
    if add(e, prior, plan.turnover) > cfg.max_day {
        panic_with_error!(e, Error::Limit);
    }
    plan
}

#[contractimpl]
impl Hedge {
    pub fn __constructor(env: Env, cfg: Config) {
        let testnet = Bytes::from_slice(&env, b"Test SDF Network ; September 2015");
        if env.ledger().network_id() != env.crypto().sha256(&testnet).to_bytes() {
            panic_with_error!(&env, Error::Network);
        }
        if !(2..=7).contains(&cfg.markets.len())
            || !(1..=10000).contains(&cfg.coverage_bps)
            || !(ONE..=1000 * ONE).contains(&cfg.max_order)
            || !(cfg.max_order..=5000 * ONE).contains(&cfg.max_day)
            || token::Client::new(&env, &cfg.quote).decimals() != 7
        {
            panic_with_error!(&env, Error::Config);
        }
        let mut assets = Vec::new(&env);
        assets.push_back(cfg.quote.clone());
        let mut symbols = Vec::new(&env);
        for market in cfg.markets.iter() {
            if assets.contains(&market.asset)
                || symbols.contains(&market.symbol)
                || token::Client::new(&env, &market.asset).decimals() != 7
            {
                panic_with_error!(&env, Error::Config);
            }
            assets.push_back(market.asset);
            symbols.push_back(market.symbol);
        }
        env.storage().instance().set(&Key::Config, &cfg);
        save(
            &env,
            &State {
                halted: true,
                nonce: 0,
                last: 0,
                turnover: 0,
            },
        );
    }
    pub fn config(env: Env) -> Config {
        env.storage()
            .instance()
            .get(&Key::Config)
            .unwrap_or_else(|| panic_with_error!(&env, Error::Config))
    }
    pub fn state(env: Env) -> State {
        env.storage()
            .instance()
            .get(&Key::State)
            .unwrap_or_else(|| panic_with_error!(&env, Error::Config))
    }
    pub fn set_halted(env: Env, halted: bool) {
        let owner = Self::config(env.clone()).owner;
        owner.require_auth();
        let mut st = Self::state(env.clone());
        st.halted = halted;
        st.nonce = add_u64(&env, st.nonce, 1);
        save(&env, &st);
        env.events().publish_event(&HaltSet {
            owner,
            halted,
            nonce: st.nonce,
        });
    }
    pub fn preview(env: Env) -> Plan {
        exposure(&env, &Self::config(env.clone()), &Self::state(env.clone()))
    }
    pub fn execute(env: Env, quote: Plan) -> Plan {
        let cfg = Self::config(env.clone());
        cfg.owner.require_auth();
        let mut st = Self::state(env.clone());
        if quote.nonce != st.nonce {
            panic_with_error!(&env, Error::Replay);
        }
        let now = env.ledger().timestamp();
        if quote.at > now || now - quote.at > 90 {
            panic_with_error!(&env, Error::Expired);
        }
        if st.last != 0 && now < add_u64(&env, st.last, INTERVAL) {
            panic_with_error!(&env, Error::Cooldown);
        }
        let plan = exposure(&env, &cfg, &st);
        if plan.turnover == 0 {
            panic_with_error!(&env, Error::NoChange);
        }
        if plan.legs.len() != quote.legs.len() {
            panic_with_error!(&env, Error::Requote);
        }
        let me = env.current_contract_address();
        let owner = &cfg.owner;
        for (i, leg) in plan.legs.iter().enumerate() {
            let old = quote
                .legs
                .get(i as u32)
                .unwrap_or_else(|| panic_with_error!(&env, Error::Requote));
            if old.target != leg.target
                || old.before != leg.before
                || old.asset != leg.asset
                || old.price <= 0
                || old.price > 1_000_000 * PRICE
                || (leg.price - old.price).abs() * BPS > old.price * MAX_DRIFT
            {
                panic_with_error!(&env, Error::Requote);
            }
        }
        if day(now) != day(st.last) {
            st.turnover = 0;
        }
        st.last = now;
        st.nonce = add_u64(&env, st.nonce, 1);
        st.turnover = add(&env, st.turnover, plan.turnover);
        save(&env, &st);
        let usd = token::Client::new(&env, &cfg.quote);
        if plan.cash > 0 {
            usd.transfer(owner, &me, &plan.cash);
        }
        for leg in plan.legs.iter() {
            let stock = token::Client::new(&env, &leg.asset);
            if leg.target > leg.before {
                stock.transfer(&me, owner, &sub(&env, leg.target, leg.before));
            }
            if leg.target < leg.before {
                stock.transfer(owner, &me, &sub(&env, leg.before, leg.target));
            }
            if stock.balance(owner) != leg.target {
                panic_with_error!(&env, Error::Liquidity);
            }
        }
        if plan.cash < 0 {
            usd.transfer(&me, owner, &neg(&env, plan.cash));
        }
        env.events().publish_event(&Hedged {
            owner: owner.clone(),
            nonce: plan.nonce,
            gross: plan.turnover,
            cash: plan.cash,
        });
        plan
    }
}

#[cfg(test)]
mod test;
