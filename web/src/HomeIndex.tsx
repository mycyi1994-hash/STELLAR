// The front page's picture: the glass, filled with one of the baskets, then with the next. What is in
// it, and by how much, is read from that basket's vault on testnet; how it went this week, from the
// app's own record or, for the coins, from Binance's candles. Nothing here is sample data: until a
// vault answers its parts stand in equal shares, which is what the baskets are made at.
import { useEffect, useMemo, useRef, useState } from "react";
import { BasketCard } from "./basketCard";
import { basketSeries } from "./basket";
import { type Market, NAMES, readMarket } from "./chain";
import { Glass } from "./glass";
import { type History, loadHistory, pctText, priceText, rangePoints, useNarrow } from "./lib";
import { useInView } from "./homeArt";
import { moving } from "./motion";
import { useMixLine } from "./mixLine";
import { Good } from "./homeScenes";
import { shortStocks } from "./marketStatus";
import { BASKETS, DEMO, anyBasket, demoFor, PRODUCTS } from "./products";
import { C } from "./units";
import { X } from "lucide-react";
import { Logo, centsBy, fluid } from "./viz";

type Set = { key: string; title: string; vault: string; href: string; syms: string[]; demo: boolean };
const SETS: Set[] = [
  { key: "MAG7", title: "Magnificent 7", vault: C.vault as string, href: "#market", syms: PRODUCTS.filter((p) => p.components.length === 1).map((p) => p.key), demo: false },
  ...["AI4", "COIN3"].flatMap((k) => anyBasket(k) ?? []).map((b) => ({ key: b.key, title: b.title, vault: b.vault, href: `#market/${b.key}`, syms: b.components, demo: !!demoFor(b.key)?.demo })),
];
const nameOf = (s: string) => NAMES[s] ?? DEMO.find((p) => p.key === s)?.title ?? s;
/** How long a basket stands before the next is poured, and how much the glass moves meanwhile. */
const STAY = 5600, ALIVE = 0.65;

/** How a basket of the guard's stocks went over the last week, in percent, ending at its price now. */
function week(h: History | null, m: Market | undefined, main: boolean): number | null {
  if (!h || !m) return null;
  const now = Number(m.nav.nav) / 1e8;
  const all = main ? h.nav : basketSeries(h.prices, m.components.map((c) => c.symbol), m.components.map((c) => c.weight_bps / 1e4), m.components.map((c) => Number(c.price) / 1e8), now);
  const vals = rangePoints(h, all, "1W", Math.floor(Date.now() / 1000), now).map((q) => q.v).filter((v) => Number.isFinite(v));
  return vals.length < 3 ? null : (now / vals[0] - 1) * 100;
}

/* What the vaults say, read once for the whole page: the glass, the strip under it and the code ask the same. */
let markets: Record<string, Market | undefined> = {};
const asking = new globalThis.Set<() => void>();
let timer = 0;
const readAll = () => SETS.forEach((r) => readMarket(r.vault).then((m) => { markets = { ...markets, [r.key]: m }; asking.forEach((f) => f()); }, () => {}));
function useMarkets() {
  const [all, setAll] = useState(markets);
  useEffect(() => {
    const f = () => setAll(markets);
    asking.add(f);
    if (!timer) { readAll(); timer = window.setInterval(readAll, 30_000); } else f();
    return () => { asking.delete(f); if (!asking.size) { clearInterval(timer); timer = 0; } };
  }, []);
  return all;
}

export default function HomeIndex() {
  const all = useMarkets();
  const [h, setH] = useState<History | null>(null);
  const [at, setAt] = useState(0);
  // It turns by itself while it is looked at; a pointer or the focus on it holds it, a pick ends it.
  const [auto, setAuto] = useState(true), [held, setHeld] = useState(false);
  const [box, seen] = useInView<HTMLElement>(0.3);
  const narrow = useNarrow("(max-width: 600px)");
  useEffect(() => {
    let on = true;
    void loadHistory().then((x) => { if (on) setH(x); }, () => {});
    return () => { on = false; };
  }, []);
  useEffect(() => {
    if (!auto || held || !seen) return;
    const t = setInterval(() => { if (moving()) setAt((i) => (i + 1) % SETS.length); }, STAY);
    return () => clearInterval(t);
  }, [auto, held, seen]);
  const weeks = useMemo(() => Object.fromEntries(SETS.map((r) => [r.key, week(h, all[r.key], r.key === "MAG7")])), [h, all]);
  const s = SETS[at];
  const parts = all[s.key]?.components ?? s.syms.map((symbol) => ({ symbol, weight_bps: 1000 }));
  // Whole percents that add up to a hundred.
  const whole = centsBy(100n, parts.map((c) => c.weight_bps));
  const dark = document.documentElement.dataset.theme !== "light";
  return (
    <section className="hi" aria-label="Baskets" ref={box} onPointerEnter={() => setHeld(true)} onPointerLeave={() => setHeld(false)} onFocus={() => setHeld(true)} onBlur={() => setHeld(false)}>
      <div className="hi-glass">
        <Glass alive={ALIVE} demo={s.demo} label={`In ${s.title}`}
          fit={narrow ? { x: 88, mark: 46, floor: 30, f: 22, air: 24 } : { x: 170, mark: 58, floor: 34, f: 32, air: 30 }}
          layers={parts.map((c, i) => { const pct = `${whole[i]}%`; return { id: c.symbol, share: c.weight_bps, color: fluid(c.symbol, dark), mark: <Logo sym={c.symbol} size={58} />, name: <b>{nameOf(c.symbol)}</b>, end: <span className="gl-end">{pct}</span>, label: `${nameOf(c.symbol)} ${pct}` }; })} />
        <a className="hi-go" href={s.href} aria-label={`Open ${s.title}`} />
      </div>
      <div className="hi-pick" role="group" aria-label="Which basket">
        {SETS.map((r, i) => <Chip key={r.key} r={r} on={i === at} own={weeks[r.key]} pick={() => { setAuto(false); setAt(i); }} />)}
      </div>
    </section>
  );
}

/** A basket with a coin in it has its week from Binance's candles; the others from the app's own record. */
function Chip({ r, on, own, pick }: { r: Set; on: boolean; own: number | null; pick: () => void }) {
  const [now] = useState(() => Math.floor(Date.now() / 1000));
  const coins = !!demoFor(r.key);
  const pts = useMixLine(coins ? r.syms.map((symbol) => ({ symbol, weight_bps: 10_000 / r.syms.length })) : [], null, null, "1W", now).pts;
  const chg = coins ? (pts.length > 2 ? pts[pts.length - 1].v : null) : own;
  return <button type="button" aria-pressed={on} className={on ? "on" : ""} onClick={pick}>{r.title}<span className={chg !== null && chg < 0 ? "down" : "up"}>{chg === null ? "" : pctText(chg)}</span></button>;
}

/** What the guard says of one stock or coin now: its price, or that there is none. */
function useOne(sym: string) {
  const all = useMarkets();
  const m = ["MAG7", "COIN3"].map((k) => all[k]).find((x) => x?.components.some((c) => c.symbol === sym));
  if (!m) return null;
  const reason = m.nav.blocked_by, price = Number(m.components.find((c) => c.symbol === sym)!.price) / 1e8;
  // One quiet stock leaves the index without a price, and the other six with theirs.
  const none = reason === 5 ? shortStocks(m.sources).includes(sym) || !shortStocks(m.sources).length : reason !== 0;
  return { price, none };
}

const PRICED = [...SETS[0].syms, ...SETS.find((r) => r.key === "COIN3")!.syms];
/** Everything the guard prices, passing by with its price or without one. */
export function HomeStrip() {
  return <div className="hs-strip"><div>{[0, 1].map((k) => PRICED.map((s) => <Passing key={s + k} sym={s} copy={k > 0} />))}</div></div>;
}
function Passing({ sym, copy }: { sym: string; copy: boolean }) {
  const one = useOne(sym);
  return (
    <a href={`#market/${sym}`} {...(copy ? { tabIndex: -1, "aria-hidden": true } : {})}>
      <Logo sym={sym} size={46} /><span>{nameOf(sym)}</span>
      {one && <><span>{one.none ? "No price" : priceText(one.price)}</span>{one.none ? <i className="rc-ok no" aria-hidden><X size={14} strokeWidth={3.4} /></i> : <Good />}</>}
    </a>
  );
}

/** What the code beside it gives now. */
export function CodeResult() {
  const one = useOne("NVDA");
  if (!one) return null;
  return <><Logo sym="NVDA" size={46} /><b>{one.none ? "No price, no loan" : priceText(one.price)}</b>{one.none ? <i className="rc-ok no" aria-hidden><X size={14} strokeWidth={3.4} /></i> : <Good />}</>;
}

const RING = [{ key: "", title: "Magnificent 7", syms: SETS[0].syms }, ...BASKETS.map((b) => ({ key: b.key, title: b.title, syms: b.components })), ...["COIN3"].flatMap((k) => anyBasket(k) ?? []).map((b) => ({ key: b.key, title: b.title, syms: b.components }))];
/** The ready-made baskets as cards in a ring: it turns by itself, and by hand. */
export function HomeRing() {
  const spin = useRef<HTMLDivElement>(null);
  const [box, seen] = useInView<HTMLDivElement>(0.15);
  const at = useRef({ a: 0, v: -9, hold: false, x: 0, moved: 0 });
  // Twice round, so that a wide screen sees seven of them at once.
  const n = RING.length * 2, step = 360 / n, far = Math.round(132 / Math.tan(Math.PI / n)) + 10;
  useEffect(() => {
    if (!seen) return;
    let frame = 0, last = performance.now();
    const tick = (t: number) => {
      const s = at.current, dt = Math.min(t - last, 50) / 1000;
      last = t;
      if (!s.hold && moving()) { s.a += s.v * dt; s.v += (-9 - s.v) * Math.min(1, dt * 1.6); }
      if (spin.current) spin.current.style.transform = `translateZ(${-far}px) rotateX(-5deg) rotateY(${s.a.toFixed(2)}deg)`;
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [seen, far]);
  const down = (e: React.PointerEvent) => { Object.assign(at.current, { hold: true, x: e.clientX, moved: 0, v: 0 }); };
  const move = (e: React.PointerEvent) => {
    const s = at.current;
    if (!s.hold) return;
    const d = e.clientX - s.x;
    s.x = e.clientX; s.moved += Math.abs(d); s.a += d * 0.22; s.v = Math.max(-240, Math.min(240, d * 13));
    if (s.moved > 8) (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const up = () => { at.current.hold = false; };
  return (
    <div className="hs-ring" ref={box} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onPointerLeave={up}
      onClickCapture={(e) => { if (at.current.moved > 8) { e.preventDefault(); e.stopPropagation(); } }}>
      <div ref={spin}>
        {[...RING, ...RING].map((r, i) => (
          <a key={i} href={r.key ? `#market/${r.key}` : "#market"} draggable={false} aria-label={r.title} {...(i < RING.length ? {} : { tabIndex: -1, "aria-hidden": true })} style={{ transform: `rotateY(${i * step}deg) translateZ(${far}px)` }} onFocus={() => { at.current.a = -i * step; at.current.v = 0; }}>
            <BasketCard title={r.title} lean={false} parts={r.syms.map((symbol) => ({ symbol, weight_bps: 1000 }))} />
          </a>
        ))}
      </div>
    </div>
  );
}
