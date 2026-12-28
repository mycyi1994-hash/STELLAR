// What asking a guard costs, measured now on testnet by simulating the call a lender's contract makes.
// No key, sends nothing.
//
//   npm run cost
import { client, deployment } from "./stellar.mjs";

const d = deployment();
const SEVEN = ["AAPL", "MSFT", "NVDA", "AMZN", "META", "TSLA", "GOOGL"];
const ASKED = [
  ["strict guard", d.contracts.strictGuard, [SEVEN.slice(0, 1), SEVEN.slice(0, 3), SEVEN]],
  ["24/5 guard", d.contracts.guard, [SEVEN.slice(0, 1), SEVEN.slice(0, 3), SEVEN]],
  ["guard over Stellar's oracles", d.open.guard, [["BTC"], ["BTC", "ETH", "XLM"]]],
];
/** The instructions one transaction may use on testnet. */
const LIMIT = 400_000_000;

console.log("| Asked of the | Prices | Instructions | Of a transaction's limit | Entries read | Fee, XLM |\n| --- | --- | --- | --- | --- | --- |");
for (const [name, id, lists] of ASKED) {
  const guard = await client(d, id);
  for (const assets of lists) {
    // `verdict` does the same reads and the same sums as `checked_prices`, and answers at any hour.
    const tx = await guard.verdict({ assets });
    const { instructions, footprint } = tx.simulationData.transactionData.resources;
    const spent = Number(instructions);
    const read = footprint.readOnly.length + footprint.readWrite.length;
    console.log(`| ${name} | ${assets.length} | ${spent.toLocaleString("en-US")} | ${((spent / LIMIT) * 100).toFixed(1)}% | ${read} | ${(Number(tx.simulation.minResourceFee) / 1e7).toFixed(4)} |`);
  }
}
