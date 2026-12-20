import { StrKey } from "@stellar/stellar-sdk";
import type { Plan } from "./factoryPlan";

export type Identity = { creator: string; symbol: string };
export type VaultKey = Identity & { vault: string };
export type Launch = VaultKey & { seed: bigint; tx: string; ledger: number; at: string };
export type Library = { saved: VaultKey[]; recent: VaultKey[] };
export const registryRoute = "#studio/factory/explore";
export const builderRoute = "#studio/factory";
export const maxPlanBytes = 16 * 1024;
export const forWallet = (factory: string, wallet?: string) =>
  "orbit7.vaults.v1." + factory + "." + (wallet || "guest");

export function identity(creator: string, symbol: string): Identity {
  if (typeof creator !== "string" || !(StrKey.isValidEd25519PublicKey(creator) || StrKey.isValidContract(creator)))
    throw Error("Check the creator’s public Stellar address.");
  if (typeof symbol !== "string" || !/^s[A-Z0-9]{2,9}$/.test(symbol) || symbol === "sMAG7")
    throw Error("Use a custom ticker such as sAI. Open sMAG7 in Market.");
  return { creator, symbol };
}

export function vaultRoute(key: Identity) {
  const { creator, symbol } = identity(key.creator, key.symbol);
  return builderRoute + "/" + creator + "/" + symbol;
}
export function readRoute(h: string): Identity | "directory" | "build" | "invalid" {
  if (h === registryRoute) return "directory";
  if (h === "#studio" || h === builderRoute || h === builderRoute + "/") return "build";
  // Only #studio/factory/<creator>/<ticker> is a vault link. Any other Studio path is not a broken
  // vault: Studio sends it to Build (the hash may still read "#studio/xyz" for this one render).
  if (!/^#studio\/factory\//i.test(h)) return "build";
  const m = /^#studio\/factory\/([A-Z2-7]{56})\/(s[A-Z0-9]{2,9})$/.exec(h);
  if (!m) return "invalid";
  try {
    return identity(m[1], m[2]);
  } catch {
    return "invalid";
  }
}

export function deserialize(raw: string | null): Library {
  const parse = (items: unknown, count: number): VaultKey[] => {
    const found = new Map<string, VaultKey>();
    if (Array.isArray(items))
      for (const item of items.slice(0, count)) {
        try {
          const key = identity(item.creator, item.symbol);
          if (typeof item.vault === "string" && StrKey.isValidContract(item.vault))
            found.set(vaultRoute(key), { ...key, vault: item.vault });
        } catch {
          /* Skip a corrupt entry without hiding good ones. */
        }
      }
    return Array.from(found.values());
  };
  try {
    const { saved, recent } = JSON.parse(raw ?? "{}");
    return { saved: parse(saved, 50), recent: parse(recent, 12) };
  } catch {
    return { saved: [], recent: [] };
  }
}

export type Change = "visit" | "toggle" | "clear";
export function editLibrary(source: Library, change: Change, entry?: VaultKey): Library {
  if (change === "clear") return { ...source, recent: [] };
  if (!entry) throw Error("Missing vault");
  const other = (key: Identity) => entry.creator !== key.creator || entry.symbol !== key.symbol;
  const current = { ...identity(entry.creator, entry.symbol), vault: entry.vault };
  if (!StrKey.isValidContract(current.vault)) throw Error("Invalid vault address.");
  if (change === "visit") return { ...source, recent: [current, ...source.recent.filter(other)].slice(0, 12) };
  const rest = source.saved.filter(other);
  if (rest.length !== source.saved.length) return { ...source, saved: rest };
  if (rest.length >= 50) throw Error("Remove a saved vault before adding another. You can save up to 50.");
  return { ...source, saved: [current, ...rest] };
}

export function decodePlan(text: string, validate: (plan: Plan) => string | null): Plan {
  if (new TextEncoder().encode(text).length > maxPlanBytes) throw Error("Use a JSON plan of 16 KB or less.");
  let p;
  try {
    p = JSON.parse(text);
  } catch {
    throw Error("The selected file is not valid JSON.");
  }
  if (
    !p ||
    typeof p !== "object" ||
    Array.isArray(p) ||
    Object.keys(p).sort().join(",") !== "components,fee_bps,rebalance_interval,seed_usdc,symbol,weights_bps" ||
    !Array.isArray(p.components) ||
    !Array.isArray(p.weights_bps) ||
    typeof p.symbol !== "string"
  )
    throw Error("Choose a plan exported by Orbit7 Factory.");
  const error = validate(p);
  if (error) throw Error(error);
  return p;
}

export async function within<T>(work: Promise<T>, ms = 25_000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, fail) => {
        timer = setTimeout(() => fail(Error("The testnet is taking too long. Retry the read.")), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** Read "<creator address> <ticker>" typed into the directory filter: the lookup for vaults that are
 * no longer in the recent-launch window. The ticker may omit its "s" prefix. Anything else is null. */
export function parseLookup(text: string): Identity | null {
  const [creator, ticker, ...rest] = text.trim().split(/\s+/);
  if (!creator || !ticker || rest.length) return null;
  const upper = ticker.toUpperCase();
  const symbol = upper.startsWith("S") && /^S[A-Z0-9]{2,9}$/.test(upper) ? "s" + upper.slice(1) : "s" + upper;
  try {
    return identity(creator.toUpperCase(), symbol);
  } catch {
    return null;
  }
}

/** Scale basis-point weights to add up to exactly 10,000, keeping their proportions. Rounding
 * leftovers go to the largest remainders (then the larger weight), so the result is deterministic.
 * All-zero input stays as is. */
export function fitWeights(weights: Record<string, number>): Record<string, number> {
  const keys = Object.keys(weights);
  const total = keys.reduce((sum, k) => sum + Math.max(0, weights[k]), 0);
  if (!total) return { ...weights };
  const exact = keys.map((k) => (Math.max(0, weights[k]) * 10000) / total);
  const out = exact.map(Math.floor);
  let left = 10000 - out.reduce((a, b) => a + b, 0);
  const rest = (i: number) => exact[i] - out[i];
  const order = keys.map((_, i) => i).sort((a, b) => rest(b) - rest(a) || exact[b] - exact[a] || a - b);
  for (let n = 0; left > 0; n++, left--) out[order[n % order.length]]++;
  return Object.fromEntries(keys.map((k, i) => [k, out[i]]));
}
