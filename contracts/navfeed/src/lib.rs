//! NavFeed: a SEP-40 price feed for sMAG7, for lending protocols.
//!
//! A lending pool such as Blend asks its oracle `lastprice(Stellar(token))` for every reserve. This
//! contract answers for two kinds of token:
//!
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
//! Anything else is `None`. There is no admin: the vault and the dollar list are fixed.
#![no_std]

use soroban_sdk::{
    contract, contractclient, contracterror, contractimpl, contracttype, panic_with_error, Address,
    Env, Symbol, Vec,
};

/// Prices have the vault's scale: 8 decimals.
pub const DECIMALS: u32 = 8;
pub const ONE: i128 = 100_000_000;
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
    pub fn __constructor(env: Env, vault: Address, dollars: Vec<Address>) {
        env.storage().instance().set(&Key::Vault, &vault);
        env.storage().instance().set(&Key::Dollars, &dollars);
    }

    /// The latest price of `asset`, or `None` when there is no price a lender should use.
    pub fn lastprice(env: Env, asset: Asset) -> Option<PriceData> {
        let token = match asset {
            Asset::Stellar(a) => a,
            Asset::Other(_) => return None,
        };
        let vault = Self::vault(env.clone());
        if token == vault {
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
        None
    }

    pub fn assets(env: Env) -> Vec<Asset> {
        let mut out = Vec::new(&env);
        out.push_back(Asset::Stellar(Self::vault(env.clone())));
        for d in Self::dollars(env.clone()).iter() {
            out.push_back(Asset::Stellar(d));
        }
        out
    }

    pub fn base(env: Env) -> Asset {
        Asset::Other(Symbol::new(&env, "USD"))
    }

    pub fn decimals(_env: Env) -> u32 {
        DECIMALS
    }

    /// The relayer posts about every 30 seconds.
    pub fn resolution(_env: Env) -> u32 {
        30
    }

    pub fn vault(env: Env) -> Address {
        env.storage()
            .instance()
            .get(&Key::Vault)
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
