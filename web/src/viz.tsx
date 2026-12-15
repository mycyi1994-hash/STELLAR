// Small drawing pieces: the price chart, sparklines, stock badges, the gap ring and the holdings
// donut. They only draw what they are given.
import { useEffect, useId, useMemo, useRef, useState } from "react";

export type Pt = { t: number; v: number };
export type Mark = { t: number; v: number; buy: boolean; you: boolean };

// Colors to tell the seven stocks apart at a glance (not their logos).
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
    <span className="badge" style={{ width: size, height: size, background: BRAND[sym] ?? "#555", fontSize: size * 0.42 }} aria-hidden>
      {sym[0]}
    </span>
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

const fmtTime = (t: number, long: boolean) =>
  new Date(t * 1000).toLocaleString("en-US", long ? { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" } : { weekday: "short", hour: "numeric", minute: "2-digit" });

/** Area chart with a touch/hover crosshair. `onHover` reports the point under the finger. */
export function Chart(p: { pts: Pt[]; marks?: Mark[]; launch?: number; height: number; up: boolean; long: boolean; onHover: (pt: Pt | null) => void; animKey: string }) {
  const { pts, marks = [], launch, height, up, long, onHover, animKey } = p;
  const [ref, w] = useWidth<HTMLDivElement>();
  const [hi, setHi] = useState<number | null>(null);
  const id = useId().replace(/:/g, "");
  const pad = 14;
  const geo = useMemo(() => {
    if (pts.length < 2 || w === 0) return null;
    const t0 = pts[0].t;
    const t1 = pts[pts.length - 1].t;
    let lo = Infinity;
    let hiV = -Infinity;
    for (const q of pts) {
      if (q.v < lo) lo = q.v;
      if (q.v > hiV) hiV = q.v;
    }
    const span = hiV - lo || hiV * 0.001 || 1;
    lo -= span * 0.08;
    hiV += span * 0.08;
    const x = (t: number) => ((t - t0) / (t1 - t0 || 1)) * w;
    const y = (v: number) => pad + (1 - (v - lo) / (hiV - lo)) * (height - 2 * pad);
    const line = pts.map((q, i) => `${i ? "L" : "M"}${x(q.t).toFixed(1)},${y(q.v).toFixed(1)}`).join("");
    const area = `${line}L${w},${height}L0,${height}Z`;
    return { x, y, line, area, t0, t1 };
  }, [pts, w, height]);

  const pick = (clientX: number) => {
    if (!geo || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    const t = geo.t0 + ((clientX - r.left) / r.width) * (geo.t1 - geo.t0);
    let a = 0;
    let b = pts.length - 1;
    while (a < b) {
      const m = (a + b) >> 1;
      if (pts[m].t < t) a = m + 1;
      else b = m;
    }
    const i = a > 0 && Math.abs(pts[a - 1].t - t) < Math.abs(pts[a].t - t) ? a - 1 : a;
    setHi(i);
    onHover(pts[i]);
  };
  const leave = () => {
    setHi(null);
    onHover(null);
  };
  const color = up ? "var(--green)" : "var(--red)";
  const h = hi !== null ? pts[hi] : null;
  return (
    <div className="chart" ref={ref} style={{ height }} onPointerMove={(e) => pick(e.clientX)} onPointerDown={(e) => pick(e.clientX)} onPointerLeave={leave} onPointerUp={(e) => e.pointerType !== "mouse" && leave()}>
      {geo && (
        <svg width={w} height={height} role="img" aria-label="Price chart">
          <defs>
            <linearGradient id={`g${id}`} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stopColor={color} stopOpacity=".28" />
              <stop offset="1" stopColor={color} stopOpacity="0" />
            </linearGradient>
          </defs>
          {launch !== undefined && launch > geo.t0 && launch < geo.t1 && (
            <g className="launch">
              <line x1={geo.x(launch)} x2={geo.x(launch)} y1={0} y2={height} />
              <text x={geo.x(launch) + 6} y={12}>
                launch
              </text>
            </g>
          )}
          <path key={`a${animKey}`} className="area" d={geo.area} fill={`url(#g${id})`} />
          <path key={`l${animKey}`} className="line" d={geo.line} stroke={color} pathLength={1} />
          {marks
            .filter((m) => m.t >= geo.t0 && m.t <= geo.t1)
            .map((m, i) => (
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
      {h && geo && (
        <span className="cross-time" style={{ left: Math.min(Math.max(geo.x(h.t), 50), w - 50) }}>
          {fmtTime(h.t, long)}
        </span>
      )}
    </div>
  );
}

export function Spark({ values, up, w = 76, h = 30 }: { values: number[]; up: boolean; w?: number; h?: number }) {
  if (values.length < 2) return <span style={{ width: w }} />;
  let lo = Infinity;
  let hiV = -Infinity;
  for (const v of values) {
    if (v < lo) lo = v;
    if (v > hiV) hiV = v;
  }
  const span = hiV - lo || 1;
  const step = Math.max(1, Math.floor(values.length / 60));
  const pts: string[] = [];
  for (let i = 0; i < values.length; i += step) pts.push(`${((i / (values.length - 1)) * w).toFixed(1)},${(2 + (1 - (values[i] - lo) / span) * (h - 4)).toFixed(1)}`);
  pts.push(`${w},${(2 + (1 - (values[values.length - 1] - lo) / span) * (h - 4)).toFixed(1)}`);
  return (
    <svg className="spark" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" width="100%" height={h} aria-hidden>
      <polyline points={pts.join(" ")} fill="none" stroke={up ? "var(--green)" : "var(--red)"} strokeWidth={1.6} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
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
