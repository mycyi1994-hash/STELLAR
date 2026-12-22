// Shared helpers: time and money formatting, the chart history file, and the guard's state.
import { useEffect, useState } from "react";
import { DEPLOY, Market } from "./units";
import type { Pt } from "./viz";

export const LAUNCH = BigInt(DEPLOY.config.launch_nav);
export const FILL_DELAY = DEPLOY.config.fill_delay;
/** The guard's gap limit: the price used and the source that agrees must be this close, at every hour. */
export const MAX_GAP = DEPLOY.guard.max_gap_bps;
/** Source names in the guard's order: 0 primary, 1 backup, 2 check, 3 none. */
export const SOURCE = ["Coinbase", "Binance", "Arbitrum", "—"] as const;
/** Whether `t` is in regular NYSE hours (09:30 to 16:00 New York, Monday to Friday). Holidays and
 * early closes need no check here: the guard only asks while the market clock says open, and an
 * early close ends the whole session at 13:00. */
export function regularHours(t: number) {
  const p = nyParts(t);
  const wd = new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay();
  const min = p.h * 60 + p.min;
  return wd >= 1 && wd <= 5 && min >= 570 && min < 960;
}
/** The gap limit the guard applies (the same at every hour; `t` is kept for callers). */
export const gapLimit = (_t?: number) => MAX_GAP;
export const CAP_BPS = DEPLOY.config.cap_bps;

/** Said beside every pool or supply figure: the money in them came from our own scripts. */
export const SEEDED = "Test money, seeded by our own scripts";

export type Toast = { kind: "ok" | "err"; text: string; href?: string } | null;
export type Range = "1D" | "1W" | "1M";
export const RANGES: Record<Range, number> = { "1D": 86400, "1W": 7 * 86400, "1M": 30 * 86400 };

/* ---------- time and money ---------- */
/** One duration style everywhere ("1d 12h", "5h 20m", "45m"); kept in marketStatus.ts so node tests can load it. */
export { until, nyTime } from "./marketStatus";
import { isClosed, nyTime, reopening, type MarketNotice } from "./marketStatus";
import { vote } from "./vote";
import { inSessions, lastRecord, nyWeekday, tradingFrom, tradingPoints } from "./chartTime";
export function age(s: number) {
  s = Math.max(0, s);
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}
export const money = (v: number, d = 2) => (v < 0 ? "−$" : "$") + Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
/** Signed percent; a value that rounds to zero prints unsigned ("0.00%"). */
export const pctText = (v: number, d = 2) => {
  const t = Math.abs(v).toFixed(d);
  return Number(t) === 0 ? `${t}%` : `${v > 0 ? "+" : "−"}${t}%`;
};
export const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

/** True on phone-width screens (matches the CSS breakpoint). */
export function useNarrow(q = "(max-width: 900px)") {
  const [narrow, setNarrow] = useState(() => matchMedia(q).matches);
  useEffect(() => {
    const mq = matchMedia(q);
    const on = () => setNarrow(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [q]);
  return narrow;
}

/* ---------- history (web/public/history.json, built by tools/chart.mjs) ---------- */
export type History = {
  generated: number;
  step: number;
  launch: number;
  t0: number;
  n: number;
  nav: number[];
  prices: Record<string, number[]>;
  checks: Record<string, number[]> | null;
  /** Binance's last traded price, null when the stock had not traded within the guard's limit. */
  backups?: Record<string, (number | null)[]> | null;
  sessions: [number, number][];
};
declare const __HAS_PRICE_HISTORY__: boolean;
export async function loadHistory(): Promise<History | null> {
  try {
    const r = await fetch(__HAS_PRICE_HISTORY__ ? "./history.json" : "./market-archive.json", { cache: "no-cache" });
    return r.ok ? await r.json() : null;
  } catch {
    return null;
  }
}
/** The history inside the range, plus the live value as the last point. */
export function slice(h: History | null, values: number[] | undefined, range: number, now: number, live?: number): Pt[] {
  const pts: Pt[] = [];
  if (h && values) {
    const from = now - range;
    const start = Math.max(0, Math.ceil((from - h.t0) / h.step));
    for (let i = start; i < h.n; i++) pts.push({ t: h.t0 + i * h.step, v: values[i] });
  }
  if (live !== undefined) pts.push({ t: Math.max(now, (pts.at(-1)?.t ?? 0) + 1), v: live });
  return pts;
}
/** A chart range in trading time: 1D is the last 24 h of market sessions (on a weekend, Friday's
 * trading day), 1W and 1M the calendar range. Points from closed hours are left out; the live
 * point stays last. */
export function rangePoints(h: History | null, values: number[] | undefined, range: Range, now: number, live?: number): Pt[] {
  const s = h?.sessions;
  let from = range === "1D" ? tradingFrom(s, now, RANGES["1D"]) : now - RANGES[range];
  // A 1D with no record in it (the history ends before the last trading day): the last trading day on record.
  const last = h ? lastRecord(h.t0, h.step, h.n, now, s) : null;
  if (range === "1D" && h && values && last !== null && last < from) from = tradingFrom(s, last + h.step, RANGES["1D"]);
  return tradingPoints(slice(h, values, now - from, now, live), s);
}
const PAST: Record<Range, string> = { "1D": "past day", "1W": "past week", "1M": "past month" };
/** The words after the change: "past week", or for a 1D shown while the market is closed, the
 * New York weekday of that trading day ("Fri"). */
export function rangeLabel(h: History | null, range: Range, now: number) {
  const s = h?.sessions;
  if (range !== "1D" || !s?.length || inSessions(s, now)) return PAST[range];
  const end = s.filter(([, b]) => b <= now).reduce((a, [, b]) => Math.max(a, b), 0);
  // the trading day the 1D shows: the last session's, or the last one on record
  const last = h ? lastRecord(h.t0, h.step, h.n, now, s) : null;
  const day = last !== null && last < end - RANGES["1D"] ? last : end - 1;
  return end ? nyWeekday(day) : PAST[range];
}
/** Largest gap between the two sources across the seven stocks at each history point, in %. */
export function gapSeries(h: History): number[] {
  if (!h.checks) return [];
  const out: number[] = [];
  const syms = Object.keys(h.prices);
  const limit = gapLimit() / 1e4;
  const gap = (a: number, b: number) => Math.abs(a - b) / Math.min(a, b);
  for (let i = 0; i < h.n; i++) {
    const t = h.t0 + i * h.step;
    const regular = regularHours(t);
    let mx = 0;
    for (const s of syms) {
      const p = h.prices[s][i];
      const c = h.checks[s][i];
      let g: number;
      if (h.backups) {
        // The guard's rule (vote.ts): the median of three votes, the first of two, and its gap to the
        // nearest other vote. Binance votes within an hour of its last trade, Arbitrum in regular
        // hours only. One vote: shown over the limit, as the guard holds.
        const b = h.backups[s][i];
        const v = vote([p, b ?? 0, c ?? 0], [true, !!b, regular && !!c], gapLimit());
        g = v.reason === 5 ? limit * 1.5 : v.gap / 1e4;
      } else {
        g = c ? gap(p, c) : 0;
      }
      if (g > mx) mx = g;
    }
    out.push(mx * 100);
  }
  return out;
}
export const inSession = (sessions: [number, number][], t: number) => sessions.some(([a, b]) => t >= a && t < b);

/* ---------- the guard ---------- */
export type Light = "ok" | "bad" | "off";
export type Guard = { open: boolean; next: number; gap: Light; fresh: Light; paused: boolean; tone: "open" | "wait" | "closed" };
export function guard(m: Market): Guard {
  const n = m.nav;
  const open = n.state === 0 && n.blocked_by !== 4;
  return {
    open,
    next: Number(n.next_open),
    gap: !open ? "off" : n.max_gap_bps <= gapLimit() ? "ok" : "bad",
    fresh: !open ? "off" : n.blocked_by === 5 ? "bad" : "ok",
    // tradable = open, live and not paused, so only a live, open market that is not tradable is paused.
    paused: open && n.live && !n.tradable,
    tone: !open ? "closed" : n.live ? "open" : "wait",
  };
}

/* ---------- New York calendar arithmetic for the market calendar ---------- */
const NY = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" });
/** New York wall-clock parts of a unix time. */
export function nyParts(t: number) {
  const p = Object.fromEntries(NY.formatToParts(new Date(t * 1000)).map((x) => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour, min: +p.minute };
}
/** Unix time of midnight in New York on a calendar date. */
export function nyMidnight(y: number, m: number, d: number) {
  for (const off of [5, 4]) {
    const t = Date.UTC(y, m - 1, d, off) / 1000;
    const p = nyParts(t);
    if (p.h === 0 && p.d === d) return t;
  }
  return Date.UTC(y, m - 1, d, 5) / 1000;
}

/** The line under the order button: when an order placed now fills. Home's order card uses it too,
 * without the countdown (its chip shows it). */
export function orderNote(nav: Market["nav"], notice: MarketNotice | null, side: "buy" | "sell" = "buy", countdown = true) {
  if (side === "buy" && notice?.state === "paused") return "The vault has paused new buys.";
  if (nav.live) return "Fills at the next confirmed price, " + FILL_DELAY + " s or more after you order";
  if (!isClosed(nav)) return "Queued until prices recover.";
  const opens = countdown ? reopening(nav.next_open) : Number(nav.next_open) > Date.now() / 1000 ? nyTime(Number(nav.next_open)) : null;
  return opens ? "Fills " + opens + "." : "Fills when the market opens.";
}
