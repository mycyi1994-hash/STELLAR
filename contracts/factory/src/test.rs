extern crate std;

use super::*;
use orbit7_index::{IndexVaultClient, MarketStatus, Verdict};
use soroban_sdk::{symbol_short, testutils::Address as _, token, vec, Env};

#[contract]
struct Live;

#[contractimpl]
impl Live {
    pub fn verdict(env: Env, assets: Vec<Symbol>) -> Verdict {
        assert_eq!(assets.len(), 2);
        Verdict {
            reason: 0,
            prices: vec![&env, 150_00000000, 500_00000000],
            checks: vec![&env, 150_00000000, 500_00000000],
            gaps: vec![&env, 0, 0],
            source_times: vec![&env, 1, 1],
            max_gap_bps: 0,
            oldest_source: 1,
            primary_confirmed: 1,
            oldest_confirmed: 1,
            check_oldest_source: 1,
            market: MarketStatus {
                state: 0,
                stretch_open: 1,
                closes_at: 500,
                next_open: 1000,
            },
        }
    }
}

fn plan(e: &Env) -> IndexSpec {
    IndexSpec {
        symbol: String::from_str(e, "sAI"),
        components: vec![e, symbol_short!("NVDA"), symbol_short!("MSFT")],
        weights_bps: vec![e, 6000, 4000],
        fee_bps: 30,
        rebalance_interval: DAY * 7,
    }
}

#[test]
fn validate_before_deploying() {
    let e = Env::default();
    let creator = Address::generate(&e);
    let cfg = FactoryConfig {
        usd: Address::generate(&e),
        guard: Address::generate(&e),
        vault_hash: BytesN::from_array(&e, &[1; 32]),
    };
    let f = IndexFactoryClient::new(&e, &e.register(IndexFactory, (cfg.clone(),)));
    assert_eq!(f.config(), cfg);
    let good = plan(&e);
    assert_eq!(f.lookup(&creator, &good.symbol), None);
    assert!(f.try_create(&creator, &good, &(50 * USDC)).is_err());
    e.mock_all_auths();
    for seed in [0, 24 * USDC, 25 * USDC + 1, 1_000_001 * USDC] {
        assert_eq!(
            f.try_create(&creator, &good, &seed).unwrap_err(),
            Ok(Error::BadSeed.into())
        );
    }
    let reject = |s| {
        assert_eq!(
            f.try_create(&creator, &s, &(100 * USDC)).unwrap_err(),
            Ok(Error::BadSpec.into())
        )
    };
    for ticker in [
        "sMAG7",
        "sA",
        "NVDA",
        "sLong",
        "s........",
        "sABC1234567",
        "s🔥",
    ] {
        reject(IndexSpec {
            symbol: String::from_str(&e, ticker),
            ..good.clone()
        });
    }
    for rebalance_interval in [DAY - 1, DAY + 1, 366 * DAY] {
        reject(IndexSpec {
            rebalance_interval,
            ..good.clone()
        });
    }
    for other in ["NVDA", "BAD"] {
        let mut bad = good.clone();
        bad.components.set(1, Symbol::new(&e, other));
        reject(bad);
    }
    for weights_bps in [
        vec![&e, 10000],
        vec![&e, 0, 10000],
        vec![&e, 5000, u32::MAX],
        vec![&e, 5000, 4999],
    ] {
        reject(IndexSpec {
            weights_bps,
            ..good.clone()
        });
    }
    reject(IndexSpec {
        fee_bps: 101,
        ..good.clone()
    });
    e.as_contract(&f.address, || {
        e.storage().persistent().set(
            &Key::Entry(creator.clone(), good.symbol.clone()),
            &Address::generate(&e),
        )
    });
    assert_eq!(
        f.try_create(&creator, &good, &(100 * USDC)).unwrap_err(),
        Ok(Error::Duplicate.into())
    );
}

/// Run after stellar contract build, using both actual WASMs in Soroban's local host.
#[test]
#[ignore = "requires contract build"]
fn factory_wasm_launch() {
    let e = Env::default();
    e.mock_all_auths();
    let creator = Address::generate(&e);
    let usd = e
        .register_stellar_asset_contract_v2(creator.clone())
        .address();
    let guard = e.register(Live, ());
    let read = |file: &str| {
        std::fs::read(
            std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("../../target/wasm32v1-none/release")
                .join(file),
        )
        .unwrap()
    };
    let wasm = read("orbit7_weighted.wasm");
    let cfg = FactoryConfig {
        usd: usd.clone(),
        guard,
        vault_hash: e.deployer().upload_contract_wasm(wasm.as_slice()),
    };
    let factory = read("orbit7_factory.wasm");
    let id = e.register(factory.as_slice(), (cfg.clone(),));
    let f = IndexFactoryClient::new(&e, &id);
    let spec = plan(&e);
    let seed = 100 * USDC;
    // A failed seed transfer must roll back the deployment before retrying the same address.
    assert!(f.try_create(&creator, &spec, &seed).is_err());
    assert_eq!(f.lookup(&creator, &spec.symbol), None);
    token::StellarAssetClient::new(&e, &usd).mint(&creator, &seed);
    let vault_id = f.create(&creator, &spec, &seed);
    assert_eq!(f.lookup(&creator, &spec.symbol), Some(vault_id.clone()));
    let v = IndexVaultClient::new(&e, &vault_id);
    assert_eq!(v.config().guard, cfg.guard);
    assert_eq!(v.config().admin, creator);
    assert_eq!(v.symbol(), spec.symbol);
    assert_eq!(v.target_weights(), Some(spec.weights_bps.clone()));
    // 0.1 LP share of a first deposit stays locked (`LP_LOCKED`).
    assert_eq!(v.lp_balance(&creator), seed - 1_000_000);
    assert_eq!(v.pool().assets, seed);
    assert!(v.risk_info().enabled);
    assert!(f.try_create(&creator, &spec, &seed).is_err());
}
