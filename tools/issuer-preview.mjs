// Build a testnet request without a signing callback or submission.
import { issuerAdapter, legs } from "./issuer-adapter.mjs";
import proof from "../deployments/issuer-testnet.json" with { type: "json" };
const [action, quantity, holder, ...rest] = process.argv.slice(2);
if (rest.length || !["issue", "redeem"].includes(action) || !/^[1-9][0-9]{0,2}$/.test(quantity) || !holder)
  throw Error("Use node tools/issuer-preview.mjs issue|redeem 1..100 G_PUBLIC_ADDRESS");
const adapter = issuerAdapter({ basketId: proof.contract });
const lots = BigInt(quantity);
const { checked } = await adapter.prepare({ action, holder, lots });
const atomicUnits = legs().map((leg) => ({ token: leg.token, amount: leg.units * lots }));
console.log(
  JSON.stringify(
    { network: "testnet", submission: false, basket: proof.contract, atomicUnits, ...checked },
    (_, v) => (typeof v === "bigint" ? v.toString() : v),
    2,
  ),
);
