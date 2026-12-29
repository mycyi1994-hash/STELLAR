// What an account was worth over the last days, told backwards from what it is worth now: each thing
// its record says it did is undone in turn, and what it then held is priced by the recorded prices.
// Pure, so that the tests can read it.
import type { Activity } from "./chain";

export type Point = { t: number; v: number };
export type Series = { t0: number; step: number; v: (number | null)[] };

/** The last price at or before `t`, or the first there is. */
export function priceAt(s: Series, t: number): number | null {
  const last = Math.min(s.v.length - 1, Math.floor((t - s.t0) / s.step));
  for (let i = last; i >= 0; i--) { const v = s.v[i]; if (v !== null && Number.isFinite(v) && v > 0) return v; }
  for (let i = Math.max(0, last + 1); i < s.v.length; i++) { const v = s.v[i]; if (v !== null && Number.isFinite(v) && v > 0) return v; }
  return null;
}

/** What one record did, in dollars and in tokens: null when it moved nothing in or out of the account's worth. */
export function moved(a: Activity, price: (token: string, t: number) => number | null, counted: (pool: string) => boolean = () => true): { usd: number; token?: string; shares: number } | null {
  const usd = Number(a.usd ?? 0n) / 1e7, shares = Number(a.shares ?? 0n) / 1e7, token = a.token ?? "sMAG7";
  switch (a.kind) {
    case "cash_in": return { usd, shares: 0 };
    case "cash_out": return { usd: -usd, shares: 0 };
    case "fill": case "swap": return a.buy ? { usd: -usd, token, shares } : { usd, token, shares: -shares };
    case "send": return { usd: 0, token, shares: -shares };
    case "receive": return { usd: 0, token, shares };
    // Liquidity is counted at what it was worth when it went in, and leaves the same way. In a pool
    // the account's worth does not count (one there was before), it went out and came back.
    case "bin_add": case "bin_remove": if (a.pool && !counted(a.pool)) { const by = a.kind === "bin_add" ? -1 : 1; return { usd: by * usd, token, shares: by * shares }; }
  }
  switch (a.kind) {
    case "bin_add": { const p = price(token, a.at); return p === null ? null : { usd: shares * p, token, shares: -shares }; }
    case "bin_remove": { const p = price(token, a.at); return p === null ? null : { usd: -shares * p, token, shares }; }
    // An order, a loan, collateral and a deposit change where a dollar is and not how many there are.
    default: return null;
  }
}

/**
 * The account's worth at `count` times from `from` to `now`. `held`: its tokens now, by symbol.
 * `items`: its record, newest first. It ends at `total`, and begins where the record does; a time at
 * which the record would have it hold less than nothing is before what the record knows.
 */
export function worthLine({ total, held, items, price, from, now, count = 120, counted }: {
  total: number; held: Record<string, number>; items: readonly Activity[]; price: (token: string, t: number) => number | null; from: number; now: number; count?: number; counted?: (pool: string) => boolean;
}): Point[] {
  const have = new Map(Object.entries(held));
  let rest = total;
  for (const [k, n] of have) { const p = price(k, now); if (p === null) return []; rest -= n * p; }
  const out: Point[] = [{ t: now, v: total }];
  let i = 0;
  const start = Math.max(from, items.length ? items[items.length - 1].at : now);
  for (let k = count - 1; k >= 0; k--) {
    const t = start + ((now - start) * k) / count;
    for (; i < items.length && items[i].at > t; i++) {
      const m = moved(items[i], price, counted);
      if (!m) continue;
      rest -= m.usd;
      if (m.token) have.set(m.token, (have.get(m.token) ?? 0) - m.shares);
    }
    let v = rest;
    for (const [token, n] of have) {
      if (n < -0.01) return out.reverse();
      const p = Math.abs(n) < 1e-6 ? 0 : price(token, t);
      if (p === null) return out.reverse();
      v += n * p;
    }
    if (v < -0.05) return out.reverse();
    out.push({ t, v: Math.max(0, v) });
  }
  out.reverse();
  // Before its first money an account was not worth nothing: it was not there.
  const first = out.findIndex((p) => p.v >= 0.01);
  return first > 0 ? out.slice(first) : out;
}
