// The baskets, side by side at the top of Trade: the Magnificent 7, ours beside it, and one's own, all
// of one size. The one whose page is open is outlined. Each says its stocks, its price and its move
// over the chart's range; one's own has no token, so it has a move and no price.
import { ArrowRight, Plus } from "lucide-react";
import { type Market, fmt } from "./chain";
import { type History, type Range, pctText, rangePoints } from "./lib";
import { ALL, PICK, basketValues, openStock } from "./market";
import { useDraft } from "./draft";
import { useMixLine } from "./mixLine";
import { MY, type MyMix } from "./mine";
import { MAIN_KEY } from "./pools";
import { BASKETS, DEMO, PRODUCTS } from "./products";
import { Tick } from "./motion";
import { Badge, Logos } from "./viz";

const move = (pts: { v: number }[]) => (pts.length > 1 && pts[0].v > 0 ? (pts[pts.length - 1].v / pts[0].v - 1) * 100 : null);

export function BasketStrip({ m, baskets, mine, hist, range, now, focus, setFocus, offline = false }: {
  /** The index's vault, and the other baskets' by page key, as last read. */
  m: Market | null; baskets: Record<string, Market | undefined>;
  /** The account's own basket: undefined until read, null when it has none (or nobody is signed in). */
  mine?: MyMix | null;
  hist: History | null; range: Range; now: number;
  focus: string | null; setFocus: (s: string | null) => void;
  /** Nothing can be read: a dash in place of a figure that will not come. */
  offline?: boolean;
}) {
  const minute = now - (now % 60);
  const wait = offline ? "–" : <span className="sk" />;
  const over = (values: number[] | undefined, live: number) => move(rangePoints(hist, values, range, minute, live).filter((q) => Number.isFinite(q.v)));
  const ours = [{ key: null as string | null, id: MAIN_KEY, title: "Magnificent 7", icon: <img alt="" width={34} height={34} src="./smag7.svg" />, at: m, main: true },
    ...BASKETS.map((b) => ({ key: b.key as string | null, id: b.key, title: b.title, icon: <Badge sym={b.key} size={34} />, at: baskets[b.key] ?? null, main: false }))];
  // One's own: what its shares would have done, from its stocks' prices now.
  const line = useMixLine(mine?.parts.map((x) => ({ symbol: x.p.key, weight_bps: x.bps })) ?? [], m, hist, range, now).pts;
  const own = line.length > 1 ? line[line.length - 1].v : null;
  const draft = useDraft();
  const pick = (key: string | null) => { if (key !== focus) openStock(key, setFocus); };
  const chg = (v: number | null) => (v === null ? <small aria-hidden>&nbsp;</small> : <small className={v >= 0 ? "up" : "down"}>{pctText(v)}</small>);
  return (
    <>
    <div className="bks-head">
      <h2>Baskets</h2>
      <button className="mk-tool" onClick={() => pick(ALL)}>All {1 + PRODUCTS.length + DEMO.length} tokens <ArrowRight size={16} /></button>
    </div>
    <nav className="bks" aria-label="Baskets">
      {ours.map((b) => (
        <button key={b.id} data-sym={b.id} className={"bk-card" + (focus === b.key ? " on" : "")} aria-current={focus === b.key ? "page" : undefined} onClick={() => pick(b.key)}
          aria-label={`${b.title}${b.at ? `, $${fmt(b.at.nav.nav, 8)}` : ""}`}>
          <span className="bk-ico">{b.icon}</span>
          <b>{b.title}</b>
          <span className="bk-px"><span>{b.at ? <Tick v={Number(b.at.nav.nav / 1_000_000n)}>${fmt(b.at.nav.nav, 8)}</Tick> : wait}</span>{chg(b.at ? over(b.main ? hist?.nav : basketValues(hist, b.at), Number(b.at.nav.nav) / 1e8) : null)}</span>
        </button>
      ))}
      <button data-sym={MY} className={"bk-card own" + (focus === MY ? " on" : "")} aria-current={focus === MY ? "page" : undefined} onClick={() => pick(mine || draft ? MY : PICK)} aria-label={mine ? `${mine.name}, your basket` : draft ? "Finish my basket" : "Make a basket"}>
        <span className="bk-ico">{mine || draft?.syms.length ? <Logos syms={mine ? mine.parts.map((x) => x.p.key) : draft!.syms} size={34} /> : <span className="logo add" style={{ width: 34, height: 34 }} aria-hidden><Plus size={18} /></span>}</span>
        <b>{mine ? mine.name : draft?.syms.length ? "Finish basket" : "Make a basket"}</b>
        <span className="bk-px">{mine ? <><span>Yours</span>{chg(own)}</> : <span aria-hidden>&nbsp;</span>}</span>
      </button>
    </nav>
    </>
  );
}
