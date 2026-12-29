// The Prices pages, drawn: two prices of one stock meeting on a line, the hours of a day as a dial,
// the relayers' record hour by hour, and the nodes' signatures as stamps on a shield.
import { useState } from "react";
import { BadgeCheck, Moon, ShieldCheck, ShieldX, Sun } from "lucide-react";
import { nyParts } from "./lib";
import type { Hours } from "./record";
import "./priceArt.css";

/** Two prices as two dots on one line, apart by their gap; the line's ends are the limit. Without a
 *  second price its dot is an empty one, still looking. */
export function PriceRail({ gap, limit, alone = false }: { /** Basis points. */ gap: number; limit: number; alone?: boolean }) {
  const far = Math.min(1, gap / limit), tone = alone ? "alone" : gap > limit ? "bad" : gap > limit / 2 ? "warm" : "ok";
  return (
    <i className={`pr ${tone}`} style={{ ["--far" as string]: far }} aria-hidden>
      <i className="pr-line" /><i className="pr-a" /><i className="pr-b" />
    </i>
  );
}

/* ---------- a New York day, midnight at the top ---------- */
const PARTS = [["night", 0, 4], ["pre", 4, 9.5], ["regular", 9.5, 16], ["after", 16, 20], ["night", 20, 24]] as const;
const R = 82, LONG = 2 * Math.PI * R;
/** `open`: when the market trades today, each from and to as a part of the day. */
export function DayDial({ open, now, part }: { open: [number, number][]; now: number; part: string }) {
  const p = nyParts(now), at = (p.h + p.min / 60) / 24;
  const arcs = PARTS.flatMap(([k, a, b]) => open.map(([x, y]) => ({ k, a: Math.max(a / 24, x), b: Math.min(b / 24, y) })).filter((s) => s.b - s.a > 0.004));
  const clock = `${String(p.h).padStart(2, "0")}:${String(p.min).padStart(2, "0")}`;
  return (
    <div className="dd" role="img" aria-label={`${clock} in New York: ${part}`}>
      <svg viewBox="0 0 200 200" aria-hidden>
        <circle className="dd-track" cx="100" cy="100" r={R} />
        <g transform="rotate(-90 100 100)">
          {arcs.map((s, i) => <circle key={i} className={`dd-arc ${s.k}`} cx="100" cy="100" r={R} strokeDasharray={`${Math.max(1, (s.b - s.a) * LONG - 5)} ${LONG}`} strokeDashoffset={-(s.a * LONG + 2.5)} style={{ ["--i" as string]: i }} />)}
        </g>
        <g className="dd-hand" style={{ transform: `rotate(${at * 360}deg)` }}><circle className="dd-halo" cx="100" cy={100 - R} r="11" /><circle className="dd-dot" cx="100" cy={100 - R} r="9.5" /></g>
      </svg>
      <span className="dd-in" aria-hidden><Moon size={17} /><b>{clock}</b><em>{part}</em><Sun size={19} /></span>
    </div>
  );
}

/* ---------- the record: a dot for every hour ---------- */
const WEEK = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** Every hour on record as a dot, a row a New York day: green where all seven had a price, orange for
 *  the part of it they had none, small and grey while the market was shut. */
export function RecordWall({ hours }: { hours: Hours }) {
  const [over, setOver] = useState<{ x: number; y: number; say: string } | null>(null);
  const rows = new Map<string, { day: string; at: (number | null | undefined)[] }>();
  hours.pct.forEach((v, i) => {
    const t = hours.from + i * 3600, p = nyParts(t), key = `${p.y}-${p.m}-${p.d}`;
    if (!rows.has(key)) rows.set(key, { day: WEEK[new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay()], at: Array(24).fill(undefined) });
    rows.get(key)!.at[p.h] = v;
  });
  return (
    <div className="rw" role="img" aria-label="Every hour on record: green had prices for all seven, orange did not, grey the market was closed" onPointerLeave={() => setOver(null)}>
      {[...rows].map(([key, r], y) => (
        <div key={key} className="rw-row">
          <span>{r.day}</span>
          {r.at.map((v, h) => (
            <i key={h} className={v === undefined ? "none" : v === null ? "shut" : v >= 100 ? "ok" : "part"} style={{ ["--p" as string]: `${v ?? 0}%`, ["--d" as string]: `${(h + y * 3) * 14}ms` }}
              onPointerEnter={(e) => { const b = e.currentTarget, w = b.offsetParent as HTMLElement; setOver(v === undefined ? null : { x: Math.max(70, Math.min(w.clientWidth - 70, b.offsetLeft + b.offsetWidth / 2)), y: b.offsetTop, say: `${r.day} ${String(h).padStart(2, "0")}:00 · ${v === null ? "Closed" : `${Math.floor(v)}%`}` }); }} />
          ))}
        </div>
      ))}
      <div className="rw-row rw-foot">{["", "0", "6", "12", "18"].map((x, i) => <span key={x} style={i ? { gridColumn: `${2 + (i - 1) * 6} / span 3` } : undefined}>{x && `${x.padStart(2, "0")}:00`}</span>)}</div>
      {over && <span className="rw-tip" style={{ left: over.x, top: over.y }}>{over.say}</span>}
    </div>
  );
}

/* ---------- signatures as stamps ---------- */
/** A shield and the signatures on the price it is asked about, stamped on one after another. */
export function Stamps({ n, state }: { n: number; state: "idle" | "asking" | "yes" | "no" }) {
  return (
    <div className={`st ${state}`} aria-hidden>
      <span className="st-shield" key={state === "asking" ? "a" : "b"}>
        <svg viewBox="0 0 120 136">
          <defs><linearGradient id="st-g" x1="0" y1="0" x2="1" y2="1"><stop className="st-0" /><stop offset="1" className="st-1" /></linearGradient></defs>
          <path d="M60 4 112 22v44c0 34-22 54-52 66C30 120 8 100 8 66V22Z" fill="url(#st-g)" />
          <path d="M60 4 112 22v44c0 34-22 54-52 66Z" fill="#fff" opacity=".1" />
        </svg>
        {state === "no" ? <ShieldX size={46} strokeWidth={1.6} /> : <ShieldCheck size={46} strokeWidth={1.6} />}
      </span>
      {Array.from({ length: n }, (_, i) => <i key={`${state} ${i}`} style={{ ["--a" as string]: `${(i / n) * 360 - 45}deg`, ["--i" as string]: i }}><BadgeCheck size={26} /></i>)}
    </div>
  );
}
