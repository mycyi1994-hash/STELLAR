// Compile-only smoke check against the package's exported types.
import { Orbit7, type VerifiedVault, type WeightedRisk, type Symbol } from "@orbit7/sdk";
export async function inspect(
  orbit: Orbit7,
  creator: string,
  symbol: string,
  vault: string,
  relay: string,
  basket: string,
) {
  const product: VerifiedVault = await orbit.factory.verify(creator, symbol, vault);
  const risk: WeightedRisk = await orbit.index.risk(product.vault);
  const targets: Symbol[] = product.config.components;
  const health = await orbit.quorum.health(relay, 300n);
  const coverage = await orbit.backing.reserves(basket);
  const lots: bigint = coverage.lots;
  const elapsed: bigint | null = health.age;
  return { risk, targets, lots, elapsed };
}
