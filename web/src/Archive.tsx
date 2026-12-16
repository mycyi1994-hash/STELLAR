import { useEffect, useState } from "react";
import { ArrowUpRight, ArrowDownRight, RefreshCw } from "lucide-react";
import { Chart, TimeScale, Badge, Spark } from "./viz";
import { money, pctText, RANGES, slice, type History, type Range } from "./lib";
import { NAMES } from "./chain";

export function Archive({
  history,
  range,
  setRange,
  retry,
  error,
}: {
  history: History | null;
  range: Range;
  setRange: (r: Range) => void;
  retry: () => void;
  error: boolean;
}) {
  const [source, set] = useState<History | null>(null);
  const [failed, fail] = useState(false);
  const [symbol, choose] = useState("");
  useEffect(() => {
    if (history) return;
    fetch("./market-archive.json")
      .then((r) => r.json())
      .then(set)
      .catch(() => fail(true));
  }, [history]);
  const h = history ?? source;
  if (!h)
    return (
      <div className="card center">
        {failed ? "History unavailable" : "Loading market…"}
        <button className="chip" onClick={retry}>
          Retry
        </button>
      </div>
    );
  const end = h.t0 + h.step * (h.n - 1);
  const series = (sym: string) => slice(h, sym ? h.prices[sym] : h.nav, RANGES[range], end);
  const rows = Object.keys(h.prices).map((sym) => ({ sym, pts: series(sym) }));
  const time = new Date(end * 1000).toISOString().slice(0, 16).replace("T", " ");
  return (
    <>
      <ArchivedChart key={symbol + range} {...{ h, symbol, range, setRange, choose, time }} />
      <div className="archive-note">
        <span>{error ? "Testnet unavailable" : "Connecting to testnet"} · Read-only</span>
        <button onClick={retry}>
          <RefreshCw size={14} /> Retry
        </button>
      </div>
      <div className="stocks-wrap">
        <div className="stocks-head">
          <b>Constituents</b>
          <span className="muted small">Historical · {range}</span>
        </div>
        <div className="stocks archive-stocks">
          {rows.map(({ sym, pts }) => {
            const price = pts.at(-1)!.v;
            const chg = (price / pts[0].v - 1) * 100;
            return (
              <button
                className="stock archived"
                key={sym}
                aria-pressed={symbol === sym}
                onClick={() => {
                  choose(symbol === sym ? "" : sym);
                  window.scrollTo(0, 0);
                }}
              >
                <Badge sym={sym} />
                <span className="stock-id">
                  <b>{sym}</b>
                  <small>{NAMES[sym]}</small>
                </span>
                <Spark values={pts.map((v) => v.v)} up={chg >= 0} />
                <span className="stock-px">
                  <b>{money(price)}</b>
                  <small className={chg >= 0 ? "up" : "down"}>{pctText(chg)}</small>
                </span>
                {chg >= 0 ? (
                  <ArrowUpRight className="up" size={16} />
                ) : (
                  <ArrowDownRight className="down" size={16} />
                )}
              </button>
            );
          })}
        </div>
      </div>
    </>
  );
}
function ArchivedChart({
  h,
  symbol,
  range,
  setRange,
  choose,
  time,
}: {
  h: History;
  symbol: string;
  range: Range;
  setRange: (r: Range) => void;
  choose: (s: string) => void;
  time: string;
}) {
  const pts = slice(h, symbol ? h.prices[symbol] : h.nav, RANGES[range], h.t0 + h.step * (h.n - 1));
  const [hover, show] = useState<{ t: number; v: number } | null>(null);
  const price = (hover ?? pts.at(-1)!).v;
  const diff = price - pts[0].v;
  return (
    <div className="market">
      <div className="phead">
        <div className="phead-id">
          {symbol ? <Badge sym={symbol} size={26} /> : <img src="./logo.svg" width={30} alt="" />}
          <b>{symbol || "sMAG7"}</b>
          <span className="muted">{symbol ? NAMES[symbol] : "Magnificent 7 · equal weight"}</span>
          {symbol && (
            <button className="chip" onClick={() => choose("")}>
              Back to sMAG7
            </button>
          )}
        </div>
        <div className="phead-price">{money(price)}</div>
        <div className={"phead-chg " + (diff >= 0 ? "up" : "down")}>
          {pctText((100 * diff) / pts[0].v)} <span className="muted">{range}</span>
        </div>
      </div>
      <Chart
        pts={pts}
        height={214}
        up={pts.at(-1)!.v >= pts[0].v}
        long={range !== "1D"}
        onHover={show}
        animKey={symbol + range}
        launch={symbol ? undefined : h.launch}
      />
      <TimeScale pts={pts} launch={symbol ? undefined : h.launch} day={range === "1D"} />
      <div className="chart-foot">
        <div className="ranges">
          {(Object.keys(RANGES) as Range[]).map((r) => (
            <button
              key={r}
              className={r === range ? "on" : ""}
              aria-pressed={r === range}
              onClick={() => setRange(r)}
            >
              {r}
            </button>
          ))}
        </div>
        <span className="muted small">Archive · {time} UTC</span>
      </div>
    </div>
  );
}
