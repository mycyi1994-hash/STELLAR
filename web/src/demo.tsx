// The testnet demo's side of Trade: every token there is on one page (#market/ALL), and the page of a
// token whose price our key copies from Binance rather than the guard's. Such a page says so, once,
// above its chart. Its ticket is the one every token has (productTrade.tsx): it is the same vault.
import { useMemo, useState } from "react";
import { FlaskConical, Search } from "lucide-react";
import { type Market, NAMES, fmt } from "./chain";
import { basketSeries } from "./basket";
import { useDay, useDemoHistory, useDemoNavs, useDemoPrices } from "./demoReads";
import { Facts } from "./Facts";
import { type History, type Range, pctText, rangePoints } from "./lib";
import { ALL, PriceView, basketValues, openStock, useStockRoute } from "./market";
import { Tick } from "./motion";
import { MAIN_KEY } from "./pools";
import { BASKETS, DEMO, DEMO_ASSETS, type Product, demoFor } from "./products";
import { Badge, Mix, type Pt, Spark } from "./viz";

const change = (pts: Pt[]) => (pts.length > 1 && pts[0].v > 0 ? (pts[pts.length - 1].v / pts[0].v - 1) * 100 : null);
const top = () => scrollTo({ top: 0, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });

/** What a demo token is, where it is traded. */
function DemoNote() {
  return <p className="demo-note" role="note"><FlaskConical size={18} aria-hidden /><b>Stellar testnet demo</b> Our key copies this price from Binance. The guard does not check it.</p>;
}

export function DemoMain({ product, pm, m, range, setRange, setFocus, me, now }: {
  product: Product; pm: Market | null; m: Market; range: Range; setRange: (r: Range) => void; setFocus: (s: string | null) => void; me?: string; now: number;
}) {
  useStockRoute(product.key, setFocus);
  const { hist, failed } = useDemoHistory(product.components, range);
  const single = product.components.length === 1;
  const day = useDay(single ? product.key : null);
  const minute = now - (now % 60);
  const go = (key: string) => { openStock(key, setFocus); top(); };
  const within = single ? DEMO.filter((p) => p.components.length > 1 && p.components.includes(product.key)) : [];
  return (
    <>
      <DemoNote />
      <PriceView key={product.key} m={m} hist={hist} histFailed={failed} range={range} setRange={setRange} focus={product.key} setFocus={setFocus} me={me} now={now} basket={product} pm={pm} />
      {single ? <>
        <Facts label="The last day on Binance" of={[
          { k: "High, 24h", v: day && `$${day.high.toFixed(2)}` }, { k: "Low, 24h", v: day && `$${day.low.toFixed(2)}` },
          { k: "Volume, 24h", v: day && `$${Math.round(day.volume).toLocaleString("en-US")}` }, { k: "Trades, 24h", v: day && day.trades.toLocaleString("en-US") },
        ]} />
        {within.length > 0 && (
          <section className="mk-sec stocks-wrap" aria-label={`Baskets with ${product.title}`}>
            <div className="mk-sec-head"><h2>Baskets with {product.title}</h2></div>
            <div className="at-grid">{within.map((p) => <button key={p.key} className="at-card" onClick={() => go(p.key)}><Badge sym={p.key} size={34} /><b>{p.title}</b><Mix parts={p.components.map((c) => ({ symbol: c, weight_bps: 10_000 / p.components.length }))} /></button>)}</div>
          </section>
        )}
      </> : (
        <section className="mk-sec stocks-wrap" aria-label={`Inside ${product.title}`}>
          <div className="mk-sec-head"><h2>Inside {product.title}</h2></div>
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
                  <span className="stock-id"><b>{s}</b></span>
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

type Row = { key: string; symbol: string; title: string; demo: boolean; basket: boolean; price: number | null; pts: Pt[]; words: string };
/** Every token on one page, the guard's first: a card each, with its week. */
export function AllTokens({ m, baskets, hist, now, setFocus }: { m: Market | null; baskets: Record<string, Market | undefined>; hist: History | null; now: number; setFocus: (s: string | null) => void }) {
  useStockRoute(ALL, setFocus);
  const [kind, setKind] = useState<"all" | "baskets" | "stocks">("all");
  const [find, setFind] = useState("");
  const prices = useDemoPrices();
  const navs = useDemoNavs();
  const { hist: week } = useDemoHistory(DEMO_ASSETS, "1W");
  const minute = now - (now % 60);
  const rows = useMemo((): Row[] => {
    const line = (h: History | null, values: number[] | undefined, live: number | null) => (h && values && live ? rangePoints(h, values, "1W", minute, live).filter((q) => Number.isFinite(q.v)) : []);
    const nav = (x: Market | null | undefined) => (x ? Number(x.nav.nav) / 1e8 : null);
    const names = (syms: string[]) => syms.map((s) => `${s} ${demoFor(s)?.title ?? NAMES[s] ?? ""}`).join(" ");
    const of = (key: string | number) => (prices?.[key] ? Number(prices[key]) / 1e8 : null);
    const demo = DEMO.map((p): Row => {
      const basket = p.components.length > 1;
      // A basket's week is drawn from its parts; its price is its vault's.
      const parts = p.components.map(of);
      const equal = basket && week && parts.every((x): x is number => x !== null) ? basketSeries(week.prices, p.components, p.components.map(() => 1 / p.components.length), parts as number[], 100) : undefined;
      return { key: p.key, symbol: p.symbol, title: p.title, demo: true, basket, price: basket ? navs[p.key] ?? null : of(p.key), pts: basket ? line(week, equal, 100) : line(week, week?.prices[p.key], of(p.key)), words: names(p.components) };
    });
    return [
      { key: "", symbol: "sMAG7", title: "Magnificent 7", demo: false, basket: true, price: nav(m), pts: line(hist, hist?.nav, nav(m)), words: names(Object.keys(NAMES)) },
      ...BASKETS.map((b): Row => ({ key: b.key, symbol: b.symbol, title: b.title, demo: false, basket: true, price: nav(baskets[b.key]), pts: line(hist, basketValues(hist, baskets[b.key]), nav(baskets[b.key])), words: names(b.components) })),
      ...demo.filter((r) => r.basket),
      ...Object.keys(NAMES).map((s): Row => {
        const at = m?.components.find((c) => c.symbol === s);
        const px = at ? Number(at.price) / 1e8 : null;
        return { key: s, symbol: `s${s}`, title: NAMES[s], demo: false, basket: false, price: px, pts: line(hist, hist?.prices[s], px), words: s };
      }),
      ...demo.filter((r) => !r.basket),
    ];
  }, [m, baskets, hist, week, prices, navs, minute]);
  const q = find.trim().toLowerCase();
  const shown = rows.filter((r) => (kind === "all" || r.basket === (kind === "baskets")) && (!q || `${r.symbol} ${r.title} ${r.words}`.toLowerCase().includes(q)));
  return (
    <div className="at">
      <header className="at-head">
        <h1 className="mk-asset-name" tabIndex={-1}>All tokens</h1>
        <div className="seg" role="tablist" aria-label="Kind">
          {([["all", "All"], ["baskets", "Baskets"], ["stocks", "Stocks"]] as const).map(([k, label]) => <button key={k} role="tab" aria-selected={kind === k} className={kind === k ? "on" : ""} onClick={() => setKind(k)}>{label}</button>)}
        </div>
        <label className="at-find"><Search size={18} aria-hidden /><input type="search" placeholder="Search" value={find} maxLength={24} onChange={(e) => setFind(e.target.value)} aria-label="Search tokens" /></label>
      </header>
      <div className="at-grid">
        {shown.map((r, i) => {
          const chg = change(r.pts);
          return (
            <button key={r.symbol} data-sym={r.key || MAIN_KEY} className="at-card" style={{ ["--row" as string]: Math.min(i, 24) }} onClick={() => { openStock(r.key || null, setFocus); top(); }}
              aria-label={`${r.title}, ${r.symbol}${r.price ? `, $${r.price.toFixed(2)}` : ""}${r.demo ? ", demo" : ""}`}>
              <span className="at-top">{r.key ? <Badge sym={r.key} size={36} /> : <img alt="" width={36} height={36} src="./smag7.svg" />}{r.demo && <i className="demo-tag">Demo</i>}</span>
              <b>{r.title}</b>
              <Spark pts={r.pts} sessions={r.demo ? [] : hist?.sessions} hold={null} up={(chg ?? 0) >= 0} h={34} />
              <span className="bk-px"><span>{r.price !== null ? <Tick v={Math.round(r.price * 100)}>${r.price.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</Tick> : <span className="sk" />}</span>
                {chg === null ? <small aria-hidden>&nbsp;</small> : <small className={chg >= 0 ? "up" : "down"}>{pctText(chg)}</small>}</span>
            </button>
          );
        })}
      </div>
      {shown.length === 0 && <p className="at-none">No token by that name</p>}
    </div>
  );
}
