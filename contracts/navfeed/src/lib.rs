//! NavFeed: a SEP-40 price feed for lending protocols, for tokenized US stocks and for sMAG7.
//!
//! A lending pool such as Blend asks its oracle `lastprice(Stellar(token))` for every reserve. This
//! contract answers for three kinds of token:
//!
//! - **stock tokens**, each listed at deployment with its ticker: the share price from PriceGuard,
//!   for one token that stands for one share. A token whose balance or multiplier changes with
//!   dividends or splits needs that factor applied first; this feed does not know it.
//! - **sMAG7** (the vault): the dollars the vault pays for one sMAG7 now (`quote_sell`): NAV less
//!   the vault's fee, or a pro-rata share of the pool if the pool is ever short. A lender values
//!   collateral at what it can be redeemed for, never at a NAV the pool cannot pay. Only while
//!   PriceGuard accepts the prices: the market is in session, every price is fresh and a second
//!   source agrees. Otherwise it answers `None`, and a pool that needs the price (to borrow, or to
//!   withdraw collateral) refuses the action instead of lending against a stale or disputed price.
//!   A vault read that fails, or a price too large to scale, is `None` too: the feed never fails.
//!   The timestamp is the oldest confirmation among the seven prices.
//! - **dollars**: the stablecoins given at deployment, at exactly $1.
//!
//! A stock token gets a price under the same rule: only while PriceGuard accepts its ticker.
//! Anything else is `None`. There is no admin: the vault (optional), the stocks and the dollars are
//! fixed.
#![no_std]

use soroban_sdk::{
    contract, contractclient, contracterror, contractimpl, contracttype, panic_with_error, vec,
    Address, Env, Symbol, Vec,
};

/// Prices have the vault's scale: 8 decimals.
pub const DECIMALS: u32 = 8;
pub const ONE: i128 = 100_000_000;
/// The relayer posts about every 30 seconds.
pub const RESOLUTION: u32 = 30;
/// One sMAG7. The vault's token and its dollars both have 7 decimals.
pub const ONE_SHARE: i128 = 10_000_000;

/// The vault's `nav_info`, field for field.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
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

#[contractclient(name = "VaultClient")]
pub trait Vault {
    fn nav_info(env: Env) -> NavInfo;
    /// Dollars (7 decimals) a sale of `shares` (7 decimals) is paid now, after the vault's fee.
    fn quote_sell(env: Env, shares: i128) -> i128;
}

/// `MarketClock::status`, as `PriceGuard` reports it.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MarketStatus {
    pub state: u32,
    pub stretch_open: u64,
    pub closes_at: u64,
    pub next_open: u64,
}

/// `PriceGuard::verdict`, field for field.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Verdict {
    pub reason: u32,
    pub prices: Vec<i128>,
    pub checks: Vec<i128>,
    pub gaps: Vec<u32>,
    pub source_times: Vec<u64>,
    pub max_gap_bps: u32,
    pub oldest_source: u64,
    pub primary_confirmed: u64,
    pub oldest_confirmed: u64,
    pub check_oldest_source: u64,
    pub market: MarketStatus,
}

#[contractclient(name = "GuardClient")]
pub trait Guard {
    fn verdict(env: Env, assets: Vec<Symbol>) -> Verdict;
}

/// A token that stands for one share, and the ticker `PriceGuard` prices it by.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Stock {
    pub token: Address,
    pub ticker: Symbol,
}

/// SEP-40 asset.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

/// SEP-40 price record.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

#[contracttype]
enum Key {
    Vault,
    Dollars,
    Guard,
    Stocks,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// A setting the constructor writes is missing.
    InvalidConfig = 1,
    /// Kept so the codes stay stable; a price too large to scale is now `None`.
    Overflow = 90,
}

#[contract]
pub struct NavFeed;

#[contractimpl]
impl NavFeed {
    pub fn __constructor(
        env: Env,
        vault: Option<Address>,
        dollars: Vec<Address>,
        guard: Address,
        stocks: Vec<Stock>,
    ) {
        // One token, one rule: the same address twice would make its price depend on the order.
        for (i, s) in stocks.iter().enumerate() {
            let again = stocks
                .iter()
                .skip(i.saturating_add(1))
                .any(|o| o.token == s.token);
            if again || Some(&s.token) == vault.as_ref() || dollars.contains(&s.token) {
                panic_with_error!(&env, Error::InvalidConfig);
            }
        }
        env.storage().instance().set(&Key::Vault, &vault);
        env.storage().instance().set(&Key::Dollars, &dollars);
        env.storage().instance().set(&Key::Guard, &guard);
        env.storage().instance().set(&Key::Stocks, &stocks);
        env.storage().instance().extend_ttl(100_000, 500_000);
    }

    /// The latest price of `asset`, or `None` when there is no price a lender should use.
    pub fn lastprice(env: Env, asset: Asset) -> Option<PriceData> {
        let token = match asset {
            Asset::Stellar(a) => a,
            Asset::Other(_) => return None,
        };
        if let Some(vault) = Self::vault(env.clone()).filter(|v| *v == token) {
            // A vault read that fails (a broken price feed behind it) is no price, never a
            // failure: a lending pool keeps working on its other reserves.
            let v = VaultClient::new(&env, &vault);
            let Ok(Ok(info)) = v.try_nav_info() else {
                return None;
            };
            if !info.live {
                return None;
            }
            // Dollars for one sMAG7 (7 decimals), as a price (8 decimals).
            let Ok(Ok(pays)) = v.try_quote_sell(&ONE_SHARE) else {
                return None;
            };
            let price = pays.checked_mul(ONE / ONE_SHARE)?;
            if price <= 0 {
                return None;
            }
            return Some(PriceData {
                price,
                timestamp: info.oldest_check,
            });
        }
        if Self::dollars(env.clone()).contains(&token) {
            return Some(PriceData {
                price: ONE,
                timestamp: env.ledger().timestamp(),
            });
        }
        let stock = Self::stocks(env.clone())
            .iter()
            .find(|s| s.token == token)?;
        let guard = GuardClient::new(&env, &Self::guard(env.clone()));
        let Ok(Ok(v)) = guard.try_verdict(&vec![&env, stock.ticker]) else {
            return None;
        };
        if v.reason != 0 {
            return None;
        }
        // The confirmation time, as for sMAG7: a stock's own round can be hours old and right.
        v.prices.get(0).filter(|p| *p > 0).map(|price| PriceData {
            price,
            timestamp: v.oldest_confirmed,
        })
    }

    /// The price at `timestamp`: the current one if it falls in the same `resolution` period, else
    /// None. The feed keeps no history.
    pub fn price(env: Env, asset: Asset, timestamp: u64) -> Option<PriceData> {
        let step = RESOLUTION as u64;
        Self::lastprice(env, asset)
            .filter(|p| p.timestamp.checked_div(step) == timestamp.checked_div(step))
    }

    /// The last `records` prices: at most the current one, and None when there is none to give.
    pub fn prices(env: Env, asset: Asset, records: u32) -> Option<Vec<PriceData>> {
        if records == 0 {
            return None;
        }
        Self::lastprice(env.clone(), asset).map(|p| vec![&env, p])
    }

    pub fn assets(env: Env) -> Vec<Asset> {
        let mut out = Vec::new(&env);
        if let Some(v) = Self::vault(env.clone()) {
            out.push_back(Asset::Stellar(v));
        }
        for d in Self::dollars(env.clone()).iter() {
            out.push_back(Asset::Stellar(d));
        }
        for s in Self::stocks(env.clone()).iter() {
            out.push_back(Asset::Stellar(s.token));
        }
        out
    }

    pub fn base(env: Env) -> Asset {
        Asset::Other(Symbol::new(&env, "USD"))
    }

    pub fn decimals(_env: Env) -> u32 {
        DECIMALS
    }

    pub fn resolution(_env: Env) -> u32 {
        RESOLUTION
    }

    /// The sMAG7 vault this feed values, if it was given one.
    pub fn vault(env: Env) -> Option<Address> {
        env.storage()
            .instance()
            .get(&Key::Vault)
            .unwrap_or_else(|| panic_with_error!(&env, Error::InvalidConfig))
    }

    pub fn guard(env: Env) -> Address {
        env.storage()
            .instance()
            .get(&Key::Guard)
            .unwrap_or_else(|| panic_with_error!(&env, Error::InvalidConfig))
    }

    pub fn stocks(env: Env) -> Vec<Stock> {
        env.storage()
            .instance()
            .get(&Key::Stocks)
            .unwrap_or_else(|| panic_with_error!(&env, Error::InvalidConfig))
    }

    pub fn dollars(env: Env) -> Vec<Address> {
        env.storage()
            .instance()
            .get(&Key::Dollars)
            .unwrap_or_else(|| panic_with_error!(&env, Error::InvalidConfig))
    }
}

#[cfg(test)]
mod test;
