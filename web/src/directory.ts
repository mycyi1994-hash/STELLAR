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
