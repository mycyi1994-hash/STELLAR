// The Market tab, laid out like a brokerage's asset page: the price and its chart, your position,
// what the index holds, and its key numbers. Tap a stock to chart both of its Chainlink prices.
import { useEffect, useMemo, useState } from "react";
import { ArrowDownRight, ArrowLeft, ArrowUpRight, ChevronRight } from "lucide-react";
import { ActivityLog, Component, DEPLOY, Holdings, Market, NAMES, Pick, fmt, usd7 } from "./chain";
import { History, gapLimit, RANGES, Range, SOURCE, age, money, pctText, rangeLabel, rangePoints, useNarrow } from "./lib";
import { IndexName } from "./MarketIntro";
import { isClosed } from "./marketStatus";
import { pnl } from "./portfolio";
import { Badge, Chart, TimeScale, Mark, Pt, Spark } from "./viz";

export const RECON = "Before the launch line, the index price is rebuilt from the seven stocks' past prices.";
/** The price chart's height: the same signed in and out, and for a stock. The phone buy bar carries
 * the action, so phones keep a real chart; short phones a little less. */
export const chartHeight = (narrow: boolean, short: boolean, tablet: boolean) => (!narrow ? 248 : tablet ? 240 : short ? 168 : 200);
/** Where each source's name is explained, for its title tooltip (copy sheet). */
const SOURCE_TIP: Record<string, string> = {
  Coinbase: "Chainlink's feed of Coinbase's stock tokens",
  Binance: "Binance's stock-token market",
  Arbitrum: "Chainlink's US stock feed on Arbitrum",
};

// Whether the index chart last showed its "Before launch" line, so its room is kept while the
// history loads (per-viewer hint only).
const RECON_HINT = "orbit7.recon";
function reconHint() {
  try { return localStorage.getItem(RECON_HINT) !== "0"; } catch { return true; }
}
function noteRecon(on: boolean) {
  try { localStorage.setItem(RECON_HINT, on ? "1" : "0"); } catch { /* storage off */ }
}

export function PriceView(p: { m: Market; hist: History | null; histFailed?: boolean; range: Range; setRange: (r: Range) => void; focus: string | null; setFocus: (s: string | null) => void; me?: string; now: number }) {
  const { m, hist, histFailed = false, range, setRange, focus, setFocus, me, now } = p;
  const histWait = !hist && !histFailed;
  const [hover, setHover] = useState<Pt | null>(null);
  const [kinds, setKinds] = useState("");
  const narrow = useNarrow();
  const shortScreen = useNarrow("(max-height: 740px), (max-width: 355px)");
  const tablet = useNarrow("(min-width: 601px) and (max-width: 900px)");
  const comp = focus ? m.components.find((c) => c.symbol === focus) : undefined;
  const src = comp ? m.sources?.[m.components.indexOf(comp)] : undefined;
  const live = comp ? Number(comp.price) / 1e8 : Number(m.nav.nav) / 1e8;
  const minute = now - (now % 60);
  const pts = useMemo(
    () => rangePoints(hist, comp ? hist?.prices[comp.symbol] : hist?.nav, range, minute, live),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [hist, comp?.symbol, range, minute, live],
  );
  const recon = !comp && hist && pts.length ? pts[0].t < hist.launch : null;
  useEffect(() => { if (recon !== null) noteRecon(recon); }, [recon]);
  // The dashed line is one source, named the same at rest and on hover: the source the guard checks
  // with now (Binance's recorded trades, or Arbitrum's recorded prices).
  const checkName = src ? SOURCE[src.check] : "Arbitrum";
  const overlay = useMemo(() => {
    if (!comp || !hist) return undefined;
    const series = checkName === "Binance" && hist.backups
      ? hist.backups[comp.symbol]?.map((v) => v ?? NaN)
      : hist.checks?.[comp.symbol];
    if (!series) return undefined;
    return rangePoints(hist, series, range, minute, Number(comp.check_price) / 1e8).filter((q) => Number.isFinite(q.v));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hist, comp?.symbol, range, minute, comp?.check_price, checkName]);
  // Only your own fills: other people's trades are noise on your asset page.
  const marks: Mark[] = useMemo(
    () => (comp || !me ? [] : m.fills.filter((f) => f.user === me).map((f) => ({ t: Number(f.at), v: Number(f.nav) / 1e8, buy: f.buy, you: true }))),
    [m.fills, comp, me],
  );
  const first = pts[0].v;
  const shown = hover ?? pts[pts.length - 1];
  const diff = shown.v - first;
  const pct = first ? (diff / first) * 100 : 0;
  const up = pts[pts.length - 1].v - first >= 0;
  const checkAt = hover && overlay ? overlay.reduce((a, b) => (Math.abs(b.t - hover.t) < Math.abs(a.t - hover.t) ? b : a)) : null;
  const checkPrice = hover ? checkAt?.v : comp && Number(comp.check_price) / 1e8;
  // Live values are named by the source the guard used for each; history is Coinbase and Arbitrum.
  const priceName = hover || !src ? "Coinbase" : SOURCE[src.price];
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
          <span><b>{NAMES[comp.symbol]} · {comp.symbol}</b><small>{(comp.weight_bps / 100).toFixed(1)}% of sMAG7</small></span>
        </div>
      ) : <IndexName />}
      <div className="market-readout">
        <div className="mk-price">{money(shown.v)}
          {!comp && !m.nav.live && !hover && <small title="The last price. Orders fill at the next confirmed price, not this one.">{isClosed(m.nav) ? "Market closed" : "On hold"}</small>}
        </div>
        {pts.length > 1 && <div className={`mk-chg ${diff >= 0 ? "up" : "down"}`}>
          {diff >= 0 ? <ArrowUpRight size={16} /> : <ArrowDownRight size={16} />}
          {money(Math.abs(diff))} ({Math.abs(pct).toFixed(2)}%)
          <span>{hover ? "" : rangeLabel(hist, range, minute)}</span>
        </div>}
        {histWait && pts.length < 2 && <div className="mk-chg" aria-hidden="true" style={{ visibility: "hidden" }}>&nbsp;</div>}
      </div>
      {hist && pts.length > 1 ? (
        <Chart
          label={(comp?.symbol ?? "sMAG7") + " price history"}
          pts={pts}
          marks={marks}
          onMarks={setKinds}
          overlay={overlay}
          sessions={hist.sessions}
          view={range}
          launch={comp ? undefined : hist.launch}
          height={chartHeight(narrow, shortScreen && !tablet, tablet)}
          priceAxis
          color={comp ? undefined : "var(--yellow)"}
          up={up}
          long={range !== "1D"}
          onHover={setHover}
          animKey={focus ?? "index"}
        />
      ) : histWait ? (
        <>
          <div className="chart empty wait" aria-busy="true" style={{ height: chartHeight(narrow, shortScreen && !tablet, tablet) }} />
          <div className="time-scale" aria-hidden="true"><div className="ticks" /></div>
        </>
      ) : (
        <div className="chart empty">
          <span className="muted small">Price history unavailable</span>
        </div>
      )}
      {pts.length > 1 && <TimeScale pts={pts} day={range === "1D"} sessions={hist?.sessions} />}
      <div className="mk-chart-foot">
        {ranges}
        {comp ? (
          <div className="legend source-compare" aria-label="Two price sources">
            <span title={SOURCE_TIP[priceName]}><i className={`sw ${up ? "up" : "down"}`} />{priceName} <b>{money(shown.v)}</b></span>
            <span title={SOURCE_TIP[checkName]}><i className="sw dash" />{checkName} <b>{checkPrice ? money(checkPrice) : "—"}</b></span>
          </div>
        ) : (
          hist && kinds && (
            <div className="legend" aria-label="Your fills on the chart">
              {kinds.includes("b") && <span title="Your buy filled"><i className="dot b you" /> Buy</span>}
              {kinds.includes("s") && <span title="Your sell filled"><i className="dot s you" /> Sell</span>}
            </div>
          )
        )}
        {!comp && hist && pts[0].t < hist.launch && <small className="mk-recon" title={RECON}>Before launch: estimated</small>}
        {!comp && histWait && reconHint() && <small className="mk-recon" aria-hidden="true" style={{ visibility: "hidden" }}>Before launch: estimated</small>}
      </div>
    </section>
  );
}

/** Account value on the Market tab: one total, then where it sits, and your return on sMAG7 when
 * every fill is known. Opens the Portfolio tab. Without a market read (loading, offline) it keeps
 * its place with dashes. */
export function Position({ m, h, log, logDone = true, onOpen }: { m: Market | null; h: Holdings | null; log: ActivityLog | null; logDone?: boolean; onOpen: () => void }) {
  const nav = m?.nav.nav ?? 0n;
  const ok = !!(m && h);
  const value = ok ? (h!.shares * nav) / 100_000_000n : 0n;
  const pending = ok && h!.order ? (h!.order.buy ? h!.order.amount : (h!.order.amount * nav) / 100_000_000n) : 0n;
  const total = ok ? h!.usd + value + pending + h!.lpValue : 0n;
  const ret = ok ? pnl(log, h!, nav) : null;
  const count = 2 + (pending > 0n ? 1 : 0) + (ok && h!.lpValue > 0n ? 1 : 0) + (ret ? 1 : 0);
  return (
    <section className="mk-sec mk-position" aria-label="Account value" style={{ ["--n" as string]: count }}>
      <button className="mk-sec-head link-head" onClick={onOpen} aria-label="Account value · Open portfolio">
        <h2>Account value</h2>
        <ChevronRight size={20} />
      </button>
      <b className="hold-total mk-total">{ok ? usd7(total) : "—"}</b>
      <dl className="mk-stats" style={{ visibility: ok && logDone ? undefined : "hidden" }}>
        <div>
          <dt>sMAG7</dt>
          <dd>{ok ? usd7(value) : "—"}</dd>
        </div>
        <div>
          <dt>Cash</dt>
          <dd>{ok ? usd7(h!.usd) : "—"}</dd>
        </div>
        {pending > 0n && (
          <div>
            <dt>In order</dt>
            <dd>{usd7(pending)}</dd>
          </div>
        )}
        {ok && h!.lpValue > 0n && (
          <div>
            <dt>In pool</dt>
            <dd>{usd7(h!.lpValue)}</dd>
          </div>
        )}
        {ret && (
          <div>
            <dt>Return</dt>
            <dd className={ret.pl >= 0n ? "up" : "down"}>{(ret.pl < 0n ? "−" : "+") + usd7(ret.pl < 0n ? -ret.pl : ret.pl)} ({pctText(ret.pct)})</dd>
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
    const pts = rangePoints(hist, hist?.prices[c.symbol], range, now - (now % 60), live);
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
        <span>Equal-weighted</span>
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
export function Stats({ m, focus, now }: { m: Market | null; focus: string | null; now: number }) {
  const c = m && focus ? m.components.find((x) => x.symbol === focus) : undefined;
  const cfg = DEPLOY.config;
  const cap = m ? (m.pool.supply * m.nav.nav) / 100_000_000n : 0n;
  const day = (t: bigint) => (t > 0n ? new Date(Number(t) * 1000).toLocaleDateString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric" }) : "—");
  const rows: [string, string, string?][] = c
    ? stockRows(c, now, m!.sources?.[m!.components.indexOf(c)])
    : [
        ["Market cap", m ? usd7(cap) : "—", "sMAG7 supply × price"],
        ["Supply", m ? `${fmt(m.pool.supply, 7, 4)} sMAG7` : "—", "sMAG7 in circulation"],
        ["Pool assets", m ? usd7(m.pool.assets) : "—", "All USDC in the pool that pays buyers and sellers"],
        ["Fee", `${(Number(cfg.fee_bps) / 100).toFixed(2)}%`, "Per buy or sell, paid to the pool"],
        ["Max order", usd7(BigInt(cfg.max_trade))],
        ["Rebalanced", m ? day(m.pool.last_rebalance) : "—", "Back to equal weight every 30 days"],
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
