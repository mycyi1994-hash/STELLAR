// The price chart's time axis, as pure functions (node tests load this file).
// With market sessions, closed time takes no width: x follows trading time, and each break between
// two sessions is a small fixed gap. Ticks and the hover lookup use the same mapping, so a tick
// label sits exactly over the point it names. All times are New York wall-clock, 24 h.

export type Span = [number, number];
type Pt = { t: number; v: number };

/** Pixels between two sessions on the chart: wide enough to show the closed-hours hatch. */
export const BREAK_PX = 7;

/** The live point more than this after the last recorded one is a hold, not part of the line. */
export const HOLD_AFTER = 3 * 3600;
export type Hold = "closed" | "gap";
/** What lies between the last recorded point and the live one (the last point), when they are more
 *  than HOLD_AFTER apart: "closed" when no session time falls after the record (the market is
 *  closed, the price holds), "gap" when trading time went by with no record. Null: no hold. */
export function holdKind(pts: Pt[], sessions: Span[] | undefined, step: number): Hold | null {
  if (pts.length < 3) return null;
  const a = pts[pts.length - 2].t + step;
  const b = pts[pts.length - 1].t;
  if (b - pts[pts.length - 2].t <= HOLD_AFTER) return null;
  if (!sessions?.length) return "gap";
  const open = sessions.reduce((sum, [x, y]) => sum + Math.max(0, Math.min(y, b) - Math.max(x, a)), 0);
  return open > 0 ? "gap" : "closed";
}
/** The width a hold takes at the right end of a chart `w` px wide (the same as CSS clamp(36px, 10%, 64px)). */
export const holdPx = (w: number) => Math.min(64, Math.max(36, w * 0.1));
export const HOLD_CSS = "clamp(36px, 10%, 64px)";

/** Whether `t` falls inside one of the sessions (start inclusive, end exclusive). */
export const inSessions = (sessions: Span[], t: number) => sessions.some(([a, b]) => t >= a && t < b);

/** The calendar time from which `seconds` of session time lead up to `end`: the start of a "1D" that
 *  shows the last trading day even on a weekend. Without sessions, plain calendar time. */
export function tradingFrom(sessions: Span[] | undefined, end: number, seconds: number) {
  if (!sessions?.length) return end - seconds;
  let left = seconds;
  const past = sessions.filter(([a]) => a < end).sort((x, y) => y[0] - x[0]);
  for (const [a, b0] of past) {
    const b = Math.min(b0, end);
    if (b - a >= left) return b - left;
    left -= b - a;
  }
  return end - seconds;
}

/** The points to plot: those inside a session, plus the last one (the live price) wherever it is. */
export function tradingPoints<T extends { t: number }>(pts: T[], sessions?: Span[]): T[] {
  if (!sessions?.length) return pts;
  return pts.filter((q, i) => i === pts.length - 1 || inSessions(sessions, q.t));
}

/** Where on the axis a time sits, as a share `f` of the trading time shown and the number `k` of
 *  session breaks before it. On a plot `w` px wide with `breaks` gaps of `gap` px, its x is
 *  f * (w - breaks * gap) + k * gap, which is also how TimeScale positions a tick in CSS. */
export function timeAxis(t0: number, t1: number, sessions?: Span[]) {
  const segs: Span[] = (sessions ?? [])
    .map(([a, b]): Span => [Math.max(a, t0), Math.min(b, t1)])
    .filter(([a, b]) => b > a)
    .sort((x, y) => x[0] - y[0]);
  if (!segs.length) {
    const span = t1 - t0 || 1;
    return { breaks: 0, segs, at: (t: number) => ({ f: Math.min(1, Math.max(0, (t - t0) / span)), k: 0 }) };
  }
  const before: number[] = [];
  let total = 0;
  for (const [a, b] of segs) {
    before.push(total);
    total += b - a;
  }
  total ||= 1;
  const at = (t: number) => {
    // closed time before a session sits at the end of the session before it (the live point after
    // the close lands at the right edge); time before the first session sits at the left edge
    for (let i = 0; i < segs.length; i++) {
      const [a, b] = segs[i];
      if (t < a) return i === 0 ? { f: 0, k: 0 } : { f: (before[i - 1] + segs[i - 1][1] - segs[i - 1][0]) / total, k: i - 1 };
      if (t < b) return { f: (before[i] + t - a) / total, k: i };
    }
    return { f: 1, k: segs.length - 1 };
  };
  return { breaks: segs.length - 1, segs, at };
}

/** The pixel mapping of timeAxis on a plot `w` px wide, and the session each time belongs to. */
export function timeScale(t0: number, t1: number, sessions: Span[] | undefined, w: number, gap = BREAK_PX) {
  const ax = timeAxis(t0, t1, sessions);
  const usable = Math.max(1, w - ax.breaks * gap);
  const x = (t: number) => {
    const { f, k } = ax.at(t);
    return f * usable + k * gap;
  };
  return { x, part: (t: number) => ax.at(t).k, breaks: ax.breaks, segs: ax.segs };
}

/** The line as one SVG subpath per session, so the line breaks where the market was closed. */
export function linePath(pts: Pt[], x: (t: number) => number, y: (v: number) => number, part: (t: number) => number) {
  let d = "";
  let last = -1;
  for (const q of pts) {
    const k = part(q.t);
    d += `${k === last ? "L" : "M"}${x(q.t).toFixed(1)},${y(q.v).toFixed(1)}`;
    last = k;
  }
  return d;
}

/** Fill markers merged where they would overlap: within `px` of each other they become one marker,
 *  drawn for the latest fill of the group. Input in any order; output left to right. */
export function mergeMarks<T extends { t: number }>(marks: T[], x: (t: number) => number, px = 8): T[] {
  const out: { m: T; x: number }[] = [];
  for (const m of [...marks].sort((a, b) => a.t - b.t)) {
    const mx = x(m.t);
    const prev = out[out.length - 1];
    if (prev && mx - prev.x < px) out[out.length - 1] = { m, x: prev.x };
    else out.push({ m, x: mx });
  }
  return out.map((o) => o.m);
}

/* ---------- New York wall clock ---------- */
const NY = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23", weekday: "short", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" });
const DAY = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "short", day: "numeric" });
function ny(t: number) {
  const p = Object.fromEntries(NY.formatToParts(new Date(t * 1000)).map((x) => [x.type, x.value]));
  return { wd: p.weekday as string, y: +p.year, m: +p.month, d: +p.day, h: +p.hour % 24, min: +p.minute };
}
/** The part of the 24/5 session a time falls in. The guard's calendar says whether it is open at all
 *  (weekends, holidays); this only names the hour, so "Open" is never read as the NYSE's own hours. */
export function sessionPart(t: number): "Regular hours" | "After hours" | "Overnight" | "Pre-market" {
  const p = ny(t);
  const min = p.h * 60 + p.min;
  return min >= 1200 || min < 240 ? "Overnight" : min < 570 ? "Pre-market" : min < 960 ? "Regular hours" : "After hours";
}
const WDAY = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", month: "short", day: "numeric" });
/** "Fri, Dec 18" in New York. */
export const nyWeekday = (t: number) => WDAY.format(new Date(t * 1000));
/** The last recorded time inside a session, at or before `now`, of a series sampled every `step`
 *  seconds from `t0` (`n` samples). Null when there is none. */
export function lastRecord(t0: number, step: number, n: number, now: number, sessions?: Span[]): number | null {
  for (let i = Math.min(n - 1, Math.floor((now - t0) / step)); i >= 0; i--) {
    const t = t0 + i * step;
    if (!sessions?.length || inSessions(sessions, t)) return t;
  }
  return null;
}
/** "Dec 15" in New York. */
export const nyDay = (t: number) => DAY.format(new Date(t * 1000));
/** "06:00" in New York. */
export function nyClock(t: number) {
  const p = ny(t);
  return `${String(p.h).padStart(2, "0")}:${String(p.min).padStart(2, "0")}`;
}
/** Midnight in New York on the calendar day of `t` (New York offsets are whole hours). */
function nyMidnightOf(t: number) {
  const p = ny(t);
  return t - p.h * 3600 - p.min * 60 - (t % 60);
}

/** Axis ticks between `first` and `last`, at most `max`, evenly stepped in New York time: whole hours
 *  for a day (every 1, 2, 3, 4, 6 or 12 h), midnights for longer spans (every day, every other day,
 *  Mondays, every other Monday). With sessions, only ticks inside a session count, so on a
 *  compressed axis the steps stay even and no tick falls in a gap. */
export function timeTicks(first: number, last: number, day: boolean, max = 5, sessions?: Span[]): number[] {
  if (!(last > first)) return [];
  const keep = (t: number) => !sessions?.length || inSessions(sessions, t);
  const cand: number[] = [];
  if (day) {
    for (let t = Math.ceil(first / 3600) * 3600; t <= last; t += 3600) if (keep(t)) cand.push(t);
    for (const s of [1, 2, 3, 4, 6, 12]) {
      const out = cand.filter((t) => ny(t).h % s === 0);
      if (out.length <= max) return out;
    }
    return cand.filter((t) => ny(t).h % 12 === 0).slice(0, max);
  }
  // one midnight per New York day (stepping 25 h and snapping back absorbs the DST hour)
  for (let t = nyMidnightOf(first) + (nyMidnightOf(first) < first ? 86400 : 0); t <= last; t = nyMidnightOf(t + 25 * 3600)) if (keep(t)) cand.push(t);
  // the first trading midnight of each New York week (Monday, or the day after a Monday holiday)
  const week = (t: number) => { const p = ny(t); return Math.floor((Date.UTC(p.y, p.m - 1, p.d) / 864e5 + 3) / 7); };
  const mondays = cand.filter((t, i) => i === 0 ? ny(t).wd === "Mon" : week(t) !== week(cand[i - 1]));
  const options = [cand, cand.filter((_, i) => i % 2 === 0), mondays, mondays.filter((_, i) => i % 2 === 0)];
  for (const o of options) if (o.length <= max) return o;
  return options[3].filter((_, i, a) => i % Math.ceil(a.length / max) === 0);
}
