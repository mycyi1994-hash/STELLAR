import { marketNotice } from "./marketStatus";
// The Guard tab: why an order fills or waits. The three checks now, the market calendar read from
// the MarketClock contract, each stock's gap between its two Chainlink sources, the gap over time
// with the hours the vault refuses shaded, the guard refusing on-chain in a scripted run, and the
// contracts that do it.
import { ReactNode, useEffect, useMemo, useState } from "react";
import { Ban, CalendarDays, Check, ChevronDown, CircleDollarSign, Clock, ExternalLink, FlaskConical, History as HistoryIcon, Hourglass, Landmark, Moon, Orbit as OrbitIcon, Pause, Radio, Scale, Server, ShieldCheck, Timer, Undo2 } from "lucide-react";
import { BLEND, C, DEPLOY, Market, NAMES, contractUrl, fmt, readSessions, txUrl } from "./chain";
import scenarios from "../../deployments/scenarios-testnet.json";
import { FILL_DELAY, Guard, History, RANGES, SOURCE, gapLimit, Range, age, gapSeries, inSession, nyMidnight, nyParts, until, useNarrow } from "./lib";
import { Head } from "./ui";
import { Badge, Chart, Pt } from "./viz";

const MAX_AGE = DEPLOY.guard.max_age;
const DOLLAR_LIMIT = DEPLOY.guard.dollar.Checked.max_depeg_bps;

export function GuardTab({ m, g, hist, now }: { m: Market; g: Guard; hist: History | null; now: number }) {
  return (
    <div className="guard-tab">
      <Hero m={m} g={g} now={now} />
      <div className="grid2 guard-panels">
        <GapNow m={m} now={now} />
        <Calendar hist={hist} now={now} />
      </div>
      <GapHistory hist={hist} now={now} live={m.nav.max_gap_bps / 100} />
      <Proof />
      <Pipeline m={m} now={now} />
    </div>
  );
}

/* ---------- the three checks now ---------- */
function Hero({ m, g, now }: { m: Market; g: Guard; now: number }) {
  const n = m.nav;
  const limit = gapLimit(now);
  const notice = marketNotice(m, limit);
  const sub = g.tone === "closed" ? `Opens in ${until(g.next, now)}` : `Closes in ${until(Number(n.closes_at), now)}`;
  const gap = n.max_gap_bps;
  const fresh = now - Number(n.oldest_check);
  const checks: { k: string; icon: ReactNode; v: string; state: string; meter?: number; tip: string }[] = [
    { k: "US market", icon: g.open ? <Clock size={22} /> : <Moon size={22} />, v: g.open ? "Open" : "Closed", state: g.open ? "ok" : "off", tip: "US market hours, from the MarketClock contract" },
    { k: "Largest gap", icon: <Scale size={22} />, v: `${(gap / 100).toFixed(2)}%`, state: g.gap, meter: Math.min(1, gap / limit), tip: `Largest gap between the two sources that price a stock · limit ${limit / 100}%` },
    { k: "Price age", icon: <Radio size={22} />, v: age(fresh), state: g.fresh, meter: Math.min(1, fresh / MAX_AGE), tip: `Age of the last confirmed price · limit ${MAX_AGE / 60}m` },
    { k: "Min. fill delay", icon: <Timer size={22} />, v: `+${FILL_DELAY}s`, state: "ok", tip: "An order fills only at a price confirmed after it was placed" },
  ];
  const d = m.dollar;
  if (d) {
    const off = d.depeg_bps / 100;
    checks.push({ k: "USDC · Reflector", icon: <CircleDollarSign size={22} />, v: `$${(Number(d.price) / 1e8).toFixed(4)}`, state: d.depeg_bps > DOLLAR_LIMIT ? "bad" : "ok", meter: Math.min(1, d.depeg_bps / DOLLAR_LIMIT), tip: `USDC on Reflector's oracle, ${off.toFixed(2)}% from $1 · limit ${DOLLAR_LIMIT / 100}%` });
  }
  return (
    <div className={`card hero ${g.tone} ${g.paused ? "paused" : ""}`}>
      <div className="hero-shield">
        <span className="hero-ring" />
        {g.paused ? <Pause size={40} /> : <ShieldCheck size={44} />}
      </div>
      <div className="hero-word">
        <span className="eyebrow"><ShieldCheck size={16} /> Price guard</span>
        <b>{notice.title}</b>
        <span className="guard-reason">{notice.detail}</span>
        <a className="text-link" href="#studio/proof">Check source rounds <ExternalLink size={14} /></a>
      </div>
      <div className="checks">
        {checks.map((c) => (
          <div key={c.k} className={`check ${c.state}`} title={c.tip}>
            <span className="check-ico">{c.icon}</span>
            <b>{c.v}</b>
            {c.k === "US market" && <span className="muted small">{sub}</span>}
            <small>{c.k}</small>
            {c.meter !== undefined && (
              <span className="meter">
                <span style={{ width: `${Math.max(4, c.meter * 100)}%` }} />
              </span>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

/* ---------- the next two weeks, from the MarketClock contract ---------- */
type Day = { t: number; y: number; m: number; d: number; wd: number; open: [number, number][]; kind: "open" | "weekend" | "holiday" | "early" };

function Calendar({ hist, now }: { hist: History | null; now: number }) {
  const [sessions, setSessions] = useState<[number, number][] | null>(null);
  const [live, setLive] = useState(false);
  const today = nyParts(now);
  const start = nyMidnight(today.y, today.m, today.d);
  useEffect(() => {
    let on = true;
    readSessions(start - 86400, start + 15 * 86400)
      .then((s) => on && (setSessions(s), setLive(true)))
      .catch(() => on && setSessions(hist?.sessions ?? null));
    return () => {
      on = false;
    };
  }, [start, hist]);
  const days: Day[] = useMemo(() => {
    if (!sessions) return [];
    const out: Day[] = [];
    for (let i = 0; i < 14; i++) {
      const noon = start + i * 86400 + 43200;
      const p = nyParts(noon);
      const t = nyMidnight(p.y, p.m, p.d);
      const end = nyMidnight(...ymdAfter(p.y, p.m, p.d));
      const open = sessions.filter(([a, b]) => b > t && a < end).map(([a, b]) => [Math.max(0, (a - t) / (end - t)), Math.min(1, (b - t) / (end - t))] as [number, number]);
      const wd = new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay();
      const weekday = wd >= 1 && wd <= 5;
      // A weekday's own session ends at 20:00 New York, or 13:00 on an early close.
      const dayOpen = open.some(([a, b]) => a < 0.5 && b > 0.5);
      const early = open.some(([a, b]) => a < 0.5 && Math.abs(b - 13 / 24) < 0.02);
      const kind = !weekday ? "weekend" : !dayOpen ? "holiday" : early ? "early" : "open";
      out.push({ t, y: p.y, m: p.m, d: p.d, wd, open, kind });
    }
    return out;
  }, [sessions, start]);
  const nowF = (now - start) / 86400;
  return (
    <div className="card cal">
      <Head
        icon={<CalendarDays size={18} />}
        title="Market hours"
        right={
          <a className="src" href={contractUrl(C.clock)} target="_blank" rel="noreferrer" title="Read from the MarketClock contract">
            {live ? <span className="dot-live" /> : null} NY <ExternalLink size={12} />
          </a>
        }
      />
      {!sessions ? (
        <div className="cal-grid skel" />
      ) : (
        <div className="cal-grid">
          {["S", "M", "T", "W", "T", "F", "S"].map((w, i) => (
            <span key={i} className="cal-wd">
              {w}
            </span>
          ))}
          {days.length > 0 && Array.from({ length: days[0].wd }, (_, i) => <span key={`p${i}`} />)}
          {days.map((d, i) => (
            <div key={d.t} className={`cal-day ${d.kind} ${i === 0 ? "today" : ""}`} title={`${d.m}/${d.d} · ${d.kind === "holiday" ? "NYSE holiday" : d.kind === "early" ? "Early close 1pm" : d.kind === "weekend" ? "Weekend" : "Open"}`}>
              <b>{d.d}</b>
              <span className="cal-bar">
                {d.open.map(([a, b], k) => (
                  <i key={k} style={{ left: `${a * 100}%`, width: `${(b - a) * 100}%` }} />
                ))}
                {i === 0 && nowF >= 0 && nowF <= 1 && <em style={{ left: `${nowF * 100}%` }} />}
              </span>
              <small>{d.kind === "holiday" ? "Holiday" : d.kind === "early" ? "1pm" : " "}</small>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
function ymdAfter(y: number, m: number, d: number): [number, number, number] {
  const x = new Date(Date.UTC(y, m - 1, d + 1));
  return [x.getUTCFullYear(), x.getUTCMonth() + 1, x.getUTCDate()];
}

/* ---------- each stock's agreeing prices now ---------- */
function GapNow({ m, now }: { m: Market; now: number }) {
  const pick = (i: number) => m.sources?.[i];
  const [prices, setPrices] = useState(false);
  const limit = gapLimit(now);
  const scale = Math.max(limit * 1.5, ...m.components.map(c => c.gap_bps));
  return (
    <div className="card">
      <Head icon={<Scale size={18} />} title="Two of three agree" right={<span className="limit-label">{limit / 100}% limit</span>} />
      <button className="gap-switch" aria-pressed={prices} onClick={() => setPrices(!prices)}>
        {prices ? "Show gap bars" : "Compare source prices"}
      </button>
      {prices && <div className="gap-labels"><span>Stock</span><span>Price</span><span>Agreed</span><span>Gap</span></div>}
      <div className={"gaps" + (prices ? " prices" : "")}>
        {m.components.map((c, i) => {
          const p = pick(i);
          const by = p ? `${SOURCE[p.price]} · ${SOURCE[p.check]}` : "";
          const f = Math.min(1, c.gap_bps / scale);
          const tone = c.gap_bps > limit ? "bad" : c.gap_bps > limit / 2 ? "warm" : "ok";
          return (
            <div key={c.symbol} className="gap-row" title={`${NAMES[c.symbol]}: ${p ? SOURCE[p.price] : "price"} $${fmt(c.price, 8)} · ${p ? SOURCE[p.check] : "agreed"} $${fmt(c.check_price, 8)}`}>
              {!prices && <Badge sym={c.symbol} size={26} />}
              <b className="gap-sym" title={by}>{c.symbol}</b>
              {prices ? <>
                <span>${fmt(c.price, 8, 2)}</span>
                <span>${fmt(c.check_price, 8, 2)}</span>
              </> : <span className="gap-bar">
                <span className={tone} style={{ width: `${Math.max(2, f * 100)}%` }} />
                <i style={{ left: `${(limit / scale) * 100}%` }} />
              </span>}
              <b className={`gap-val ${tone}`}>{(c.gap_bps / 100).toFixed(2)}%</b>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ---------- the gap over time ---------- */
function GapHistory({ hist, now, live }: { hist: History | null; now: number; live: number }) {
  const [range, setRange] = useState<Range>("1W");
  const [hover, setHover] = useState<Pt | null>(null);
  const narrow = useNarrow();
  const series = useMemo(() => (hist ? gapSeries(hist) : []), [hist]);
  const data = useMemo(() => {
    if (!hist || series.length === 0) return null;
    const from = now - RANGES[range];
    const pts: Pt[] = [];
    let open = 0;
    let under = 0;
    for (let i = 0; i < hist.n; i++) {
      const t = hist.t0 + i * hist.step;
      if (t < from) continue;
      pts.push({ t, v: series[i] });
      if (inSession(hist.sessions, t)) {
        open++;
        if (series[i] <= gapLimit(t) / 100) under++;
      }
    }
    // The archive is sampled from Chainlink rounds; end the line on the gap the guard sees now, so
    // the headline matches the card above.
    if (pts.length && now > pts.at(-1)!.t) {
      pts.push({ t: now, v: live });
      if (inSession(hist.sessions, now)) {
        open++;
        if (live <= gapLimit(now) / 100) under++;
      }
    }
    // Shade what is outside the open stretches.
    const shade: [number, number][] = [];
    let cur = from;
    for (const [a, b] of hist.sessions) {
      if (b <= from) continue;
      if (a > cur) shade.push([cur, a]);
      cur = Math.max(cur, b);
    }
    if (cur < now) shade.push([cur, now]);
    return { pts, shade, pass: open ? under / open : 1 };
  }, [hist, series, range, now, live]);
  if (!hist || !hist.checks) return null;
  const r = 26;
  const c = 2 * Math.PI * r;
  return (
    <div className="card">
      <Head
        icon={<HistoryIcon size={18} />}
        title="Gap over time"
        right={
          <div className="ranges sm" role="tablist">
            {(Object.keys(RANGES) as Range[]).map((x) => (
              <button key={x} role="tab" aria-selected={range === x} className={range === x ? "on" : ""} onClick={() => { setHover(null); setRange(x); }}>
                {x}
              </button>
            ))}
          </div>
        }
      />
      {data && data.pts.length > 1 && (
        <>
          <div className="gaphist-top">
            <span className="pass" title="Share of open hours the gap was under the limit">
              <svg viewBox="0 0 64 64" aria-hidden>
                <circle cx="32" cy="32" r={r} className="t" />
                <circle cx="32" cy="32" r={r} className="f" strokeDasharray={`${data.pass * c} ${c}`} transform="rotate(-90 32 32)" />
              </svg>
              <b>{Math.round(data.pass * 100)}%</b>
            </span>
            <small className="pass-label">
              in limit
              <br />
              while open
            </small>
            <div className="gaphist-now">
              <b className={(hover?.v ?? data.pts.at(-1)!.v) > gapLimit(now) / 100 ? "down" : "up"}>{(hover?.v ?? data.pts.at(-1)!.v).toFixed(2)}%</b>
              <div className="legend">
                <span>
                  <i className="sw y" /> Gap
                </span>
                <span>
                  <i className="sw lim" /> Limit
                </span>
                <span>
                  <i className="sw hatch" /> Closed
                </span>
              </div>
            </div>
          </div>
          <Chart key={range} unit="percent" pts={data.pts} shade={data.shade} hline={gapLimit(now) / 100} floor color="var(--yellow)" height={narrow ? 150 : 190} up long={range !== "1D"} onHover={setHover} animKey={range} label="Largest gap between the two sources the guard used, over time" />
        </>
      )}
    </div>
  );
}

/** A card that starts folded on phones, where the Guard page is long, and open on wider screens. */
function Fold({ head, label, children }: { head: ReactNode; label: string; children: ReactNode }) {
  const narrow = useNarrow();
  return (
    <details className="card fold" open={!narrow}>
      <summary aria-label={label}>
        {head}
        <ChevronDown size={18} className="fold-chev" aria-hidden />
      </summary>
      {children}
    </details>
  );
}

/* ---------- the guard refusing, on-chain (npm run scenarios) ---------- */
// What each scripted step did to the price, in a few words; the outcome is the icon.
const STEP_LABEL = [
  "Old session", "All agree", "Coinbase off", "All apart", "guard.prices()", "Back within 3%", "Silent 65s",
  "Coinbase down", "Over cap", "Over $200", "USDC $0.96", "guard.prices()", "USDC $1", "Arbitrum rotated",
  "Binance rotated", "Relayers back",
];

function outcome(got: string): { icon: ReactNode; tone: string; word: string } {
  if (got.startsWith("held")) return { icon: <Hourglass size={18} />, tone: "o", word: "Held" };
  if (got.startsWith("filled")) return { icon: <Check size={18} />, tone: "g", word: "Filled" };
  if (got.startsWith("skipped")) return { icon: <Hourglass size={18} />, tone: "o", word: "Skipped" };
  if (got.startsWith("refunded")) return { icon: <Undo2 size={18} />, tone: "o", word: "Refunded" };
  return { icon: <Ban size={18} />, tone: "r", word: "Refused" };
}

function Proof() {
  const steps = scenarios.steps;
  return (
    <Fold
      label="Tested on-chain"
      head={
        <Head
          icon={<FlaskConical size={18} />}
          title="Tested on-chain"
        />
      }
    >
      <a className="src" href={contractUrl(scenarios.contracts.guard)} target="_blank" rel="noreferrer">
        Scripted guard · {new Date(scenarios.ranAt).toISOString().slice(0, 10)} <ExternalLink size={13} />
      </a>
      <ol className="proof">
        {steps.map((st, i) => {
          const o = outcome(st.got);
          const body = (
            <>
              <span className={`proof-ico ${o.tone}`}>{o.icon}</span>
              <b>{STEP_LABEL[i] ?? st.step}</b>
              <small>{o.word}</small>
            </>
          );
          return (
            <li key={i} title={`${st.step.replace(/^\d+\.\s*/, "").trim()}: ${st.got}`}>
              {st.tx ? (
                <a href={txUrl(st.tx)} target="_blank" rel="noreferrer">
                  {body}
                </a>
              ) : (
                <span className="proof-noTx">{body}</span>
              )}
            </li>
          );
        })}
      </ol>
    </Fold>
  );
}

/* ---------- how it is built ---------- */
function Pipeline({ m, now }: { m: Market; now: number }) {
  const rows: [ReactNode, string, string][] = [
    [<Clock size={16} />, "Market clock", C.clock],
    [<Radio size={16} />, "Coinbase prices", C.indexRelay],
    [<Radio size={16} />, "Binance prices", C.backupRelay],
    [<Scale size={16} />, "Arbitrum prices", C.checkRelay],
    [<ShieldCheck size={16} />, "Price guard", C.guard],
    [<OrbitIcon size={16} />, "Vault · sMAG7", C.vault],
    [<CircleDollarSign size={16} />, "USDC · Circle", C.usd],
    [<Landmark size={16} />, "NavFeed · lenders", BLEND.navfeed],
  ];
  return (
    <Fold label="How it works" head={<Head icon={<Server size={18} />} title="How it works" />}>
      <div className="pipe" aria-label="Three price sources, copied by a relayer; two must agree before an order fills">
        <div className="pipe-src">
          <div className="node src">
            <b>Chainlink</b>
            <span>Base</span>
          </div>
          <div className="node src">
            <b>Binance</b>
            <span>bStocks</span>
          </div>
          <div className="node src">
            <b>Chainlink</b>
            <span>Arbitrum</span>
          </div>
        </div>
        <div className="pipe-arrow">
          <i />
        </div>
        <div className="node">
          <Server size={18} />
          <span>{age(now - Number(m.nav.oldest_check))}</span>
        </div>
        <div className="pipe-arrow">
          <i />
        </div>
        <a className="node guard3" href={contractUrl(C.guard)} target="_blank" rel="noreferrer" title="PriceGuard contract: any app can call it">
          <span title="US market open">
            <Clock size={22} />
            <small>Open</small>
          </span>
          <span title={`Two of three sources within ${gapLimit(now) / 100}%`}>
            <Scale size={22} />
            <small>2 of 3</small>
          </span>
          <span title={`Price confirmed ${FILL_DELAY}s after the order`}>
            <Timer size={22} />
            <small>+{FILL_DELAY}s</small>
          </span>
        </a>
        <div className="pipe-arrow">
          <i />
        </div>
        <div className="node fill-node">
          <Check size={22} />
        </div>
      </div>
      <ul className="contracts">
        {rows.map(([icon, name, id]) => (
          <li key={id}>
            <a href={contractUrl(id)} target="_blank" rel="noreferrer">
              {icon}
              <span>{name}</span>
              <code>{id.slice(0, 4)}…{id.slice(-4)}</code>
              <ExternalLink size={14} />
            </a>
          </li>
        ))}
      </ul>
    </Fold>
  );
}
