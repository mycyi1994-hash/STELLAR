// The Market tab while the testnet cannot be read: the same price card and holdings list as the
// live page, drawn from the last stored prices and marked read-only with their timestamp.
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { ArrowDownRight, ArrowLeft, ArrowUpRight, ChevronRight, RefreshCw, Server, SlidersHorizontal } from "lucide-react";
import { Badge, Chart, TimeScale, Spark, type Pt } from "./viz";
import { money, nyTime, pctText, RANGES, rangePoints, useNarrow, type History, type Range } from "./lib";
import { NAMES } from "./chain";
import { holdKind } from "./chartTime";
import { IndexName, SkipToTrade } from "./MarketIntro";
import { BASKETS, basketFor } from "./products";
import { MY } from "./mine";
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
  const [symbol, choose] = useState(() => { const s = stockInHash(); return s && s !== MY ? s : ""; });
  const pickStock = useCallback((s: string | null) => choose(s && s !== MY ? s : ""), []);
  useStockRoute(symbol || null, pickStock);
  useEffect(() => {
    if (history || !histFailed) return;
    fetch("./market-archive.json")
      .then((r) => r.json())
      .then(set)
      .catch(() => fail(true));
  }, [history, histFailed]);
  const h = history ?? source;
  const basket = basketFor(symbol);
  const narrow = useNarrow();
  const shortScreen = useNarrow("(max-height: 740px), (max-width: 355px)");
  const tablet = useNarrow("(min-width: 601px) and (max-width: 900px)");
  if (!h)
    return (
      <>
      <section className={"card center mk-hero-wait" + (symbol ? " detail" : "")} aria-busy={!failed}>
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
  // The index's own page (no stock, no basket open): its list is "Inside sMAG7", with shares.
  const inIndex = !symbol;
  // The first read is on its way: what it will fill has its place. Unreachable: nothing waits.
  const waiting = !error || slow;
  const rows = Object.keys(h.prices).filter((sym) => !basket || basket.components.includes(sym)).map((sym) => {
    const pts = rangePoints(h, h.prices[sym], range, end);
    return { sym, pts, chg: pts.length > 1 ? (pts[pts.length - 1].v / pts[0].v - 1) * 100 : 0 };
  });
  return (
    <>
      {/* while the first read runs, the price is a placeholder bar, not a stored number; offline, the
          stored price is greyed with its time right under it */}
      {basket ? (
        <section className="mk-hero mk-archive" aria-label="Price" aria-busy={waiting}>
          <div className="phead">
            <div className="mk-id asset-detail">
              <button className="mk-back" onClick={() => openStock(null, pickStock)} aria-label="Back to sMAG7" title="Back to sMAG7"><ArrowLeft size={19} /></button>
              <Badge sym={basket.key} size={44} />
              <span><h1 className="mk-asset-name" tabIndex={-1}>{basket.title} · {basket.symbol}</h1></span>
            </div>
            {waiting ? (
              <div className="market-readout" aria-busy="true" aria-label="Loading price">
                <div className="mk-price"><span className="sk-bar" /></div>
                <div className="mk-chg"><span className="sk-bar" /></div>
              </div>
            ) : (
              <div className="market-readout">
                <div className="mk-price stale">—</div>
                <div className="mk-chg" aria-hidden style={{ visibility: "hidden" }}>&nbsp;</div>
              </div>
            )}
          </div>
          <div className={"chart empty" + (waiting ? " wait" : "")} style={{ height: chartHeight(narrow, shortScreen && !tablet, tablet) }} />
          <div className="time-scale" aria-hidden="true"><div className="ticks" /></div>
          <div className="mk-chart-foot">{rangeTabs(range, setRange)}</div>
        </section>
      ) : <ArchivedPrice key={symbol} {...{ h, end, symbol, range, setRange }} choose={pickStock} wait={!error || slow} stale={error && !slow ? time : undefined} />}
      <div className="mk-status archive-note" role="status">
        <i className="mk-status-ico">
          <Server size={19} />
        </i>
        <span>
          <b>{slow ? "Testnet slow · still trying" : error ? "Testnet unreachable" : "Connecting to testnet"}</b>
        </span>
        {error && !slow && (
          <button onClick={retry}>
            <RefreshCw size={14} /> Retry
          </button>
        )}
      </div>
      {children}
      {!symbol && waiting && (
        <section className="mk-sec stocks-wrap" aria-label="Baskets" aria-busy="true">
          <div className="mk-sec-head">
            <h2>Baskets</h2>
          </div>
          <div className="stocks">
            {BASKETS.map((b) => (
              <button key={b.key} data-sym={b.key} className="stock basket" onClick={() => openStock(b.key, pickStock)} aria-label={`${b.title}, ${b.symbol}`}>
                <Badge sym={b.key} size={40} />
                <span className="stock-id"><b>{b.symbol}</b></span>
                <span className="spark" />
                <span className="stock-px"><b><span className="sk" /></b><small aria-hidden>&nbsp;</small></span>
              </button>
            ))}
            <button className="stock basket mine" disabled aria-hidden>
              <span className="logo add" style={{ width: 40, height: 40 }}>&nbsp;</span>
              <span className="stock-id"><b><span className="sk" /></b></span>
              <span />
              <span className="stock-px"><ChevronRight size={20} style={{ visibility: "hidden" }} /></span>
            </button>
          </div>
        </section>
      )}
      <section className="mk-sec stocks-wrap" aria-label={basket ? `Inside ${basket.title}` : inIndex ? "Inside sMAG7" : "Stocks"}>
        <div className="mk-sec-head">
          <h2>{basket ? `Inside ${basket.title}` : inIndex ? "Inside sMAG7" : "Stocks"}</h2>
          {/* the live list's Customize button, keeping its room */}
          {(basket || inIndex) && waiting && <button className="mk-tool" disabled aria-hidden style={{ visibility: "hidden" }}><SlidersHorizontal size={16} /> Customize</button>}
        </div>
        {(basket || inIndex) && waiting && <div className="mix mix-wait" aria-hidden><span className="sk" /></div>}
        <div className={"stocks archive-stocks" + ((basket || inIndex) && waiting ? " has-w" : "")} aria-label="The seven stocks">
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
              </span>
              {(basket || inIndex) && waiting && <b className="stock-w" />}
              <Spark values={pts.map((v) => v.v)} up={chg >= 0} h={28} />
              <span className="stock-px">
                <b>{pts.length ? money(pts[pts.length - 1].v) : "—"}</b>
                {pts.length > 1 ? <small className={chg >= 0 ? "up" : "down"}>{pctText(chg)}</small> : <small aria-hidden>&nbsp;</small>}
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
  // As on the live page and Home: the range's own change, marked where it rests on rebuilt prices.
  const recon = !symbol && pts[0].t < h.launch;
  const first = pts[0].v;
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
            </div>
            {stale && <small className="mk-asof">{stale} · offline</small>}
          </div>
        )}
      </div>
      <Chart
        label={(symbol || "sMAG7") + " price history"}
        pts={pts}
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
      </div>
    </section>
  );
}
