// Re-capture test/recording.json from the current testnet deployment: `npm run record` (after `npm run build`).
// The file is for interface examples and repeatable tests; it carries no authority as a quote.
import { writeFileSync } from "node:fs";
import { Orbit7 } from "../dist/index.js";

const sdk = new Orbit7();
const [status, price, verdict, config, nav, sep, assets, pool] = await Promise.all([
  sdk.market.status(), sdk.guard.price("AAPL"), sdk.guard.verdict(), sdk.guard.config(),
  sdk.index.info(), sdk.navfeed.price(), sdk.index.components(), sdk.index.pool(),
]);
if (!nav.live || !price || !sep) throw new Error("NAV is not live right now; record during market hours.");
const out = { capturedAt: new Date().toISOString(), status, price, verdict, config, nav, sep, assets, pool };
const text = JSON.stringify(out, (_, v) => typeof v === "bigint" ? v.toString() : v, 2) + "\n";
writeFileSync(new URL("./recording.json", import.meta.url), text);
console.log("recorded", out.capturedAt, "vault NAV", nav.nav.toString());
