// The basket as an orbit: seven stocks circle the index price. Tap a stock to see both of its
// prices. Every number is read from the vault.
import { useState } from "react";
import { Component, NAMES, P8, fmt } from "./chain";

type Props = { nav: bigint; launch: bigint; components: Component[]; maxGap: number; spinning: boolean };

export function Orbit({ nav, launch, components, maxGap, spinning }: Props) {
  const [pick, setPick] = useState<string | null>(null);
  const change = Number(((nav - launch) * 10_000n) / launch) / 100;
  const sel = components.find((c) => c.symbol === pick);
  return (
    <div className="orbit-wrap">
      <div className={`orbit ${spinning ? "spin" : ""}`} aria-label="The seven stocks in the index">
        <div className="ring" />
        <div className="ring r2" />
        {components.map((c, i) => {
          const a = (i / components.length) * 2 * Math.PI - Math.PI / 2;
          const warn = c.gap_bps > maxGap;
          return (
            <button
              key={c.symbol}
              className={`moon ${warn ? "warn" : ""} ${pick === c.symbol ? "on" : ""}`}
              style={{ left: `${50 + 42 * Math.cos(a)}%`, top: `${50 + 42 * Math.sin(a)}%` }}
              onClick={() => setPick(pick === c.symbol ? null : c.symbol)}
              aria-pressed={pick === c.symbol}
              title={NAMES[c.symbol]}
            >
              <span className="tick">{c.symbol}</span>
              <span className="w">{(c.weight_bps / 100).toFixed(1)}%</span>
            </button>
          );
        })}
        <div className="core">
          {sel ? (
            <>
              <div className="core-label">{NAMES[sel.symbol]}</div>
              <div className="core-num small">${fmt(sel.price, 8)}</div>
              <div className="core-sub">
                check ${fmt(sel.check_price, 8)} · gap {(sel.gap_bps / 100).toFixed(2)}%
              </div>
            </>
          ) : (
            <>
              <div className="core-label">1 sMAG7</div>
              <div className="core-num">${fmt(nav, 8)}</div>
              <div className={`core-sub ${change >= 0 ? "up" : "down"}`}>
                {change >= 0 ? "+" : ""}
                {change.toFixed(2)}% since launch
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/** The same weights as one bar, for small screens and for the pool view. */
export function WeightBar({ components }: { components: Component[] }) {
  return (
    <div className="wbar" aria-hidden>
      {components.map((c) => (
        <span key={c.symbol} style={{ flex: c.weight_bps }} title={`${c.symbol} ${(c.weight_bps / 100).toFixed(1)}%`} />
      ))}
    </div>
  );
}

export const priceOf = (c: Component) => Number(c.price) / Number(P8);
