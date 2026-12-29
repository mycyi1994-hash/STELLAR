// The Market tab, laid out like a brokerage's asset page: the price and its chart, your position,
// what the index holds, and its key numbers. Tap a stock to chart both of its Chainlink prices.
import { useEffect, useLayoutEffect, useMemo, useState } from "react";
import { ArrowDownRight, ArrowLeft, ArrowUpRight, Check, Plus, SlidersHorizontal } from "lucide-react";
import { Market, NAMES, fmt } from "./chain";
import { History, RANGES, Range, money, priceText, pctText, rangeLabel, rangePoints, useNarrow } from "./lib";
import { IndexName, SkipToTrade } from "./MarketIntro";

import { Badge, Chart, Logo, Mix, TimeScale, Mark, Pt, Spark, tint } from "./viz";
import "./shelf.css";
import { MY, useMyMix } from "./mine";
import { draftFrom, put, useDraft } from "./draft";
import { BasketsWith } from "./demo";
import { MOST } from "./mix";
import { holdKind, nyWeekday, timeAxis } from "./chartTime";
import { Tick } from "./motion";
import { Product, basketFor, basketSeries, demoFor } from "./products";

/** The price chart's height: the same signed in and out, and for a stock. The phone buy bar carries
 * the action, so phones keep a real chart; short phones a little less. */
export const chartHeight = (narrow: boolean, short: boolean, tablet: boolean) => (!narrow ? 248 : tablet ? 240 : short ? 168 : 200);

/* ---------- a stock's detail is its own address (#market/AAPL), so Back closes it ---------- */
/** The page of every token there is (#market/ALL). */
export const ALL = "ALL";
/** Where a basket of one's own is made and changed (#market/PICK). */
export const PICK = "PICK";
/** The list of every token keeps its filter in its address (#market/ALL/coins). */
const STOCK_HASH = /^#market\/([a-z0-9]{1,8})(?:\/(?:baskets|stocks|coins))?$/i;
/** The stock or the basket the address opens, or null (the index). */
export function stockInHash(): string | null {
  const s = STOCK_HASH.exec(location.hash)?.[1].toUpperCase();
  return s && (NAMES[s] || basketFor(s) || demoFor(s) || s === MY || s === ALL || s === PICK) ? s : null;
}

/** A basket's recorded value: today's basket, at each time's prices of its stocks. */
export function basketValues(hist: History | null, pm: Market | null | undefined): number[] | undefined {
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
function toDetail() {
  afterPaint(() => {
    // Not if the person is already in one of the page's controls: two frames can be a long time on
    // a busy machine, and focus taken from a slider or a field loses what they type next.
    const at = document.activeElement;
    if (at && at !== document.body && at.isConnected && at.closest("main")) return;
    document.querySelector<HTMLElement>("main h1.mk-asset-name")?.focus({ preventScroll: true });
  });
}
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
    // From one detail to another the entry is replaced and stays whose it was: ours (Back closes
    // it) or the one the visitor arrived on (Back would leave the app, so closing replaces it).
    if (cur && cur !== sym) history.replaceState(history.state, "", "#market/" + sym);
    else if (!cur) history.pushState({ stock: true }, "", "#market/" + sym);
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

/** A stock's or a coin's page in its own colour, its mark standing large behind the figures; a basket's in the colours of what it holds. */
function Wash({ syms }: { syms: string[] }) {
  if (!syms.length) return null;
  return <span className="mk-wash" aria-hidden style={{ ["--wash" as string]: syms.length > 1 ? `linear-gradient(90deg, ${syms.map(tint).join(", ")})` : tint(syms[0]) }}>{syms.length === 1 && <Logo sym={syms[0]} size={300} />}</span>;
}

/** Put this page's stock or coin in one's own basket. */
function ToBasket({ sym, me, setFocus }: { sym: string; me?: string; setFocus: (s: string | null) => void }) {
  const draft = useDraft();
  const { mix } = useMyMix(me);
  if (me && mix === undefined && !draft) return null;
  const go = (key: string) => { openStock(key, setFocus); scrollTo({ top: 0 }); };
  const syms = draft?.syms ?? mix?.parts.map((x) => x.p.key) ?? [];
  const [text, icon, press] = syms.includes(sym) ? ["In my basket", <Check size={18} key="in" />, () => go(draft ? PICK : MY)] as const
    : syms.length >= MOST ? ["Basket full", <Plus size={18} key="full" />, undefined] as const
    : ["Add to my basket", <Plus size={18} key="add" />, () => { put(sym, mix); go(PICK); }] as const;
  return <button className="mk-tool to-basket" disabled={!press} onClick={press} aria-label={text} title={text}>{icon} <span>{text}</span></button>;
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
  // Only your own fills: other people's trades are noise on your asset page.
  const marks: Mark[] = useMemo(
    () => (comp || !me ? [] : (basket ? pm?.fills ?? [] : m.fills).filter((f) => f.user === me).map((f) => ({ t: Number(f.at), v: Number(f.nav) / 1e8, buy: f.buy, you: true }))),
    [m.fills, pm?.fills, basket, comp, me],
  );
  const back = (
    <button className="mk-back" onClick={() => openStock(null, setFocus)} aria-label="Back to baskets" title="Back to baskets">
      <ArrowLeft size={19} />
    </button>
  );
  const ranges = (
    <div className="mk-ranges" role="tablist" aria-label="Price range">
      {(Object.keys(RANGES) as Range[]).map((r) => (
        <button key={r} role="tab" aria-selected={range === r} className={range === r ? "on" : ""} onClick={() => { setHover(null); setRange(r); }}>
          {r}
        </button>
      ))}
    </div>
  );
  // A basket whose vault has not answered yet: the page it will be, a placeholder for each figure.
  if (basket && (!pm || !pts.length)) return (
    <section className="mk-hero" aria-label="Price" aria-busy="true">
      <SkipToTrade />
      <div className="mk-id asset-detail"><Badge sym={basket.key} size={44} /><span><h1 className="mk-asset-name" tabIndex={-1}>{basket.title} · {basket.symbol}</h1></span>{basket.demo && <i className="demo-tag">Demo · Binance price, unchecked</i>}</div>
      <div className="market-readout" aria-busy="true" aria-label="Loading price">
        <div className="mk-price"><span className="sk-bar" /></div>
        <div className="mk-chg"><span className="sk-bar" /></div>
      </div>
      <div className="chart empty wait" style={{ height: chartHeight(narrow, shortScreen && !tablet, tablet) }} />
      <div className="time-scale" aria-hidden="true"><div className="ticks" /></div>
      <div className="mk-chart-foot">{ranges}</div>
    </section>
  );
  // The change is always the selected range's own, first point to last, so it matches the line. A
  // range that starts before the launch rests on rebuilt prices, and says "estimated".
  const first = pts[0].v;
  const shown = hover ?? pts[pts.length - 1];
  const diff = shown.v - first;
  const pct = first ? (diff / first) * 100 : 0;
  const up = pts[pts.length - 1].v - first >= 0;
  return (
    <section className="mk-hero" aria-label="Price">
      <Wash syms={comp ? [comp.symbol] : basket ? basket.components : []} />
      <SkipToTrade />
      {basket ? (
        <div className="mk-id asset-detail"><Badge sym={basket.key} size={44} /><span><h1 className="mk-asset-name" tabIndex={-1}>{basket.title} · {basket.symbol}</h1></span>{basket.demo && <i className="demo-tag">Demo · Binance price, unchecked</i>}{basket.components.length === 1 && <ToBasket sym={basket.key} me={me} setFocus={setFocus} />}</div>
      ) : comp ? (
        <div className="mk-id asset-detail">
          {back}
          <Badge sym={comp.symbol} size={44} />
          <span><h1 className="mk-asset-name" tabIndex={-1}>{NAMES[comp.symbol]} · {comp.symbol}</h1></span>
          <ToBasket sym={comp.symbol} me={me} setFocus={setFocus} />
        </div>
      ) : <IndexName />}
      <div className="market-readout">
        <div className="mk-price">{hover ? priceText(shown.v) : <Tick v={Math.round(shown.v * 10_000)} of={focus ?? "index"}>{priceText(shown.v)}</Tick>}</div>
        {pts.length > 1 && <div className={`mk-chg ${diff >= 0 ? "up" : "down"}`}>
          {diff >= 0 ? <ArrowUpRight size={16} /> : <ArrowDownRight size={16} />}
          {money(Math.abs(diff), live < 1 ? 4 : 2)} ({Math.abs(pct).toFixed(2)}%)
        </div>}
        {histWait && pts.length < 2 && <div className="mk-chg" aria-hidden="true" style={{ visibility: "hidden" }}>&nbsp;</div>}
      </div>
      {hist && pts.length > 1 ? (
        <Chart
          label={(comp?.symbol ?? basket?.symbol ?? "sMAG7") + " price history"}
          pts={pts}
          marks={marks}
          sessions={hist.sessions}
          view={range}
          height={chartHeight(narrow, shortScreen && !tablet, tablet)}
          priceAxis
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
      </div>
    </section>
  );
}

/* ---------- what the index holds ---------- */
export function Stocks(p: { m: Market; hist: History | null; range: Range; focus: string | null; setFocus: (s: string | null) => void; now: number;
  /** The baskets' vaults as last read, by page key: what a basket's page is inside of. */
  baskets?: Record<string, Market | undefined>;
  }) {
  const { m, hist, range, focus, setFocus, now, baskets = {} } = p;
  const open = basketFor(focus);
  // What the page's basket holds, and each stock's share of it as its vault reports it now: the
  // index's on its own page, a basket's on its page. A stock's page has no basket to be inside of.
  const held = open ? baskets[open.key]?.components : focus ? undefined : m.components;
  const share = new Map((held ?? []).map((c) => [c.symbol, c.weight_bps]));
  const inside = open ? open.symbol : "sMAG7";
  // A basket's page lists its own stocks; the index's and a stock's, all seven.
  const rows = m.components.filter((c) => !open || open.components.includes(c.symbol)).map((c) => {
    const live = Number(c.price) / 1e8;
    const pts = rangePoints(hist, hist?.prices[c.symbol], range, now - (now % 60), live);
    // No history, no change: "0.00%" would be a claim.
    const chg = pts.length > 1 ? ((live - pts[0].v) / pts[0].v) * 100 : null;
    return { c, pts, chg, hold: hist ? holdKind(pts, hist.sessions, hist.step) : null };
  });
  useStockRoute(focus, setFocus);
  const alone = !!focus && !open;
  const period = rangeLabel(hist, range, now - (now % 60));
  const pick = (s: string) => {
    openStock(focus === s ? null : s, setFocus);
    scrollTo({ top: 0, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  };
  if (alone) return <BasketsWith symbol={focus} title={NAMES[focus] ?? focus} go={(key) => { openStock(key, setFocus); scrollTo({ top: 0 }); }} />;
  return (
    <>
    <section className="mk-sec stocks-wrap" aria-label={`Inside ${open ? open.title : "Magnificent 7"}`}>
      <div className="mk-sec-head">
        <h2>Inside {open ? open.title : "Magnificent 7"}</h2>
        {held ? <button className="mk-tool" onClick={() => { draftFrom(held.map((c) => c.symbol)); pick(PICK); }}><SlidersHorizontal size={16} /> Customize</button>
          : open && <button className="mk-tool" disabled aria-hidden style={{ visibility: "hidden" }}><SlidersHorizontal size={16} /> Customize</button>}
      </div>
      {held ? <Mix parts={held} /> : open && <div className="mix mix-wait" aria-hidden><span className="sk" /></div>}
      <div className={"stocks" + (held || open ? " has-w" : "")}>
        {rows.map(({ c, pts, chg, hold }) => (
          <button key={c.symbol} data-sym={c.symbol} className={`stock ${focus === c.symbol ? "on" : ""}`} onClick={() => pick(c.symbol)} aria-pressed={focus === c.symbol}
            aria-label={`${NAMES[c.symbol]}, ${c.symbol}, $${fmt(c.price, 8)}${chg === null ? "" : `, ${pctText(chg)} ${period}`}${share.has(c.symbol) ? `, ${(share.get(c.symbol)! / 100).toFixed(2)}% of ${inside}` : ""}`}>
            <Badge sym={c.symbol} size={34} />
            <span className="stock-id">
              <b>{NAMES[c.symbol]}</b>
            </span>
            {(held || open) && <b className="stock-w">{share.has(c.symbol) ? `${(share.get(c.symbol)! / 100).toFixed(2)}%` : ""}</b>}
            <Spark pts={pts} sessions={hist?.sessions} hold={hold} up={(chg ?? 0) >= 0} h={28} />
            <span className="stock-px">
              <b><Tick v={Number(BigInt(c.price) / 1_000_000n)}>${fmt(c.price, 8)}</Tick></b>
              {chg !== null ? <small className={chg >= 0 ? "up" : "down"}>{pctText(chg)}</small> : <small aria-hidden>&nbsp;</small>}
            </span>
          </button>
        ))}
      </div>
    </section>
    </>
  );
}
