use super::*;

fn weighted() -> T {
    let mut t = T::new();
    assert!(!t.vault.risk_info().enabled);
    let id = t.env.register(IndexVault, (t.vault.config(),));
    t.vault = IndexVaultClient::new(&t.env, &id);
    t.vault.start_weighted(
        &String::from_str(&t.env, "sRISK"),
        &vec![&t.env, 1428, 1428, 1428, 1428, 1428, 1428, 1432],
    );
    t
}

#[test]
fn weighted_fees_are_quoted_held_and_released() {
    let t = weighted();
    let lp = t.lp(1_000 * D);
    let user = t.user(1_000 * D);
    let before = t.vault.risk_info();
    assert!(before.enabled);
    assert_eq!(before.buy_fee_bps, 30);
    let quote = t.vault.quote_buy(&(400 * D));
    assert_eq!(t.buy(&user, 400 * D), quote);
    let after = t.vault.risk_info();
    assert_eq!(after.reserve_usd, 24 * D / 100);
    let p = t.vault.pool();
    assert_eq!(p.assets, p.liability + p.lp_equity + after.reserve_usd);
    assert_eq!(t.vault.lp_value(&lp), p.lp_equity);
    assert_eq!(after.buy_fee_bps, 54);
    assert_eq!(after.sell_fee_bps, 30);
    let quote = t.vault.quote_buy(&(100 * D));
    assert_eq!(t.buy(&user, 100 * D), quote);
    let out = t.vault.quote_sell(&quote);
    assert_eq!(t.sell(&user, quote), out);
    assert!(t.vault.risk_info().reserve_usd > after.reserve_usd);
    t.sell(&user, t.vault.balance(&user));
    assert_eq!(t.vault.risk_info().reserve_usd, 0);
    let assets = t.vault.pool().assets;
    assert_eq!(t.vault.lp_withdraw(&lp, &(1_000 * D)), assets);
    assert_eq!(t.usd.balance(&t.vault.address), 0);
}

#[test]
fn gap_blocks_new_claims_and_refunds_the_entire_order_without_taking_fees() {
    let mut t = weighted();
    t.lp(1_000 * D);
    let user = t.user(1_000 * D);
    t.checks[0] = t.prices[0] * 102 / 100;
    t.wait(1);
    t.push_check();
    assert!(t.vault.nav_info().live);
    assert!(t.vault.risk_info().issue_cap_bps < 6000);
    assert_eq!(t.buy(&user, 600 * D), 0);
    assert_eq!(t.usd.balance(&user), 1_000 * D);
    assert_eq!(t.vault.risk_info().reserve_usd, 0);
    t.checks = t.prices.clone();
    t.push_check();
    let bought = t.buy(&user, 600 * D);
    assert!(bought > 0);
    assert!(t.vault.risk_info().reserve_usd > 0);
    t.vault.burn(&user, &bought);
    assert_eq!(t.vault.risk_info().reserve_usd, 0);
    assert_eq!(t.vault.pool().lp_equity, t.vault.pool().assets);
}
