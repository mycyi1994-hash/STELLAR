// A pool's token over time, over the grid one stacks liquidity on: the token's own recorded price,
// ending at its vault's price now, with the range chosen on the grid as two lines across it. So one sees
// how often the price has been where the liquidity would sit.
import { useMemo, useState } from "react";
import { holdKind } from "./chartTime";
import { type Market, fmt } from "./chain";
import { type History, RANGES, type Range, pctText, rangePoints, useNarrow } from "./lib";
import { basketValues } from "./market";
import { Chart, type Pt, TimeScale } from "./viz";

export function PoolPrice({ symbol, main, m, hist, now, band }: {
  symbol: string;
  /** The index: its own recorded value. Another token's is worked out from its stocks. */
  main: boolean;
  /** The token's vault, once read. */
  m: Market | null;
  hist: History | null;
  now: number;
  /** The lowest and highest price of the grid's range. */
  band: [number, number] | null;
}) {
  const [range, setRange] = useState<Range>("1W");
  const [hover, setHover] = useState<Pt | null>(null);
  const narrow = useNarrow("(max-width: 600px)");
  const height = narrow ? 190 : 260;
  const live = m ? Number(m.nav.nav) / 1e8 : null;
  const minute = now - (now % 60);
  const values = useMemo(() => (main ? hist?.nav : basketValues(hist, m)), [main, hist, m]);
  const pts = useMemo(() => (live === null ? [] : rangePoints(hist, values, range, minute, live).filter((q) => Number.isFinite(q.v))), [hist, values, range, minute, live]);
  const hold = hist && pts.length ? holdKind(pts, hist.sessions, hist.step) : null;
  const shown = hover ?? pts[pts.length - 1];
  const pct = pts.length > 1 ? (shown.v / pts[0].v - 1) * 100 : null;
  return (
    <section className="pl-card pp" aria-label={`${symbol} price`}>
      <header>
        <h2>{symbol} price</h2>
        <b>{shown ? `$${shown.v.toFixed(2)}` : m ? `$${fmt(m.nav.nav, 8)}` : <span className="sk" />}</b>
        {pct !== null && <span className={pct >= 0 ? "up" : "down"}>{pctText(pct)}</span>}
        <div className="mk-ranges" role="tablist" aria-label="Price range">
          {(Object.keys(RANGES) as Range[]).map((r) => (
            <button key={r} role="tab" aria-selected={range === r} className={range === r ? "on" : ""} onClick={() => { setHover(null); setRange(r); }}>{r}</button>
          ))}
        </div>
      </header>
      {hist && pts.length > 1 ? (
        <>
          <Chart label={`${symbol} price history`} pts={pts} sessions={hist.sessions} view={range} height={height} priceAxis up={pts[pts.length - 1].v >= pts[0].v}
            long={range !== "1D"} onHover={setHover} animKey={symbol} hold={hold} band={band ?? undefined} />
          <TimeScale pts={pts} day={range === "1D"} sessions={hist.sessions} hold={hold} />
        </>
      ) : (
        <>
          <div className="chart empty wait" style={{ height }} aria-busy="true" />
          <div className="time-scale" aria-hidden="true"><div className="ticks" /></div>
        </>
      )}
    </section>
  );
}
