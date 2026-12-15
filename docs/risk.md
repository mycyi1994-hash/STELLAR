# LP exposure and hedge replay

Open **Studio → LP risk** (`#studio/risk`). The page is read-only. It never signs an order, changes deployed settings or opens a hedge.

## Try three comparisons

1. Select **Example**, set claims to 80% and hedge coverage to zero. A 125% rise in the basket consumes all $100,000 of LP equity. A larger rise leaves a deficit. Increase coverage and watch how the combined result changes. The vault still has exactly the same assets.
2. Open **Factory**, set a valid custom basket, then click **Stress test**. The simulator uses that tab's saved weights, seed, rebalance interval and base fee. Claims are hypothetical. A new vault starts with no claims. Set the feed gap to 3% and observe the smaller issuance limit.
3. Select **Testnet pool** to read holder claims and LP equity from the running sMAG7 pool. The read time and guard status appear under the balances. The simulator projects those balances onto the same historical price window. A missing snapshot disables this option. A pool with no outstanding claims has zero directional P&L.

The chart compares raw vault P&L to a combined position with an assumed external hedge. Hover or touch to inspect a mark. Download a CSV for the full series. The stress table shows ending equity instead of P&L.

## What the vault enforces

The [weighted vault](../contracts/weighted/src/risk.rs) activates this policy once during weighted launch. The existing sMAG7 deployment keeps its flat fee and fixed issuance cap. Call `risk_info()` on a weighted vault to see the current policy, including the reserve in seven-decimal dollar units.

- Every fill recomputes the limit from the guard's largest component gap. The issuance cap is `floor(base_cap_bps × (600 − min(gap_bps, 300)) / 600)`. With a factory cap of 8,000 bps, the limit falls from 80% to 40% of LP equity. PriceGuard separately refuses a gap above its limit.
- A buy adds a surcharge to the base fee. Compute capacity in dollar units by multiplying LP equity by the issuance cap, rounding down. Utilization is outstanding claims divided by capacity, rounded down to basis points and capped at 10,000. The surcharge is `floor(utilization_bps² / 1,000,000)` bps, at most 100. Empty pools have zero utilization. Sells pay the base rate. A quote is indicative until settlement.
- The vault withholds 20% of each fee while claims remain. The reserve stays inside vault assets, available to pay holders. LP share pricing, withdrawals and issuance capacity exclude this amount. The reserve cannot exceed assets less claims or go below zero. A draw on the reserve is reflected at each fill. When claims reach zero, all remaining reserve becomes LP equity. No administrator can transfer the reserve.
- A buy that would put outstanding claims over the current limit is fully refunded without a fee. Withdrawals remain subject to the original hard cap. Pending buy balances never count as capital. A falling cap does not liquidate existing positions. Redemptions still pay pro rata if assets fall short.
- The UI's policy panel models one buy at a fixed $100 NAV. It uses $1,000 for Example and Testnet pool. For drafts it uses 10% of the seed rounded down to whole dollars, up to $1,000. It checks capacity in integer USDC units, assuming all other guard checks pass. Actual prices, rounding and earlier settlements can change the result.

## What the replay measures

[Source rounds](../tools/data/feed-history.json) come from the seven Chainlink tokenized equity NAV feeds on Base collected by [the historical reader](../tools/history.mjs). The fixed sample spans two weeks of feed hours starting November 30, 2026. The 238 hourly marks run from 02:00 UTC on November 30 through 00:00 UTC on December 12. Each week begins one hour after reopening. The script takes the latest round at or before each mark and requires a round from the current session. The chart connects marks across the shaded weekend for visual continuity. There are no weekend observations.

The equal-weight basket buys the same dollar amount of each stock at the first mark. A draft uses the chosen weights and rebalances at the first recorded price at or after each minimum interval. The model assumes execution at those prices and omits verification against the second feed. It measures index movement, independent of whether a specific order could settle. A real rebalance requires a contract call with a passing guard.

For initial holder claims C, long hedge H and basket price ratio R, vault P&L equals C × (1 − R). Combined P&L adds H × (R − 1) and subtracts costs. Trading cost covers the opening hedge, its exit value and both sides of intermediate rebalance trades. Financing uses simple interest on opening hedge principal for elapsed seconds divided by 365 days. The stress table models a single shock without rebalancing.

The external hedge assumes perfect tracking and separately funded collateral. It provides no on-chain insurance. The model omits trading revenue, changing share supply, distributions, slippage beyond the selected friction, margin calls and liquidation. Negative values quantify a shortfall. These results cannot establish expected returns or future solvency.

## Reproduce

From the repository root run the following commands.

```sh
# Verify the bundled hourly history against the original data and test simulator math
node --experimental-strip-types --test web/tests/risk.test.mjs
# Rebuild the compact history after inspecting changes to the original rounds
node web/scripts/risk-history.mjs
# Exercise the actual vault through Soroban host tests
cargo test -p orbit7-weighted
```
