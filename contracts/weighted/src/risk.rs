//! Immutable policy for weighted launches. A reserve is part of vault assets that LPs
//! cannot redeem while claims are outstanding. Holder redemptions can draw on all assets.
use super::{add, add_u32, mul_div, sub, Config, BPS};
use soroban_sdk::{contracttype, symbol_short, Env};

const RESERVE_BPS: u32 = 2_000;

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RiskInfo {
    pub enabled: bool,
    pub buy_fee_bps: u32,
    pub sell_fee_bps: u32,
    pub issue_cap_bps: u32,
    pub reserve_usd: i128,
    pub reserve_cut_bps: u32,
}

pub fn enable(env: &Env) {
    env.storage().instance().set(&symbol_short!("rsv"), &0i128);
}

fn locked(env: &Env) -> Option<i128> {
    env.storage().instance().get(&symbol_short!("rsv"))
}

// A price shock can consume the reserve, but cannot make LP equity negative
// unless the total claims already exceed the assets.
pub fn equity(env: &Env, assets: i128, claims: i128) -> i128 {
    let gross = sub(env, assets, claims);
    // SEP-41 burns can also extinguish the final claim outside settlement.
    if claims == 0 {
        return gross;
    }
    sub(env, gross, locked(env).unwrap_or(0).min(gross.max(0)))
}

/// The part of the reserve locked now. Nothing is locked once claims are gone.
pub fn locked_now(env: &Env, assets: i128, claims: i128) -> i128 {
    if claims == 0 {
        return 0;
    }
    locked(env)
        .unwrap_or(0)
        .min(sub(env, assets, claims).max(0))
}

/// An LP who leaves takes their pro-rata part of the reserve, so the reserve behind each
/// remaining LP share is unchanged. Deposits and withdrawals both use gross equity.
pub fn shrink(env: &Env, keep: i128, total: i128) {
    if let Some(r) = locked(env) {
        let after = if total == 0 {
            0
        } else {
            mul_div(env, r, keep, total)
        };
        env.storage().instance().set(&symbol_short!("rsv"), &after);
    }
}

pub fn info(env: &Env, cfg: &Config, assets: i128, claims: i128, gap: u32) -> RiskInfo {
    let reserve = locked(env);
    let mut out = RiskInfo {
        enabled: reserve.is_some(),
        buy_fee_bps: cfg.fee_bps,
        sell_fee_bps: cfg.fee_bps,
        issue_cap_bps: cfg.cap_bps,
        reserve_usd: 0,
        reserve_cut_bps: 0,
    };
    if let Some(amount) = reserve {
        // At 300 bps disagreement or worse, halve the issuance limit. PriceGuard
        // independently blocks all fills above its own limit. Never block a sale here.
        // At most `cap_bps`, so the result always fits back in a u32.
        let keep = sub(env, 600, gap.min(300) as i128);
        out.issue_cap_bps = mul_div(env, cfg.cap_bps as i128, keep, 600) as u32;
        out.reserve_cut_bps = RESERVE_BPS;
        let gross = sub(env, assets, claims);
        out.reserve_usd = if claims == 0 {
            0
        } else {
            amount.min(gross.max(0))
        };
        let equity = sub(env, gross, out.reserve_usd);
        let capacity = mul_div(env, equity, out.issue_cap_bps as i128, BPS);
        let utilization = if claims == 0 {
            0
        } else if claims >= capacity {
            BPS
        } else {
            mul_div(env, claims, BPS, capacity)
        };
        // Up to 100 extra bps on entries only, based on pre-fill utilization.
        let surcharge = mul_div(env, utilization, utilization, 1_000_000) as u32;
        out.buy_fee_bps = add_u32(env, out.buy_fee_bps, surcharge);
    }
    out
}

impl RiskInfo {
    pub fn retained(&self, env: &Env, fee: i128) -> i128 {
        let cut = mul_div(env, fee, self.reserve_cut_bps as i128, BPS);
        add(env, self.reserve_usd, cut)
    }

    // A partial exit consumes any drawn reserve. When the last claim
    // disappears, retained fees are available pro-rata to all remaining LPs.
    pub fn settle(&self, env: &Env, fee: i128, gross_after: i128, supply_after: i128) {
        if self.enabled {
            let amount = if supply_after == 0 {
                0
            } else {
                self.retained(env, fee).min(gross_after.max(0))
            };
            env.storage().instance().set(&symbol_short!("rsv"), &amount);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::IndexVault;
    use soroban_sdk::{testutils::Address as _, vec, Address};

    #[test]
    fn policy_bounds_and_drawdown() {
        let e = Env::default();
        let cfg = Config {
            admin: Address::generate(&e),
            guard: Address::generate(&e),
            usd: Address::generate(&e),
            launch_nav: 100,
            components: vec![&e, symbol_short!("AAPL")],
            fee_bps: 30,
            fill_delay: 20,
            max_trade: crate::MIN_ORDER,
            cap_bps: 8_000,
            rebalance_interval: 86_400,
        };
        let id = e.register(IndexVault, (cfg.clone(),));
        e.as_contract(&id, || {
            let test = |assets, claims, gap| info(&e, &cfg, assets, claims, gap);
            assert!(!test(1400, 400, 0).enabled);
            enable(&e);
            assert_eq!(test(0, 0, 0).buy_fee_bps, 30);
            assert_eq!(test(1400, 400, 0).buy_fee_bps, 55);
            assert_eq!(test(1400, 400, 150).issue_cap_bps, 6000);
            assert_eq!(test(1400, 400, 600).buy_fee_bps, 130);
            assert_eq!(test(1000, 1100, 0).buy_fee_bps, 130);
            test(1400, 400, 0).settle(&e, 50, 1000, 400);
            assert_eq!(equity(&e, 1400, 400), 990);
            assert_eq!(equity(&e, 109, 100), 0);
            assert_eq!(equity(&e, 95, 100), -5);
            test(1000, 995, 0).settle(&e, 0, 5, 300);
            assert_eq!(equity(&e, 200, 100), 95);
            test(500, 300, 0).settle(&e, 50, 250, 0);
            assert_eq!(equity(&e, 200, 100), 100);
            // LPs leaving take their part of the reserve; with no LP shares none is left.
            test(1400, 400, 0).settle(&e, 50, 1000, 400);
            assert_eq!(locked_now(&e, 1400, 400), 10);
            shrink(&e, 1, 2);
            assert_eq!(locked_now(&e, 1400, 400), 5);
            shrink(&e, 0, 0);
            assert_eq!(locked_now(&e, 1400, 400), 0);
        });
    }
}
