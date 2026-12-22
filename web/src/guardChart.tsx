// The Guard page's gap chart. It draws only what was measured, on the app's one clock:
// - the line breaks wherever two samples are more than two steps apart (no line through hours with no data),
// - readings from closed hours are drawn in grey under the hatch; only open hours are drawn in yellow,
// - a stretch with no samples wide enough to read says "Not saved" instead of staying blank,
// - the crosshair and the axis read New York 24 h time, the same as the stats above the chart.
import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import { nyMidnight, nyParts, nyTime } from "./lib";
import type { Pt } from "./viz";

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

/** Points split wherever two neighbours are more than `maxGap` seconds apart. */
export function runs(pts: Pt[], maxGap: number): Pt[][] {
  const out: Pt[][] = [];
  for (const p of pts) {
    const cur = out.at(-1);
    if (cur && p.t - cur.at(-1)!.t <= maxGap) cur.push(p);
    else out.push([p]);
  }
  return out;
}

export function GapChart(p: {
  pts: Pt[];
  /** Open stretches; everything else is hatched and drawn grey. */
  open: [number, number][];
  /** The archive's sample step, in seconds. */
  step: number;
  hline: number;
  height: number;
  onHover: (pt: Pt | null) => void;
  animKey: string;
  label: string;
}) {
  const { pts, open, step, hline, height, onHover, animKey, label } = p;
  const [ref, w] = useWidth<HTMLDivElement>();
  const [hi, setHi] = useState<number | null>(null);
  const id = useId().replace(/:/g, "");
  const pad = 14;
  const geo = useMemo(() => {
    if (pts.length < 2 || w === 0) return null;
    const t0 = pts[0].t;
    const t1 = pts[pts.length - 1].t;
    let hiV = -Infinity;
    for (const q of pts) if (q.v > hiV) hiV = q.v;
    hiV = Math.max(hiV, hline * 1.15);
    hiV += hiV * 0.08;
    // The last 6 px are kept free so the "now" dot is not cut by the chart's edge.
    const span = w - 6;
    const x = (t: number) => ((t - t0) / (t1 - t0 || 1)) * span;
    const y = (v: number) => pad + (1 - v / hiV) * (height - 2 * pad);
    const segs = runs(pts, 2 * step);
    const line = segs.map((s) => s.map((r, i) => `${i ? "L" : "M"}${x(r.t).toFixed(1)},${y(r.v).toFixed(1)}`).join("")).join("");
    const area = segs
      .filter((s) => s.length > 1)
      .map((s) => s.map((r, i) => `${i ? "L" : "M"}${x(r.t).toFixed(1)},${y(r.v).toFixed(1)}`).join("") + `L${x(s.at(-1)!.t).toFixed(1)},${height}L${x(s[0].t).toFixed(1)},${height}Z`)
      .join("");
    // A sample with no neighbour on either side is a dot, not a line.
    const dots = segs.filter((s) => s.length === 1).map((s) => s[0]);
    const rects = (list: [number, number][]) =>
      list.filter(([a, b]) => b > t0 && a < t1).map(([a, b]) => [x(Math.max(a, t0)), x(Math.min(b, t1))] as [number, number]);
    // The first sample at an open still carries the closed-market price, so the yellow (checked) line
    // starts one step after each open, as the 1M figure does. The hatching keeps the real hours.
    const checked = open.map(([a, b]) => [a + step, b] as [number, number]);
    const openRects = rects(checked);
    const shut: [number, number][] = [];
    let cur = 0;
    for (const [a, b] of rects(open)) {
      if (a > cur) shut.push([cur, a]);
      cur = Math.max(cur, b);
    }
    // The free strip at the edge is hatched only if the chart ends in closed hours.
    if (cur < span - 0.5) shut.push([cur, w]);
    // Stretches with no samples (between the archive's end and now, say) are named, not left blank.
    const holes: [number, number][] = [];
    for (let i = 1; i < segs.length; i++) {
      const a = x(segs[i - 1].at(-1)!.t);
      const b = x(segs[i][0].t);
      if (b - a >= 84) holes.push([a, b]);
    }
    return { x, y, line, area, dots, openRects, shut, holes, t0, t1, isOpen: (t: number) => checked.some(([a, b]) => t >= a && t < b) };
  }, [pts, w, height, hline, step, open]);

  const inspect = (i: number) => {
    setHi(i);
    onHover(pts[i]);
  };
  const pick = (clientX: number) => {
    if (!geo || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    const t = geo.t0 + Math.min(1, (clientX - r.left) / Math.max(1, r.width - 6)) * (geo.t1 - geo.t0);
    let a = 0;
    let b = pts.length - 1;
    while (a < b) {
      const m = (a + b) >> 1;
      if (pts[m].t < t) a = m + 1;
      else b = m;
    }
    inspect(a > 0 && Math.abs(pts[a - 1].t - t) < Math.abs(pts[a].t - t) ? a - 1 : a);
  };
  const leave = () => {
    setHi(null);
    onHover(null);
  };
  const h = hi === null ? null : pts[hi];
  const point = h ?? pts.at(-1);
  const keyboard = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const last = pts.length - 1;
    const current = h ? hi! : last;
    const jump = Math.max(1, Math.round(last / 10));
    let next: number;
    switch (e.key) {
      case "ArrowLeft": case "ArrowDown": next = current - 1; break;
      case "ArrowRight": case "ArrowUp": next = current + 1; break;
      case "PageUp": next = current + jump; break;
      case "PageDown": next = current - jump; break;
      case "Home": next = 0; break;
      case "End": next = last; break;
      case "Escape": leave(); return;
      default: return;
    }
    e.preventDefault();
    inspect(Math.max(0, Math.min(last, next)));
  };
  const end = pts.at(-1);
  return (
    <div className="chart gd-chart" ref={ref} style={{ height }}
      role="slider" tabIndex={0} aria-label={label} aria-valuemin={0} aria-valuemax={pts.length - 1}
      aria-valuenow={h && hi !== null ? hi : pts.length - 1} aria-valuetext={point && point.v.toFixed(2) + "% · " + nyTime(point.t, { date: true })}
      onKeyDown={keyboard} onBlur={leave} onPointerCancel={leave}
      onPointerMove={(e) => pick(e.clientX)} onPointerDown={(e) => pick(e.clientX)}
      onPointerLeave={leave} onPointerUp={(e) => e.pointerType !== "mouse" && leave()}>
      {geo && (
        <svg width={w} height={height} aria-hidden="true">
          <defs>
            <linearGradient id={`g${id}`} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stopColor="var(--yellow)" stopOpacity=".28" />
              <stop offset="1" stopColor="var(--yellow)" stopOpacity="0" />
            </linearGradient>
            <pattern id={`h${id}`} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect className="shade-bg" width="6" height="6" />
              <line className="shade-ln" x1="0" y1="0" x2="0" y2="6" strokeWidth="2" />
            </pattern>
            <clipPath id={`o${id}`}>
              {geo.openRects.map(([a, b], i) => <rect key={i} x={a} y={-pad} width={Math.max(0, b - a)} height={height + 2 * pad} />)}
            </clipPath>
          </defs>
          {geo.shut.map(([a, b], i) => <rect key={i} className="shade" x={a} y={0} width={Math.max(0, b - a)} height={height} fill={`url(#h${id})`} />)}
          {geo.holes.map(([a, b]) => (
            <g key={a} className="gd-hole">
              <line x1={a + 6} x2={b - 6} y1={height - pad} y2={height - pad} />
              <text x={(a + b) / 2} y={height - pad - 8} textAnchor="middle">Not saved</text>
            </g>
          ))}
          <g className="hline">
            <line x1={0} x2={w} y1={geo.y(hline)} y2={geo.y(hline)} />
            <text x={w - 4} y={geo.y(hline) - 6} textAnchor="end">{hline}%</text>
          </g>
          <path key={`a${animKey}`} className="area" d={geo.area} fill={`url(#g${id})`} clipPath={`url(#o${id})`} />
          {/* closed hours: grey; open hours: the same path again in yellow, clipped to the open stretches */}
          <path key={`c${animKey}`} className="line gd-closed" d={geo.line} pathLength={1} />
          <path key={`l${animKey}`} className="line gd-open" d={geo.line} pathLength={1} clipPath={`url(#o${id})`} />
          {geo.dots.map((q) => <circle key={q.t} className={"gd-lone" + (geo.isOpen(q.t) ? " on" : "")} cx={geo.x(q.t)} cy={geo.y(q.v)} r={3} />)}
          {h && (
            <g className="cross">
              <line x1={geo.x(h.t)} x2={geo.x(h.t)} y1={0} y2={height} />
              <circle cx={geo.x(h.t)} cy={geo.y(h.v)} r={5} className={"gd-cross-dot" + (geo.isOpen(h.t) ? " on" : "")} />
            </g>
          )}
          {!h && end && <circle className={"gd-end" + (geo.isOpen(end.t) ? " on" : "")} cx={geo.x(end.t)} cy={geo.y(end.v)} r={4} />}
        </svg>
      )}
      {h && geo && (
        <span className="cross-time" style={{ left: Math.min(Math.max(geo.x(h.t), 96), w - 96) }}>
          {nyTime(h.t, { date: true })}
        </span>
      )}
    </div>
  );
}

const MONTH = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "short", day: "numeric" });
const pad2 = (n: number) => String(n).padStart(2, "0");
function ymdAfter(y: number, m: number, d: number, n: number): [number, number, number] {
  const x = new Date(Date.UTC(y, m - 1, d + n));
  return [x.getUTCFullYear(), x.getUTCMonth() + 1, x.getUTCDate()];
}

/** Axis ticks in New York time: whole hours ("06:00") for a day, midnights ("Dec 14") for longer
 *  spans. The step is the smallest that keeps at most `max` ticks. */
export function nyTicks(first: number, last: number, day: boolean, max = 5): { t: number; label: string }[] {
  if (!(last > first)) return [];
  const list = (step: number) => {
    const out: { t: number; label: string }[] = [];
    if (day) {
      for (let t = Math.ceil(first / 3600) * 3600; t <= last; t += 3600) {
        const p = nyParts(t);
        if (p.min === 0 && p.h % step === 0) out.push({ t, label: `${pad2(p.h)}:00` });
      }
    } else {
      const p = nyParts(first);
      let [y, m, d] = [p.y, p.m, p.d];
      for (let k = 0; k < 400; k++) {
        const t = nyMidnight(y, m, d);
        if (t > last) break;
        if (t >= first) {
          const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
          const n = Math.round(Date.UTC(y, m - 1, d) / 864e5);
          if (step === 7 ? wd === 1 : step === 14 ? wd === 1 && Math.floor(n / 7) % 2 === 0 : n % step === 0) out.push({ t, label: MONTH.format(t * 1000) });
        }
        [y, m, d] = ymdAfter(y, m, d, 1);
      }
    }
    return out;
  };
  const steps = day ? [1, 2, 3, 4, 6, 12] : [1, 2, 7, 14];
  for (const s of steps) {
    const t = list(s);
    if (t.length <= max) return t;
  }
  return list(steps[steps.length - 1]);
}

export function GapScale({ pts, day }: { pts: Pt[]; day: boolean }) {
  if (pts.length < 2) return <div className="small muted">No history in this range</div>;
  const first = pts[0].t;
  const last = pts[pts.length - 1].t;
  return (
    <div className="time-scale">
      <div className="ticks">
        {nyTicks(first, last, day).map(({ t, label }) => {
          const f = (t - first) / (last - first);
          return <span key={t} className={f < 0.08 ? "lead" : f > 0.92 ? "tail" : undefined} style={{ left: `${f * 100}%` }}>{label}</span>;
        })}
      </div>
    </div>
  );
}
