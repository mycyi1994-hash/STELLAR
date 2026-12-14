//! Test dollar for the Orbit7 demo on Stellar testnet. It has no value.
//!
//! Anyone can take `drip_amount` once per `drip_interval` seconds from the faucet, so a judge can
//! try the whole flow without asking anyone for funds. The admin can mint to seed the LP pool.
//! On mainnet the index vault takes Circle USDC (its Stellar Asset Contract) instead.
#![no_std]

use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, panic_with_error, Address, Env, String,
};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    TooSoon = 1,
}

#[contracttype]
enum Key {
    Admin,
    Drip,
    Interval,
    LastDrip(Address),
}

#[contract]
pub struct TestUsd;

orbit7_sep41::impl_sep41!(TestUsd);

#[contractimpl]
impl TestUsd {
    pub fn __constructor(env: Env, admin: Address, drip_amount: i128, drip_interval: u64) {
        orbit7_sep41::init_metadata(
            &env,
            String::from_str(&env, "Orbit7 Test Dollar"),
            String::from_str(&env, "tUSD"),
            7,
        );
        let s = env.storage().instance();
        s.set(&Key::Admin, &admin);
        s.set(&Key::Drip, &drip_amount);
        s.set(&Key::Interval, &drip_interval);
    }

    /// Send `drip_amount` test dollars to `to`, at most once per `drip_interval` per address.
    /// Anyone may call it for any address, so an app can fund a new passkey account without
    /// asking its owner for a second signature. The dollars have no value.
    pub fn faucet(env: Env, to: Address) -> i128 {
        let interval: u64 = env.storage().instance().get(&Key::Interval).unwrap();
        let now = env.ledger().timestamp();
        let key = Key::LastDrip(to.clone());
        if let Some(last) = env.storage().temporary().get::<Key, u64>(&key) {
            if now < last + interval {
                panic_with_error!(&env, Error::TooSoon);
            }
        }
        env.storage().temporary().set(&key, &now);
        env.storage().temporary().extend_ttl(&key, 20_000, 20_000);
        let amount: i128 = env.storage().instance().get(&Key::Drip).unwrap();
        orbit7_sep41::mint(&env, &to, amount);
        env.storage().instance().extend_ttl(100_000, 500_000);
        amount
    }

    /// Seconds until `who` can use the faucet again (0 = now).
    pub fn faucet_wait(env: Env, who: Address) -> u64 {
        let interval: u64 = env.storage().instance().get(&Key::Interval).unwrap();
        let now = env.ledger().timestamp();
        match env
            .storage()
            .temporary()
            .get::<Key, u64>(&Key::LastDrip(who))
        {
            Some(last) if now < last + interval => last + interval - now,
            _ => 0,
        }
    }

    pub fn drip_amount(env: Env) -> i128 {
        env.storage().instance().get(&Key::Drip).unwrap()
    }

    /// Admin mint, used to seed the demo's LP pool.
    pub fn mint(env: Env, to: Address, amount: i128) {
        let admin: Address = env.storage().instance().get(&Key::Admin).unwrap();
        admin.require_auth();
        orbit7_sep41::mint(&env, &to, amount);
    }

    pub fn total_supply(env: Env) -> i128 {
        orbit7_sep41::total_supply(&env)
    }
}

#[cfg(test)]
mod test {
    extern crate std;
    use super::*;
    use soroban_sdk::testutils::{Address as _, Ledger};

    #[test]
    fn faucet_once_per_interval_and_sep41() {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().set_timestamp(10_000);
        let admin = Address::generate(&env);
        let id = env.register(TestUsd, (admin, 10_000_000_000i128, 86_400u64));
        let c = TestUsdClient::new(&env, &id);
        let a = Address::generate(&env);
        let b = Address::generate(&env);
        assert_eq!(c.faucet(&a), 10_000_000_000);
        assert_eq!(c.try_faucet(&a), Err(Ok(Error::TooSoon.into())));
        assert_eq!(c.faucet_wait(&a), 86_400);
        env.ledger().set_timestamp(10_000 + 86_400);
        c.faucet(&a);
        c.transfer(&a, &b, &5);
        assert_eq!(c.balance(&a), 20_000_000_000 - 5);
        assert_eq!(c.balance(&b), 5);
        assert_eq!(c.decimals(), 7);
        assert_eq!(c.symbol(), String::from_str(&env, "tUSD"));
        assert_eq!(c.total_supply(), 20_000_000_000);
    }

    #[test]
    fn faucet_needs_no_signature_from_the_receiver() {
        let env = Env::default();
        let admin = Address::generate(&env);
        let id = env.register(TestUsd, (admin, 7i128, 86_400u64));
        let c = TestUsdClient::new(&env, &id);
        let a = Address::generate(&env);
        assert_eq!(c.faucet(&a), 7);
        assert!(env.auths().is_empty());
    }
}
