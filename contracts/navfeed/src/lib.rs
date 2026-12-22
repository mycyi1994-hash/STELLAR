//! NavFeed: a SEP-40 price feed for lending protocols, for tokenized US stocks and for sMAG7.
//!
//! A lending pool such as Blend asks its oracle `lastprice(Stellar(token))` for every reserve. This
//! contract answers for three kinds of token:
//!
//! - **stock tokens**, each listed at deployment with its ticker: the price from PriceGuard, times
//!   the shares one token stands for. (Mostly that price is Coinbase's token's: a share's, times a
//!   multiplier that grows a little with each dividend, 1.0014 at most in December 2026.) A plain
//!   token stands for one. A token that collects dividends or splits in its own ratio names the
//!   contract that reports it (SEP-56's `convert_to_assets`), with the lowest and highest ratio this
//!   feed will believe. A ratio outside them, or a contract that fails, is no price. Each token also
//!   says what it counts in (`Unit`): the guard's own unit, a token that keeps its value through a
//!   stock split, or today's shares. For the second, the guard's price is divided by the split the
//!   guard has applied for that stock (`scales`), so four shares after a four-for-one split are
//!   worth what one was before it. Nothing on chain makes the token's ratio and the guard's change
//!   at the same moment. So such a token has to report its ratio, and its two limits are for that
//!   ratio in the guard's unit (divided by the same split) and lie closer together than the
//!   smallest split, three for two. While one of the two has counted a split and the other has
//!   not, that number is off by the whole split and outside the limits: there is no price, in
//!   either order, until both have. A token whose own count changes at a split is not listed: a
//!   pool counts tokens, and no price would put its books right.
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
/// One token. sMAG7, its dollars and the stock tokens all have 7 decimals.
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
    pub regular_open: u64,
    pub last_regular_open: u64,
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

/// `PriceGuard`'s `Ratio`: a share's price times `n / d` is in the guard's unit.
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Split {
    pub n: u32,
    pub d: u32,
}

/// `PriceGuard::scales`, field for field. Both are 1 until a split.
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Scales {
    pub check: Split,
    pub witness: Split,
}

#[contractclient(name = "GuardClient")]
pub trait Guard {
    fn verdict(env: Env, assets: Vec<Symbol>) -> Verdict;
    fn scales(env: Env, asset: Symbol) -> Scales;
}

/// A contract that knows how many shares its tokens stand for. SEP-56 vaults answer this call.
#[contractclient(name = "RatioClient")]
pub trait Ratio {
    /// Shares (7 decimals) behind `shares` tokens (7 decimals).
    fn convert_to_assets(env: Env, shares: i128) -> i128;
}

/// How many shares one token stands for.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Shares {
    /// One.
    One,
    /// What the contract reports, if it is between the two limits.
    Reported(Reported),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Reported {
    pub by: Address,
    /// The least and the most shares one token can stand for, 7 decimals. For a token counted in
    /// today's shares they are in the guard's unit, and closer together than three for two.
    pub min: i128,
    pub max: i128,
}

/// What a stock token counts in.
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Unit {
    /// The guard's unit: a token that keeps its count and its value through a stock split.
    Token,
    /// Today's shares: the ratio the token's contract reports follows a split.
    Share,
}

/// A stock token, the ticker `PriceGuard` prices it by, the shares behind one token and what
/// they are counted in.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Stock {
    pub token: Address,
    pub ticker: Symbol,
    pub shares: Shares,
    pub unit: Unit,
}

impl Stock {
    /// Shares behind one token (7 decimals), or None if there is no number to believe. `split` is
    /// what the guard has applied for the stock, and 1 for a token counted in the guard's unit.
    fn per_token(&self, env: &Env, split: Split) -> Option<i128> {
        match &self.shares {
            Shares::One => Some(ONE_SHARE),
            Shares::Reported(r) => {
                let Ok(Ok(n)) = RatioClient::new(env, &r.by).try_convert_to_assets(&ONE_SHARE)
                else {
                    return None;
                };
                // The limits are for the ratio in the guard's unit. A split that only the token,
                // or only the guard, has counted puts it outside them.
                let unit = n
                    .checked_mul(i128::from(split.d))?
                    .checked_div(i128::from(split.n))?;
                (unit >= r.min && unit <= r.max).then_some(n)
            }
        }
    }
}

/// Limits closer together than the smallest split, three for two: a ratio within them leaves them
/// when a split is counted on one side only.
fn tight(r: &Reported) -> bool {
    matches!((r.max.checked_mul(2), r.min.checked_mul(3)), (Some(a), Some(b)) if a < b)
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
    /// A token listed twice, limits that cannot hold, a token counted in shares that reports no
    /// ratio or has limits as wide as a split, or a setting that is missing.
    InvalidConfig = 1,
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
            let bad_limits =
                matches!(&s.shares, Shares::Reported(r) if r.min <= 0 || r.max < r.min);
            let bad_unit =
                s.unit == Unit::Share && !matches!(&s.shares, Shares::Reported(r) if tight(r));
            if again
                || bad_limits
                || bad_unit
                || Some(&s.token) == vault.as_ref()
                || dollars.contains(&s.token)
            {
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
        // A pool that asks in a transaction keeps the feed alive.
        env.storage().instance().extend_ttl(100_000, 500_000);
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
        let Ok(Ok(v)) = guard.try_verdict(&vec![&env, stock.ticker.clone()]) else {
            return None;
        };
        if v.reason != 0 {
            return None;
        }
        // The guard's price is a token's that keeps its value through a split. A share is worth
        // that divided by the split the guard has applied.
        let split = match stock.unit {
            Unit::Token => Split { n: 1, d: 1 },
            Unit::Share => match guard.try_scales(&stock.ticker) {
                Ok(Ok(s)) => s.check,
                _ => return None,
            },
        };
        let price = v
            .prices
            .get(0)?
            .checked_mul(i128::from(split.d))?
            .checked_div(i128::from(split.n))?
            .checked_mul(stock.per_token(&env, split)?)?
            .checked_div(ONE_SHARE)
            .filter(|p| *p > 0)?;
        // The confirmation time, as for sMAG7: a stock's own round can be hours old and right.
        Some(PriceData {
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
