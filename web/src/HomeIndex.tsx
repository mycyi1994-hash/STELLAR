// The front page's card: the baskets as they stand now, all of one size, and the way to make one's
// own. Each price is read from that basket's vault on testnet and read again every half minute; the
// line is the last week of the stored history the app's own chart uses. Nothing here is sample data:
// until a vault answers, its price is a placeholder bar.
import { useEffect, useMemo, useState } from "react";
import { ChevronRight, Plus } from "lucide-react";
import { basketSeries } from "./basket";
import { type Market, fmt, readMarket } from "./chain";
import { type History, loadHistory, rangePoints } from "./lib";
import { Tick } from "./motion";
import { useMixLine } from "./mixLine";
import { anyBasket, demoFor } from "./products";
import { C } from "./units";
import { Few } from "./viz";

const W = 96, H = 34;
const ROWS = [{ key: "MAG7", title: "Magnificent 7", vault: C.vault as string, href: "#market", parts: [] as string[] },
  ...["COIN3", "MAG7BTC", "AI4", "CLOUD3", "BIG4"].flatMap((k) => anyBasket(k) ?? []).map((b) => ({ key: b.key, title: b.title, vault: b.vault, href: `#market/${b.key}`, parts: demoFor(b.key) ? b.components : [] }))];
const path = (vals: number[]) => {
  const lo = Math.min(...vals), span = Math.max(...vals) - lo || 1;
  return vals.map((v, i) => `${i ? "L" : "M"}${((i / (vals.length - 1)) * W).toFixed(1)},${(H - 3 - ((v - lo) / span) * (H - 6)).toFixed(1)}`).join("");
};

/** The last week of a basket's recorded value, ending at its price now. */
function week(h: History | null, m: Market | undefined, main: boolean) {
  if (!h || !m) return null;
  const now = Number(m.nav.nav) / 1e8;
  const all = main ? h.nav : basketSeries(h.prices, m.components.map((c) => c.symbol), m.components.map((c) => c.weight_bps / 1e4), m.components.map((c) => Number(c.price) / 1e8), now);
  const vals = rangePoints(h, all, "1W", Math.floor(Date.now() / 1000), now).map((q) => q.v).filter((v) => Number.isFinite(v));
  if (vals.length < 3) return null;
  return {
    d: path(vals),
    chg: (now / vals[0] - 1) * 100,
  };
}

export default function HomeIndex() {
  const [all, setAll] = useState<Record<string, Market | undefined>>({});
  const [h, setH] = useState<History | null>(null);
  useEffect(() => {
    let on = true;
    const read = () => ROWS.forEach((r) => readMarket(r.vault).then((m) => { if (on) setAll((was) => ({ ...was, [r.key]: m })); }, () => {}));
    read();
    void loadHistory().then((x) => { if (on) setH(x); }, () => {});
    const t = setInterval(read, 30_000);
    return () => { on = false; clearInterval(t); };
  }, []);
  const lines = useMemo(() => Object.fromEntries(ROWS.map((r) => [r.key, week(h, all[r.key], r.key === "MAG7")])), [h, all]);
  return (
    <section className="hi" aria-label="Baskets">
      {ROWS.map((r) => <Row key={r.key} r={r} m={all[r.key]} own={lines[r.key]} />)}
      <a className="hi-row own" href="#market/PICK">
        <span className="hi-ico"><span className="hi-plus" aria-hidden><Plus size={20} /></span></span>
        <b>Make a basket</b>
        <ChevronRight size={20} aria-hidden />
      </a>
    </section>
  );
}

/** A basket with a coin in it has its week from Binance's candles; the others from the app's own record. */
function Row({ r, m, own }: { r: (typeof ROWS)[number]; m?: Market; own: { d: string; chg: number } | null }) {
  const [now] = useState(() => Math.floor(Date.now() / 1000));
  const pts = useMixLine(r.parts.map((c) => ({ symbol: c, weight_bps: 10_000 / r.parts.length })), null, null, "1W", now).pts;
  const line = r.parts.length ? (pts.length > 2 ? { d: path(pts.map((p) => p.v)), chg: pts[pts.length - 1].v } : null) : own;
  return (
    <a className="hi-row" href={r.href} aria-label={r.title}>
      <span className="hi-ico">{r.key === "MAG7" ? <img src="./smag7.svg" width={40} height={40} alt="" /> : <Few syms={anyBasket(r.key)!.components} size={26} />}</span>
      <b>{r.title}</b>
      <svg className={line && line.chg < 0 ? "down" : "up"} viewBox={`0 0 ${W} ${H}`} aria-hidden>{line && <path d={line.d} pathLength={1} className="hi-line" />}</svg>
      <span className="hi-px"><strong>{m ? <Tick v={Number(m.nav.nav / 1_000_000n)}>${fmt(m.nav.nav, 8)}</Tick> : <span className="hi-wait" />}</strong>
        <span className={`hi-chg ${line && line.chg < 0 ? "down" : "up"}`}>{line ? `${line.chg >= 0 ? "+" : "−"}${Math.abs(line.chg).toFixed(2)}%` : "\u00a0"}</span></span>
    </a>
  );
}
