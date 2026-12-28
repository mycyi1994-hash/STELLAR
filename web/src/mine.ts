// One's own mix of our single stocks, the demo's among them (contracts/basket, deployments/basket-testnet.json): where it
// is kept, how it is read, and what its page needs from the chain.
import { useCallback, useEffect, useState } from "react";
import { Address, scValToNative, xdr } from "@stellar/stellar-sdk";
import file from "../../deployments/basket-testnet.json";
import { explainError, reader, server } from "./chain";
import { DEMO, PRODUCTS, type Product } from "./products";

/** MyBasket's contract. */
export const BASKET: string = file.basket;
/** The ones before it, whose mixes it does not have, the newest first. */
const BEFORE: string[] = file.previous.slice(0, 2).map((x) => x.basket);
/** The page of one's own mix: `#market/MY`. */
export const MY = "MY";
/** The stocks a mix is made of, in the contract's order: each a product that follows one stock. */
export const SINGLES: Product[] = file.vaults.flatMap((v) => PRODUCTS.find((p) => p.vault === v.vault) ?? DEMO.find((p) => p.vault === v.vault) ?? []);
/** The one that follows `symbol`. */
export const singleFor = (symbol: string): Product | undefined => SINGLES.find((s) => s.key === symbol);
/** A single-stock vault takes orders of $1 to $1,000 (tools/products.mjs), 7 decimals. */
export const MIN_ORDER = 10_000_000n;
export const MAX_ORDER = 10_000_000_000n;

/** A stock of a mix: its product and its share, in hundredths of a percent. */
export type MixPart = { p: Product; bps: number };
export type MyMix = { name: string; parts: MixPart[] };

export async function readMix(owner: string, basket = BASKET): Promise<MyMix | null> {
  const got = (await (await reader(basket)).mix({ owner })).result as { name: string; parts: { vault: string; bps: number }[] } | undefined | null;
  if (!got) return null;
  return { name: String(got.name), parts: got.parts.flatMap((x) => { const p = SINGLES.find((s) => s.vault === x.vault); return p ? [{ p, bps: Number(x.bps) }] : []; }) };
}

/** The mix `owner` had on a deployment before this one, to start from again; null if none. */
export async function readOldMix(owner: string): Promise<MyMix | null> {
  for (const b of BEFORE) { const mix = await readMix(owner, b); if (mix) return mix; }
  return null;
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

/** What the account has of one stock of its mix: tokens, their worth in dollars (7 decimals) at the
 * vault's price now, and its open order on that vault, if any. */
export type Held = { p: Product; shares: bigint; value: bigint; order: { buy: boolean; amount: bigint } | null; ready: boolean };

const entry = (vault: string, kind: "Balance" | "Order", who: string) => xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({
  contract: new Address(vault).toScAddress(), key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol(kind), new Address(who).toScVal()]), durability: xdr.ContractDataDurability.persistent,
}));
// Each vault's price, asked again after twenty seconds: with orders open the page looks every six.
const navs = new Map<string, { at: number; nav: Promise<bigint> }>();
function navOf(vault: string): Promise<bigint> {
  const had = navs.get(vault);
  if (had && Date.now() - had.at < 20_000) return had.nav;
  const nav = reader(vault).then(async (v) => (await v.nav_info()).result.nav as bigint);
  nav.catch(() => navs.delete(vault));
  navs.set(vault, { at: Date.now(), nav });
  return nav;
}

/** The balances and the open orders are read together, as entries of the ledger: twelve stocks are one request. */
export async function readHeld(owner: string, parts: Product[]): Promise<Held[]> {
  const [{ entries }, prices] = await Promise.all([
    server.getLedgerEntries(...parts.flatMap((p) => [entry(p.vault, "Balance", owner), entry(p.vault, "Order", owner)])),
    Promise.all(parts.map((p) => navOf(p.vault))),
  ]);
  const got = new Map(entries.flatMap((e) => {
    if (e.val.type !== "contractData") return [];
    const d = e.val.contractData;
    return [[`${Address.fromScAddress(d.contract).toString()} ${(scValToNative(d.key) as unknown[])[0]}`, scValToNative(d.val)] as const];
  }));
  return Promise.all(parts.map(async (p, i) => {
    const shares = BigInt((got.get(`${p.vault} Balance`) as bigint | undefined) ?? 0n);
    const o = (got.get(`${p.vault} Order`) ?? null) as { buy: boolean; amount: bigint } | null;
    const ready = o ? ((await (await reader(p.vault)).order_ready({ user: owner })).result as boolean) : false;
    return { p, shares, value: (shares * prices[i]) / 100_000_000n, order: o, ready };
  }));
}
