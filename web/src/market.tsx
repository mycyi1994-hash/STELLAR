// The Market tab, laid out like a brokerage's asset page: the price and its chart, your position,
// what the index holds, and its key numbers. Tap a stock to chart both of its Chainlink prices.
import { useMemo, useState } from "react";
import { ArrowDownRight, ArrowLeft, ArrowUpRight, ChevronRight } from "lucide-react";
import { Component, DEPLOY, Holdings, Market, NAMES, Pick, fmt, usd7 } from "./chain";
import { History, gapLimit, RANGES, Range, SOURCE, age, money, pctText, slice, useNarrow } from "./lib";
import { IndexName } from "./MarketIntro";
import { isClosed } from "./marketStatus";
import { Badge, Chart, TimeScale, Mark, Pt, Spark } from "./viz";

export const PAST: Record<Range, string> = { "1D": "past day", "1W": "past week", "1M": "past month" };
export const RECON = "Before the launch line, the index price is rebuilt from the seven stocks' past prices.";
/** The price chart's height: tall on desktop and tablets, shorter on phones, shortest on short phones. */
export const chartHeight = (narrow: boolean, short: boolean, tablet: boolean, stock: boolean, signedIn = false) =>
  !narrow ? 248 : tablet ? 220 : short ? 110 : signedIn ? 120 : stock ? 138 : 162;

export function PriceView(p: { m: Market; hist: History | null; range: Range; setRange: (r: Range) => void; focus: string | null; setFocus: (s: string | null) => void; me?: string; now: number }) {
  const { m, hist, range, setRange, focus, setFocus, me, now } = p;
  const [hover, setHover] = useState<Pt | null>(null);
  const narrow = useNarrow();
  const shortScreen = useNarrow("(max-height: 740px), (max-width: 355px)");
  const tablet = useNarrow("(min-width: 601px) and (max-width: 900px)");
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
  // The legend names the markers, so it shows only when one is inside the plotted time range.
  const marked = pts.length > 1 && marks.some((k) => k.t >= pts[0].t && k.t <= pts[pts.length - 1].t);
  const inView = marked ? marks.filter((k) => k.t >= pts[0].t && k.t <= pts[pts.length - 1].t) : [];
  const markedYou = inView.some((k) => k.you);
  const markedBuy = inView.some((k) => k.buy);
  const markedSell = inView.some((k) => !k.buy);
  const first = pts[0].v;
  const shown = hover ?? pts[pts.length - 1];
  const diff = shown.v - first;
  const pct = first ? (diff / first) * 100 : 0;
  const up = pts[pts.length - 1].v - first >= 0;
  const checkAt = hover && overlay ? overlay.reduce((a, b) => (Math.abs(b.t - hover.t) < Math.abs(a.t - hover.t) ? b : a)) : null;
  const checkPrice = hover ? checkAt?.v : comp && Number(comp.check_price) / 1e8;
  const ranges = (
    <div className="mk-ranges" role="tablist" aria-label="Price range">
      {(Object.keys(RANGES) as Range[]).map((r) => (
        <button key={r} role="tab" aria-selected={range === r} className={range === r ? "on" : ""} onClick={() => { setHover(null); setRange(r); }}>
          {r}
        </button>
      ))}
    </div>
  );
  return (
    <section className="mk-hero" aria-label="Price">
      {comp ? (
        <div className="mk-id asset-detail">
          <button className="mk-back" onClick={() => setFocus(null)} aria-label="Back to sMAG7" title="Back to sMAG7">
            <ArrowLeft size={19} />
          </button>
          <Badge sym={comp.symbol} size={44} />
          <span><b>{NAMES[comp.symbol]} · {comp.symbol}</b><small>{(comp.weight_bps / 100).toFixed(1)}% of sMAG7 · Index only</small></span>
        </div>
      ) : <IndexName />}
      <div className="market-readout">
        <div className="mk-price">{money(shown.v)}
          {!comp && !m.nav.live && <small title="The last price. Orders fill at the next confirmed price, not this one.">{hover ? "Historical" : isClosed(m.nav) ? "Market closed" : "On hold"}</small>}
        </div>
        {pts.length > 1 && <div className={`mk-chg ${diff >= 0 ? "up" : "down"}`}>
          {diff >= 0 ? <ArrowUpRight size={16} /> : <ArrowDownRight size={16} />}
          {money(Math.abs(diff))} ({Math.abs(pct).toFixed(2)}%)
          <span>{hover ? "" : PAST[range]}</span>
        </div>}
      </div>
      {hist && pts.length > 1 ? (
        <Chart
          key={range}
          label={(comp?.symbol ?? "sMAG7") + " price history"}
          pts={pts}
          marks={marks}
          overlay={overlay}
          launch={comp ? undefined : hist.launch}
          height={chartHeight(narrow, shortScreen && !tablet, tablet, !!comp, !!me)}
          priceAxis
          color={comp ? undefined : "var(--yellow)"}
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
      {pts.length > 1 && <TimeScale pts={pts} day={range === "1D"} />}
      <div className="mk-chart-foot">
        {ranges}
        {comp ? (
          <div className="legend source-compare" aria-label="Two price sources">
            <span title="Chainlink's feed of Coinbase's stock tokens on Base"><i className={`sw ${up ? "up" : "down"}`} />Coinbase <b>{money(shown.v)}</b></span>
            <span title="Chainlink's US stock feed on Arbitrum"><i className="sw dash" />Arbitrum <b>{checkPrice ? money(checkPrice) : "—"}</b></span>
            {!hover && <span className="source-spread">{(comp.gap_bps/100).toFixed(2)}% gap</span>}
          </div>
        ) : (
          hist && marked && (
            <div className="legend" aria-label="Fills on the chart">
              {markedBuy && <span title="Buy filled">
                <i className="dot b" /> Buy
              </span>}
              {markedSell && <span title="Sell filled">
                <i className="dot s" /> Sell
              </span>}
              {markedYou && (
                <span title="Yours">
                  <i className="dot you" /> You
                </span>
              )}
            </div>
          )
        )}
        {!comp && hist && pts[0].t < hist.launch && <small className="mk-recon" title={RECON}>Before launch: estimated</small>}
      </div>
    </section>
  );
}

/** Account value on the Market tab: one total, then where it sits. Opens the Portfolio tab. */
export function Position({ m, h, onOpen }: { m: Market; h: Holdings | null; onOpen: () => void }) {
  const value = h ? (h.shares * m.nav.nav) / 100_000_000n : 0n;
  const pending = h?.order ? (h.order.buy ? h.order.amount : (h.order.amount * m.nav.nav) / 100_000_000n) : 0n;
  const total = h ? h.usd + value + pending + h.lpValue : 0n;
  return (
    <section className="mk-sec mk-position" aria-label="Account value">
      <button className="mk-sec-head link-head" onClick={onOpen} aria-label="Account value · Open portfolio">
        <h2>Account value</h2>
        <ChevronRight size={20} />
      </button>
      <b className="hold-total mk-total">{h ? usd7(total) : "—"}</b>
      <dl className="mk-stats">
        <div>
          <dt>sMAG7</dt>
          <dd>{h ? usd7(value) : "—"}</dd>
        </div>
        <div>
          <dt>Cash</dt>
          <dd>{h ? usd7(h.usd) : "—"}</dd>
        </div>
        {pending > 0n && (
          <div>
            <dt>In order</dt>
            <dd>{usd7(pending)}</dd>
          </div>
        )}
        {h && h.lpValue > 0n && (
          <div>
            <dt>Pool value</dt>
            <dd>{usd7(h.lpValue)}</dd>
          </div>
        )}
      </dl>
    </section>
  );
}

/* ---------- what the index holds ---------- */
export function Stocks(p: { m: Market; hist: History | null; range: Range; focus: string | null; setFocus: (s: string | null) => void; now: number }) {
  const { m, hist, range, focus, setFocus, now } = p;
  const rows = m.components.map((c) => {
    const live = Number(c.price) / 1e8;
    const pts = slice(hist, hist?.prices[c.symbol], RANGES[range], now - (now % 60), live);
    const chg = pts.length > 1 ? ((live - pts[0].v) / pts[0].v) * 100 : 0;
    return { c, pts, chg };
  });
  const pick = (s: string) => {
    setFocus(focus === s ? null : s);
    scrollTo({ top: 0, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  };
  return (
    <section className="mk-sec stocks-wrap" aria-label="Inside sMAG7">
      <div className="mk-sec-head">
        <h2>Inside sMAG7</h2>
        <span>Equal-weight target</span>
      </div>
      <div className="stocks" aria-label="The seven stocks">
        {rows.map(({ c, pts, chg }) => (
          <button key={c.symbol} className={`stock ${focus === c.symbol ? "on" : ""}`} onClick={() => pick(c.symbol)} aria-pressed={focus === c.symbol}>
            <Badge sym={c.symbol} size={40} />
            <span className="stock-id">
              <b>{c.symbol}</b>
              <small>{NAMES[c.symbol]}</small>
            </span>
            <Spark values={pts.map((q) => q.v)} up={chg >= 0} h={28} />
            <span className="stock-px">
              <b>${fmt(c.price, 8)}</b>
              <small className={chg >= 0 ? "up" : "down"}>{pctText(chg)}</small>
            </span>
            <span className="mk-w">{(c.weight_bps / 100).toFixed(1)}%</span>
          </button>
        ))}
      </div>
    </section>
  );
}

/** Key numbers, label over value, like a quote page's stats block. One stock's when one is open. */
export function Stats({ m, focus, now }: { m: Market; focus: string | null; now: number }) {
  const c = focus ? m.components.find((x) => x.symbol === focus) : undefined;
  const cfg = DEPLOY.config;
  const cap = (m.pool.supply * m.nav.nav) / 100_000_000n;
  const day = (t: bigint) => (t > 0n ? new Date(Number(t) * 1000).toLocaleDateString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric" }) : "—");
  const rows: [string, string, string?][] = c
    ? stockRows(c, now, m.sources?.[m.components.indexOf(c)])
    : [
        ["Market cap", usd7(cap), "sMAG7 supply × price"],
        ["Supply", `${fmt(m.pool.supply, 7, 4)} sMAG7`, "sMAG7 in circulation"],
        ["Pool assets", usd7(m.pool.assets), "All USDC in the pool that pays buyers and sellers"],
        ["Fee", `${(Number(cfg.fee_bps) / 100).toFixed(2)}%`, "Per buy or sell, paid to the pool"],
        ["Max order", usd7(BigInt(cfg.max_trade))],
        ["Rebalanced", day(m.pool.last_rebalance), "Back to equal weight every 30 days"],
      ];
  return (
    <section className="mk-sec" aria-label="Stats">
      <div className="mk-sec-head">
        <h2>{c ? `${c.symbol} stats` : "Stats"}</h2>
      </div>
      <dl className="mk-stats">
        {rows.map(([k, v, tip]) => (
          <div key={k} title={tip}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function stockRows(c: Component, now: number, p?: Pick): [string, string, string?][] {
  const by = p ? SOURCE[p.price] : "Coinbase";
  const ok = p ? SOURCE[p.check] : "second source";
  return [
    ["Weight", `${(c.weight_bps / 100).toFixed(1)}%`, "Share of the index"],
    ["Per sMAG7", usd7(c.value / 10n, 2), "Value of this stock inside one sMAG7"],
    [`Price · ${by}`, `$${fmt(c.price, 8)}`, "The price in use: Coinbase, or Binance if Coinbase is down or outvoted"],
    [`Agreed · ${ok}`, `$${fmt(c.check_price, 8)}`, "A second source must agree: Binance at any hour, Arbitrum in regular hours"],
    ["Source gap", `${(c.gap_bps / 100).toFixed(2)}%`, `Orders wait unless two sources are within ${gapLimit() / 100}%`],
    ["Updated", `${age(now - Number(c.source_time))} ago`, "Age of the price in use"],
  ];
}
