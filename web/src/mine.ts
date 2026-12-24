// One's own mix of the seven stocks (contracts/basket, deployments/basket-testnet.json): where it
// is kept, how it is read, and what its page needs from the chain.
import { useCallback, useEffect, useState } from "react";
import file from "../../deployments/basket-testnet.json";
import { explainError, reader } from "./chain";
import { PRODUCTS, type Product } from "./products";

/** MyBasket's contract. */
export const BASKET: string = file.basket;
/** The page of one's own mix: `#market/MY`. */
export const MY = "MY";
/** The stocks a mix is made of, in the contract's order: each a product that follows one stock. */
export const SINGLES: Product[] = file.vaults.flatMap((v) => PRODUCTS.find((p) => p.vault === v.vault) ?? []);
/** A single-stock vault takes orders of $1 to $1,000 (tools/products.mjs), 7 decimals. */
export const MIN_ORDER = 10_000_000n;
export const MAX_ORDER = 10_000_000_000n;

/** A stock of a mix: its product and its share, in hundredths of a percent. */
export type MixPart = { p: Product; bps: number };
export type MyMix = { name: string; parts: MixPart[] };

export async function readMix(owner: string): Promise<MyMix | null> {
  const got = (await (await reader(BASKET)).mix({ owner })).result as { name: string; parts: { vault: string; bps: number }[] } | undefined | null;
  if (!got) return null;
  return { name: String(got.name), parts: got.parts.flatMap((x) => { const p = SINGLES.find((s) => s.vault === x.vault); return p ? [{ p, bps: Number(x.bps) }] : []; }) };
}

// One mix per account, kept for every page that shows it.
let known: { owner: string; mix: MyMix | null } | null = null;
// Whose mix has been read from the contract in this visit; a remembered one is shown meanwhile.
let read: string | null = null;
const heard = new Set<() => void>();
// The mix as this device last saw it, so its page opens with its name and stocks in place (a
// per-viewer hint: the contract's answer replaces it as soon as it is in).
const HINT = "orbit7.mix";
function remember(owner: string, mix: MyMix | null) {
  try { localStorage.setItem(HINT, JSON.stringify({ owner, mix: mix && { name: mix.name, parts: mix.parts.map((x) => [x.p.vault, x.bps]) } })); } catch { /* storage off */ }
}
function recall(owner: string): { owner: string; mix: MyMix | null } | null {
  try {
    const j = JSON.parse(localStorage.getItem(HINT) ?? "null") as { owner: string; mix: { name: string; parts: [string, number][] } | null } | null;
    if (!j || j.owner !== owner) return null;
    return { owner, mix: j.mix && { name: String(j.mix.name), parts: j.mix.parts.flatMap(([vault, bps]) => { const p = SINGLES.find((s) => s.vault === vault); return p ? [{ p, bps: Number(bps) }] : []; }) } };
  } catch { return null; }
}
/** The account's mix as just read, or as just saved. */
export function noteMix(owner: string, mix: MyMix | null) {
  known = { owner, mix };
  read = owner;
  remember(owner, mix);
  heard.forEach((f) => f());
}

/** `owner`'s mix: undefined until it is read, null when they have none. */
export function useMyMix(owner: string | undefined): { mix: MyMix | null | undefined; reload: () => Promise<void> } {
  const [, tick] = useState(0);
  const reload = useCallback(async () => {
    if (!owner) return;
    try {
      noteMix(owner, await readMix(owner));
    } catch (e) {
      console.warn("mix read failed, keeping the last one:", explainError(e));
    }
  }, [owner]);
  useEffect(() => {
    const f = () => tick((n) => n + 1);
    heard.add(f);
    return () => { heard.delete(f); };
  }, []);
  useEffect(() => { if (owner && read !== owner) void reload(); }, [owner, reload]);
  if (owner && known?.owner !== owner) known = recall(owner) ?? known;
  return { mix: owner && known?.owner === owner ? known.mix : undefined, reload };
}

// The stocks the editor opens with, when it is reached from a basket's own page.
let from: string[] | null = null;
export const startFrom = (symbols: string[]) => { from = symbols; };
export const takeStart = () => { const s = from; from = null; return s; };

/** What the account has of one stock of its mix: tokens, their worth in dollars (7 decimals) at the
 * vault's price now, and its open order on that vault, if any. */
export type Held = { p: Product; shares: bigint; value: bigint; order: { buy: boolean; amount: bigint } | null; ready: boolean };

export async function readHeld(owner: string, parts: Product[]): Promise<Held[]> {
  return Promise.all(parts.map(async (p) => {
    const v = await reader(p.vault);
    const [bal, order, nav] = await Promise.all([v.balance({ id: owner }), v.order({ user: owner }), v.nav_info()]);
    const shares = bal.result as bigint;
    const o = (order.result ?? null) as { buy: boolean; amount: bigint } | null;
    const ready = o ? ((await v.order_ready({ user: owner })).result as boolean) : false;
    return { p, shares, value: (shares * (nav.result.nav as bigint)) / 100_000_000n, order: o, ready };
  }));
}
