// What the account was worth over the last week, beside the figure it is worth now (worthLine.ts tells
// it from the account's own record and the recorded prices). Passing over it says each time's figure.
import { useMemo, useState } from "react";
import type { ActivityLog } from "./chain";
import { useDemoHistory } from "./demoReads";
import { type History, money } from "./lib";
import { nyTime } from "./marketStatus";
import { POOLS } from "./pools";
import { ofSymbol } from "./products";
import { type Point, type Series, priceAt, worthLine } from "./worthLine";
import "./worthChart.css";

const DAY = 86_400, W = 600, H = 120;

/** `held`: the account's tokens now, by symbol, each with its price now. */
export function useWorthLine({ total, held, log, hist, now }: { total: number | null; held: Record<string, { shares: number; price: number }>; log: ActivityLog | null; hist: History | null; now: number }): Point[] {
  const minute = now - (now % 60);
  // Which tokens the week had anything of, now or then.
  const tokens = useMemo(() => [...new Set([...Object.keys(held), ...(log?.items ?? []).filter((a) => a.shares && a.kind !== "lp_add" && a.kind !== "lp_remove").map((a) => a.token ?? "sMAG7")])].filter((s) => s !== "sMAG7"), [held, log]);
  const copied = useMemo(() => [...new Set(tokens.flatMap((s) => ofSymbol(s)?.components ?? []))].filter((s) => !hist?.prices[s]).sort(), [tokens, hist]);
  const { hist: rest } = useDemoHistory(copied, "1W");
  return useMemo(() => {
    if (total === null || !log || !hist || (copied.length && !rest)) return [];
    const lines = new Map<string, (t: number) => number | null>();
    const line = (h: History, sym: string): Series => ({ t0: h.t0, step: h.step, v: h.prices[sym] ?? [] });
    const main = { t0: hist.t0, step: hist.step, v: hist.nav };
    lines.set("sMAG7", (t) => (t >= minute && held.sMAG7 ? held.sMAG7.price : priceAt(main, t)));
    for (const s of tokens) {
      const parts = (ofSymbol(s)?.components ?? []).map((c) => (hist.prices[c] ? line(hist, c) : rest ? line(rest, c) : null)).filter((x): x is Series => !!x);
      const rel = (t: number) => { let sum = 0; for (const p of parts) { const v = priceAt(p, t); if (v === null) return null; const was = priceAt(p, ref); if (was === null) return null; sum += v / was; } return parts.length ? sum / parts.length : null; };
      // Its price now, or what it was last bought or sold at: the recorded prices say how it went from there.
      const last = log.items.find((a) => a.token === s && a.nav);
      const ref = held[s] ? minute : last?.at ?? minute, at = held[s]?.price ?? (last ? Number(last.nav) / 1e8 : null);
      lines.set(s, (t) => { if (at === null) return null; const r = rel(t); return r === null ? null : at * r; });
    }
    return worthLine({ total, held: Object.fromEntries(Object.entries(held).map(([k, x]) => [k, x.shares])), items: log.items, price: (k, t) => lines.get(k)?.(t) ?? null, from: Math.max(minute - 7 * DAY, log.since || 0), now: minute, counted: (pool) => POOLS.some((x) => x.pool === pool) });
  }, [total, held, log, hist, rest, copied, tokens, minute]);
}

export function WorthChart({ line }: { line: Point[] }) {
  const [at, setAt] = useState<number | null>(null);
  // A line of a few minutes says nothing: an account just made has only its figure.
  if (line.length < 8 || line[line.length - 1].t - line[0].t < 1800) return null;
  const lo = Math.min(...line.map((p) => p.v)), hi = Math.max(...line.map((p) => p.v));
  // A quiet week is a quiet line: a move under a hundredth of the account does not fill the height.
  const span = Math.max(hi - lo, hi * 0.01, 1e-6), low = (hi + lo) / 2 - span / 2;
  const t0 = line[0].t, t1 = line[line.length - 1].t;
  const x = (p: Point) => ((p.t - t0) / (t1 - t0 || 1)) * W, y = (p: Point) => 10 + (1 - (p.v - low) / span) * (H - 26);
  const up = line[line.length - 1].v >= line[0].v;
  const path = line.map((p, i) => `${i ? "L" : "M"}${x(p).toFixed(1)},${y(p).toFixed(1)}`).join("");
  const dot = line[at ?? line.length - 1];
  return (
    <div className={"wc " + (up ? "up" : "down")} role="img" aria-label={`Account value, from ${money(line[0].v)} to ${money(line[line.length - 1].v)}`}
      onPointerMove={(e) => { const b = e.currentTarget.getBoundingClientRect(), t = t0 + ((e.clientX - b.left) / b.width) * (t1 - t0); let k = 0; while (k < line.length - 1 && line[k + 1].t <= t) k++; setAt(k); }} onPointerLeave={() => setAt(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden>
        <defs><linearGradient id="wc-g" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="currentColor" stopOpacity=".28" /><stop offset="1" stopColor="currentColor" stopOpacity="0" /></linearGradient></defs>
        <path className="wc-area" d={`${path}L${W},${H}L0,${H}Z`} fill="url(#wc-g)" />
        <path className="wc-line" d={path} pathLength={1} />
      </svg>
      <i className={at === null ? "live" : ""} style={{ left: `${(x(dot) / W) * 100}%`, top: `${(y(dot) / H) * 100}%` }} aria-hidden />
      {at !== null && <span style={{ left: `${Math.max(12, Math.min(88, (x(dot) / W) * 100))}%` }}><b>{money(dot.v)}</b>{nyTime(dot.t)}</span>}
    </div>
  );
}
