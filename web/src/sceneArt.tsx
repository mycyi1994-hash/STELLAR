// The guard's test cases as small pictures: what the three sources say, on one line, under the sky of
// the hour it is. Two in the pale band agree. Keyed by the case's own words in
// deployments/scenarios-testnet.json, so a case that is not drawn yet has only its sentence.
import type { ReactNode } from "react";

type Sky = "day" | "eve" | "dawn" | "rest";
/** A source at `x` (0 to 200): a and b sign, c is Binance's. `from`: where it was before. */
type Dot = { s: "a" | "b" | "c"; x: number; miss?: boolean; still?: boolean; from?: number };
type Scene = { sky: Sky; band?: [number, number]; dots?: Dot[]; more?: ReactNode };

const flat = <g><path d="M30 60H150" stroke="#8a8f9c" strokeWidth="3" strokeLinecap="round" strokeDasharray="1 8" /><circle cx="38" cy="60" r="8" className="s-a" /><circle cx="38" cy="38" r="8" className="s-c" /><path d="M30 38H150" stroke="#8a8f9c" strokeWidth="3" strokeLinecap="round" strokeDasharray="1 8" /></g>;
const Coin = ({ x, y, r, t }: { x: number; y: number; r: number; t: string }) => <g className="hum"><circle cx={x} cy={y} r={r} fill="#2775ca" /><circle cx={x} cy={y} r={r - 3} fill="none" stroke="#fff" strokeOpacity=".45" strokeWidth="1.5" /><text x={x} y={y + r * 0.3} textAnchor="middle" fill="#fff" fontSize={r * 0.82} fontWeight="800">{t}</text></g>;

const SCENES: Record<string, Scene> = {
  "the three sources agree": { sky: "day", band: [72, 128], dots: [{ s: "a", x: 86 }, { s: "c", x: 100 }, { s: "b", x: 114 }] },
  "regular hours: one signed feed is 1.5% off, the other two agree": { sky: "day", band: [92, 142], dots: [{ s: "a", x: 48, from: 100 }, { s: "c", x: 108 }, { s: "b", x: 126 }] },
  "the price used": { sky: "day", band: [92, 142], dots: [{ s: "a", x: 48 }, { s: "c", x: 108 }, { s: "b", x: 126 }], more: <circle cx="126" cy="46" r="17" fill="none" stroke="#0a8a62" strokeWidth="3.5" className="hum" /> },
  "evening: the second signed feed does not trade, the first is 10% off": { sky: "eve", band: [106, 156], dots: [{ s: "a", x: 42, from: 120 }, { s: "b", x: 84, miss: true }, { s: "c", x: 130 }] },
  "any app that asks the guard": { sky: "eve", dots: [{ s: "a", x: 42 }, { s: "c", x: 130 }], more: <path d="m78 38 16 16m0-16L78 54" stroke="#ff7b78" strokeWidth="5" strokeLinecap="round" className="hum" /> },
  "regular hours: all three say something else": { sky: "day", dots: [{ s: "a", x: 32 }, { s: "b", x: 96 }, { s: "c", x: 150 }] },
  "one stock is halted: both signed prices stand still, Binance is 20% lower": { sky: "day", dots: [{ s: "a", x: 124, still: true }, { s: "b", x: 146, still: true }, { s: "c", x: 40, from: 104 }] },
  "evening after a 10-for-1 split that the first signed feed does not follow": { sky: "eve", dots: [{ s: "a", x: 150, still: true }], more: <g>{Array.from({ length: 10 }, (_, i) => <circle key={i} cx={28 + (i % 5) * 15} cy={i < 5 ? 40 : 55} r="6" className="s-c hum" style={{ animationDelay: `${i * 0.07}s` }} />)}</g> },
  "the morning of that split: the first has not moved yet, the other two agree on a tenth": { sky: "dawn", band: [22, 78], dots: [{ s: "a", x: 146, still: true }, { s: "b", x: 40, from: 100 }, { s: "c", x: 60, from: 120 }] },
  "the calendar says open, but no price has moved since 09:30": { sky: "day", more: flat },
  "the evening of such a day": { sky: "eve", more: flat },
  weekend: { sky: "rest", more: <g><rect x="62" y="24" width="60" height="52" rx="10" fill="#fff" /><rect x="62" y="24" width="60" height="16" rx="8" fill="#8a8f9c" /><path d="M80 52l24 14m0-14L80 66" stroke="#8a8f9c" strokeWidth="5" strokeLinecap="round" /></g> },
  "USDC trades at $0.96": { sky: "day", more: <g><path d="M26 40H174" stroke="#0a8a62" strokeWidth="3" strokeDasharray="6 6" /><Coin x={92} y={60} r={20} t="$" /><path d="M136 46v24m-9-9 9 9 9-9" fill="none" stroke="#d3262c" strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round" /></g> },
  "nobody confirmed a price for 60 seconds": { sky: "day", dots: [{ s: "a", x: 58, miss: true }, { s: "b", x: 96, miss: true }, { s: "c", x: 134, miss: true }] },
  "all is well again": { sky: "day", band: [72, 128], dots: [{ s: "a", x: 88, from: 34 }, { s: "c", x: 100 }, { s: "b", x: 112, from: 160 }] },
  "a buy that would take holders' claims past 80% of the pool": { sky: "day", more: <g><rect x="66" y="14" width="68" height="66" rx="12" fill="#fff" opacity=".55" /><path d="M66 32c12-7 22 7 34 0s22-7 34 0v36a12 12 0 0 1-12 12H78a12 12 0 0 1-12-12Z" fill="#e59a12" /><path d="M58 28H142" stroke="#d3262c" strokeWidth="3" strokeDasharray="5 5" /></g> },
  "a $250 order where the limit is $200": { sky: "day", more: <g><path d="M40 34H160" stroke="#d3262c" strokeWidth="3" strokeDasharray="6 6" /><Coin x={96} y={48} r={28} t="250" /></g> },
  "a 50-cent order": { sky: "day", more: <g><path d="M40 34H160" stroke="#0a8a62" strokeWidth="3" strokeDasharray="6 6" /><Coin x={96} y={64} r={13} t="½" /></g> },
};

export function SceneArt({ scene, children }: { scene: string; children?: ReactNode }) {
  const s = SCENES[scene.trim()] ?? { sky: "day" as Sky };
  return (
    <span className="sc" aria-hidden>
      <svg viewBox="0 0 200 92" preserveAspectRatio="xMidYMid slice">
        <rect className={`sc-${s.sky}`} width="200" height="92" />
        <g>
          {s.sky === "eve" ? <path d="M172 12a11 11 0 1 0 9 17 9 9 0 0 1-9-17Z" fill="#fff" opacity=".9" /> : s.sky === "rest" ? null : <circle cx="176" cy="20" r="9" fill={s.sky === "dawn" ? "#ff9d45" : "#ffc93c"} />}
          {s.band && <rect className="sc-band" x={s.band[0]} y="22" width={s.band[1] - s.band[0]} height="48" rx="14" />}
          {s.dots && <path d="M16 46H184" stroke="#8a8f9c" strokeOpacity=".5" strokeWidth="2.5" strokeLinecap="round" />}
          {s.dots?.map((d, i) => (
            <g key={i} className={d.from !== undefined ? "off" : d.still ? "" : "hum"} style={{ ["--x" as string]: `${(d.from ?? d.x) - d.x}px`, animationDelay: d.from === undefined ? `${i * -0.7}s` : undefined }}>
              <circle cx={d.x} cy="46" r="10" className={`s-${d.s}${d.miss ? " miss" : ""}`} />
              {d.still && <path d={`M${d.x - 3} 42v8m6-8v8`} stroke="#fff" strokeWidth="2.6" strokeLinecap="round" />}
            </g>
          ))}
          {s.more}
        </g>
      </svg>
      {children}
    </span>
  );
}
