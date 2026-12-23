// The front page's own drawings: the orbits behind the hero, the three checks on a dark stage, and
// the two smaller marks. Line art only, drawn from the product's subject (nodes that sign, two
// sources that agree, a market's week). No sample prices: a drawing shows how a check works, and the
// numbers on the page come from the contracts.
import { useEffect, useRef, useState } from "react";

/** True while the element is on screen (decorative motion runs only then). */
export function useInView<T extends Element>(threshold = 0) {
  const ref = useRef<T>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver !== "function") { setSeen(true); return; }
    const io = new IntersectionObserver(([e]) => setSeen(e.isIntersecting), { threshold });
    io.observe(el);
    return () => io.disconnect();
  }, [threshold]);
  return [ref, seen] as const;
}

const ellipse = (rx: number, ry: number) => `M ${-rx},0 a ${rx},${ry} 0 1,0 ${2 * rx},0 a ${rx},${ry} 0 1,0 ${-2 * rx},0`;

/** The point of an ellipse at `deg` degrees of its parameter. */
const on = (rx: number, ry: number, deg: number) => ({ cx: rx * Math.cos((deg * Math.PI) / 180), cy: ry * Math.sin((deg * Math.PI) / 180) });

/** Behind the hero: seven orbits round the replay, one for each stock. Two dots travel each orbit
 *  once and rest (WCAG 2.2.2), and a smaller one stands still on it. */
export function Orbits() {
  const rings = Array.from({ length: 7 }, (_, i) => {
    const rx = 330 + i * 92;
    return { rx, ry: rx * 0.37, dur: 34 + i * 9, rest: 25 + i * 47 };
  });
  const [ref, seen] = useInView<SVGSVGElement>();
  useEffect(() => {
    const svg = ref.current;
    if (!svg?.pauseAnimations) return;
    if (seen) svg.unpauseAnimations(); else svg.pauseAnimations();
  }, [seen, ref]);
  // The hero is centred like the viewBox, so its copy ends near x = 40 at every desktop width: the
  // lines fade to a trace behind the copy, and the dots fade out left of the card and below the hero.
  return (
    <svg ref={ref} viewBox="-900 -450 1800 900" preserveAspectRatio="xMidYMid slice">
      <defs>
        <linearGradient id="orb-fade" gradientUnits="userSpaceOnUse" x1="0" y1="-450" x2="0" y2="450">
          <stop offset="0.6" stopColor="#fff" />
          <stop offset="0.7" stopColor="#000" />
        </linearGradient>
        <linearGradient id="orb-side" gradientUnits="userSpaceOnUse" x1="40" y1="0" x2="110" y2="0">
          <stop offset="0" stopColor="#000" />
          <stop offset="1" stopColor="#fff" />
        </linearGradient>
        <linearGradient id="orb-copy" gradientUnits="userSpaceOnUse" x1="-80" y1="0" x2="120" y2="0">
          <stop offset="0" stopColor="#2e2e2e" />
          <stop offset="1" stopColor="#fff" />
        </linearGradient>
        <mask id="orb-mask" maskUnits="userSpaceOnUse" x="-2000" y="-450" width="4000" height="900">
          <rect x="-2000" y="-450" width="4000" height="900" fill="url(#orb-fade)" />
        </mask>
        <mask id="orb-mask-side" maskUnits="userSpaceOnUse" x="-2000" y="-450" width="4000" height="900">
          <rect x="-2000" y="-450" width="4000" height="900" fill="url(#orb-side)" />
        </mask>
        <mask id="orb-mask-copy" maskUnits="userSpaceOnUse" x="-2000" y="-450" width="4000" height="900">
          <rect x="-2000" y="-450" width="4000" height="900" fill="url(#orb-copy)" />
        </mask>
      </defs>
      <g mask="url(#orb-mask-copy)">
        {rings.map((r, i) => (
          <g key={i} transform="translate(390,-30) rotate(-16)">
            <path id={`orb${i}`} d={ellipse(r.rx, r.ry)} pathLength={1} className={`orb-path ${i % 3 === 1 ? "dash" : ""}`} style={{ animationDelay: `${i * 0.12}s` }} />
          </g>
        ))}
      </g>
      <g mask="url(#orb-mask)"><g mask="url(#orb-mask-side)">
        {rings.map((r, i) => (
          <g key={i} transform="translate(390,-30) rotate(-16)">
            <circle {...on(r.rx, r.ry, r.rest)} r={3} className="orb-rest" />
            {/* the second dot rides the same ellipse turned half a turn, so the two rest apart */}
            {[0, 180].map((turn) => (
              <g key={turn} transform={`rotate(${turn})`}>
                <circle r={4.5} className="orb-dot">
                  <animateMotion dur={`${r.dur}s`} repeatCount="1" fill="freeze">
                    <mpath href={`#orb${i}`} />
                  </animateMotion>
                </circle>
              </g>
            ))}
          </g>
        ))}
      </g></g>
    </svg>
  );
}

/** The three checks, drawn. `step` picks the drawing; a new step draws itself in. */
export function CheckArt({ step, limit, spread, hours }: { step: number; limit: string; spread: string; hours: string }) {
  return (
    <svg key={step} className="st-art" viewBox="0 0 560 380" role="img" aria-label={["Four of ten nodes sign a report", `Two sources within ${limit}`, "The market's week"][step]}>
      {step === 0 && <Signed />}
      {step === 1 && <Agreed limit={limit} spread={spread} />}
      {step === 2 && <Session hours={hours} />}
    </svg>
  );
}

/** Ten nodes round a report; four of them sign it. */
function Signed() {
  const C = { x: 280, y: 182 };
  const R = 138;
  const signed = new Set([0, 3, 5, 8]);
  const nodes = Array.from({ length: 10 }, (_, k) => {
    const a = ((k * 36 - 90) * Math.PI) / 180;
    return { k, x: C.x + R * Math.cos(a), y: C.y + R * Math.sin(a) * 0.86, on: signed.has(k) };
  });
  let n = 0;
  return (
    <g>
      <ellipse cx={C.x} cy={C.y} rx={R} ry={R * 0.86} className="st-ring" />
      <ellipse cx={C.x} cy={C.y} rx={R + 34} ry={(R + 34) * 0.86} className="st-ring faint" />
      {nodes.filter((p) => p.on).map((p) => (
        <line key={p.k} x1={p.x} y1={p.y} x2={C.x} y2={C.y} pathLength={1} className="st-line draw" style={{ animationDelay: `${0.15 + n++ * 0.22}s` }} />
      ))}
      {/* the report */}
      <rect x={C.x - 62} y={C.y - 44} width={124} height={88} rx={16} className="st-card" />
      <rect x={C.x - 44} y={C.y - 26} width={46} height={7} rx={3.5} className="st-bar" />
      <rect x={C.x - 44} y={C.y - 10} width={88} height={7} rx={3.5} className="st-bar dim" />
      <rect x={C.x - 44} y={C.y + 6} width={64} height={7} rx={3.5} className="st-bar dim" />
      <path d={`M ${C.x - 44} ${C.y + 28} q 9 -12 18 0 t 18 0 t 18 0`} className="st-line thin" />
      {nodes.map((p, i) => (
        <g key={p.k} className={p.on ? "st-node on pop" : "st-node"} style={{ animationDelay: `${0.1 + i * 0.05}s`, transformOrigin: `${p.x}px ${p.y}px` }}>
          <circle cx={p.x} cy={p.y} r={13} />
          {p.on && <path d={`M ${p.x - 5} ${p.y} l 3.6 3.6 l 6.4 -7`} />}
        </g>
      ))}
      <Caption y={356}>4 of 10 signatures, each checked by the contract</Caption>
    </g>
  );
}

/** Two sources on one scale: inside the limit there is a price, outside it there is none. */
function Agreed({ limit, spread }: { limit: string; spread: string }) {
  const y = 232, x0 = 70, x1 = 490, mid = 280;
  const lim = 92, out = 184; // px from the middle for the two limits
  return (
    <g>
      <g className="st-chip">
        <rect x={56} y={62} width={176} height={66} rx={16} className="st-card" />
        <circle cx={84} cy={95} r={9} className="st-dot on" />
        <text x={104} y={91} className="st-t">Chainlink</text>
        <text x={104} y={109} className="st-s">signed by its nodes</text>
      </g>
      <g className="st-chip">
        <rect x={328} y={62} width={176} height={66} rx={16} className="st-card" />
        <circle cx={356} cy={95} r={9} className="st-dot" />
        <text x={376} y={91} className="st-t">Second source</text>
        <text x={376} y={109} className="st-s">asked every time</text>
      </g>
      <path d={`M 144 128 C 144 178, ${mid - 10} 168, ${mid - 10} ${y - 8}`} pathLength={1} className="st-line draw" style={{ animationDelay: ".15s" }} />
      <path d={`M 416 128 C 416 178, ${mid + 14} 168, ${mid + 14} ${y - 8}`} pathLength={1} className="st-line draw dim" style={{ animationDelay: ".4s" }} />
      {/* the scale */}
      <line x1={x0} y1={y} x2={x1} y2={y} className="st-track" />
      <line x1={mid - lim} y1={y} x2={mid + lim} y2={y} pathLength={1} className="st-ok draw" style={{ animationDelay: ".55s" }} />
      {[-out, -lim, lim, out].map((d) => <line key={d} x1={mid + d} y1={y - 9} x2={mid + d} y2={y + 9} className={Math.abs(d) === lim ? "st-tick on" : "st-tick"} />)}
      <text x={mid - lim} y={y + 30} textAnchor="middle" className="st-s on">{limit}</text>
      <text x={mid + lim} y={y + 30} textAnchor="middle" className="st-s on">{limit}</text>
      <text x={mid - out} y={y + 30} textAnchor="middle" className="st-s">{spread}</text>
      <text x={mid + out} y={y + 30} textAnchor="middle" className="st-s">{spread}</text>
      <circle cx={mid - 10} cy={y} r={8} className="st-dot on pop" style={{ animationDelay: ".7s", transformOrigin: `${mid - 10}px ${y}px` }} />
      <circle cx={mid + 14} cy={y} r={8} className="st-dot pop" style={{ animationDelay: ".9s", transformOrigin: `${mid + 14}px ${y}px` }} />
      <Caption y={356}>Within {limit} there is a price. Past it, none.</Caption>
    </g>
  );
}

/** The week the feeds are open: Sunday evening to Friday evening, New York. */
function Session({ hours }: { hours: string }) {
  const days = ["S", "M", "T", "W", "T", "F", "S"];
  const w = 56, gap = 10, x0 = (560 - (7 * w + 6 * gap)) / 2, y = 176;
  // the open part of each day, as a share of its 24 hours
  const open: [number, number][] = [[20 / 24, 1], [0, 1], [0, 1], [0, 1], [0, 1], [0, 20 / 24], [0, 0]];
  return (
    <g>
      {days.map((d, i) => {
        const x = x0 + i * (w + gap);
        const [a, b] = open[i];
        return (
          <g key={i}>
            <text x={x + w / 2} y={y - 54} textAnchor="middle" className={b > a ? "st-t" : "st-s"}>{d}</text>
            <rect x={x} y={y - 36} width={w} height={72} rx={14} className="st-day" />
            <rect x={x + 6} y={y + 12} width={w - 12} height={10} rx={5} className="st-bar dim" />
            {b > a && <rect x={x + 6 + (w - 12) * a} y={y + 12} width={(w - 12) * (b - a)} height={10} rx={5} className="st-bar on grow" style={{ animationDelay: `${0.12 + i * 0.09}s`, transformOrigin: `${x + 6 + (w - 12) * a}px ${y + 17}px` }} />}
          </g>
        );
      })}
      {/* now */}
      <g className="st-now pop" style={{ animationDelay: ".9s", transformOrigin: `${x0 + 2 * (w + gap) + 30}px ${y}px` }}>
        <line x1={x0 + 2 * (w + gap) + 30} y1={y - 46} x2={x0 + 2 * (w + gap) + 30} y2={y + 46} />
        <circle cx={x0 + 2 * (w + gap) + 30} cy={y - 46} r={5} />
      </g>
      <text x={x0} y={y + 74} className="st-s">Sun 20:00</text>
      <text x={x0 + 7 * w + 6 * gap} y={y + 74} textAnchor="end" className="st-s">Fri 20:00</text>
      <Caption y={356}>{hours}</Caption>
    </g>
  );
}

function Caption({ y, children }: { y: number; children: React.ReactNode }) {
  return <text x={280} y={y} textAnchor="middle" className="st-cap">{children}</text>;
}

/** Beside "Check it yourself": a seal on three rings. */
export function SealArt() {
  return (
    <svg className="seal-art" viewBox="0 0 420 300" aria-hidden>
      <defs>
        <radialGradient id="seal-glow" cx="50%" cy="50%" r="50%">
          <stop offset="0" stopColor="var(--art)" stopOpacity=".28" />
          <stop offset="1" stopColor="var(--art)" stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle cx={210} cy={150} r={150} fill="url(#seal-glow)" />
      <circle cx={210} cy={150} r={132} className="art-ring dash" />
      <circle cx={210} cy={150} r={98} className="art-ring" />
      <circle cx={210} cy={150} r={64} className="art-ring dash" />
      <path d="M210 96 l42 15 v36 c0 30 -18 50 -42 60 c-24 -10 -42 -30 -42 -60 v-36 z" className="art-shield" />
      <path d="M192 151 l13 13 l25 -28" className="art-check" />
      <circle cx={342} cy={150} r={5} className="art-dot" />
      <circle cx={139} cy={82} r={4} className="art-dot" />
      <circle cx={154} cy={236} r={4} className="art-dot" />
    </svg>
  );
}

/** On the last band: orbits in ink on the brand colour. */
export function BandArt() {
  return (
    <svg className="band-art" viewBox="0 0 520 300" preserveAspectRatio="xMaxYMid slice" aria-hidden>
      {[120, 190, 260, 330, 400].map((rx, i) => (
        <g key={rx} transform="translate(360,150) rotate(-18)">
          <path d={ellipse(rx, rx * 0.4)} className={i % 2 ? "dash" : ""} />
        </g>
      ))}
    </svg>
  );
}
