// Where an order for sMAG7 fills: the vault, at the index's price once the guard confirms one, or
// the sMAG7 / USDC pool, at once.
export type Route = "pool" | "vault";

/** The route when the trader has not chosen: the pool when it can fill the order and either the
 * vault cannot fill now or the pool gives at least as much. */
export function bestRoute(live: boolean, vaultOut: bigint | null | undefined, poolOut: bigint | null | undefined): Route {
  if (poolOut == null || poolOut <= 0n) return "vault";
  if (!live || vaultOut == null) return "pool";
  return poolOut >= vaultOut ? "pool" : "vault";
}

/** The least a swap may give before it is refused: half a percent under the quote. */
export const minOut = (quoted: bigint) => (quoted * 995n) / 1000n;
