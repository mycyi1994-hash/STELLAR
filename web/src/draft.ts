// The basket being made or changed, before it is saved: which stocks, what share each, its name and
// the dollars to put in. It is this device's, not an account's, so it is still there after signing in,
// after a reload, and after a look at another page. One at a time, like the basket it becomes.
import { useSyncExternalStore } from "react";
import { type MyMix, singleFor } from "./mine";
import { MOST, add, drop, equal, whole } from "./mix";

export type Draft = {
  /** Tickers in the order they were picked, and each one's whole percent. */
  syms: string[]; pcts: number[];
  name: string;
  /** Dollars to buy as it is made, as typed. */
  usd: string;
  /** A new basket, or the saved one being changed. */
  base: "new" | "edit";
  /** One made on an earlier deployment, brought here as it was. */
  back?: boolean;
};
const KEY = "orbit7.draft";
const NAME = "My basket";

function load(): Draft | null {
  try {
    const d = JSON.parse(localStorage.getItem(KEY) ?? "null") as Draft | null;
    if (!d || !Array.isArray(d.syms) || !Array.isArray(d.pcts)) return null;
    // A stock no longer offered is left out.
    const keep = d.syms.map((s, i) => [s, Number(d.pcts[i]) || 0] as const).filter(([s]) => singleFor(s)).slice(0, MOST);
    const pcts = keep.length === d.syms.length ? keep.map(([, p]) => p) : whole(keep.map(([, p]) => p));
    return { syms: keep.map(([s]) => s), pcts, name: String(d.name ?? NAME), usd: String(d.usd ?? "100"), base: d.base === "edit" ? "edit" : "new", ...(d.back ? { back: true } : {}) };
  } catch { return null; }
}
let now: Draft | null = load();
const heard = new Set<() => void>();
export function setDraft(next: Draft | null) {
  now = next;
  try { if (next) localStorage.setItem(KEY, JSON.stringify(next)); else localStorage.removeItem(KEY); } catch { /* storage off: kept while the page is open */ }
  heard.forEach((f) => f());
}
export const getDraft = () => now;
export const useDraft = (): Draft | null => useSyncExternalStore((f) => { heard.add(f); return () => heard.delete(f); }, getDraft);

const fresh = (): Draft => ({ syms: [], pcts: [], name: NAME, usd: "100", base: "new" });
/** Start from these stocks in equal shares (a basket's own, or one stock). */
export const draftFrom = (symbols: string[]) => { const syms = symbols.filter((s) => singleFor(s)).slice(0, MOST); setDraft({ ...fresh(), syms, pcts: equal(syms.length) }); };
/** The saved mix, to be changed. */
const drawn = (mix: MyMix) => ({ syms: mix.parts.map((x) => x.p.key), pcts: whole(mix.parts.map((x) => x.bps)), name: mix.name });
export const draftOf = (mix: MyMix) => setDraft({ ...drawn(mix), usd: "0", base: "edit" });
/** A mix saved on an earlier deployment, to be saved on this one. */
export const draftBack = (mix: MyMix) => setDraft({ ...drawn(mix), usd: "0", base: "new", back: true });
/** Whether the draft is the saved mix, unchanged. */
export function same(d: Draft, mix: MyMix): boolean {
  const s = drawn(mix);
  return d.name.trim() === s.name && s.syms.length === d.syms.length && s.syms.every((x, i) => d.pcts[d.syms.indexOf(x)] === s.pcts[i]);
}
/** Put `sym` in or take it out. False when there is no room for it. */
export function toggle(sym: string): boolean {
  const d = now ?? fresh();
  const i = d.syms.indexOf(sym);
  if (i >= 0) { setDraft({ ...d, syms: d.syms.filter((s) => s !== sym), pcts: drop(d.pcts, i) }); return true; }
  if (d.syms.length >= MOST) return false;
  setDraft({ ...d, syms: [...d.syms, sym], pcts: add(d.pcts) });
  return true;
}
/** `sym` into the draft, or into the saved mix if nothing is being made. */
export function put(sym: string, saved: MyMix | null | undefined) {
  if (!now && saved) draftOf(saved);
  if (!now?.syms.includes(sym)) toggle(sym);
}

/** What a first buy was to be, for the basket's own page when that buy was not sent. */
let meant = "100";
export const setMeant = (usd: string) => { meant = usd; };
export const getMeant = () => meant;
