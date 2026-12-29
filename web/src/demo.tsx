// The other shelves' side of Trade: every token there is on one page (#market/ALL), and the page of a
// demo stock, a coin, or a basket of them. One whose price our key copies from Binance says so beside
// its name. Its ticket is the one every token has (productTrade.tsx): it is the same vault.
import { useEffect, useMemo, useRef, useState } from "react";
import { LayoutDashboard, LayoutGrid, Pencil, Plus, Search, SlidersHorizontal } from "lucide-react";
import { Drawing } from "./drawings";
import { type Market, NAMES, fmt } from "./chain";
import { basketSeries } from "./basket";
import { useDay, useDemoHistory, useDemoPrices, useNav } from "./demoReads";
import { Facts } from "./Facts";
import { type History, type Range, priceText, pctText, rangePoints, useNarrow } from "./lib";
import { draftFrom, useDraft } from "./draft";
import { ALL, PICK, PriceView, basketValues, openStock, useStockRoute } from "./market";
import { Tick } from "./motion";
import type { MyMix } from "./mine";
import { BasketCard } from "./basketCard";
import { Heat } from "./heat";
import { MAIN_KEY } from "./pools";
import { BASKETS, DEMO, OFFERED, type Product, demoFor, isCoin, kindOf } from "./products";
import { Badge, Four, Logo, Mix, type Pt, Spark, tint } from "./viz";
import "./shelf.css";

const change = (pts: Pt[]) => (pts.length > 1 && pts[0].v > 0 ? (pts[pts.length - 1].v / pts[0].v - 1) * 100 : null);
/** A large figure in three or four digits: 1.0B, 58.3K. */
const brief = (v: number) => (v >= 1e4 ? new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(v) : Math.round(v).toLocaleString("en-US"));
const top = () => scrollTo({ top: 0, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });

export function DemoMain({ product, pm, m, range, setRange, setFocus, me, now }: {
  product: Product; pm: Market | null; m: Market; range: Range; setRange: (r: Range) => void; setFocus: (s: string | null) => void; me?: string; now: number;
}) {
  useStockRoute(product.key, setFocus);
  const { hist, failed } = useDemoHistory(product.components, range);
  const single = product.components.length === 1;
  const day = useDay(single ? product.key : null);
  const minute = now - (now % 60);
  const go = (key: string | null) => { openStock(key, setFocus); top(); };
  return (
    <>
      <PriceView key={product.key} m={m} hist={hist} histFailed={failed} range={range} setRange={setRange} focus={product.key} setFocus={setFocus} me={me} now={now} basket={product} pm={pm} />
      {single ? <>
        <Facts label="The last day on Binance" of={[
          { k: "High, 24h", v: day && priceText(day.high) }, { k: "Low, 24h", v: day && priceText(day.low) },
          { k: "Volume, 24h", v: day && `$${brief(day.volume)}` }, { k: "Trades, 24h", v: day && brief(day.trades) },
        ]} />
        <BasketsWith symbol={product.key} title={product.title} go={go} />
      </> : (
        <section className="mk-sec stocks-wrap" aria-label={`Inside ${product.title}`}>
          <div className="mk-sec-head"><h2>Inside {product.title}</h2><button className="mk-tool" onClick={() => { draftFrom(product.components); go(PICK); }}><SlidersHorizontal size={16} /> Customize</button></div>
          {pm ? <Mix parts={pm.components} /> : <div className="mix mix-wait" aria-hidden><span className="sk" /></div>}
          <div className="stocks has-w">
            {product.components.map((s) => {
              const c = pm?.components.find((x) => x.symbol === s);
              const live = c ? Number(c.price) / 1e8 : undefined;
              const pts = live ? rangePoints(hist, hist?.prices[s], range, minute, live) : [];
              const chg = change(pts);
              const name = demoFor(s)?.title ?? NAMES[s] ?? s;
              return (
                <button key={s} data-sym={s} className="stock" onClick={() => go(s)} aria-label={`${name}, ${s}${c ? `, $${fmt(c.price, 8)}, ${(c.weight_bps / 100).toFixed(2)}% of ${product.symbol}` : ""}`}>
                  <Badge sym={s} size={40} />
                  <span className="stock-id"><b>{name}</b></span>
                  <b className="stock-w">{c ? `${(c.weight_bps / 100).toFixed(2)}%` : ""}</b>
                  <Spark pts={pts} sessions={[]} hold={null} up={(chg ?? 0) >= 0} h={28} />
                  <span className="stock-px"><b>{c ? <Tick v={Number(BigInt(c.price) / 1_000_000n)}>${fmt(c.price, 8)}</Tick> : <span className="sk" />}</b>
                    {chg !== null ? <small className={chg >= 0 ? "up" : "down"}>{pctText(chg)}</small> : <small aria-hidden>&nbsp;</small>}</span>
                </button>
              );
            })}
          </div>
        </section>
      )}
    </>
  );
}

/** The ready-made baskets a stock or a coin is in, on its own page. */
export function BasketsWith({ symbol, title, go }: { symbol: string; title: string; go: (key: string | null) => void }) {
  const within = TOKENS.baskets.filter((b) => b.components.includes(symbol));
  if (!within.length) return null;
  return (
    <section className="mk-sec stocks-wrap" aria-label={`Baskets with ${title}`}>
      <div className="mk-sec-head"><h2>Baskets with {title}</h2></div>
      <div className="bw-in">{within.map((p) => <button key={p.key || MAIN_KEY} className="at-card" onClick={() => go(p.key || null)}>{p.key ? <Badge sym={p.key} size={34} /> : <img alt="" width={34} height={34} src="./smag7.svg" />}<b>{p.title}</b><Mix parts={p.components.map((c) => ({ symbol: c, weight_bps: 10_000 / p.components.length }))} /></button>)}</div>
    </section>
  );
}

type Kind = "all" | "baskets" | "stocks" | "coins";
type Token = { key: string; title: string; components: string[]; demo?: boolean };
const KINDS: [Kind, string][] = [["all", "All"], ["baskets", "Baskets"], ["stocks", "Stocks"], ["coins", "Coins"]];
/** Every token, by kind, in the order it is offered: the index, then what a guard prices, then the demo's. */
const TOKENS: Record<Exclude<Kind, "all">, Token[]> = {
  baskets: [{ key: "", title: "Magnificent 7", components: Object.keys(NAMES) },
    ...[...BASKETS, ...DEMO.filter((p) => p.components.length > 1)].sort((a, b) => Number(!!a.demo) - Number(!!b.demo))],
  stocks: OFFERED.filter((p) => !isCoin(p.key)),
  coins: OFFERED.filter((p) => isCoin(p.key)),
};
const COUNT = TOKENS.baskets.length + TOKENS.stocks.length + TOKENS.coins.length;
const nameOf = (t: Token) => NAMES[t.key] ?? t.title;
const kindInHash = (): Kind => { const k = /^#market\/ALL\/(\w+)$/i.exec(location.hash)?.[1].toLowerCase(); return KINDS.some(([x]) => x === k) ? (k as Kind) : "all"; };

/** Every token there is (#market/ALL): the first of each kind, or all of one. */
export function AllTokens({ mix, m, baskets, hist, now, setFocus }: {
  /** The account's saved basket: null when it has none, or nobody is signed in; undefined until read. */
  mix: MyMix | null | undefined;
  m: Market | null; baskets: Record<string, Market | undefined>; hist: History | null; now: number; setFocus: (s: string | null) => void }) {
  useStockRoute(ALL, setFocus);
  const draft = useDraft();
  const [kind, setKindState] = useState<Kind>(kindInHash);
  // The filter is in the address, so Back from a token returns to it.
  const setKind = (k: Kind) => { setKindState(k); history.replaceState(history.state, "", `#market/ALL${k === "all" ? "" : `/${k}`}`); };
  const [find, setFind] = useState("");
  const [map, setMap] = useState(false);
  const narrow = useNarrow("(max-width: 720px)");
  const q = find.trim().toLowerCase();
  const fits = (t: Token) => `${t.key} ${nameOf(t)} ${t.components.map((s) => `${s} ${NAMES[s] ?? demoFor(s)?.title ?? ""}`).join(" ")}`.toLowerCase().includes(q);
  const go = (key: string | null) => { openStock(key, setFocus); top(); };
  const few = narrow ? 6 : 12;
  // A search goes over everything, whatever the filter.
  const groups = (["baskets", "stocks", "coins"] as const).filter((k) => q || kind === "all" || kind === k).map((k) => {
    const all = TOKENS[k].filter((t) => !q || fits(t));
    return { k, all, shown: q || kind === k ? all : all.slice(0, few) };
  }).filter((g) => g.all.length);
  return (
    <div className="at">
      <header className="at-head">
        <h1 className="mk-asset-name" tabIndex={-1}>All tokens</h1>
        <div className="seg" role="tablist" aria-label="Kind">
          {KINDS.map(([k, label]) => <button key={k} role="tab" aria-selected={kind === k} className={kind === k ? "on" : ""} onClick={() => setKind(k)}>{label}</button>)}
        </div>
        <div className="at-view" role="group" aria-label="View">
          <button aria-pressed={!map} className={map ? "" : "on"} onClick={() => setMap(false)} aria-label="Cards" title="Cards"><LayoutGrid size={18} /></button>
          <button aria-pressed={map} className={map ? "on" : ""} onClick={() => { setMap(true); if (kind === "baskets") setKind("all"); }} aria-label="Map of the week" title="Map of the week"><LayoutDashboard size={18} /></button>
        </div>
        <label className="at-find"><Search size={18} aria-hidden /><input type="search" placeholder="Search" value={find} maxLength={24} onChange={(e) => setFind(e.target.value)} aria-label="Search tokens" /></label>
        <button className="at-make" onClick={() => go(PICK)}>{!draft && mix ? <Pencil size={17} /> : <Plus size={18} />} {draft?.syms.length ? "Finish my basket" : mix ? "Edit my basket" : "Make a basket"}</button>
      </header>
      {map && groups.length > 0 ? <Heat keys={groups.filter((g) => g.k !== "baskets").flatMap((g) => g.all.map((t) => t.key))} nameOf={(s) => NAMES[s] ?? demoFor(s)?.title ?? s} hist={hist} now={now} go={go} /> : <>
      {!q && kind === "all" && <div className="at-three">{TOPS.map((k) => <Big key={k} k={k} m={m} own={k ? baskets[k] : m ?? undefined} hist={hist} now={now} go={() => go(k || null)} />)}</div>}
      {groups.map(({ k, all, shown }) => (
        <section key={k} className="at-group" aria-label={KINDS.find(([x]) => x === k)![1]}>
          <div className="mk-sec-head"><h2>{KINDS.find(([x]) => x === k)![1]}</h2>{shown.length < all.length && <button className="mk-tool" onClick={() => { setKind(k); top(); }}>All {all.length}</button>}</div>
          <div className="at-grid">
            {shown.map((t) => <Tile key={t.key || MAIN_KEY} t={t} m={m} own={t.key ? baskets[t.key] : m ?? undefined} hist={hist} now={now} go={() => go(t.key || null)} />)}
          </div>
        </section>
      ))}</>}
      {!groups.length && <div className="at-none" role="status"><Drawing kind="none" /><p>No match</p></div>}
    </div>
  );
}
/** How many tokens there are, for the ways to that page. */
export const TOKEN_COUNT = COUNT;

/** A token's price now and its week: from the guard's market where it has one, else from the demo's
 *  prices and candles, which are asked for once the token is `seen`. */
function useWeek(t: Token, { seen, m, own, hist, now }: { seen: boolean; m: Market | null; /** The vault's reading, for the guard's baskets. */ own?: Market; hist: History | null; now: number }): { price: number | null; pts: Pt[] } {
  const basket = t.components.length > 1;
  const more = demoFor(t.key);
  const comp = !basket && !more ? m?.components.find((c) => c.symbol === t.key) : undefined;
  const prices = useDemoPrices(seen && !!more);
  const nav = useNav(more?.vault ?? "", seen && !!more && basket);
  const { hist: week } = useDemoHistory(seen && more ? t.components : [], "1W");
  const price = comp ? Number(comp.price) / 1e8 : more ? (basket ? nav : prices?.[t.key] ? Number(prices[t.key]) / 1e8 : null) : own ? Number(own.nav.nav) / 1e8 : null;
  const minute = now - (now % 60);
  const pts = useMemo((): Pt[] => {
    const line = (h: History | null, values: number[] | undefined, live: number | null) => (h && values?.length && live ? rangePoints(h, values, "1W", minute, live).filter((x) => Number.isFinite(x.v)) : []);
    if (!more) return comp ? line(hist, hist?.prices[t.key], price) : line(hist, t.key ? basketValues(hist, own) : hist?.nav, price);
    if (!basket) return line(week, week?.prices[t.key], price);
    const parts = t.components.map((s) => (prices?.[s] ? Number(prices[s]) / 1e8 : 0));
    return line(week, week && parts.every((x) => x > 0) ? basketSeries(week.prices, t.components, t.components.map(() => 1 / t.components.length), parts, 100) : undefined, 100);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hist, week, own, price, prices, minute]);
  return { price, pts };
}

/** The three on top of the page, as cards: the index, a basket of stocks and one of coins. */
const TOPS = ["", "AI4", "COIN3"];
function Big({ k, m, own, hist, now, go }: { k: string; m: Market | null; own?: Market; hist: History | null; now: number; go: () => void }) {
  const t = TOKENS.baskets.find((x) => x.key === k)!;
  const { price, pts } = useWeek(t, { seen: true, m, own, hist, now });
  const chg = change(pts);
  return (
    <button className="at-big" data-sym={k || MAIN_KEY} onClick={go} style={{ ["--c" as string]: tint(t.components[k ? 0 : 2]) }}>
      <b>{nameOf(t)}</b>
      <strong>{price !== null ? priceText(price) : <span className="sk" />}</strong>
      {chg === null ? <small aria-hidden>&nbsp;</small> : <small className={chg >= 0 ? "up" : "down"}>{pctText(chg)}</small>}
      <BasketCard lean={false} title={nameOf(t)} parts={own?.components ?? t.components.map((symbol) => ({ symbol, weight_bps: 1000 }))} />
    </button>
  );
}

/** One token: its marks, its name and its price, over its week. What it draws is asked for once it is in sight. */
function Tile({ t, m, own, hist, now, go }: { t: Token; m: Market | null; /** The vault's reading, for the guard's baskets. */ own?: Market; hist: History | null; now: number; go: () => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (!ref.current || seen) return;
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) setSeen(true); }, { rootMargin: "200px" });
    io.observe(ref.current);
    return () => io.disconnect();
  }, [seen]);
  const { price, pts } = useWeek(t, { seen, m, own, hist, now });
  const basket = t.components.length > 1;
  const more = demoFor(t.key);
  const chg = change(pts);
  return (
    <button ref={ref} data-sym={t.key || MAIN_KEY} className="at-tile" onClick={go} aria-label={`${nameOf(t)}${price ? `, ${priceText(price)}` : ""}${t.demo ? ", demo" : ""}`}>
      <span className="at-ico">{!t.key ? <img alt="" width={36} height={36} src="./smag7.svg" /> : basket ? <Four syms={t.components} size={36} /> : <Logo sym={t.key} size={36} />}</span>
      {t.demo && <i className="demo-tag">Demo</i>}
      <span className="at-who"><b>{nameOf(t)}</b></span>
      <Spark pts={pts} sessions={more ? [] : hist?.sessions} hold={null} up={(chg ?? 0) >= 0} w={240} h={88} area />
      <span className="at-px"><b>{price !== null ? <Tick v={Math.round(price * 10_000)}>{priceText(price)}</Tick> : <span className="sk" />}</b>{chg === null ? <small aria-hidden>&nbsp;</small> : <small className={chg >= 0 ? "up" : "down"}>{pctText(chg)}</small>}</span>
    </button>
  );
}
