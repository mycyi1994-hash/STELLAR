// The front page's card: the index as it stands now. The price is read from the vault on testnet and
// read again every half minute; the line is the last week of the stored history the app's own chart
// uses. Nothing here is sample data: until the vault answers, the price is a placeholder bar.
import { useEffect, useMemo, useState } from "react";
import { ArrowRight } from "lucide-react";
import { Market, fmt, readMarket } from "./chain";
import { History, loadHistory } from "./lib";
import { Badge } from "./viz";

const WEEK = 7 * 86400;
const W = 520, H = 150;

export default function HomeIndex() {
  const [m, setM] = useState<Market | null>(null);
  const [h, setH] = useState<History | null>(null);
  useEffect(() => {
    let on = true;
    const read = () => readMarket().then((x) => { if (on) setM(x); }, () => {});
    void read();
    void loadHistory().then((x) => { if (on) setH(x); }, () => {});
    const t = setInterval(read, 30_000);
    return () => { on = false; clearInterval(t); };
  }, []);

  // The last week of stored index values, ending at the live price once it is known.
  const line = useMemo(() => {
    if (!h || h.nav.length < 2) return null;
    const vals = h.nav.slice(-Math.ceil(WEEK / h.step));
    if (m) vals.push(Number(m.nav.nav) / 1e8);
    const lo = Math.min(...vals), hi = Math.max(...vals), span = hi - lo || 1;
    const pts = vals.map((v, i) => [(i / (vals.length - 1)) * W, H - 8 - ((v - lo) / span) * (H - 16)] as const);
    const d = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
    return { d, area: `${d} L${W},${H} L0,${H} Z`, end: pts[pts.length - 1], chg: (vals[vals.length - 1] / vals[0] - 1) * 100 };
  }, [h, m]);

  const stocks = m?.components.map((c) => c.symbol) ?? Object.keys(h?.prices ?? {});
  return (
    <article className="hi" aria-label="The sMAG7 index now" aria-busy={!m}>
      <header>
        <img src="./smag7.svg" width={40} height={40} alt="" />
        <b>Magnificent 7</b>
        <span className="hi-tag">sMAG7</span>
      </header>
      <div className="hi-read">
        <strong>{m ? `$${fmt(m.nav.nav, 8)}` : <span className="hi-wait" />}</strong>
        {line && <span className={`hi-chg ${line.chg >= 0 ? "up" : "down"}`}>{line.chg >= 0 ? "+" : "−"}{Math.abs(line.chg).toFixed(2)}% <i>1W</i></span>}
      </div>
      <svg className="hi-chart" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label="The index over the past week">
        <defs>
          <linearGradient id="hi-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="var(--brand)" stopOpacity=".22" />
            <stop offset="1" stopColor="var(--brand)" stopOpacity="0" />
          </linearGradient>
        </defs>
        {line && <>
          <path d={line.area} fill="url(#hi-fill)" />
          <path d={line.d} className="hi-line" />
        </>}
      </svg>
      <ul className="hi-stocks" aria-label="The seven stocks">
        {stocks.map((s) => <li key={s}><Badge sym={s} size={34} /><span>{s}</span></li>)}
      </ul>
      <a className="home-cta" href="#market">Buy sMAG7 <ArrowRight size={16} /></a>
    </article>
  );
}
