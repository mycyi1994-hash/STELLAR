// Read-only consumer example. Use 'npm run verify' in sdk/, or copy into any ESM app.
import { Orbit7, SYMBOLS, formatPrice, reasonName, verifyVerdict } from "@orbit7/sdk";

const orbit = new Orbit7({ network: "testnet", rpcUrl: process.env.STELLAR_RPC_URL, timeoutMs: 20_000 });
const [config, clock, guard, nav, feed] = await Promise.all([
  orbit.guard.config(),
  orbit.market.status(),
  orbit.guard.verdict(),
  orbit.index.info(),
  orbit.navfeed.price(),
]);

// Fail closed if this app's expected clock or maximum limits change.
if (config.clock !== orbit.contracts.clock || config.primary === config.check ||
    config.max_age > 300n || config.check_max_age > 172_800n || config.max_gap_bps > 300) {
  throw new Error("Guard deployment differs from consumer policy.");
}
const result = verifyVerdict(guard, config);
console.log("Session", clock.state, "Guard", reasonName(guard.reason), "Consumer", result.reason);
if (result.accepted) {
  console.table(SYMBOLS.map((symbol, i) => ({
    symbol, usd: formatPrice(guard.prices[i]), gapBps: guard.gaps[i],
  })));
} else {
  console.log("Hold the basket until a fresh verification succeeds.");
}
// These observations may be from different ledgers. Never combine them into an executable quote.
console.log("Vault", nav.live ? formatPrice(nav.nav) : "unavailable", "New buys", nav.tradable);
console.log("SEP-40", feed ? formatPrice(feed.price) : "unavailable");
