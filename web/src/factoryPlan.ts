export const symbols = ["AAPL", "MSFT", "NVDA", "AMZN", "META", "TSLA", "GOOGL"] as const;
export type Weights = Record<string, number>;
export type Plan = {
  symbol: string;
  components: string[];
  weights_bps: number[];
  fee_bps: number;
  rebalance_interval: number;
  seed_usdc: number;
};
export const presets = [
  { name: "AI", symbol: "sAI", allocations: { NVDA: 5000, MSFT: 3000, GOOGL: 2000 } },
  { name: "Cloud", symbol: "sCLOUD", allocations: { AMZN: 4000, MSFT: 3500, GOOGL: 2500 } },
  { name: "Social", symbol: "sSOCIAL", allocations: { META: 6000, GOOGL: 4000 } },
  { name: "All seven", symbol: "sSEVEN", allocations: equal(symbols) },
] as const;
export function equal(names: readonly string[]): Weights {
  return Object.fromEntries(
    names.map((name, i) => [name, Math.floor(10000 / names.length) + (i < 10000 % names.length ? 1 : 0)]),
  );
}
export function validate(p: Plan): string | null {
  const int = (x: number, low: number, high: number) => Number.isInteger(x) && x >= low && x <= high;
  if (!/^s[A-Z0-9]{2,9}$/.test(p.symbol) || p.symbol === "sMAG7")
    return "Choose 2–9 uppercase letters or digits after s. MAG7 is reserved.";
  if (
    !int(p.components.length, 2, 7) ||
    new Set(p.components).size !== p.components.length ||
    p.components.some((k) => !symbols.some((s) => s === k))
  )
    return "Choose at least two distinct stocks.";
  if (
    p.components.length !== p.weights_bps.length ||
    p.weights_bps.some((b) => !int(b, 1, 9999)) ||
    p.weights_bps.reduce((a, b) => a + b, 0) !== 10000
  )
    return "Weights must be positive and add up to 100%.";
  if (!int(p.fee_bps, 0, 100)) return "Base fee must be 0–100 basis points.";
  if (!int(p.rebalance_interval, 86400, 365 * 86400) || p.rebalance_interval % 86400 !== 0)
    return "Choose a rebalance interval between 1 and 365 days.";
  if (!int(p.seed_usdc, 25, 1000000)) return "Seed with 25–1,000,000 whole test USDC.";
  return null;
}
export function callArgs(plan: Plan, creator: string) {
  const problem = validate(plan);
  if (problem) throw new Error(problem);
  const { seed_usdc, rebalance_interval, ...fields } = plan;
  return {
    creator,
    spec: { ...fields, rebalance_interval: BigInt(rebalance_interval) },
    seed: BigInt(seed_usdc) * 10000000n,
  };
}
