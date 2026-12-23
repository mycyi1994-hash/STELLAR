// The Market tab, laid out like a brokerage's asset page: the price and its chart, your position,
// what the index holds, and its key numbers. Tap a stock to chart both of its Chainlink prices.
import { useEffect, useLayoutEffect, useMemo, useState } from "react";
import { ArrowDownRight, ArrowLeft, ArrowUpRight, ChevronRight } from "lucide-react";
import { ActivityLog, Component, DEPLOY, Holdings, Market, NAMES, Pick, fmt, usd7 } from "./chain";
import { History, gapLimit, RANGES, Range, SOURCE, SOURCE_NAME, age, money, pctText, rangeLabel, rangePoints, useNarrow } from "./lib";
import { IndexName, SkipToTrade } from "./MarketIntro";
import { pnl } from "./portfolio";
import { Badge, Chart, TimeScale, Mark, Pt, Spark } from "./viz";
import { holdKind, nyWeekday, timeAxis } from "./chartTime";
import { BASKETS, Product, basketFor, basketSeries } from "./products";

/** The price chart's height: the same signed in and out, and for a stock. The phone buy bar carries
 * the action, so phones keep a real chart; short phones a little less. */
export const chartHeight = (narrow: boolean, short: boolean, tablet: boolean) => (!narrow ? 248 : tablet ? 240 : short ? 168 : 200);
/** Where each source's name is explained, for its title tooltip (copy sheet). */
const SOURCE_TIP: Record<string, string> = {
  Coinbase: "Chainlink's feed of Coinbase's stock tokens",
  Binance: "Binance's stock-token market",
  Arbitrum: "Chainlink's US stock feed on Arbitrum",
};

/* ---------- a stock's detail is its own address (#market/AAPL), so Back closes it ---------- */
const STOCK_HASH = /^#market\/([a-z0-9]{1,8})$/i;
/** The stock or the basket the address opens, or null (the index). */
export function stockInHash(): string | null {
  const s = STOCK_HASH.exec(location.hash)?.[1].toUpperCase();
  return s && (NAMES[s] || basketFor(s)) ? s : null;
}

/** A basket's recorded value: today's basket, at each time's prices of its stocks. */
function basketValues(hist: History | null, pm: Market | null | undefined): number[] | undefined {
  if (!hist || !pm) return undefined;
  const cs = pm.components;
  const v = basketSeries(hist.prices, cs.map((c) => c.symbol), cs.map((c) => c.weight_bps / 1e4), cs.map((c) => Number(c.price) / 1e8), Number(pm.nav.nav) / 1e8);
  return v.length ? v : undefined;
}
// Where the list was when a stock was opened, and which stock is open, so closing it returns to the
// same row with focus on it; opening one moves focus to its h1.
let listY = 0;
let openSym: string | null = null;
function afterPaint(f: () => void) { requestAnimationFrame(() => requestAnimationFrame(f)); }
function toDetail() { afterPaint(() => document.querySelector<HTMLElement>("main h1.mk-asset-name")?.focus({ preventScroll: true })); }
function toList(sym: string | null) {
  const y = listY;
  listY = 0;
  afterPaint(() => {
    if (y) scrollTo({ top: y });
    if (sym) document.querySelector<HTMLElement>(`main .stock[data-sym="${sym}"]`)?.focus({ preventScroll: true });
  });
}
/** Open a stock's detail as a new history entry, or close it: Back when that entry is ours, else the
 * address is replaced (a shared link to a stock then closes to #market, not out of the app). */
export function openStock(sym: string | null, set: (s: string | null) => void) {
  const cur = stockInHash();
  if (sym) {
    if (!cur) listY = scrollY;
    if (cur !== sym) history[cur ? "replaceState" : "pushState"]({ stock: true }, "", "#market/" + sym);
    openSym = sym;
    set(sym);
    toDetail();
    return;
  }
  // Back fires hashchange, and useStockRoute returns to the list; a replaced address does not.
  if (cur && (history.state as { stock?: boolean } | null)?.stock) return history.back();
  if (cur) history.replaceState(null, "", "#market");
  const was = openSym;
  openSym = null;
  set(null);
  toList(was);
}
/** Keeps the open stock equal to the address: on mount (a shared link, or a return from another
 * tab), on Back/Forward, and after the Market tab was tapped while a stock was open. */
export function useStockRoute(focus: string | null, set: (s: string | null) => void) {
  useLayoutEffect(() => {
    const sync = () => {
      if (location.hash && !location.hash.startsWith("#market")) return;
      const s = stockInHash();
      const was = openSym;
      openSym = s;
      set(s);
      // App scrolls to the top on every address change; back on the index, return to the row.
      if (!s && was) toList(was);
    };
    sync();
    addEventListener("hashchange", sync);
    addEventListener("popstate", sync);
    return () => { removeEventListener("hashchange", sync); removeEventListener("popstate", sync); };
  }, [set]);
  // The Market tab pushes #market without an event: follow the address on the next render.
  useEffect(() => { if ((location.hash === "#market" || !location.hash) && focus) { openSym = null; set(null); } });
}

// Whether the index chart last showed its "Before launch" line, so its room is kept while the
// history loads (per-viewer hint only).
const RECON_HINT = "orbit7.recon";
function noteRecon(on: boolean) {
  try { localStorage.setItem(RECON_HINT, on ? "1" : "0"); } catch { /* storage off */ }
}

export function PriceView(p: { m: Market; hist: History | null; histFailed?: boolean; range: Range; setRange: (r: Range) => void; focus: string | null; setFocus: (s: string | null) => void; me?: string; now: number;
  /** A basket's page: the basket, and its vault's reading once it is in. */
  basket?: Product | null; pm?: Market | null }) {
  const { m, hist, histFailed = false, range, setRange, focus, setFocus, me, now, basket = null, pm = null } = p;
  const histWait = (!hist && !histFailed) || (!!basket && !pm);
  const [hover, setHover] = useState<Pt | null>(null);
  const narrow = useNarrow();
  const shortScreen = useNarrow("(max-height: 740px), (max-width: 355px)");
  const tablet = useNarrow("(min-width: 601px) and (max-width: 900px)");
  const comp = focus ? m.components.find((c) => c.symbol === focus) : undefined;
  const src = comp ? m.sources?.[m.components.indexOf(comp)] : undefined;
  const live = comp ? Number(comp.price) / 1e8 : basket ? Number(pm?.nav.nav ?? 0n) / 1e8 : Number(m.nav.nav) / 1e8;
  const minute = now - (now % 60);
  const basketLine = useMemo(() => (basket ? basketValues(hist, pm) : undefined), [basket, hist, pm]);
  const pts = useMemo(
    () => rangePoints(hist, comp ? hist?.prices[comp.symbol] : basket ? basketLine : hist?.nav, range, minute, live).filter((q) => Number.isFinite(q.v)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [hist, comp?.symbol, basket?.key, basketLine, range, minute, live],
  );
  const recon = !comp && !basket && hist && pts.length ? pts[0].t < hist.launch : null;
  // The live price after closed hours (or after a stretch with no record) is held at the right edge.
  const hold = hist ? holdKind(pts, hist.sessions, hist.step) : null;
  const recEnd = pts.length > 1 ? pts[hold ? pts.length - 2 : pts.length - 1].t : 0;
  const closedShown = !!hist && pts.length > 1 && (hold === "closed" || timeAxis(pts[0].t, recEnd, hist.sessions).breaks > 0);
  // A 1D that is not the current trading day names its day.
  const dayCaption = range === "1D" && hold ? `${hold === "closed" ? "Last session" : "Last saved"} · ${nyWeekday(recEnd)}` : undefined;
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
    () => (comp || !me ? [] : (basket ? pm?.fills ?? [] : m.fills).filter((f) => f.user === me).map((f) => ({ t: Number(f.at), v: Number(f.nav) / 1e8, buy: f.buy, you: true }))),
    [m.fills, pm?.fills, basket, comp, me],
  );
  const back = (
    <button className="mk-back" onClick={() => openStock(null, setFocus)} aria-label="Back to sMAG7" title="Back to sMAG7">
      <ArrowLeft size={19} />
    </button>
  );
  // A basket whose vault has not answered yet: its name, and the chart's room kept.
  if (basket && (!pm || !pts.length)) return (
    <section className="mk-hero" aria-label="Price" aria-busy="true">
      <SkipToTrade />
      <div className="mk-id asset-detail">{back}<Badge sym={basket.key} size={44} /><span><h1 className="mk-asset-name" tabIndex={-1}>{basket.title} · {basket.symbol}</h1></span></div>
      <div className="market-readout"><div className="mk-price">&nbsp;</div></div>
      <div className="chart empty wait" style={{ height: chartHeight(narrow, shortScreen && !tablet, tablet) }} />
      <div className="time-scale" aria-hidden="true"><div className="ticks" /></div>
    </section>
  );
  // The change is always the selected range's own, first point to last, so it matches the line. A
  // range that starts before the launch rests on rebuilt prices, and says "estimated".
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
      <SkipToTrade />
      {basket ? (
        <div className="mk-id asset-detail">{back}<Badge sym={basket.key} size={44} /><span><h1 className="mk-asset-name" tabIndex={-1}>{basket.title} · {basket.symbol}</h1></span></div>
      ) : comp ? (
        <div className="mk-id asset-detail">
          {back}
          <Badge sym={comp.symbol} size={44} />
          <span><h1 className="mk-asset-name" tabIndex={-1}>{NAMES[comp.symbol]} · {comp.symbol}</h1><small>{(comp.weight_bps / 100).toFixed(1)}% of sMAG7</small></span>
        </div>
      ) : <IndexName />}
      <div className="market-readout">
        <div className="mk-price">{money(shown.v)}</div>
        {pts.length > 1 && <div className={`mk-chg ${diff >= 0 ? "up" : "down"}`}>
          {diff >= 0 ? <ArrowUpRight size={16} /> : <ArrowDownRight size={16} />}
          {money(Math.abs(diff))} ({Math.abs(pct).toFixed(2)}%)
        </div>}
        {histWait && pts.length < 2 && <div className="mk-chg" aria-hidden="true" style={{ visibility: "hidden" }}>&nbsp;</div>}
      </div>
      {hist && pts.length > 1 ? (
        <Chart
          label={(comp?.symbol ?? basket?.symbol ?? "sMAG7") + " price history"}
          pts={pts}
          marks={marks}
          overlay={overlay}
          sessions={hist.sessions}
          view={range}
          launch={comp || basket ? undefined : hist.launch}
          height={chartHeight(narrow, shortScreen && !tablet, tablet)}
          priceAxis
          color={comp || basket ? undefined : "var(--yellow)"}
          up={up}
          long={range !== "1D"}
          onHover={setHover}
          animKey={focus ?? "index"}
          hold={hold}
          caption={dayCaption}
        />
      ) : histWait ? (
        <>
          <div className="chart empty wait" aria-busy="true" style={{ height: chartHeight(narrow, shortScreen && !tablet, tablet) }} />
          <div className="time-scale" aria-hidden="true"><div className="ticks" /></div>
        </>
      ) : (
        // With history but no prices in the chosen range (1D before a stored session), the ranges stay.
        <div className={"chart empty" + (hist ? " range" : "")}>
          <span className="muted small">Price history unavailable</span>
        </div>
      )}
      {pts.length > 1 && <TimeScale pts={pts} day={range === "1D"} sessions={hist?.sessions} hold={hold} />}
      <div className="mk-chart-foot">
        {ranges}
        {comp && (
          <div className="legend source-compare" aria-label="Two price sources">
            <span title={SOURCE_TIP[priceName]}><i className={`sw ${up ? "up" : "down"}`} />{priceName} <b>{money(shown.v)}</b></span>
            <span title={SOURCE_TIP[checkName]}><i className="sw dash" />{checkName} <b>{checkPrice ? money(checkPrice) : "—"}</b></span>
          </div>
        )}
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
            <dt>Open order</dt>
            <dd>{usd7(pending)}</dd>
          </div>
        )}
        {ok && h!.lpValue > 0n && (
          <div>
            <dt>USDC vault</dt>
            <dd>{usd7(h!.lpValue)}</dd>
          </div>
        )}
        {ok && h!.bins && (h!.bins.x > 0n || h!.bins.y > 0n) && (
          <div>
            <dt>sMAG7 / USDC pool</dt>
            <dd>{usd7((h!.bins.x * nav) / 100_000_000n + h!.bins.y)}</dd>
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
export function Stocks(p: { m: Market; hist: History | null; range: Range; focus: string | null; setFocus: (s: string | null) => void; now: number;
  /** The baskets' vaults as last read, by page key: their rows on the index's page. */
  baskets?: Record<string, Market | undefined> }) {
  const { m, hist, range, focus, setFocus, now, baskets = {} } = p;
  const open = basketFor(focus);
  // A basket's page lists its own stocks; the index's and a stock's, all seven.
  const rows = m.components.filter((c) => !open || open.components.includes(c.symbol)).map((c) => {
    const live = Number(c.price) / 1e8;
    const pts = rangePoints(hist, hist?.prices[c.symbol], range, now - (now % 60), live);
    // No history, no change: "0.00%" would be a claim.
    const chg = pts.length > 1 ? ((live - pts[0].v) / pts[0].v) * 100 : null;
    return { c, pts, chg, hold: hist ? holdKind(pts, hist.sessions, hist.step) : null };
  });
  useStockRoute(focus, setFocus);
  const period = rangeLabel(hist, range, now - (now % 60));
  const pick = (s: string) => {
    openStock(focus === s ? null : s, setFocus);
    scrollTo({ top: 0, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  };
  const others = BASKETS.map((b) => {
    const bm = baskets[b.key];
    const live = bm ? Number(bm.nav.nav) / 1e8 : null;
    const pts = live === null ? [] : rangePoints(hist, basketValues(hist, bm), range, now - (now % 60), live).filter((q) => Number.isFinite(q.v));
    const chg = live !== null && pts.length > 1 ? ((live - pts[0].v) / pts[0].v) * 100 : null;
    return { b, bm, pts, chg, hold: hist && pts.length ? holdKind(pts, hist.sessions, hist.step) : null };
  });
  return (
    <>
    {!focus && (
      <section className="mk-sec stocks-wrap" aria-label="Baskets">
        <div className="mk-sec-head">
          <h2>Baskets</h2>
        </div>
        <div className="stocks">
          {others.map(({ b, bm, pts, chg, hold }) => (
            <button key={b.key} data-sym={b.key} className="stock" onClick={() => pick(b.key)} aria-label={`${b.title}, ${b.symbol}${bm ? `, $${fmt(bm.nav.nav, 8)}` : ""}`}>
              <Badge sym={b.key} size={40} />
              <span className="stock-id">
                <b>{b.symbol}</b>
              </span>
              <Spark pts={pts} sessions={hist?.sessions} hold={hold} up={(chg ?? 0) >= 0} h={28} />
              <span className="stock-px">
                <b>{bm ? `$${fmt(bm.nav.nav, 8)}` : "—"}</b>
                {chg !== null && <small className={chg >= 0 ? "up" : "down"}>{pctText(chg)}</small>}
              </span>
            </button>
          ))}
        </div>
      </section>
    )}
    <section className="mk-sec stocks-wrap" aria-label={open ? `Inside ${open.title}` : "Inside sMAG7"}>
      <div className="mk-sec-head">
        <h2>{open ? `Inside ${open.title}` : "Stocks"}</h2>
      </div>
      <div className="stocks" aria-label="The seven stocks">
        {rows.map(({ c, pts, chg, hold }) => (
          <button key={c.symbol} data-sym={c.symbol} className={`stock ${focus === c.symbol ? "on" : ""}`} onClick={() => pick(c.symbol)} aria-pressed={focus === c.symbol}
            aria-label={`${NAMES[c.symbol]}, ${c.symbol}, $${fmt(c.price, 8)}, ${chg === null ? "" : `${pctText(chg)} ${period}, `}${(c.weight_bps / 100).toFixed(1)}% of sMAG7`}>
            <Badge sym={c.symbol} size={40} />
            <span className="stock-id">
              <b>{c.symbol}</b>
            </span>
            <Spark pts={pts} sessions={hist?.sessions} hold={hold} up={(chg ?? 0) >= 0} h={28} />
            <span className="stock-px">
              <b>${fmt(c.price, 8)}</b>
              {chg !== null && <small className={chg >= 0 ? "up" : "down"}>{pctText(chg)}</small>}
            </span>
          </button>
        ))}
      </div>
    </section>
    </>
  );
}

/** Key numbers, label over value, like a quote page's stats block. One stock's when one is open. */
export function Stats({ m, focus, now, symbol = "sMAG7" }: { m: Market | null; focus: string | null; now: number;
  /** The token whose vault `m` is, when it is not sMAG7's. */
  symbol?: string }) {
  const c = m && focus ? m.components.find((x) => x.symbol === focus) : undefined;
  const cfg = DEPLOY.config;
  const day = (t: bigint) => (t > 0n ? new Date(Number(t) * 1000).toLocaleDateString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric" }) : "—");
  const rows: [string, string, string?][] = c
    ? stockRows(c, now, Number(m!.nav.oldest_check), m!.sources?.[m!.components.indexOf(c)])
    : [
        ["Pool assets", m ? usd7(m.pool.assets) : "—", "All USDC in the pool that pays buyers and sellers"],
        ["Owed to holders", m ? usd7(m.pool.liability) : "—"],
        ["Supply", m ? `${fmt(m.pool.supply, 7, 4)} ${symbol}` : "—"],
        ["Max order", usd7(BigInt(cfg.max_trade))],
        ["Rebalanced", m ? day(m.pool.last_rebalance) : "—"],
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

function stockRows(c: Component, now: number, confirmed: number, p?: Pick): [string, string, string?][] {
  const by = p ? SOURCE[p.price] : "Coinbase";
  const ok = p ? SOURCE[p.check] : "second source";
  return [
    ["Weight", `${(c.weight_bps / 100).toFixed(1)}%`, "Share of the index"],
    ["Per sMAG7", usd7(c.value / 10n, 2), "Value of this stock inside one sMAG7"],
    [`Price · ${by}`, `$${fmt(c.price, 8)}`, `${SOURCE_NAME[p?.price ?? 0]}: the price in use, signed by its nodes`],
    [`Agreed · ${ok}`, `$${fmt(c.check_price, 8)}`, "The nearest other source"],
    ["Source gap", `${(c.gap_bps / 100).toFixed(2)}%`, `Orders wait if this is over ${gapLimit() / 100}%`],
    [`${by} last moved`, `${age(now - Number(c.source_time))} ago`, "When the source itself last published a new price"],
    ["Last confirmed", `${age(now - confirmed)} ago`, "When someone last confirmed it on Stellar. The guard checks this age"],
  ];
}
