// What a lender earns a year against how much of the pool is borrowed: the reserve's own curve, with
// where it stands now. Point at it (or use the arrow keys) to read any other point.
import { KeyboardEvent, PointerEvent, useEffect, useRef, useState } from "react";
import { aprText } from "./portfolioModel";
import "./earnArt.css";

/** Past this the pool lends no more. */
const END = 0.95;

export function RateCurve({ rate, now }: { /** The yearly rate, a fraction, at a use from 0 to 1. */ rate: (used: number) => number; now: number }) {
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(690);
  useEffect(() => {
    if (!box.current) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(260, Math.round(e.contentRect.width))));
    ro.observe(box.current);
    return () => ro.disconnect();
  }, []);
  const [at, setAt] = useState<number | null>(null);
  // Under the curve, a pipe as long as the axis: how much of the pool is lent.
  const H = 326, top = 58, bottom = H - 60, pipe = bottom + 10, right = W - 48;
  const most = rate(END) || 1;
  const X = (u: number) => (u / END) * right, Y = (r: number) => bottom - (r / most) * (bottom - top);
  const pts = Array.from({ length: 96 }, (_, i) => (i / 95) * END);
  const line = pts.map((u, i) => `${i ? "L" : "M"}${X(u).toFixed(1)},${Y(rate(u)).toFixed(1)}`).join("");
  const shown = Math.min(END, at ?? now);
  const x = X(shown), y = Y(rate(shown));
  const say = `${at === null ? "Now" : `${Math.round(shown * 100)}% borrowed`} · ${aprText(rate(shown))}`;
  const w = say.length * 8.2 + 28;
  const move = (e: PointerEvent<SVGSVGElement>) => { const b = e.currentTarget.getBoundingClientRect(); setAt(Math.max(0, Math.min(END, ((e.clientX - b.left) / right) * END))); };
  const key = (e: KeyboardEvent) => {
    const by = ({ ArrowRight: 0.01, ArrowUp: 0.01, ArrowLeft: -0.01, ArrowDown: -0.01, PageUp: 0.1, PageDown: -0.1 } as Record<string, number>)[e.key];
    if (by === undefined) return;
    e.preventDefault();
    setAt(Math.max(0, Math.min(END, shown + by)));
  };
  // A round step that gives about four lines.
  const step = [0.01, 0.02, 0.05, 0.1, 0.2].find((s) => most / s <= 5) ?? 0.5;
  return (
    <div className="rc" ref={box}>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ height: H }} role="slider" tabIndex={0} aria-label="Yearly rate by how much of the pool is borrowed" aria-valuemin={0} aria-valuemax={95} aria-valuenow={Math.round(shown * 100)} aria-valuetext={say}
        onPointerMove={move} onPointerDown={move} onPointerLeave={() => setAt(null)} onBlur={() => setAt(null)} onKeyDown={key}>
        {Array.from({ length: Math.floor(most / step) + 1 }, (_, i) => i * step).map((r) => <g key={r}><line className="rule" x1={0} x2={right} y1={Y(r)} y2={Y(r)} /><text x={W} y={Y(r) + 4.5} textAnchor="end">{Math.round(r * 100)}%</text></g>)}
        <path className="under" d={`${line}L${X(END)},${bottom}L0,${bottom}Z`} />
        <path className="line" pathLength={1} d={line} />
        {[0, 0.25, 0.5, 0.75].map((u) => <text key={u} x={X(u)} y={H - 8} textAnchor={u ? "middle" : "start"}>{u * 100}%{u === 0.5 ? " borrowed" : ""}</text>)}
        <defs><linearGradient id="rc-water" x1="0" y1="0" x2="0" y2="1"><stop stopColor="#5c9bf0" /><stop offset=".55" stopColor="#2775ca" /><stop offset="1" stopColor="#1b5ba3" /></linearGradient><clipPath id="rc-in"><rect x={0} y={pipe} width={Math.max(18, x)} height={18} rx={9} /></clipPath></defs>
        <rect className="tube" x={0} y={pipe} width={right} height={18} rx={9} />
        <g clipPath="url(#rc-in)">
          <rect className="tube-in" x={0} y={pipe} width={right} height={18} />
          {[5, 12, 8, 14, 6].map((dy, i) => <circle key={i} className="bub" cx={0} cy={pipe + dy} r={i % 2 ? 2 : 1.4} style={{ ["--to" as string]: right }} />)}
        </g>
        <rect className="tube-hi" x={8} y={pipe + 3} width={right - 16} height={2.5} rx={1.25} />
        <line className="at" x1={x} x2={x} y1={34} y2={pipe} />
        <circle cx={x} cy={y} r={7} />
        <g className="pill" transform={`translate(${Math.max(0, Math.min(W - w, x - w / 2))},2)`}><rect width={w} height={32} rx={16} /><text x={w / 2} y={21} textAnchor="middle">{say}</text></g>
      </svg>
    </div>
  );
}
