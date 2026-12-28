// The front page's picture: the glass, filled with one of the baskets, then with the next. What is in
// it, and by how much, is read from that basket's vault on testnet; how it went this week, from the
// app's own record or, for the coins, from Binance's candles. Nothing here is sample data: until a
// vault answers its parts stand in equal shares, which is what the baskets are made at.
import { useEffect, useMemo, useState } from "react";
import { basketSeries } from "./basket";
import { type Market, NAMES, readMarket } from "./chain";
import { Glass } from "./glass";
import { type History, loadHistory, pctText, rangePoints, useNarrow } from "./lib";
import { useInView } from "./homeArt";
import { moving } from "./motion";
import { useMixLine } from "./mixLine";
import { DEMO, anyBasket, demoFor, PRODUCTS } from "./products";
import { C } from "./units";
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

export default function HomeIndex() {
  const [all, setAll] = useState<Record<string, Market | undefined>>({});
  const [h, setH] = useState<History | null>(null);
  const [at, setAt] = useState(0);
  // It turns by itself while it is looked at; a pointer or the focus on it holds it, a pick ends it.
  const [auto, setAuto] = useState(true), [held, setHeld] = useState(false);
  const [box, seen] = useInView<HTMLElement>(0.3);
  const narrow = useNarrow("(max-width: 600px)");
  useEffect(() => {
    let on = true;
    const read = () => SETS.forEach((r) => readMarket(r.vault).then((m) => { if (on) setAll((was) => ({ ...was, [r.key]: m })); }, () => {}));
    read();
    void loadHistory().then((x) => { if (on) setH(x); }, () => {});
    const t = setInterval(read, 30_000);
    return () => { on = false; clearInterval(t); };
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
