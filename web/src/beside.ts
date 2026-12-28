// A price-bin pool keeps sixteen bins to a storage entry, and a transaction may touch only the entries
// its simulation named. A trade that lands in between can carry the price into the next entry, and the
// call then stops. (Found by the load test of 28 Dec 2026, docs/stress.md.) So a transaction that
// writes one names the entries on both sides of it too.
import { xdr } from "@stellar/stellar-sdk";

/** What an entry of sixteen bins takes, with room: 1,888 bytes on testnet. */
export const CHUNK_BYTES = 2_000;

/** The bin entries beside those in `named` that are not named yet. */
export function besideBins(named: xdr.LedgerKey[]): xdr.LedgerKey[] {
  const known = new Set(named.map((k) => k.toXDR("base64")));
  const out: xdr.LedgerKey[] = [];
  for (const k of named) {
    if (k.type !== "contractData") continue;
    const { contract, key, durability } = k.contractData;
    if (key.type !== "scvVec" || key.vec?.length !== 2) continue;
    const [name, n] = key.vec;
    if (name.type !== "scvSymbol" || String(name.sym) !== "Chunk" || n.type !== "scvI32") continue;
    for (const next of [n.i32 - 1, n.i32 + 1]) {
      const beside = xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({ contract, key: xdr.ScVal.scvVec([name, xdr.ScVal.scvI32(next)]), durability }));
      const id = beside.toXDR("base64");
      if (known.has(id)) continue;
      known.add(id);
      out.push(beside);
    }
  }
  return out;
}
