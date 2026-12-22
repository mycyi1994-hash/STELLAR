// Small drawing pieces: the price chart, sparklines, stock badges, the gap ring and the holdings
// donut. They only draw what they are given.
import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import qrcode from "qrcode-generator";
import { money, nyTime } from "./lib";
import { type Hold, type Span, linePath, mergeMarks, nyClock, nyDay, timeAxis, timeScale, timeTicks, BREAK_PX, HOLD_CSS, holdPx } from "./chartTime";

export type Pt = { t: number; v: number };
export type Mark = { t: number; v: number; buy: boolean; you: boolean };

// Colors to tell the seven stocks apart at a glance (not their logos). AAPL's silver is too pale for
// text on white, so theme.css swaps it for a darker grey in the light theme (matched on "d4d4dc").
export const BRAND: Record<string, string> = {
  AAPL: "#d4d4dc",
  MSFT: "#22b5f2",
  NVDA: "#76b900",
  AMZN: "#ff9900",
  META: "#8b6bff",
  TSLA: "#ef3e4a",
  GOOGL: "#4a8af4",
};

export function Badge({ sym, size = 36 }: { sym: string; size?: number }) {
  return (
    <span className="badge" style={{ width: size, height: size, ["--b" as string]: BRAND[sym] ?? "#8a8f9c", fontSize: size * 0.42 }} aria-hidden>
      {sym[0]}
    </span>
  );
}

/** One order fanning out into the seven stocks: each line ends at the dollars that stock receives,
 *  the order less the fee times the vault's weight. `usd` and `fee` are 7-decimal USDC; null shows dashes. */
export function Fan({ components, usd, fee }: { components: { symbol: string; weight_bps: number }[]; usd: bigint | null; fee: bigint }) {
  const n = components.length;
  const net = usd !== null && usd > fee ? usd - fee : null;
  const xs = components.map((_, i) => (320 * (i + 0.5)) / n);
  // Whole cents by largest remainder over the weights' actual sum, so the cells add up to the net.
  const cents = net === null ? [] : (() => {
    const total = net / 100_000n;
    const tot = components.reduce((a, c) => a + BigInt(c.weight_bps), 0n) || 1n;
    const raw = components.map((c) => total * BigInt(c.weight_bps));
    const out = raw.map((x) => x / tot);
    let left = total - out.reduce((a, b) => a + b, 0n);
    const order = raw.map((x, i) => [x % tot, i] as const).sort((a, b) => (b[0] > a[0] ? 1 : b[0] < a[0] ? -1 : a[1] - b[1]));
    for (const [, i] of order) { if (left <= 0n) break; out[i] += 1n; left -= 1n; }
    return out;
  })();
  const cell = (i: number) => money(Number(cents[i]) / 100);
  return (
    <div className="fan" aria-label={`Your order splits into ${n} stocks`}>
      <div className="fan-head"><b>{n} stocks</b></div>
      <svg viewBox="0 0 320 70" preserveAspectRatio="none" aria-hidden>
        {components.map((c, i) => (
          <path key={c.symbol} pathLength={1} d={`M160,2 C160,40 ${xs[i]},30 ${xs[i]},68`} style={{ ["--b" as string]: BRAND[c.symbol] ?? "#8a8f9c", animationDelay: `${i * 60}ms` }} />
        ))}
        <circle cx="160" cy="3" r="3" />
      </svg>
      <ol style={{ gridTemplateColumns: `repeat(${n}, 1fr)` }}>
        {components.map((c, i) => (
          <li key={c.symbol} style={{ ["--b" as string]: BRAND[c.symbol] ?? "#8a8f9c" }}>
            {/* one block per stock, so a stock's name and amount stay together when phones stagger the row */}
            <div className="fan-cell">
              <b>{c.symbol}</b>
              <span>{net === null ? "—" : cell(i)}</span>
            </div>
          </li>
        ))}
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
 *  `overlay` draws a second, dashed line on the same scale; `shade` greys out time spans;
 *  `hline` draws a dashed level (a limit); `floor` keeps zero in view. With `sessions`, the x axis
 *  is trading time: closed hours take no width and the line breaks at each session break.
 *  `view` names what is shown (a range): changing it swaps the line in place, without replaying
 *  the first draw. `onMarks` hears which fill colours ("b", "s") are drawn, after merging.
 *  With `hold`, the last point (the live price) sits at the right edge after a fixed-width tail:
 *  hatched and named "Closed" when the market was closed since the last record, "Not saved" when
 *  trading time went by since the history file was last built; a dashed line, not the price line, crosses it. Session breaks
 *  are hatched the same way. `caption` names what the chart shows (the trading day of a 1D). */
export function Chart(p: {
  pts: Pt[];
  marks?: Mark[];
  launch?: number;
  height: number;
  up: boolean;
  long: boolean;
  onHover: (pt: Pt | null) => void;
  animKey: string;
  overlay?: Pt[];
  shade?: [number, number][];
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
}) {
  const { pts, marks = [], launch, height, up, long, onHover, animKey, overlay, shade, hline, floor, label = "Price chart", sessions, view, onMarks, hold, caption } = p;
  const [ref, w] = useWidth<HTMLDivElement>();
  const [hi, setHi] = useState<number | null>(null);
  // The first line draws in; after the view changes, a new line fades in fast instead (.swap).
  const firstView = useRef(view);
  const swapped = useRef(false);
  if (view !== firstView.current) swapped.current = true;
  useEffect(() => setHi(null), [view]);
  const id = useId().replace(/:/g, "");
  const pad = 14;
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
    if (hline !== undefined) hiV = Math.max(hiV, hline * 1.15);
    const span = hiV - lo || hiV * 0.001 || 1;
    if (!floor) lo -= span * 0.08;
    hiV += span * 0.08;
    // with a hold, the recorded points fill the width left of the tail and the live point is its right edge
    const rec = hold && pts.length > 2 ? pts.slice(0, -1) : pts;
    const tEnd = rec[rec.length - 1].t;
    const tail = rec === pts ? 0 : holdPx(w);
    const sc = timeScale(t0, tEnd, sessions, w - tail);
    const x = (t: number) => (tail && t > tEnd ? w : sc.x(t));
    const y = (v: number) => pad + (1 - (v - lo) / (hiV - lo)) * (height - 2 * pad);
    const inView = (q: Pt[]) => q.filter((r) => r.t >= t0 && r.t <= t1);
    const line = linePath(rec, x, y, sc.part);
    const last = rec[rec.length - 1];
    const holdLine = tail ? `M${x(last.t).toFixed(1)},${y(last.v).toFixed(1)}L${w},${y(pts[pts.length - 1].v).toFixed(1)}` : null;
    // closed hours: each break between two sessions, and the tail when the market is closed
    const shut: [number, number][] = sc.segs.slice(1).map(([a], i) => [sc.x(sc.segs[i][1]), sc.x(a)]);
    if (tail && hold === "closed") shut.push([w - tail, w]);
    // one closed area per session run, so the fill breaks with the line
    const area = line.split("M").filter(Boolean).map((run) => {
      const first = run.split(/[L]/)[0];
      const last = run.split("L").at(-1)!;
      return `M${first.split(",")[0]},${height}L${run}L${last.split(",")[0]},${height}Z`;
    }).join("");
    const { ticks, step } = niceTicks(lo, hiV, height < 180 ? 4 : 5);
    const xs = pts.map((q) => x(q.t));
    return { x, y, xs, line, area, t0, t1, ticks, step, over: overlay ? linePath(inView(overlay), x, y, sc.part) : null, holdLine, shut, tail };
  }, [pts, w, height, overlay, hline, floor, sessions, hold]);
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
            <pattern id={`h${id}`} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect className="shade-bg" width="6" height="6" />
              <line className="shade-ln" x1="0" y1="0" x2="0" y2="6" strokeWidth="2" />
            </pattern>
          </defs>
          {p.priceAxis && <g aria-hidden="true" className="market-axis">
            {geo.ticks.map((v, i) => (
              <g key={i} transform={`translate(0 ${geo.y(v)})`}>
                <line x2={w} />
                <text x={w + 12} dy="0.35em">{axisLabel(v, geo.step, p.unit)}</text>
              </g>
            ))}
          </g>}
          {shade
            ?.filter(([a, b]) => b > geo.t0 && a < geo.t1)
            .map(([a, b], i) => {
              const x0 = geo.x(Math.max(a, geo.t0));
              return <rect key={i} className="shade" x={x0} y={0} width={Math.max(0, geo.x(Math.min(b, geo.t1)) - x0)} height={height} fill={`url(#h${id})`} />;
            })}
          {geo.shut.map(([a, b], i) => <rect key={"c" + i} className="shade closed" x={a} y={0} width={Math.max(0, b - a)} height={height} fill={`url(#h${id})`} />)}
          {geo.tail > 0 && (
            <text className="hold-label" x={w - geo.tail / 2} y={12} textAnchor="middle">{hold === "closed" ? "Closed" : "Not saved"}</text>
          )}
          {hline !== undefined && (
            <g className="hline">
              <line x1={0} x2={w} y1={geo.y(hline)} y2={geo.y(hline)} />
              <text x={w - 4} y={geo.y(hline) - 6} textAnchor="end">
                {hline}%
              </text>
            </g>
          )}
          {launch !== undefined && launch > geo.t0 && launch < geo.t1 && (
            <g className="launch">
              <line x1={geo.x(launch)} x2={geo.x(launch)} y1={0} y2={height} />
              <text x={geo.x(launch) + (geo.x(launch) > w - geo.tail - 56 ? -6 : 6)} y={12} textAnchor={geo.x(launch) > w - geo.tail - 56 ? "end" : "start"}>
                launch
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
export function Spark({ values, pts, sessions, hold, up, w = 76, h = 30 }: { values?: number[]; pts?: Pt[]; sessions?: Span[]; hold?: Hold | null; up: boolean; w?: number; h?: number }) {
  const vals = pts ? pts.map((q) => q.v) : values ?? [];
  if (vals.length < 2) return <span style={{ width: w }} />;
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
export function TimeScale({ pts, launch, day, sessions, hold }: { pts: Pt[]; launch?: number; day: boolean; sessions?: Span[]; hold?: Hold | null }) {
  if (pts.length < 2) return <div className="small muted">No history in this range</div>;
  const tail = !!hold && pts.length > 2;
  const first = pts[0].t, last = pts[tail ? pts.length - 2 : pts.length - 1].t;
  const ax = timeAxis(first, last, sessions);
  const left = (f: number, px: number) => {
    const fixed = px ? ` + ${px.toFixed(2)}px` : "";
    return tail ? `calc(${(f * 100).toFixed(3)}%${fixed} - ${f.toFixed(4)} * ${HOLD_CSS})` : px ? `calc(${(f * 100).toFixed(3)}%${fixed})` : `${(f * 100).toFixed(3)}%`;
  };
  return <div className="time-scale">
    <div className="ticks">{timeTicks(first, last, day, 5, sessions).map((t) => [t, ax.at(t)] as const)
      // on a trading-time axis a midnight just after the session opens sits on the edge: leave it out
      .filter(([, { f }]) => !sessions?.length || (f > 0.05 && f < (tail ? 0.9 : 0.97))).map(([t, { f, k }]) => {
      const px = (k - f * ax.breaks) * BREAK_PX;
      return <span key={t} className={f < 0.08 ? "lead" : !tail && f > 0.92 ? "tail" : undefined} style={{ left: left(f, px) }}>{day ? nyClock(t) : nyDay(t)}</span>;
    })}{tail && <span key="now" className="tail now" style={{ left: "100%" }}>Now</span>}</div>
    {launch && first < launch && <small>Before launch · reconstructed from historical prices</small>}
  </div>;
}
