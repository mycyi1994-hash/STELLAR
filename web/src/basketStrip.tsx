// The baskets, in one line at the top of Trade: one's own, eight of ours with coins and mixes among
// them, and the way to all the rest. The one whose page is open is outlined, and comes first when it is not
// among the eight. Each says how it moved over the chart's range; its price is the page's to say.
import { ArrowRight, Plus } from "lucide-react";
import type { Market } from "./chain";
import { TOKEN_COUNT } from "./demo";
import { type History, type Range, pctText, rangePoints } from "./lib";
import { ALL, PICK, basketValues, openStock } from "./market";
import { MY, type MyMix } from "./mine";
import { useDraft } from "./draft";
import { useMixLine } from "./mixLine";
import { MAIN_KEY } from "./pools";
import { type Product, anyBasket, demoFor } from "./products";
import { Few } from "./viz";

const SHOWN = ["COIN5", "MAG7BTC", "AI4", "COIN3", "CRYPTO6", "CLOUD3", "BIG4"];
const move = (pts: { v: number }[]) => (pts.length > 1 && pts[0].v > 0 ? (pts[pts.length - 1].v / pts[0].v - 1) * 100 : null);
type Read = { m: Market | null; hist: History | null; range: Range; now: number };

const Chg = ({ v }: { v: number | null }) => (v === null ? <small aria-hidden>&nbsp;</small> : <small className={v >= 0 ? "up" : "down"}>{pctText(v)}</small>);

export function BasketStrip({ m, baskets, mine, hist, range, now, focus, setFocus }: Read & {
  /** The guard's baskets by page key, as last read. */
  baskets: Record<string, Market | undefined>;
  /** The account's own basket: undefined until read, null when it has none (or nobody is signed in). */
  mine?: MyMix | null;
  focus: string | null; setFocus: (s: string | null) => void;
}) {
  const draft = useDraft();
  const pick = (key: string | null) => { if (key !== focus) openStock(key, setFocus); };
  const line = useMixLine(mine?.parts.map((x) => ({ symbol: x.p.key, weight_bps: x.bps })) ?? [], m, hist, range, now).pts;
  const own = mine?.parts.map((x) => x.p.key) ?? draft?.syms ?? [];
  // The open basket is always on the line, in its place or ahead of them all.
  const at = focus ? anyBasket(focus) : undefined;
  const list = [...(at && !SHOWN.includes(at.key) ? [at.key] : []), ...SHOWN].flatMap((k) => anyBasket(k) ?? []);
  const index = move(rangePoints(hist, hist?.nav, range, now - (now % 60), m ? Number(m.nav.nav) / 1e8 : undefined).filter((q) => Number.isFinite(q.v)));
  return (
    <div className="bks-line">
      <button data-sym={MY} className={"bk-chip own" + (focus === MY ? " on" : "")} aria-current={focus === MY ? "page" : undefined} onClick={() => pick(mine ? MY : PICK)}>
        {own.length ? <Few syms={own} size={22} /> : <span className="logo add" style={{ width: 28, height: 28 }} aria-hidden><Plus size={17} /></span>}
        <span><b>{mine ? mine.name : own.length ? "Finish basket" : "Make a basket"}</b>{mine && <Chg v={line.length > 1 ? line[line.length - 1].v : null} />}</span>
      </button>
      <nav className="bks" aria-label="Baskets">
        <button data-sym={MAIN_KEY} className={"bk-chip" + (focus === null ? " on" : "")} aria-current={focus === null ? "page" : undefined} onClick={() => pick(null)}>
          <img alt="" width={28} height={28} src="./smag7.svg" /><span><b>Magnificent 7</b><Chg v={m ? index : null} /></span>
        </button>
        {list.map((p) => <Chip key={p.key} p={p} on={focus === p.key} go={() => pick(p.key)} own={baskets[p.key]} {...{ m, hist, range, now }} />)}
      </nav>
      <button className="bk-all" onClick={() => pick(ALL)} aria-label={`All ${TOKEN_COUNT} tokens`}><span>All {TOKEN_COUNT}</span> <ArrowRight size={18} /></button>
    </div>
  );
}

function Chip({ p, on, go, own, m, hist, range, now }: Read & { p: Product; on: boolean; go: () => void; own?: Market }) {
  // One of the guard's from its vault's shares and the app's record; another from its parts' candles.
  const other = !!demoFor(p.key);
  const line = useMixLine(other ? p.components.map((c) => ({ symbol: c, weight_bps: 10_000 / p.components.length })) : [], m, hist, range, now).pts;
  const v = other ? (line.length > 1 ? line[line.length - 1].v : null)
    : own ? move(rangePoints(hist, basketValues(hist, own), range, now - (now % 60), Number(own.nav.nav) / 1e8).filter((q) => Number.isFinite(q.v))) : null;
  return (
    <button data-sym={p.key} className={"bk-chip" + (on ? " on" : "")} aria-current={on ? "page" : undefined} onClick={go}>
      <Few syms={p.components} size={22} /><span><b>{p.title}</b><Chg v={v} /></span>
    </button>
  );
}
