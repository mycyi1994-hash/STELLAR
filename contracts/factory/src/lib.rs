//! Immutable factory for Orbit7 vaults. The creator controls the new vault's pause switch,
//! never its price guard, accepted dollar, WASM, exposure cap or settlement delay.
#![no_std]
use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype,
    panic_with_error, xdr::ToXdr, Address, BytesN, ContractExecutable, Env, String, Symbol, Vec,
};

#[path = "../../weighted/src/basket.rs"]
mod basket;

const USDC: i128 = 10_000_000;
const DAY: u64 = 86_400;

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct FactoryConfig {
    pub vault_hash: BytesN<32>,
    pub guard: Address,
    pub usd: Address,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct IndexSpec {
    pub symbol: String,
    pub components: Vec<Symbol>,
    pub weights_bps: Vec<u32>,
    pub fee_bps: u32,
    pub rebalance_interval: u64,
}

// Keep the vault constructor's wire schema here to avoid linking vault entrypoints into the
// factory WASM. The WASM integration test invokes the real vault constructor.
#[contracttype]
#[derive(Clone)]
struct VaultConfig {
    pub admin: Address,
    pub usd: Address,
    pub guard: Address,
    pub components: Vec<Symbol>,
    pub launch_nav: i128,
    pub fee_bps: u32,
    pub fill_delay: u64,
    pub max_trade: i128,
    pub cap_bps: u32,
    pub rebalance_interval: u64,
}

#[contractclient(name = "VaultClient")]
pub trait Vault {
    fn start_weighted(env: Env, symbol: String, weights_bps: Vec<u32>);
    fn lp_deposit(env: Env, user: Address, usd_in: i128) -> i128;
}

#[contracttype]
enum Key {
    Config,
    Entry(Address, String),
}

#[contractevent(topics = ["created"], data_format = "vec")]
pub struct Created {
    #[topic]
    pub creator: Address,
    #[topic]
    pub vault: Address,
    pub symbol: String,
    pub seed: i128,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    BadSpec = 201,
    BadSeed = 202,
    Duplicate = 203,
    InvalidTemplate = 204,
    Overflow = 90,
}

fn config(env: &Env) -> FactoryConfig {
    env.storage()
        .instance()
        .get(&Key::Config)
        .unwrap_or_else(|| panic_with_error!(env, Error::InvalidTemplate))
}

#[contract]
pub struct IndexFactory;

#[contractimpl]
impl IndexFactory {
    pub fn __constructor(env: Env, cfg: FactoryConfig) {
        if cfg.usd == cfg.guard || cfg.vault_hash == BytesN::from_array(&env, &[0; 32]) {
            panic_with_error!(&env, Error::InvalidTemplate);
        }
        env.storage().instance().set(&Key::Config, &cfg);
        env.storage().instance().extend_ttl(100_000, 500_000);
    }

    pub fn config(env: Env) -> FactoryConfig {
        config(&env)
    }

    /// The same ticker can be used by different creators. Verify the pair or the vault ID.
    pub fn lookup(env: Env, creator: Address, symbol: String) -> Option<Address> {
        env.storage().persistent().get(&Key::Entry(creator, symbol))
    }

    /// Atomically deploy, start from live prices, and seed the pool with the creator's test USDC.
    /// A failed guard, transfer, or authorization rolls back the deployment as well as the registry.
    pub fn create(env: Env, creator: Address, spec: IndexSpec, seed: i128) -> Address {
        creator.require_auth();
        if !basket::valid(&env, &spec.symbol, &spec.components, &spec.weights_bps)
            || spec.fee_bps > 100
            || !(DAY..=365 * DAY).contains(&spec.rebalance_interval)
            || !spec.rebalance_interval.is_multiple_of(DAY)
        {
            panic_with_error!(&env, Error::BadSpec);
        }
        if !(25 * USDC..=1_000_000 * USDC).contains(&seed) || seed % USDC != 0 {
            panic_with_error!(&env, Error::BadSeed);
        }
        let entry = Key::Entry(creator.clone(), spec.symbol.clone());
        if env.storage().persistent().has(&entry) {
            panic_with_error!(&env, Error::Duplicate);
        }
        let cfg = config(&env);
        let args = VaultConfig {
            admin: creator.clone(),
            guard: cfg.guard,
            usd: cfg.usd,
            components: spec.components,
            launch_nav: 100 * 100_000_000,
            fee_bps: spec.fee_bps,
            fill_delay: 20,
            max_trade: 1_000 * USDC,
            cap_bps: 8_000,
            rebalance_interval: spec.rebalance_interval,
        };
        let salt = env
            .crypto()
            .sha256(&(creator.clone(), spec.symbol.clone()).to_xdr(&env));
        let id = env
            .deployer()
            .with_current_contract(salt)
            .deploy_contract(ContractExecutable::Wasm(cfg.vault_hash), (args,));
        let child = VaultClient::new(&env, &id);
        child.start_weighted(&spec.symbol, &spec.weights_bps);
        child.lp_deposit(&creator, &seed);

        env.storage().persistent().set(&entry, &id);
        env.storage()
            .persistent()
            .extend_ttl(&entry, 100_000, 500_000);
        env.storage().instance().extend_ttl(100_000, 500_000);
        env.events().publish_event(&Created {
            creator,
            vault: id.clone(),
            symbol: spec.symbol,
            seed,
        });
        id
    }
}

#[cfg(test)]
mod test;
