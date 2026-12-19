// The basket as an orbit: seven stocks circle the index price. Each stock's ring fills with the gap
// between its two prices, measured against the limit. Tap a stock to see its price. Every number is
// read from the vault.
import { ReactNode, useState } from "react";
import { ArrowDownRight, ArrowUpRight, Scale } from "lucide-react";
import { Component, NAMES, fmt } from "./chain";
import { BRAND } from "./viz";

type Props = { nav: bigint; launch: bigint; components: Component[]; maxGap: number; live: boolean; center?: ReactNode };

const R = 46;
// Decorative motion (ring spin, comet, bobbing moons) plays twice, then rests (WCAG 2.2.2).
const TWICE = { animationIterationCount: 2 };
const CIRC = 2 * Math.PI * R;

export function Orbit({ nav, launch, components, maxGap, live, center }: Props) {
  const [pick, setPick] = useState<string | null>(null);
  const change = Number(((nav - launch) * 10_000n) / launch) / 100;
  const sel = components.find((c) => c.symbol === pick);
  return (
    <div className={`orbit ${live ? "live" : ""}`} aria-label="The seven stocks in the index">
      <div className="ring" style={TWICE} />
      <div className="ring r2" />
      {live && (
        <div className="comet" aria-hidden style={TWICE}>
          <i />
        </div>
      )}
      {components.map((c, i) => {
        const a = (i / components.length) * 2 * Math.PI - Math.PI / 2;
        const f = Math.min(1, c.gap_bps / maxGap);
        const tone = c.gap_bps > maxGap ? "bad" : f > 0.5 ? "warm" : "ok";
        return (
          <button
            key={c.symbol}
            className={`moon ${tone} ${pick === c.symbol ? "on" : ""}`}
            style={{ ...TWICE, left: `${50 + 41 * Math.cos(a)}%`, top: `${50 + 41 * Math.sin(a)}%`, ["--b" as string]: BRAND[c.symbol] }}
            onClick={() => setPick(pick === c.symbol ? null : c.symbol)}
            aria-pressed={pick === c.symbol}
            aria-label={`${c.symbol} ${NAMES[c.symbol]}: gap ${(c.gap_bps / 100).toFixed(2)}%`}
            title={`${NAMES[c.symbol]} · gap ${(c.gap_bps / 100).toFixed(2)}%`}
          >
            <svg viewBox="0 0 100 100" aria-hidden>
              <circle className="track" cx="50" cy="50" r={R} />
              <circle className="gap" cx="50" cy="50" r={R} strokeDasharray={`${Math.max(0.03, f) * CIRC} ${CIRC}`} />
            </svg>
            <span className="tick">{c.symbol}</span>
          </button>
        );
      })}
      <div className="core" aria-live="polite">
        {sel ? (
          <>
            <div className="core-label">{NAMES[sel.symbol]}</div>
            <div className="core-num small">${fmt(sel.price, 8)}</div>
            <div className="core-sub">
              <Scale size={13} /> {(sel.gap_bps / 100).toFixed(2)}%
            </div>
          </>
        ) : center ? (
          center
        ) : (
          <>
            <div className="core-label">sMAG7</div>
            <div className="core-num">${fmt(nav, 8)}</div>
            <div className={`core-sub ${change >= 0 ? "up" : "down"}`}>
              {change >= 0 ? <ArrowUpRight size={14} /> : <ArrowDownRight size={14} />}
              {Math.abs(change).toFixed(2)}%
            </div>
          </>
        )}
      </div>
    </div>
  );
}
