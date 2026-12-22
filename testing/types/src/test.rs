extern crate std;

use soroban_sdk::xdr::{Limits, ReadXdr, ScSpecEntry, ScSpecTypeDef};
use std::{
    format,
    string::{String, ToString},
    vec::Vec,
};

/// A field's type as the wire has it. A type of ours is known there by its name, which a copy may
/// change (`Ratio`, `Split`); its fields are compared in their own right.
fn shape(t: &ScSpecTypeDef) -> String {
    match t {
        ScSpecTypeDef::Udt(_) => "one of ours".to_string(),
        ScSpecTypeDef::Vec(v) => format!("Vec<{}>", shape(&v.element_type)),
        ScSpecTypeDef::Option(o) => format!("Option<{}>", shape(&o.value_type)),
        other => format!("{other:?}"),
    }
}

/// A struct's fields, each with its type, from the description the contract publishes.
fn fields(spec: &[u8]) -> Vec<(String, String)> {
    let Ok(ScSpecEntry::UdtStructV0(s)) = ScSpecEntry::from_xdr(spec, Limits::none()) else {
        panic!("not a struct");
    };
    s.fields
        .iter()
        .map(|f| (f.name.to_utf8_string_lossy(), shape(&f.type_)))
        .collect()
}

/// Every type after the first has the first one's fields.
macro_rules! same {
    ($first:ty, $($copy:ty),+ $(,)?) => {{
        let first = fields(&<$first>::spec_xdr());
        assert!(!first.is_empty());
        $(assert_eq!(fields(&<$copy>::spec_xdr()), first, "{}", stringify!($copy));)+
    }};
}

#[test]
fn every_copy_of_a_type_that_crosses_a_call_is_the_same_on_the_wire() {
    // The clock's answer, read by the guard and passed on in its verdict.
    same!(
        orbit7_clock::MarketStatus,
        orbit7_always::MarketStatus,
        orbit7_guard::MarketStatus,
        orbit7_index::MarketStatus,
        orbit7_navfeed::MarketStatus,
        orbit7_replay::MarketStatus,
        orbit7_stage::MarketStatus,
    );
    // The guard's answer, read by the vault, NavFeed and the replay.
    same!(
        orbit7_guard::Verdict,
        orbit7_index::Verdict,
        orbit7_navfeed::Verdict,
        orbit7_replay::Verdict,
    );
    // A price source's answer, read by the guard.
    same!(
        orbit7_signed::Quote,
        orbit7_guard::Quote,
        orbit7_oracle::Quote,
        orbit7_replay::Quote,
        orbit7_stage::Quote,
        orbit7_witness::Quote,
        orbit7_test_feed::Quote,
    );
    // SEP-40's record, as the guard reads the dollar's and as NavFeed gives a pool.
    same!(
        orbit7_guard::PriceData,
        orbit7_navfeed::PriceData,
        orbit7_stage::PriceData,
        orbit7_test_feed::PriceData,
    );
    // The vault's answer, read by NavFeed.
    same!(orbit7_index::NavInfo, orbit7_navfeed::NavInfo);
    // The split the guard has applied, read by NavFeed.
    same!(orbit7_guard::Scales, orbit7_navfeed::Scales);
    same!(orbit7_guard::Ratio, orbit7_navfeed::Split);
}
