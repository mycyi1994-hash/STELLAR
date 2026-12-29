// Small drawing pieces: the price chart, sparklines, stock badges, the gap ring and the holdings
// donut. They only draw what they are given.
import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import qrcode from "qrcode-generator";
import { money, nyTime } from "./lib";
import { type Hold, type Span, linePath, mergeMarks, nyClock, nyDay, timeAxis, timeScale, timeTicks, HOLD_CSS, holdPx } from "./chartTime";
import { LOGOS, LOGO_INK, MSFT_SQUARES } from "./logos";
import { anyBasket } from "./products";
import { deep } from "./tankModel";

export type Pt = { t: number; v: number };
export type Mark = { t: number; v: number; buy: boolean; you: boolean };

// Colors to tell the stocks apart at a glance (not their logos). AAPL's silver is too pale for
// text on white, so theme.css swaps it for a darker grey in the light theme (matched on "d4d4dc").
export const BRAND: Record<string, string> = {
  AAPL: "#d4d4dc",
  MSFT: "#22b5f2",
  NVDA: "#76b900",
  AMZN: "#ff9900",
  META: "#8b6bff",
  TSLA: "#ef3e4a",
  GOOGL: "#4a8af4",
  // The demo's.
  AMD: "#1c9a62", AVGO: "#cc092f", TSM: "#d5202a", ASML: "#1f3fd1", QCOM: "#3253dc", INTC: "#0a84d6", MU: "#0b7fab", ARM: "#0fa3c9", MRVL: "#5b2fd0", SMCI: "#3b4cc0",
  NFLX: "#e50914", PLTR: "#6d7788", CRWD: "#e4002b", ORCL: "#c74634", ADBE: "#fa3a1e", CRM: "#00a1e0", IBM: "#2f6bff", RDDT: "#ff4500",
  COIN: "#2a63ff", HOOD: "#12b513", MSTR: "#ee6c12", CRCL: "#1aa583", PYPL: "#2a5cc7", JPM: "#8a6a4f",
  BTC: "#f7931a", ETH: "#627eea", XLM: "#7d8fa8", SOL: "#8a3ffc", BNB: "#e5ab00", XRP: "#4a5568", DOGE: "#c2a633", ADA: "#2457d6", LINK: "#375bd2", AVAX: "#e84142", SUI: "#4da2ff", LTC: "#5b7fb5",
  LLY: "#d52b1e", MRNA: "#0a9fd8", COST: "#e31837", BABA: "#ff6a00", SPY: "#2f7d4f", QQQ: "#7a3ff2",
};

/** A stock's mark on a round tile. */
export function Logo({ sym, size }: { sym: string; size: number }) {
  const d = LOGOS[sym];
  // No mark in the set: the ticker itself, in the stock's colour.
  if (!d) return <span className="logo tick" style={{ width: size, height: size, fontSize: (size * 0.86) / Math.max(2.4, sym.length), ["--ink" as string]: BRAND[sym] ?? "#8a8f9c" }} aria-hidden>{size < 24 ? sym[0] : sym}</span>;
  return (
    <span className="logo" style={{ width: size, height: size }} aria-hidden>
      <svg viewBox="0 0 24 24" width={size * (size < 24 ? 0.6 : 0.54)} height={size * (size < 24 ? 0.6 : 0.54)}>
        {sym === "MSFT" ? MSFT_SQUARES.map(([x, y, c]) => <rect key={c} x={x} y={y} width={11.4} height={11.4} fill={c} />) : <path d={d} fill={LOGO_INK[sym] ?? "currentColor"} />}
      </svg>
    </span>
  );
}

/** A stock's mark; a basket's is the marks of the first four in it. */
export function Badge({ sym, size = 36 }: { sym: string; size?: number }) {
  const basket = anyBasket(sym);
  return basket ? <Four syms={basket.components} size={size} /> : <Logo sym={sym} size={size} />;
}

/** The marks of a few stocks in one round one: what a basket looks like everywhere. */
export function Four({ syms, size }: { syms: string[]; size: number }) {
  const four = syms.slice(0, 4), each = Math.round(size * 0.38);
  return <span className={`logo four n${four.length}`} style={{ width: size, height: size, padding: size * 0.11 }} aria-hidden>{four.map((s) => <Logo key={s} sym={s} size={each} />)}</span>;
}

/** The colour a stock is drawn in where several are told apart: BRAND. Apple's mark is black or
 *  white, so its piece takes the page's own text colour: a mid grey read as a piece left empty. */
export const tint = (sym: string) => (sym === "AAPL" ? "var(--text)" : BRAND[sym] ?? "#8a8f9c");

/** What a stock or a coin looks like as a liquid. Apple's mark has no colour of its own. */
export const fluid = (sym: string, dark: boolean) => (sym === "AAPL" ? (dark ? "#4a4f5b" : "#1e2025") : deep(BRAND[sym] ?? "#8a8f9c"));

/** The colours a token's blocks are drawn in, from the price out: a stock's own, where a mark of
 *  several colours gives them all but the dollar's blue; a basket's are its stocks'. */
const INKS: Record<string, string[]> = { MAG7: ["#f4c62e", "#d39406"], GOOGL: ["#ea4335", "#fbbc05", "#34a853"], MSFT: ["#f25022", "#ffb900", "#7fba00"], NVDA: ["#76b900", "#4f8000"], META: ["#a24bff", "#5b3df5"] };
const inks = (sym: string): string[] => INKS[sym] ?? anyBasket(sym)?.components.map(tint) ?? [tint(sym)];
/** One of them, `t` of the way out from the price, 0 to 1. */
export const inkAt = (sym: string, t: number): string => {
  const all = inks(sym), at = Math.max(0, Math.min(1, t)) * (all.length - 1), i = Math.min(all.length - 2, Math.floor(at));
  return all.length < 2 ? all[0] : `color-mix(in oklab, ${all[i + 1]} ${Math.round((at - i) * 100)}%, ${all[i]})`;
};
/** All of them, side by side. */
export const inkBand = (sym: string): string => { const all = inks(sym); return `linear-gradient(90deg, ${(all.length < 2 ? [all[0], all[0]] : all).join(", ")})`; };

/** What a basket holds, as one bar: a piece per stock, as wide as its share. */
export function Mix({ parts }: { parts: { symbol: string; weight_bps: number }[] }) {
  return (
    <div className="mix" role="img" aria-label={parts.map((c) => `${c.symbol} ${(c.weight_bps / 100).toFixed(2)}%`).join(", ")}>
      {parts.map((c) => <i key={c.symbol} style={{ flexGrow: Math.max(1, c.weight_bps), background: tint(c.symbol) }} />)}
    </div>
  );
}

/** `total` cents over the weights, whole cents by largest remainder, so the parts add up to it. */
export function centsBy(total: bigint, weights: number[]): bigint[] {
  const tot = weights.reduce((a, w) => a + BigInt(w), 0n) || 1n;
  const raw = weights.map((w) => total * BigInt(w));
  const out = raw.map((x) => x / tot);
  let left = total - out.reduce((a, b) => a + b, 0n);
  const order = raw.map((x, i) => [x % tot, i] as const).sort((a, b) => (b[0] > a[0] ? 1 : b[0] < a[0] ? -1 : a[1] - b[1]));
  for (const [, i] of order) { if (left <= 0n) break; out[i] += 1n; left -= 1n; }
  return out;
}

/** One buy, drawn as it divides: a pipe to each stock, as thick as its share, into a small glass of
 *  its own that stands as full as its share of the largest, and the dollars that follow it (`usd` in 7 decimals, after the fee). With no
 *  amount yet, each stock's share of the basket stands there instead. */
export function Split({ components, usd, wait = false }: { components: { symbol: string; weight_bps: number }[]; usd: bigint | null;
  /** The shares are not read yet: the stocks and the lines to them, and a placeholder where each figure will be. */
  wait?: boolean }) {
  const n = components.length;
  const W = 320, H = 52;
  const sum = components.reduce((a, c) => a + c.weight_bps, 0) || 1;
  const most = Math.max(1, ...components.map((c) => c.weight_bps));
  const cents = usd !== null && usd > 0n ? centsBy(usd / 100_000n, components.map((c) => c.weight_bps)) : null;
  const text = (i: number) => (cents ? money(Number(cents[i]) / 100) : `${(components[i].weight_bps / 100).toFixed(n > 4 ? 1 : 2)}%`);
  // Eight stocks or more: the branches land on a bar of the shares, and the stocks stand under it.
  if (n > 7) return <WideSplit {...{ components, sum, wait }} says={(i) => (cents && cents[i] >= 100_000n ? `$${Math.round(Number(cents[i]) / 100).toLocaleString("en-US")}` : text(i))} label={`This buy across ${n} stocks: ${components.map((c, i) => `${c.symbol} ${text(i)}`).join(", ")}`} />;
  return (
    <div className="split" role="img" aria-busy={wait || undefined} aria-label={wait ? `This buy across ${n} stocks` : `This buy across ${n} stocks: ${components.map((c, i) => `${c.symbol} ${text(i)}`).join(", ")}`}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden>
        {components.map((c, i) => {
          const x = (W * (i + 0.5)) / n;
          return <path key={c.symbol} d={`M${W / 2},5C${W / 2},${H * 0.62} ${x.toFixed(1)},${H * 0.36} ${x.toFixed(1)},${H}`} style={{ stroke: tint(c.symbol) }} strokeWidth={wait ? 2 : Math.min(9, Math.max(3, (34 * c.weight_bps) / sum))} />;
        })}
        {/* what the buy looks like on its way: a light down each branch, landing on its stock */}
        {!wait && components.map((c, i) => {
          const x = (W * (i + 0.5)) / n;
          return <path key={`ray ${c.symbol}`} className="ray" pathLength={1} d={`M${W / 2},5C${W / 2},${H * 0.62} ${x.toFixed(1)},${H * 0.36} ${x.toFixed(1)},${H}`} style={{ stroke: `color-mix(in srgb, ${tint(c.symbol)} 25%, #fff)` }} strokeWidth={Math.min(3, Math.max(1.5, (10 * c.weight_bps) / sum))} />;
        })}
        <circle cx={W / 2} cy={5} r={4.5} />
      </svg>
      <ol className={n > 4 ? "many" : undefined} style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }} aria-hidden>
        {components.map((c, i) => (
          <li key={c.symbol} style={{ ["--c" as string]: tint(c.symbol) }}>
            <span className="cup"><i style={{ ["--fill" as string]: wait ? 0 : ((0.72 * c.weight_bps) / most).toFixed(3), animationDelay: `${-i * 0.7}s` }} /><Logo sym={c.symbol} size={n > 4 ? 26 : 32} /></span>
            <b>{wait ? <span className="sk" /> : text(i)}</b>
          </li>
        ))}
      </ol>
    </div>
  );
}

function WideSplit({ components, sum, wait, says, label }: { components: { symbol: string; weight_bps: number }[]; sum: number; wait: boolean; says: (i: number) => string; label: string }) {
  const W = 320, H = 44;
  let left = 0;
  const at = components.map((c) => { const w = (W * c.weight_bps) / sum; left += w; return left - w / 2; });
  const branch = (x: number) => `M${W / 2},5C${W / 2},${H * 0.62} ${x.toFixed(1)},${H * 0.36} ${x.toFixed(1)},${H}`;
  return (
    <div className="split wide" role="img" aria-busy={wait || undefined} aria-label={label}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden>
        {components.map((c, i) => <path key={c.symbol} d={branch(at[i])} style={{ stroke: tint(c.symbol) }} strokeWidth={Math.min(5, Math.max(1.5, (30 * c.weight_bps) / sum))} />)}
        {!wait && components.map((c, i) => <path key={`ray ${c.symbol}`} className="ray" pathLength={1} d={branch(at[i])} style={{ stroke: `color-mix(in srgb, ${tint(c.symbol)} 25%, #fff)`, animationDelay: `${i * 0.12}s` }} strokeWidth={2} />)}
        <circle cx={W / 2} cy={5} r={4.5} />
      </svg>
      <Mix parts={components} />
      <ol style={{ gridTemplateColumns: `repeat(${Math.ceil(components.length / 2)}, minmax(0, 1fr))` }} aria-hidden>
        {components.map((c, i) => <li key={c.symbol} style={{ ["--c" as string]: tint(c.symbol) }}><Logo sym={c.symbol} size={28} /><b>{wait ? <span className="sk" /> : says(i)}</b></li>)}
      </ol>
    </div>
  );
}

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

/** Round values inside [lo, hi] for an axis: the 1, 2 or 5 × 10^n step that gives the tick count
 *  closest to `n` (ties take the larger step). */
export function niceTicks(lo: number, hi: number, n = 5) {
  const span = hi - lo || Math.abs(hi) || 1;
  const mag = 10 ** Math.floor(Math.log10(span / n));
  const count = (s: number) => Math.floor(hi / s + 1e-9) - Math.ceil(lo / s - 1e-9) + 1;
  let step = mag;
  for (const s of [1, 2, 5, 10, 20].map((k) => k * mag)) if (Math.abs(count(s) - n) <= Math.abs(count(step) - n)) step = s;
  const out: number[] = [];
  for (let i = Math.ceil(lo / step - 1e-9); i * step <= hi + step * 1e-9; i++) out.push(+(i * step).toPrecision(12));
  return { ticks: out, step };
}
/** Axis label with as many decimals as the step needs: "$96", "$96.50", "1.5%". */
export function axisLabel(v: number, step: number, unit: "USD" | "percent" = "USD") {
  const dp = step >= 1 ? 0 : Math.ceil(-Math.log10(step) - 1e-9);
  return unit === "percent" ? v.toFixed(dp) + "%" : money(v, dp && Math.max(2, dp));
}

/** The chart's clock: New York, 24 h ("Fri 14:15 New York", or "Dec 15, 14:15 New York"). */
const fmtTime = (t: number, long: boolean) => nyTime(t, { date: long });

/** Area chart with a touch/hover crosshair. `onHover` reports the point under the finger.
 *  `overlay` draws a second, dashed line on the same scale;
 *  `hline` draws a dashed level (a limit); `floor` keeps zero in view. With `sessions`, the x axis
 *  is trading time: closed hours take no width, and the line runs on from one session to the next.
 *  `view` names what is shown (a range): changing it swaps the line in place, without replaying
 *  the first draw. `onMarks` hears which fill colours ("b", "s") are drawn, after merging.
 *  With `hold`, the last point (the live price) sits at the right edge after a fixed-width tail,
 *  which a dashed line, not the price line, crosses. `caption` names what the chart shows (the
 *  trading day of a 1D). */
export function Chart(p: {
  pts: Pt[];
  marks?: Mark[];
  height: number;
  up: boolean;
  long: boolean;
  onHover: (pt: Pt | null) => void;
  animKey: string;
  overlay?: Pt[];
  hline?: number;
  color?: string;
  floor?: boolean;
  label?: string;
  priceAxis?: boolean;
  unit?: "USD" | "percent";
  sessions?: Span[];
  view?: string;
  onMarks?: (drawn: string) => void;
  hold?: Hold | null;
  caption?: string;
  /** Two prices the space between which is shaded, as far as the chart shows it. */
  band?: [number, number];
}) {
  const { pts, marks = [], height, up, long, onHover, animKey, overlay, hline, floor, label = "Price chart", sessions, view, onMarks, hold, caption, band } = p;
  const [ref, w] = useWidth<HTMLDivElement>();
  const [hi, setHi] = useState<number | null>(null);
  // The first line draws in; after the view changes, a new line fades in fast instead (.swap).
  const firstView = useRef(view);
  const swapped = useRef(false);
  if (view !== firstView.current) swapped.current = true;
  useEffect(() => setHi(null), [view]);
  const id = useId().replace(/:/g, "");
  const pad = 14;
  const [from, to] = band ?? [];
  const geo = useMemo(() => {
    if (pts.length < 2 || w === 0) return null;
    const t0 = pts[0].t;
    const t1 = pts[pts.length - 1].t;
    let lo = floor ? 0 : Infinity;
    let hiV = -Infinity;
    for (const q of pts) {
      if (q.v < lo) lo = q.v;
      if (q.v > hiV) hiV = q.v;
    }
    for (const q of overlay ?? []) {
      if (q.t < t0) continue;
      if (q.v < lo) lo = q.v;
      if (q.v > hiV) hiV = q.v;
    }
    // Room for the range's two lines, as far as the price's own line keeps a tenth of the height.
    if (from !== undefined && to !== undefined && hiV > lo) { const all = hiV - lo; [lo, hiV] = [Math.min(lo, Math.max(from, lo - all * 4.5)), Math.max(hiV, Math.min(to, hiV + all * 4.5))]; }
    if (hline !== undefined) hiV = Math.max(hiV, hline * 1.15);
    const span = hiV - lo || hiV * 0.001 || 1;
    if (!floor) lo -= span * 0.08;
    hiV += span * 0.08;
    // with a hold, the recorded points fill the width left of the tail and the live point is its right edge
    const rec = hold && pts.length > 2 ? pts.slice(0, -1) : pts;
    const tEnd = rec[rec.length - 1].t;
    const tail = rec === pts ? 0 : holdPx(w);
    const sc = timeScale(t0, tEnd, sessions, w - tail, 0);
    const whole = () => 0;
    const x = (t: number) => (tail && t > tEnd ? w : sc.x(t));
    const y = (v: number) => pad + (1 - (v - lo) / (hiV - lo)) * (height - 2 * pad);
    const inView = (q: Pt[]) => q.filter((r) => r.t >= t0 && r.t <= t1);
    const line = linePath(rec, x, y, whole);
    const last = rec[rec.length - 1];
    const holdLine = tail ? `M${x(last.t).toFixed(1)},${y(last.v).toFixed(1)}L${w},${y(pts[pts.length - 1].v).toFixed(1)}` : null;
    // one closed area per session run, so the fill breaks with the line
    const area = line.split("M").filter(Boolean).map((run) => {
      const first = run.split(/[L]/)[0];
      const last = run.split("L").at(-1)!;
      return `M${first.split(",")[0]},${height}L${run}L${last.split(",")[0]},${height}Z`;
    }).join("");
    const { ticks, step } = niceTicks(lo, hiV, height < 180 ? 4 : 5);
    const xs = pts.map((q) => x(q.t));
    return { x, y, xs, line, area, t0, t1, ticks, step, over: overlay ? linePath(inView(overlay), x, y, whole) : null, holdLine, tail };
  }, [pts, w, height, overlay, hline, floor, sessions, hold, from, to]);
  const drawnMarks = useMemo(() => (geo ? mergeMarks(marks.filter((m) => m.t >= geo.t0 && m.t <= geo.t1), geo.x, 8) : []), [geo, marks]);
  const markKinds = [...new Set(drawnMarks.map((m) => (m.buy ? "b" : "s")))].sort().join("");
  useEffect(() => onMarks?.(markKinds), [markKinds, onMarks]);

  const inspect = (i: number) => {
    setHi(i);
    onHover(pts[i]);
  };
  const pick = (clientX: number) => {
    if (!geo || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    const px = ((clientX - r.left) / r.width) * w;
    const xs = geo.xs;
    let a = 0;
    let b = xs.length - 1;
    while (a < b) {
      const m = (a + b) >> 1;
      if (xs[m] < px) a = m + 1;
      else b = m;
    }
    const i = a > 0 && Math.abs(xs[a - 1] - px) <= Math.abs(xs[a] - px) ? a - 1 : a;
    inspect(i);
  };
  const leave = () => {
    setHi(null);
    onHover(null);
  };
  const color = p.color ?? (up ? "var(--green)" : "var(--red)");
  const h = hi === null ? null : pts[hi];
  const point = h ?? pts.at(-1);
  const value = point && (p.unit === "percent" ? point.v.toFixed(2) + "%" : "$" + point.v.toFixed(2));
  const keyboard = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const last = pts.length - 1;
    const current = h ? hi! : last;
    const step = Math.max(1, Math.round(last / 10));
    let next: number;
    switch (e.key) {
      case "ArrowLeft": case "ArrowDown": next = current - 1; break;
      case "ArrowRight": case "ArrowUp": next = current + 1; break;
      case "PageUp": next = current + step; break;
      case "PageDown": next = current - step; break;
      case "Home": next = 0; break;
      case "End": next = last; break;
      case "Escape": leave(); return;
      default: return;
    }
    e.preventDefault();
    inspect(Math.max(0, Math.min(last, next)));
  };
  return (
    <div className="chart" ref={ref} style={{ height }}
      role="slider" tabIndex={0} aria-label={label} aria-valuemin={0} aria-valuemax={pts.length - 1}
      aria-valuenow={h && hi !== null ? hi : pts.length - 1} aria-valuetext={point && value + " · " + fmtTime(point.t, long)}
      onKeyDown={keyboard} onBlur={leave} onPointerCancel={leave}
      onPointerMove={e => pick(e.clientX)} onPointerDown={e => pick(e.clientX)}
      onPointerLeave={leave} onPointerUp={e => e.pointerType !== "mouse" && leave()}>
      {geo && (
        <svg width={w} height={height} aria-hidden="true">
          <defs>
            <linearGradient id={`g${id}`} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stopColor={color} stopOpacity=".28" />
              <stop offset="1" stopColor={color} stopOpacity="0" />
            </linearGradient>
          </defs>
          {p.priceAxis && <g aria-hidden="true" className="market-axis">
            {geo.ticks.map((v, i) => (
              <g key={i} transform={`translate(0 ${geo.y(v)})`}>
                <line x2={w} />
                <text x={w + 12} dy="0.35em">{axisLabel(v, geo.step, p.unit)}</text>
              </g>
            ))}
          </g>}
          {band?.map((v, i) => { const y = geo.y(v); return y > 0 && y < height ? <line key={i} className="band" x1={0} x2={w} y1={y} y2={y} /> : null; })}
          {hline !== undefined && (
            <g className="hline">
              <line x1={0} x2={w} y1={geo.y(hline)} y2={geo.y(hline)} />
              <text x={w - 4} y={geo.y(hline) - 6} textAnchor="end">
                {hline}%
              </text>
            </g>
          )}
          <g key={`v${view}`} className={swapped.current ? "swap" : undefined}>
            <path key={`a${animKey}`} className="area" d={geo.area} fill={`url(#g${id})`} />
            {geo.over && <path key={`o${animKey}`} className="over" d={geo.over} />}
            <path key={`l${animKey}`} className="line" d={geo.line} stroke={color} pathLength={1} />
            {geo.holdLine && <path className="hold" d={geo.holdLine} stroke={color} />}
          </g>
          {drawnMarks.map((m, i) => (
            <circle key={i} className={`mark ${m.buy ? "b" : "s"} ${m.you ? "you" : ""}`} cx={geo.x(m.t)} cy={geo.y(m.v)} r={m.you ? 5.5 : 4} />
          ))}
          {h && (
            <g className="cross">
              <line x1={geo.x(h.t)} x2={geo.x(h.t)} y1={0} y2={height} />
              <circle cx={geo.x(h.t)} cy={geo.y(h.v)} r={5} fill={color} />
            </g>
          )}
          {!h && <circle className="now-ring" cx={geo.x(pts[pts.length - 1].t)} cy={geo.y(pts[pts.length - 1].v)} r={4} stroke={color} />}
          {!h && <circle className="now-dot" cx={geo.x(pts[pts.length - 1].t)} cy={geo.y(pts[pts.length - 1].v)} r={4} fill={color} />}
        </svg>
      )}
      {caption && !h && <span className="chart-cap">{caption}</span>}
      {h && geo && (
        <span className="cross-time" style={{ left: Math.min(Math.max(geo.x(h.t), long ? 84 : 74), w - (long ? 84 : 74)) }}>
          {fmtTime(h.t, long)}
        </span>
      )}
    </div>
  );
}

/** A sparkline. Given `pts` with times and `sessions`, x is trading time like the price chart, a
 *  dotted line marks the first value (so the end reads above or below it, as the change does), and
 *  with `hold` the live price is joined by a dashed stub instead of a jump in the line. */
export function Spark({ values, pts, sessions, hold, up, w = 76, h = 30, area = false }: { values?: number[]; pts?: Pt[]; sessions?: Span[]; hold?: Hold | null; up: boolean; w?: number; h?: number;
  /** Filled down to the foot. */
  area?: boolean }) {
  const vals = pts ? pts.map((q) => q.v) : values ?? [];
  if (vals.length < 2) return <span className="spark" style={{ width: w, height: h }} />;
  let lo = Infinity;
  let hiV = -Infinity;
  for (const v of vals) {
    if (v < lo) lo = v;
    if (v > hiV) hiV = v;
  }
  const span = hiV - lo || 1;
  const y = (v: number) => (2 + (1 - (v - lo) / span) * (h - 4)).toFixed(1);
  const stroke = up ? "var(--green)" : "var(--red)";
  const common = { fill: "none", stroke, strokeWidth: 1.6, strokeLinejoin: "round" as const, strokeLinecap: "round" as const, vectorEffect: "non-scaling-stroke" as const };
  if (!pts) {
    const step = Math.max(1, Math.floor(vals.length / 60));
    const out: string[] = [];
    for (let i = 0; i < vals.length; i += step) out.push(`${((i / (vals.length - 1)) * w).toFixed(1)},${y(vals[i])}`);
    out.push(`${w},${y(vals[vals.length - 1])}`);
    return (
      <svg className="spark" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" width="100%" height={h} aria-hidden>
        <polyline points={out.join(" ")} {...common} />
      </svg>
    );
  }
  const tail = hold && pts.length > 2 ? Math.round(w * 0.12) : 0;
  const rec = tail ? pts.slice(0, -1) : pts;
  const sc = timeScale(rec[0].t, rec[rec.length - 1].t, sessions, w - tail, 0);
  const step = Math.max(1, Math.floor(rec.length / 80));
  const out: string[] = [];
  for (let i = 0; i < rec.length; i += step) out.push(`${sc.x(rec[i].t).toFixed(1)},${y(rec[i].v)}`);
  const end = rec[rec.length - 1];
  out.push(`${sc.x(end.t).toFixed(1)},${y(end.v)}`);
  const live = pts[pts.length - 1];
  return (
    <svg className="spark" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" width="100%" height={h} aria-hidden>
      {area && <polygon className="spark-area" points={`0,${h} ${out.join(" ")} ${sc.x(end.t).toFixed(1)},${h}`} fill={stroke} fillOpacity={0.14} />}
      <line className="spark-base" x1={0} x2={w} y1={y(vals[0])} y2={y(vals[0])} vectorEffect="non-scaling-stroke" />
      <polyline points={out.join(" ")} {...common} />
      {tail > 0 && <polyline className="spark-hold" points={`${(w - tail).toFixed(1)},${y(end.v)} ${w},${y(live.v)}`} {...common} />}
    </svg>
  );
}

/** How far a stock's two prices are apart, as a ring filling toward the limit. */
export function GapRing({ gap, max, size = 24 }: { gap: number; max: number; size?: number }) {
  const r = 9;
  const c = 2 * Math.PI * r;
  const f = Math.min(1, gap / max);
  const tone = f >= 1 ? "bad" : f >= 0.5 ? "warm" : "ok";
  return (
    <svg className={`gapring ${tone}`} width={size} height={size} viewBox="0 0 24 24" aria-label={`Price sources ${(gap / 100).toFixed(2)}% apart`}>
      <title>{`2 sources · ${(gap / 100).toFixed(2)}% apart · limit ${max / 100}%`}</title>
      <circle cx="12" cy="12" r={r} className="t" />
      <circle cx="12" cy="12" r={r} className="f" strokeDasharray={`${Math.max(0.04, f) * c} ${c}`} transform="rotate(-90 12 12)" />
    </svg>
  );
}

/** The seven stocks inside a holding, as a donut in their colors. */
export function Donut({ parts, size = 84, dim }: { parts: { sym: string; w: number }[]; size?: number; dim?: boolean }) {
  const total = parts.reduce((a, b) => a + b.w, 0) || 1;
  let acc = 0;
  const stops = parts.map((p) => {
    const a = (acc / total) * 360;
    acc += p.w;
    const b = (acc / total) * 360;
    return `${BRAND[p.sym]} ${a.toFixed(1)}deg ${(b - 1.5).toFixed(1)}deg, transparent ${(b - 1.5).toFixed(1)}deg ${b.toFixed(1)}deg`;
  });
  return <span className={`donut7 ${dim ? "dim" : ""}`} style={{ width: size, height: size, background: `conic-gradient(${stops.join(",")})` }} aria-hidden />;
}

/** A half-circle gauge from 0 to 1, with an optional limit tick. */
export function Gauge({ value, size = 220, tone = "var(--yellow)", children }: { value: number; size?: number; tone?: string; children?: React.ReactNode }) {
  const r = 80;
  const c = Math.PI * r;
  const f = Math.max(0, Math.min(1, value));
  return (
    <div className="gauge" style={{ width: size }}>
      <svg viewBox="0 0 200 110" aria-hidden>
        <path d="M20,100 A80,80 0 0 1 180,100" className="g-track" />
        <path d="M20,100 A80,80 0 0 1 180,100" className="g-fill" stroke={tone} strokeDasharray={`${f * c} ${c}`} />
      </svg>
      <div className="gauge-in">{children}</div>
    </div>
  );
}

/** A QR code drawn as SVG squares. */
export function Qr({ text, size = 168 }: { text: string; size?: number }) {
  const cells = useMemo(() => {
    const q = qrcode(0, "M");
    q.addData(text);
    q.make();
    const n = q.getModuleCount();
    const rects: string[] = [];
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) rects.push(`M${c},${r}h1v1h-1z`);
    return { n, d: rects.join("") };
  }, [text]);
  return (
    <svg className="qr" width={size} height={size} viewBox={`-2 -2 ${cells.n + 4} ${cells.n + 4}`} role="img" aria-label="QR code of your address">
      <rect x={-2} y={-2} width={cells.n + 4} height={cells.n + 4} fill="#fff" rx={2} />
      <path d={cells.d} fill="#0b0b10" />
    </svg>
  );
}

export { timeTicks };

/** The time axis under a chart: the same ticks and the same trading-time mapping as Chart, so a
 *  label sits over the point it names. Positions are CSS, so they follow the chart's width. With
 *  `hold`, the ticks stop before the chart's tail and "Now" names the live point at the right edge. */
export function TimeScale({ pts, day, sessions, hold }: { pts: Pt[]; day: boolean; sessions?: Span[]; hold?: Hold | null }) {
  if (pts.length < 2) return <div className="small muted">No history in this range</div>;
  const tail = !!hold && pts.length > 2;
  const first = pts[0].t, last = pts[tail ? pts.length - 2 : pts.length - 1].t;
  const ax = timeAxis(first, last, sessions);
  const left = (f: number) => (tail ? `calc(${(f * 100).toFixed(3)}% - ${f.toFixed(4)} * ${HOLD_CSS})` : `${(f * 100).toFixed(3)}%`);
  return <div className="time-scale">
    <div className="ticks">{timeTicks(first, last, day, 5, sessions).map((t) => [t, ax.at(t)] as const)
      // on a trading-time axis a midnight just after the session opens sits on the edge: leave it out
      .filter(([, { f }]) => !sessions?.length || (f > 0.05 && f < (tail ? 0.9 : 0.97))).map(([t, { f }]) => (
      <span key={t} className={f < 0.08 ? "lead" : !tail && f > 0.92 ? "tail" : undefined} style={{ left: left(f) }}>{day ? nyClock(t) : nyDay(t)}</span>
    ))}{tail && <span key="now" className="tail now" style={{ left: "100%" }}>Now</span>}</div>
  </div>;
}
