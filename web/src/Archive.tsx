// The Market tab while the testnet cannot be read: the same price card and holdings list as the
// live page, drawn from the last stored prices and marked read-only with their timestamp.
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { ArrowDownRight, ArrowLeft, ArrowUpRight, RefreshCw, Server } from "lucide-react";
import { Badge, Chart, TimeScale, Spark, type Pt } from "./viz";
import { LAUNCH, money, nyTime, pctText, RANGES, rangeLabel, rangePoints, useNarrow, type History, type Range } from "./lib";
import { NAMES } from "./chain";
import { holdKind } from "./chartTime";
import { IndexName, SkipToTrade } from "./MarketIntro";
import { chartHeight, openStock, stockInHash, useStockRoute } from "./market";

// The app's one stale stamp: "As of Fri 19:45 New York".
const asOf = (t: number) => "As of " + nyTime(t, { date: Date.now() / 1000 - t > 6 * 86400 });

export function Archive({
  history,
  histFailed = false,
  range,
  setRange,
  retry,
  error,
  slow = false,
  children,
}: {
  history: History | null;
  /** The full history file failed: fall back to the smaller stored archive. */
  histFailed?: boolean;
  range: Range;
  setRange: (r: Range) => void;
  retry: () => void;
  error: boolean;
  slow?: boolean;
  /** Placed between the status row and the stock list, where the live page has it. */
  children?: ReactNode;
}) {
  const [source, set] = useState<History | null>(null);
  const [failed, fail] = useState(false);
  // The open stock follows the address (#market/AAPL), as on the live page.
  const [symbol, choose] = useState(() => stockInHash() ?? "");
  const pickStock = useCallback((s: string | null) => choose(s ?? ""), []);
  useStockRoute(symbol || null, pickStock);
  useEffect(() => {
    if (history || !histFailed) return;
    fetch("./market-archive.json")
      .then((r) => r.json())
      .then(set)
      .catch(() => fail(true));
  }, [history, histFailed]);
  const h = history ?? source;
  if (!h)
    return (
      <>
      <section className="card center mk-hero-wait" aria-busy={!failed}>
        {failed ? "History unavailable" : "Loading market…"}
        {failed && (
          <button className="chip" onClick={retry}>
            Retry
          </button>
        )}
      </section>
      {children}
      </>
    );
  const end = h.t0 + h.step * (h.n - 1);
  const time = asOf(end);
  const rows = Object.keys(h.prices).map((sym) => {
    const pts = rangePoints(h, h.prices[sym], range, end);
    return { sym, pts, chg: pts.length > 1 ? (pts[pts.length - 1].v / pts[0].v - 1) * 100 : 0 };
  });
  return (
    <>
      {/* while the first read runs, the price is a placeholder bar, not a stored number; offline, the
          stored price is greyed with its time right under it */}
      <ArchivedPrice key={symbol} {...{ h, end, symbol, range, setRange }} choose={pickStock} wait={!error || slow} stale={error && !slow ? time : undefined} />
      <div className="mk-status archive-note" role="status">
        <i className="mk-status-ico">
          <Server size={19} />
        </i>
        <span>
          <b>{slow ? "Testnet slow · still trying" : error ? "Testnet unreachable" : "Connecting to testnet"}</b>
          <span>Read-only · {time}</span>
        </span>
        {error && !slow && (
          <button onClick={retry}>
            <RefreshCw size={14} /> Retry
          </button>
        )}
      </div>
      {children}
      <section className="mk-sec stocks-wrap" aria-label="Inside sMAG7">
        <div className="mk-sec-head">
          <h2>Inside sMAG7</h2>
          <span>Equal-weighted</span>
        </div>
        <div className="stocks archive-stocks" aria-label="The seven stocks">
          {rows.map(({ sym, pts, chg }) => (
            <button
              className={`stock ${symbol === sym ? "on" : ""}`}
              key={sym}
              data-sym={sym}
              aria-pressed={symbol === sym}
              onClick={() => {
                openStock(symbol === sym ? null : sym, pickStock);
                scrollTo({ top: 0, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
              }}
            >
              <Badge sym={sym} size={40} />
              <span className="stock-id">
                <b>{sym}</b>
                <small>{NAMES[sym]}</small>
              </span>
              <Spark values={pts.map((v) => v.v)} up={chg >= 0} h={28} />
              <span className="stock-px">
                <b>{pts.length ? money(pts[pts.length - 1].v) : "—"}</b>
                {pts.length > 1 && <small className={chg >= 0 ? "up" : "down"}>{pctText(chg)}</small>}
              </span>
            </button>
          ))}
        </div>
      </section>
    </>
  );
}

const rangeTabs = (range: Range, setRange: (r: Range) => void) => (
  <div className="mk-ranges" role="tablist" aria-label="Price range">
    {(Object.keys(RANGES) as Range[]).map((r) => (
      <button key={r} role="tab" aria-selected={r === range} className={r === range ? "on" : ""} onClick={() => setRange(r)}>
        {r}
      </button>
    ))}
  </div>
);

/** The live page's price card on stored prices: no order marks, and a chip that says it is archived. */
function ArchivedPrice({
  h,
  end,
  symbol,
  range,
  setRange,
  choose,
  wait = false,
  stale,
}: {
  h: History;
  end: number;
  symbol: string;
  range: Range;
  setRange: (r: Range) => void;
  choose: (s: string | null) => void;
  /** The first read is still running: no number yet. */
  wait?: boolean;
  /** Offline: the stored prices' time ("As of …"). */
  stale?: string;
}) {
  const narrow = useNarrow();
  const shortScreen = useNarrow("(max-height: 740px), (max-width: 355px)");
  const tablet = useNarrow("(min-width: 601px) and (max-width: 900px)");
  const pts = useMemo(() => rangePoints(h, symbol ? h.prices[symbol] : h.nav, range, end), [h, symbol, range, end]);
  const [hover, show] = useState<Pt | null>(null);
  const head = symbol ? (
    <div className="mk-id asset-detail">
      <button className="mk-back" onClick={() => openStock(null, choose)} aria-label="Back to sMAG7" title="Back to sMAG7">
        <ArrowLeft size={19} />
      </button>
      <Badge sym={symbol} size={44} />
      <span>
        <h1 className="mk-asset-name" tabIndex={-1}>{NAMES[symbol]} · {symbol}</h1>
        <small>In sMAG7</small>
      </span>
    </div>
  ) : (
    <IndexName />
  );
  if (pts.length < 2)
    return (
      <section className="mk-hero mk-archive" aria-label="Price">
        <div className="phead">{head}</div>
        <div className="chart empty range">
          <span className="muted small">Price history unavailable</span>
        </div>
        <div className="mk-chart-foot">{rangeTabs(range, setRange)}</div>
      </section>
    );
  // As on the live page and Home: a range that starts before the launch measures from the $100 launch price.
  const since = !symbol && pts[0].t < h.launch;
  const first = since ? Number(LAUNCH) / 1e8 : pts[0].v;
  const shown = hover ?? pts[pts.length - 1];
  const diff = shown.v - first;
  const up = pts[pts.length - 1].v >= first;
  // the last stored price after the close is held at the right edge, as on the live page
  const hold = holdKind(pts, h.sessions, h.step);
  return (
    <section className="mk-hero mk-archive" aria-label="Price">
      <SkipToTrade />
      {/* .phead: the e2e reads the open stock's name from here */}
      <div className="phead">
        {head}
        {wait && !hover ? (
          <div className="market-readout" aria-busy="true" aria-label="Loading price">
            <div className="mk-price"><span className="sk-bar" /></div>
            <div className="mk-chg"><span className="sk-bar" /></div>
          </div>
        ) : (
          <div className="market-readout">
            <div className={"mk-price" + (stale && !hover ? " stale" : "")}>{money(shown.v)}</div>
            <div className={`mk-chg ${diff >= 0 ? "up" : "down"}`}>
              {diff >= 0 ? <ArrowUpRight size={16} /> : <ArrowDownRight size={16} />}
              {money(Math.abs(diff))} ({Math.abs(first ? (diff / first) * 100 : 0).toFixed(2)}%)
              <span>{hover ? "" : since ? "since launch" : rangeLabel(h, range, Math.floor(Date.now() / 1000))}</span>
            </div>
            {stale && <small className="mk-asof">{stale} · offline</small>}
          </div>
        )}
      </div>
      <Chart
        label={(symbol || "sMAG7") + " price history"}
        pts={pts}
        launch={symbol ? undefined : h.launch}
        height={chartHeight(narrow, shortScreen && !tablet, tablet)}
        sessions={h.sessions}
        view={range}
        priceAxis
        color={symbol ? undefined : "var(--yellow)"}
        up={up}
        long={range !== "1D"}
        onHover={show}
        animKey={symbol || "index"}
        hold={hold}
      />
      <TimeScale pts={pts} day={range === "1D"} sessions={h.sessions} hold={hold} />
      <div className="mk-chart-foot">
        {rangeTabs(range, setRange)}
        {!symbol && pts[0].t < h.launch && <small className="mk-recon">Before launch: estimated</small>}
      </div>
    </section>
  );
}
