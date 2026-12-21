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
    // LP equity is gross: the reserve is part of it, locked while claims are open.
    assert_eq!(p.assets, p.liability + p.lp_equity);
    assert!(after.reserve_usd > 0 && after.reserve_usd < p.lp_equity);
    // All of it is the LP's but for the locked shares' ten-thousandth.
    let locked = p.lp_equity * LP_LOCKED / p.lp_supply;
    assert!((p.lp_equity - locked - t.vault.lp_value(&lp)).abs() <= 1);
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
    let out = t.vault.lp_withdraw(&lp, &t.vault.lp_balance(&lp));
    let locked = t.usd.balance(&t.vault.address);
    assert_eq!(out + locked, assets);
    assert!(locked > LP_LOCKED && locked < LP_LOCKED * 101 / 100);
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
    t.wait(1);
    t.push_check();
    let bought = t.buy(&user, 600 * D);
    assert!(bought > 0);
    assert!(t.vault.risk_info().reserve_usd > 0);
    t.vault.burn(&user, &bought);
    assert_eq!(t.vault.risk_info().reserve_usd, 0);
    assert_eq!(t.vault.pool().lp_equity, t.vault.pool().assets);
}

#[test]
fn a_late_lp_pays_full_price_and_a_leaver_takes_only_their_part_of_the_reserve() {
    let t = weighted();
    let a = t.lp(1_000 * D);
    let user = t.user(1_000 * D);
    t.buy(&user, 400 * D);
    let reserve = t.vault.risk_info().reserve_usd;
    assert!(reserve > 0);
    let a_before = t.vault.lp_value(&a);

    // B deposits after the reserve built up. B's shares are worth what B paid, not more,
    // and A's stake, reserve included, is unchanged.
    let b = t.lp(1_000 * D);
    assert!(t.vault.lp_value(&b) <= 1_000 * D);
    assert!(t.vault.lp_value(&b) >= 1_000 * D - 1);
    assert!(t.vault.lp_value(&a) >= a_before - 1);

    // B leaves at once: B gets back what B paid and takes B's share of the reserve with
    // it, so the reserve behind each remaining share is unchanged.
    let total = t.vault.pool().lp_supply;
    let b_shares = t.vault.lp_balance(&b);
    let reserve_now = t.vault.risk_info().reserve_usd;
    let out = t.vault.lp_withdraw(&b, &b_shares);
    assert!((1_000 * D - 1..=1_000 * D).contains(&out));
    let left = t.vault.risk_info().reserve_usd;
    assert_eq!(left, reserve_now * (total - b_shares) / total);
    assert!(t.vault.lp_value(&a) >= a_before - 2);
}

#[test]
fn settle_keeps_a_held_order_from_archiving() {
    use soroban_sdk::testutils::storage::Persistent as _;
    let t = weighted();
    t.lp(1_000 * D);
    let user = t.user(100 * D);
    t.vault.place_buy(&user, &(50 * D));
    let key = crate::Key::Order(user.clone());
    let ttl = || {
        t.env.as_contract(&t.vault.address, || {
            t.env.storage().persistent().get_ttl(&key)
        })
    };
    // Close to archival, with prices too old for the guard: settle fills nothing but
    // extends the order.
    t.env.ledger().with_mut(|l| l.sequence_number += 450_000);
    assert!(ttl() < 100_000);
    t.wait(3_600);
    assert_eq!(t.vault.settle(&10), 0);
    assert_eq!(ttl(), 500_000);
}
