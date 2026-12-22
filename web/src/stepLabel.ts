/** What each scripted guard step (deployments/scenarios-testnet.json) did, in plain words. Keyed by the
 * step's own text, never by its position: a step added to tools/scenarios.mjs must not shift the
 * labels after it. A step without a label shows its own text, and scenarioLabels.test.mjs fails. */
const LABELS: Record<string, string> = {
  "1. a price from before the session opened": "Price from before the open",
  "2. fresh prices, all three agree": "All sources agree",
  "3. Coinbase 10% away on NVDA (regular hours)": "Coinbase 10% off, regular hours",
  "3. Coinbase 10% away on NVDA (outside regular hours)": "Coinbase 10% off, after hours",
  "4. all three sources apart on NVDA": "All three apart",
  "6. no confirmation for 65s": "No price for 65 s",
  "7. Coinbase silent, the others confirmed (regular hours)": "Coinbase down, regular hours",
  "7. Coinbase silent, the others confirmed (outside regular hours)": "Coinbase down, after hours",
  "Coinbase confirmed again": "Coinbase back",
  "8. a buy past the exposure cap": "Over the holding cap",
  "9. a $250 order above the $200 limit": "$250 order, $200 max",
  "a 50-cent order below the $1 minimum": "50-cent order, $1 min",
  "10. USDC at $0.96 on the dollar oracle": "USDC at $0.96",
  "11. USDC back at $1": "USDC back at $1",
  "12. the Arbitrum relay is handed to the primary's key: it loses its vote": "Arbitrum feed swapped",
  "13. the Binance relay is rotated too": "Binance feed swapped",
  "14. both relayers are put back": "Feeds restored",
};
// The same read is scripted twice; its answer says which.
const ASKED: Record<string, string> = { PriceMismatch: "An app asks: sources apart", DollarOffPeg: "An app asks: USDC at $0.96" };

export function stepLabel({ step, got }: { step: string; got: string }): string | null {
  const text = step.trim();
  // The limit in the text is the one that run used: a 3% recording keeps saying 3%.
  const back = /^5\. sources back within ([\d.]+%)$/.exec(text);
  if (back) return "Back within " + back[1];
  // `checked_prices` was `prices` before the guard took SEP-40's own `prices`
  if (/^guard\.(checked_)?prices\(\)/.test(text)) return ASKED[got.split(" ").at(-1) ?? ""] ?? null;
  return LABELS[text] ?? null;
}
