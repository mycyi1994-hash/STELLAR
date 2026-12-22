// What "Source verified" compares: the record in deployments/registry-testnet.json with three answers
// from the chain.
import registry from "../../deployments/registry-testnet.json" with { type: "json" };

const CONTRACTS = registry.contracts as Record<string, { id: string; wasm: string } | undefined>;
const WASMS = registry.wasms as Record<string, { version: string; hash: string; commit: string }[] | undefined>;

export const REGISTRY = registry.registry;

/** What the record says `name` is, if it is the contract `id`: the wasm it should run, and the
 *  commit CI builds that wasm from. */
export function recorded(name: string, id: string) {
  const c = CONTRACTS[name];
  if (!c || c.id !== id) return null;
  const [wasm, version] = c.wasm.split("@");
  const w = WASMS[wasm]?.find((x) => x.version === version);
  return w ? { wasm, version, hash: w.hash, commit: w.commit } : null;
}

/** Verified only if the name leads to the contract, and the wasm published under the name and the
 *  wasm the contract runs are both the one on record. */
export const matches = (want: { id: string; hash: string }, got: { named: string; published: string; running: string }) =>
  got.named === want.id && got.published === want.hash && got.running === want.hash;
