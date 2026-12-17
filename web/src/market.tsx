// The Market tab: the sMAG7 chart with every fill on it, the seven stocks as a list or a heatmap,
// and, for one stock, both of its Chainlink prices on one chart.
import { ReactNode, useMemo, useState } from "react";
import { ArrowDown, ArrowDownRight, ArrowUp, ArrowUpRight, Clock, LayoutGrid, List, Moon, Pause, Radio, Scale, ShieldCheck, X } from "lucide-react";
import { Component, Fill, Market, NAMES, fmt, usd7 } from "./chain";
import { Guard, History, Light, MAX_GAP, RANGES, Range, age, money, pctText, short, slice, until, useNarrow } from "./lib";
import { Badge, Chart, TimeScale, GapRing, Mark, Pt, Spark } from "./viz";

export function PriceView(p: { m: Market; hist: History | null; range: Range; setRange: (r: Range) => void; focus: string | null; setFocus: (s: string | null) => void; me?: string; now: number }) {
  const { m, hist, range, setRange, focus, setFocus, me, now } = p;
  const [hover, setHover] = useState<Pt | null>(null);
  const narrow = useNarrow();
  const comp = focus ? m.components.find((c) => c.symbol === focus) : undefined;
  const live = comp ? Number(comp.price) / 1e8 : Number(m.nav.nav) / 1e8;
  const minute = now - (now % 60);
  const pts = useMemo(
    () => slice(hist, comp ? hist?.prices[comp.symbol] : hist?.nav, RANGES[range], minute, live),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [hist, comp?.symbol, range, minute, live],
  );
  const overlay = useMemo(
    () => (comp && hist?.checks ? slice(hist, hist.checks[comp.symbol], RANGES[range], minute, Number(comp.check_price) / 1e8) : undefined),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [hist, comp?.symbol, range, minute, comp?.check_price],
  );
  const marks: Mark[] = useMemo(() => (comp ? [] : m.fills.map((f) => ({ t: Number(f.at), v: Number(f.nav) / 1e8, buy: f.buy, you: f.user === me }))), [m.fills, comp, me]);
  const first = pts[0].v;
  const shown = hover ?? pts[pts.length - 1];
  const diff = shown.v - first;
  const pct = first ? (diff / first) * 100 : 0;
  const up = pts[pts.length - 1].v - first >= 0;
  const checkAt = hover && overlay ? overlay.reduce((a, b) => (Math.abs(b.t - hover.t) < Math.abs(a.t - hover.t) ? b : a)) : null;
  return (
    <div className="market">
      <div className="phead">
        <div className="phead-id">
          {comp ? <Badge sym={comp.symbol} size={26} /> : <img src="./logo.svg" alt="" width={26} height={26} />}
          <b>{comp ? comp.symbol : "sMAG7"}</b>
          <span className="muted">{comp ? NAMES[comp.symbol] : "Magnificent 7 · equal weight"}</span>
          {comp && (
            <button className="chip" onClick={() => setFocus(null)} aria-label="Back to sMAG7">
              <X size={14} /> sMAG7
            </button>
          )}
        </div>
        <div className="phead-price">{money(shown.v)}</div>
        <div className={`phead-chg ${diff >= 0 ? "up" : "down"}`}>
          {diff >= 0 ? <ArrowUpRight size={18} /> : <ArrowDownRight size={18} />}
          {money(Math.abs(diff))} ({Math.abs(pct).toFixed(2)}%)
          <span className="muted">{hover ? "" : range}</span>
        </div>
      </div>
      {hist ? (
        <Chart
          pts={pts}
          marks={marks}
          overlay={overlay}
          launch={comp ? undefined : hist.launch}
          height={narrow ? 180 : 214}
          up={up}
          long={range !== "1D"}
          onHover={setHover}
          animKey={`${range}${focus}`}
        />
      ) : (
        <div className="chart empty">
          <span className="muted small">Price history unavailable</span>
        </div>
      )}
      <TimeScale pts={pts} launch={comp ? undefined : hist?.launch} day={range==="1D"}/>
      <div className="chart-foot">
        <div className="ranges" role="tablist">
          {(Object.keys(RANGES) as Range[]).map((r) => (
            <button key={r} role="tab" aria-selected={range === r} className={range === r ? "on" : ""} onClick={() => setRange(r)}>
              {r}
            </button>
          ))}
        </div>
        {comp && overlay ? (
          <div className="legend" aria-label="Two price sources">
            <span title="Chainlink tokenized-stock NAV on Base: prices the index">
              <i className={`sw ${up ? "up" : "down"}`} /> Base
            </span>
            <span title="Chainlink US stock price on Arbitrum: checks every price">
              <i className="sw dash" /> Arbitrum {checkAt ? money(checkAt.v) : ""}
            </span>
          </div>
        ) : (
          <div className="legend" aria-label="Fills on the chart">
            <span title="Buy filled">
              <i className="dot b" /> Buy
            </span>
            <span title="Sell filled">
              <i className="dot s" /> Sell
            </span>
            {me && (
              <span title="Yours">
                <i className="dot you" /> You
              </span>
            )}
          </div>
        )}
      </div>
      {comp && <StockStats c={comp} now={now} />}
    </div>
  );
}

/** One stock's numbers as tiles: weight, the gap between its two sources, units per sMAG7, age. */
function StockStats({ c, now }: { c: Component; now: number }) {
  const w = c.weight_bps / 100;
  const tiles: { icon: ReactNode; v: string; k: string; tip: string }[] = [
    { icon: <Ring f={w / 100} color="var(--yellow)" />, v: `${w.toFixed(1)}%`, k: "Weight", tip: "Share of the index" },
    { icon: <GapRing gap={c.gap_bps} max={MAX_GAP} size={28} />, v: `${(c.gap_bps / 100).toFixed(2)}%`, k: "Gap", tip: `Base vs Arbitrum price · limit ${MAX_GAP / 100}%` },
    { icon: <Scale size={20} />, v: usd7(c.value / 10n, 2), k: "Per sMAG7", tip: "Value of this stock inside one sMAG7" },
    { icon: <Radio size={20} />, v: age(now - Number(c.source_time)), k: "Updated", tip: "Age of the Chainlink round" },
  ];
  return (
    <div className="tiles">
      {tiles.map((t) => (
        <div className="tile" key={t.k} title={t.tip}>
          <span className="tile-ico">{t.icon}</span>
          <b>{t.v}</b>
          <small>{t.k}</small>
        </div>
      ))}
    </div>
  );
}

export function Ring({ f, color, size = 28 }: { f: number; color: string; size?: number }) {
  const r = 10;
  const c = 2 * Math.PI * r;
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
      <circle cx="12" cy="12" r={r} fill="none" stroke="var(--line)" strokeWidth="3" />
      <circle cx="12" cy="12" r={r} fill="none" stroke={color} strokeWidth="3" strokeLinecap="round" strokeDasharray={`${Math.max(0.02, Math.min(1, f)) * c} ${c}`} transform="rotate(-90 12 12)" />
    </svg>
  );
}

/* ---------- the seven stocks ---------- */
export function Stocks(p: { m: Market; hist: History | null; range: Range; focus: string | null; setFocus: (s: string | null) => void; now: number }) {
  const { m, hist, range, focus, setFocus, now } = p;
  const [view, setView] = useState<"list" | "heat">("list");
  const rows = m.components.map((c) => {
    const live = Number(c.price) / 1e8;
    const pts = slice(hist, hist?.prices[c.symbol], RANGES[range], now - (now % 60), live);
    const chg = pts.length > 1 ? ((live - pts[0].v) / pts[0].v) * 100 : 0;
    return { c, pts, chg };
  });
  const pick = (s: string) => {
    setFocus(focus === s ? null : s);
    scrollTo({ top: 0, behavior: "smooth" });
  };
  return (
    <div className="stocks-wrap">
      <div className="stocks-head">
        <b>Constituents <span className="muted small"> · {range}</span></b>
        <div className="toggle" role="tablist" aria-label="View">
          <button role="tab" aria-selected={view === "list"} className={view === "list" ? "on" : ""} onClick={() => setView("list")} aria-label="List" title="List">
            <List size={16} />
          </button>
          <button role="tab" aria-selected={view === "heat"} className={view === "heat" ? "on" : ""} onClick={() => setView("heat")} aria-label="Heatmap" title="Heatmap">
            <LayoutGrid size={16} />
          </button>
        </div>
      </div>
      {view === "list" ? (
        <div className="stocks" aria-label="The seven stocks">
          {rows.map(({ c, pts, chg }) => (
            <button key={c.symbol} className={`stock ${focus === c.symbol ? "on" : ""}`} onClick={() => pick(c.symbol)} aria-pressed={focus === c.symbol}>
              <Badge sym={c.symbol} />
              <span className="stock-id">
                <b>{c.symbol}</b>
                <small>{NAMES[c.symbol]}</small>
              </span>
              <Spark values={pts.map((q) => q.v)} up={chg >= 0} />
              <span className="stock-px">
                <b>${fmt(c.price, 8)}</b>
                <small className={chg >= 0 ? "up" : "down"}>{pctText(chg)}</small>
              </span>
              <GapRing gap={c.gap_bps} max={MAX_GAP} />
            </button>
          ))}
        </div>
      ) : (
        <Heatmap rows={rows} focus={focus} pick={pick} />
      )}
    </div>
  );
}

/** Tiles sized by weight in the index, colored by the change over the range. */
function Heatmap({ rows, focus, pick }: { rows: { c: Component; chg: number }[]; focus: string | null; pick: (s: string) => void }) {
  const sorted = [...rows].sort((a, b) => b.c.weight_bps - a.c.weight_bps);
  const maxAbs = Math.max(0.5, ...rows.map((r) => Math.abs(r.chg)));
  return (
    <div className="heat" aria-label="Heatmap">
      {sorted.map(({ c, chg }) => {
        const k = Math.min(1, Math.abs(chg) / maxAbs);
        const bg = chg >= 0 ? `rgba(79,227,165,${0.1 + k * 0.45})` : `rgba(255,107,107,${0.1 + k * 0.45})`;
        return (
          <button key={c.symbol} className={`heat-tile ${focus === c.symbol ? "on" : ""}`} style={{ flexGrow: c.weight_bps, background: bg }} onClick={() => pick(c.symbol)}>
            <b>{c.symbol}</b>
            <span>{pctText(chg)}</span>
            <small>{(c.weight_bps / 100).toFixed(1)}%</small>
          </button>
        );
      })}
    </div>
  );
}

/* ---------- guard lights (compact, on the Market tab) ---------- */
export function Lights({ m, g, now, onOpen }: { m: Market; g: Guard; now: number; onOpen: () => void }) {
  const gap = m.nav.max_gap_bps;
  const lights: { key: string; state: Light; icon: ReactNode; value: string; tip: string }[] = [
    { key: "clock", state: g.open ? "ok" : "off", icon: g.open ? <Clock size={18} /> : <Moon size={18} />, value: g.open ? "Open" : until(g.next, now), tip: g.open ? "US market open" : "US market closed · orders wait" },
    { key: "gap", state: g.gap, icon: <Scale size={18} />, value: `${(gap / 100).toFixed(2)}%`, tip: `Largest gap between 2 Chainlink sources · limit ${MAX_GAP / 100}%` },
    { key: "fresh", state: g.fresh, icon: <Radio size={18} />, value: age(now - Number(m.nav.oldest_check)), tip: "Age of the last confirmed price" },
  ];
  if (g.paused) lights.push({ key: "pause", state: "bad", icon: <Pause size={18} />, value: "Buys", tip: "New buys paused · selling works" });
  // The overall verdict first, labelled like the others (phones show it in the header pill instead).
  const verdict = g.paused ? "Paused" : g.tone === "open" ? "Live" : g.tone === "closed" ? "Closed" : "Waiting";
  const verdictState = g.tone === "open" && !g.paused ? "ok" : g.tone === "closed" ? "off" : "wait";
  return (
    <button className="lights" onClick={onOpen} title="Open price guard">
      <span className={`light verdict ${verdictState}`}>
        <span className="light-ico"><ShieldCheck size={18} /></span>
        <span className="light-val"><small>Guard</small>{verdict}</span>
      </span>
      {lights.map((l) => (
        <span key={l.key} className={`light ${l.state}`} title={l.tip}>
          <span className="light-ico">{l.icon}</span>
          <span className="light-val"><small>{{clock:"Session",gap:"Max gap",fresh:"Checked",pause:"Paused"}[l.key]}</small>{l.value}</span>
        </span>
      ))}
    </button>
  );
}

/* ---------- latest fills ---------- */
export function Tape({ fills, me, now }: { fills: Fill[]; me?: string; now: number }) {
  if (fills.length === 0) return null;
  return (
    <div className="tape-wrap">
      <span className="tape-head muted small" title="Latest fills on the testnet vault. Our CI tests and scripted demos trade here too, so most of these are automated.">
        <Radio size={13} /> Fills <span className="tape-note">testnet · mostly automated tests</span>
      </span>
      <div className="tape" aria-label="Latest fills">
        {fills.slice(0, 10).map((f, i) => (
          <span key={i} className={`fill ${f.buy ? "b" : "s"} ${f.user === me ? "you" : ""}`} title={`${f.buy ? "Buy" : "Sell"} ${usd7(f.usd)} @ $${fmt(f.nav, 8)} · ${short(f.user)} · ${age(now - Number(f.at))} ago${f.user === me ? " · you" : ""}`}>
            {f.buy ? <ArrowDown size={13} /> : <ArrowUp size={13} />}
            {usd7(f.usd, 0)}
            <small>{age(now - Number(f.at))}</small>
          </span>
        ))}
      </div>
    </div>
  );
}
