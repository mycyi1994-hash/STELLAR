//! Shared basket rules for the weighted vault and its factory. Symbol identity is scoped to
//! a creator. Only the original vault gets to use the built-in sMAG7 ticker.
use soroban_sdk::{symbol_short, Env, String, Symbol, Vec};

pub(crate) fn valid(env: &Env, ticker: &String, names: &Vec<Symbol>, weights: &Vec<u32>) -> bool {
    let n = names.len();
    if !(2..=7).contains(&n)
        || n != weights.len()
        || !(3..=10).contains(&ticker.len())
        || *ticker == String::from_str(env, "sMAG7")
    {
        return false;
    }
    let mut bytes = [0u8; 10];
    let t = &mut bytes[..ticker.len() as usize];
    ticker.copy_into_slice(t);
    if t[0] != b's'
        || !t[1..]
            .iter()
            .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit())
    {
        return false;
    }

    let allowed = [
        symbol_short!("AAPL"),
        symbol_short!("MSFT"),
        symbol_short!("NVDA"),
        symbol_short!("AMZN"),
        symbol_short!("META"),
        symbol_short!("TSLA"),
        symbol_short!("GOOGL"),
    ];
    let mut total = 0u32;
    for (i, (name, weight)) in names.iter().zip(weights.iter()).enumerate() {
        if !allowed.contains(&name)
            || names.first_index_of(name) != Some(i as u32)
            || !(1..=10_000).contains(&weight)
        {
            return false;
        }
        // At most seven weights of at most 10,000 each: this never saturates, and a saturated
        // total could not equal 10,000.
        total = total.saturating_add(weight);
    }
    total == 10_000
}
