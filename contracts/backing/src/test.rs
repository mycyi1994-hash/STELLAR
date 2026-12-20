use super::*;
use soroban_sdk::{testutils::Address as _, vec};

fn legs(env: &Env, count: u32) -> Vec<Leg> {
    let mut list = Vec::new(env);
    for n in 1..=count {
        let token = env
            .register_stellar_asset_contract_v2(Address::generate(env))
            .address();
        list.push_back(Leg {
            token,
            units: n as i128 * 107,
            synthetic: false,
        });
    }
    list
}

fn open(env: &Env, recipe: &Vec<Leg>) -> BasketClient<'static> {
    env.mock_all_auths();
    BasketClient::new(env, &env.register(Basket, (recipe.clone(),)))
}

fn fund(env: &Env, owner: &Address, recipe: &Vec<Leg>, lots: i128) {
    for leg in recipe {
        token::StellarAssetClient::new(env, &leg.token).mint(owner, &(leg.units * lots));
    }
}

fn err(error: Error) -> Result<soroban_sdk::Error, soroban_sdk::InvokeError> {
    Ok(error.into())
}

#[test]
fn seven_assets_exact_issue_transfer_and_proportional_redemption() {
    let env = Env::default();
    let recipe = legs(&env, 7);
    let basket = open(&env, &recipe);
    let alice = Address::generate(&env);
    let bob = Address::generate(&env);
    fund(&env, &alice, &recipe, 12);
    assert_eq!(basket.decimals(), 0);
    assert_eq!(basket.symbol(), String::from_str(&env, "bTEST"));
    assert_eq!(basket.legs(), recipe);
    basket.issue(&alice, &12);
    assert_eq!(env.auths()[0].0, alice);
    assert_eq!(basket.total_supply(), 12);
    for reserve in basket.reserves() {
        assert_eq!(reserve.held, 12 * reserve.leg.units);
        assert_eq!(reserve.held, reserve.required);
    }
    token::Client::new(&env, &basket.address).transfer(&alice, &bob, &5);
    basket.redeem(&bob, &5);
    assert_eq!(env.auths()[0].0, bob);
    assert_eq!(basket.total_supply(), 7);
    basket.redeem(&alice, &7);
    assert_eq!(basket.total_supply(), 0);
    for leg in recipe {
        let token = token::Client::new(&env, &leg.token);
        assert_eq!(token.balance(&alice), leg.units * 7);
        assert_eq!(token.balance(&bob), leg.units * 5);
        assert_eq!(token.balance(&basket.address), 0);
    }
}

#[test]
fn hybrid_requires_the_synthetic_leg_and_ignores_donations() {
    let env = Env::default();
    let mut recipe = legs(&env, 2);
    let mut last = recipe.last().unwrap();
    last.synthetic = true;
    recipe.set(1, last.clone());
    let basket = open(&env, &recipe);
    assert_eq!(basket.symbol(), String::from_str(&env, "hTEST"));
    let user = Address::generate(&env);
    fund(&env, &user, &recipe, 3);
    let synthetic = token::Client::new(&env, &last.token);
    synthetic.transfer(&user, &basket.address, &1);
    assert!(basket.try_issue(&user, &3).is_err());
    // The first leg was transferred before the second failed. Both roll back.
    assert_eq!(basket.reserves().first().unwrap().held, 0);
    assert_eq!(basket.total_supply(), 0);
    basket.issue(&user, &2);
    basket.redeem(&user, &2);
    assert_eq!(synthetic.balance(&basket.address), 1);
    assert_eq!(basket.reserves().last().unwrap().required, 0);
}

#[test]
fn invalid_amounts_and_unauthorized_redemptions_do_not_move_assets() {
    let env = Env::default();
    let recipe = legs(&env, 2);
    let basket = open(&env, &recipe);
    let user = Address::generate(&env);
    fund(&env, &user, &recipe, 1);
    assert_eq!(
        basket.try_issue(&user, &0).unwrap_err(),
        err(Error::InvalidLots)
    );
    assert_eq!(
        basket.try_issue(&user, &i128::MAX).unwrap_err(),
        err(Error::Overflow)
    );
    basket.issue(&user, &1);
    assert_eq!(
        basket.try_redeem(&user, &-1).unwrap_err(),
        err(Error::InvalidLots)
    );
    assert!(basket.try_redeem(&user, &2).is_err());
    env.mock_auths(&[]);
    assert!(basket.try_redeem(&user, &1).is_err());
    assert_eq!(basket.balance(&user), 1);
}

#[test]
fn negation_is_exact() {
    let env = Env::default();
    assert_eq!(neg(&env, 107), -107);
    assert_eq!(neg(&env, -107), 107);
}

#[test]
#[should_panic(expected = "Error(Contract, #3)")]
fn negating_the_smallest_amount_fails_with_overflow() {
    neg(&Env::default(), i128::MIN);
}

#[test]
#[should_panic(expected = "Error(Contract, #1)")]
fn rejects_duplicate_tokens() {
    let env = Env::default();
    let token = legs(&env, 1).first().unwrap();
    open(&env, &vec![&env, token.clone(), token]);
}

#[test]
#[should_panic(expected = "Error(Contract, #1)")]
fn rejects_multiple_synthetic_legs() {
    let env = Env::default();
    let mut recipe = legs(&env, 2);
    for i in 0..2 {
        let mut leg = recipe.get(i).unwrap();
        leg.synthetic = true;
        recipe.set(i, leg);
    }
    open(&env, &recipe);
}

#[test]
#[should_panic(expected = "Error(Contract, #1)")]
fn rejects_single_asset() {
    let env = Env::default();
    open(&env, &legs(&env, 1));
}

// Deliberately nonstandard token for exercise of the vault's settlement checks.
mod faulty {
    use super::*;
    #[contract]
    pub struct Asset;
    #[contractimpl]
    impl Asset {
        pub fn decimals() -> u32 {
            7
        }
        pub fn balance(env: Env, id: Address) -> i128 {
            orbit7_sep41::balance(&env, &id)
        }
        pub fn set(env: Env, user: Address, amount: i128) {
            let old = orbit7_sep41::balance(&env, &user);
            orbit7_sep41::burn_unchecked(&env, &user, old);
            orbit7_sep41::mint(&env, &user, amount);
        }
        pub fn transfer(env: Env, from: Address, to: Address, amount: i128) {
            orbit7_sep41::transfer(&env, &from, &to, None, amount);
            if env.storage().instance().get(&true).unwrap_or(false) {
                orbit7_sep41::burn_unchecked(&env, &to, 1);
            }
        }
        pub fn fee(env: Env, enabled: bool) {
            env.storage().instance().set(&true, &enabled);
        }
    }
}

#[test]
fn fee_on_transfer_and_shortfalls_roll_back_across_all_legs() {
    let env = Env::default();
    let user = Address::generate(&env);
    let mut recipe = legs(&env, 1);
    env.mock_all_auths();
    fund(&env, &user, &recipe, 3);
    let token = faulty::AssetClient::new(&env, &env.register(faulty::Asset, ()));
    token.set(&user, &30);
    recipe.push_back(Leg {
        token: token.address.clone(),
        units: 10,
        synthetic: false,
    });
    let basket = open(&env, &recipe);
    basket.issue(&user, &2);
    token.set(&basket.address, &19);
    assert_eq!(
        basket.try_issue(&user, &1).unwrap_err(),
        err(Error::Shortfall)
    );
    assert_eq!(
        basket.try_redeem(&user, &1).unwrap_err(),
        err(Error::Shortfall)
    );
    token.set(&basket.address, &20);
    token.fee(&true);
    assert_eq!(
        basket.try_issue(&user, &1).unwrap_err(),
        err(Error::TransferMismatch)
    );
    assert_eq!(
        basket.try_redeem(&user, &1).unwrap_err(),
        err(Error::TransferMismatch)
    );
    assert_eq!(basket.total_supply(), 2);
    for r in basket.reserves() {
        assert_eq!(r.held, r.required);
    }
}

// Exercise the synthetic leg against the real vault. Only the quote is scripted.
mod hybrid {
    use super::*;
    use orbit7_index::{
        Config, IndexVault, IndexVaultClient, MarketStatus, Pick, Verdict, PRICE_SCALE,
    };
    use soroban_sdk::{symbol_short, testutils::Ledger, Symbol};

    #[contract]
    struct Quote;
    #[contractimpl]
    impl Quote {
        pub fn verdict(env: Env, assets: Vec<Symbol>) -> Verdict {
            assert_eq!(assets.len(), 1);
            let now = env.ledger().timestamp();
            Verdict {
                reason: 0,
                prices: vec![&env, 200 * PRICE_SCALE],
                checks: vec![&env, 200 * PRICE_SCALE],
                gaps: vec![&env, 0],
                source_times: vec![&env, now],
                max_gap_bps: 0,
                oldest_source: now,
                primary_confirmed: now,
                oldest_confirmed: now,
                check_oldest_source: now,
                market: MarketStatus {
                    state: 0,
                    stretch_open: 0,
                    closes_at: 1_000,
                    next_open: 2_000,
                },
            }
        }
        /// The vault reads the verdict and the sources that priced it in one call.
        pub fn verdict_and_sources(env: Env, assets: Vec<Symbol>) -> (Verdict, Vec<Pick>) {
            let picks = vec![
                &env,
                Pick {
                    price: 0,
                    check: 1,
                    fresh: 0b011,
                },
            ];
            (Self::verdict(env, assets), picks)
        }
    }

    #[test]
    fn hybrid_returns_index_tokens_without_touching_the_lp_pool() {
        let e = Env::default();
        e.mock_all_auths();
        let user = Address::generate(&e);
        let dollar = 10_000_000;
        let usd = e.register_stellar_asset_contract_v2(user.clone()).address();
        token::StellarAssetClient::new(&e, &usd).mint(&user, &(600 * dollar));
        let config = Config {
            admin: user.clone(),
            usd,
            guard: e.register(Quote, ()),
            components: vec![&e, symbol_short!("AAPL")],
            launch_nav: 100 * PRICE_SCALE,
            fee_bps: 0,
            fill_delay: 1,
            max_trade: 100 * dollar,
            cap_bps: 8000,
            rebalance_interval: 86_400,
        };
        let index = IndexVaultClient::new(&e, &e.register(IndexVault, (config,)));
        index.start();
        index.lp_deposit(&user, &(500 * dollar));
        index.place_buy(&user, &(100 * dollar));
        e.ledger().set_timestamp(2);
        assert_eq!(index.settle(&1), 1);
        let before = index.pool();
        assert_eq!(index.balance(&user), dollar);
        let mut recipe = legs(&e, 1);
        fund(&e, &user, &recipe, 8);
        recipe.push_back(Leg {
            token: index.address.clone(),
            units: dollar / 8,
            synthetic: true,
        });
        let basket = open(&e, &recipe);
        basket.issue(&user, &8);
        assert_eq!(index.balance(&basket.address), dollar);
        basket.redeem(&user, &8);
        assert_eq!(index.balance(&user), dollar);
        assert_eq!(index.pool(), before);
    }
}
