// How a mix did over a range, as the change in percent since the range began: today's shares at each
// time's recorded prices. A mix of the guard's seven is drawn from the app's own record; one with a
// demo stock in it, from Binance's candles for all of its stocks, so that they share one clock.
import { useMemo } from "react";
import { basketSeries } from "./basket";
import type { Market } from "./chain";
import { type Hold, holdKind } from "./chartTime";
import { useDemoHistory, useDemoPrices } from "./demoReads";
import { type History, type Range, rangePoints } from "./lib";
import { demoFor } from "./products";

export type Line = { pts: { t: number; v: number }[]; hist: History | null; hold: Hold | null };
export function useMixLine(parts: { symbol: string; weight_bps: number }[], m: Market | null, hist: History | null, range: Range, now: number): Line {
  const demo = parts.some((c) => demoFor(c.symbol));
  const copied = useDemoHistory(demo ? parts.map((c) => c.symbol) : [], range).hist;
  const prices = useDemoPrices(demo);
  const from = demo ? copied : hist;
  const key = parts.map((c) => `${c.symbol}${c.weight_bps}`).join();
  const ready = demo ? !!prices : !!m;
  const minute = now - (now % 60);
  const pts = useMemo(() => {
    if (!from || !parts.length || !ready) return [];
    const live = (s: string) => Number(demo ? prices![s] ?? 0n : m!.components.find((c) => c.symbol === s)?.price ?? 0n) / 1e8;
    const line = basketSeries(from.prices, parts.map((c) => c.symbol), parts.map((c) => c.weight_bps / 1e4), parts.map((c) => live(c.symbol)), 100);
    const raw = rangePoints(from, line.length ? line : undefined, range, minute, 100).filter((q) => Number.isFinite(q.v));
    const first = raw[0]?.v;
    return first ? raw.map((q) => ({ t: q.t, v: (q.v / first - 1) * 100 })) : [];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [from, key, range, minute, ready]);
  return { pts, hist: from, hold: from ? holdKind(pts, from.sessions, from.step) : null };
}
