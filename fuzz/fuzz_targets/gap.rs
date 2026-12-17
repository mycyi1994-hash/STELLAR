//! PriceGuard's gap between a price and its check, exact against wide arithmetic.
//!
//! Found by this target: when |price - check| * 10_000 overflows i128 (a price gap above about
//! 1.7e26 dollars) `gap_bps` used to panic on the overflow check. It now saturates to `u32::MAX`,
//! which every limit refuses, and the guard contract fails such a price with `Error::Overflow`
//! (`a_gap_too_large_to_compute_panics_and_refuses`). Past that bound this target checks the
//! saturation; below it, the exact value.
#![no_main]
use libfuzzer_sys::fuzz_target;
use orbit7_guard::gap_bps;

fuzz_target!(|x: (i128, i128)| {
    // Any positive price; checks up to 2^100 (a real one is under 10^20).
    let price = x.0.checked_abs().unwrap_or(1).max(1);
    let check = ((x.1.unsigned_abs() % (1u128 << 100)) as i128).max(1);
    if (price - check)
        .checked_abs()
        .and_then(|d| d.checked_mul(10_000))
        .is_none()
    {
        assert_eq!(
            gap_bps(price, check),
            u32::MAX,
            "price {price} check {check}"
        );
        return;
    }
    let g = gap_bps(price, check);
    // Reference: |price - check| * 10_000 / check, computed without overflow and saturated to u32.
    let diff = (price - check).unsigned_abs();
    let check = check as u128;
    let whole = diff / check;
    let want = if whole > u32::MAX as u128 / 10_000 + 1 {
        u32::MAX
    } else {
        let r = whole * 10_000 + (diff % check) * 10_000 / check;
        r.min(u32::MAX as u128) as u32
    };
    assert_eq!(g, want, "price {price} check {check}");
});
