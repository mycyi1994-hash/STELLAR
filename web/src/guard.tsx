import { marketNotice } from "./marketStatus";
// The Guard tab: why an order fills or waits. The verdict and the checks behind it, each stock's gap
// between the two sources that agreed, the market calendar read from the MarketClock contract, the
// gap over time with the closed hours shaded, the guard refusing on-chain in a scripted run, and the
// contracts that do it.
import { ReactNode, useEffect, useMemo, useState } from "react";
import { Ban, CalendarDays, Check, ChevronDown, CircleDollarSign, Clock, ExternalLink, FlaskConical, History as HistoryIcon, Hourglass, Landmark, Minus, Moon, Orbit as OrbitIcon, Pause, Radio, Scale, Server, ShieldCheck, Timer, Undo2, X } from "lucide-react";
import { BLEND, C, DEPLOY, Market, NAMES, contractUrl, fmt, readSessions, txUrl } from "./chain";
import scenarios from "../../deployments/scenarios-testnet.json";
import { FILL_DELAY, Guard, History, RANGES, SOURCE, gapLimit, Range, age, gapSeries, inSession, nyMidnight, nyParts, nyTime, until, useNarrow } from "./lib";
import { Head } from "./ui";
import { Badge, Chart, Pt, TimeScale } from "./viz";

const MAX_AGE = DEPLOY.guard.max_age;
const DOLLAR_LIMIT = DEPLOY.guard.dollar.Checked.max_depeg_bps;

/** The page title, shared by the live, offline and loading Guard pages. */
function GuardHead() {
  return (
    <header className="gd-head">
      <h1>Price guard</h1>
      <p>Checks every price before an order fills.</p>
    </header>
  );
}

export function GuardTab({ m, g, hist, now }: { m: Market; g: Guard; hist: History | null; now: number }) {
  return (
    <div className="guard-tab">
      <GuardHead />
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

/** Stellar testnet unreachable: what needs no network still shows. The calendar and the gap
 * archive come from the bundled history file, the scripted run and the contracts are static.
 * `children` is the app's offline notice (demo link and retry). */
export function GuardOffline({ hist, now, children }: { hist: History | null; now: number; children: ReactNode }) {
  return (
    <main className="view">
      <div className="guard-tab gd-offline">
        <GuardHead />
        <div className={hist?.sessions?.length ? "grid2 guard-panels" : "guard-panels gd-solo"}>
          {children}
          {hist?.sessions?.length ? <Calendar hist={hist} now={now} /> : null}
        </div>
        <GapHistory hist={hist} now={now} live={null} />
        <Proof />
        <Pipeline m={null} now={now} />
      </div>
    </main>
  );
}

/** Before the first read: the page's own cards, at their final heights, so nothing jumps. */
export function GuardSkeleton() {
  return (
    <main className="view" aria-busy="true" aria-label="Loading">
      <div className="guard-tab gd-loading">
        <GuardHead />
        <div className="card gd-sk gd-sk-hero"><span className="sk sk-label" /><span className="sk sk-big" /><span className="sk sk-row" /></div>
        <div className="grid2 guard-panels">
          <div className="card gd-sk gd-sk-panel"><span className="sk sk-label" /><span className="sk sk-row" /><span className="sk sk-row" /><span className="sk sk-row" /></div>
          <div className="card gd-sk gd-sk-panel"><span className="sk sk-label" /><span className="sk sk-row" /><span className="sk sk-row" /><span className="sk sk-row" /></div>
        </div>
        <div className="card gd-sk gd-sk-hist"><span className="sk sk-label" /><span className="sk sk-big" /></div>
        <div className="card gd-sk gd-sk-fold"><span className="sk sk-label" /></div>
        <div className="card gd-sk gd-sk-fold"><span className="sk sk-label" /></div>
      </div>
    </main>
  );
}

/* ---------- the verdict, and the checks behind it ---------- */
type Tone = "ok" | "bad" | "off" | "warn";
const TONE_ICON: Record<Tone, ReactNode> = {
  ok: <Check size={14} strokeWidth={3} />,
  bad: <X size={14} strokeWidth={3} />,
  warn: <Hourglass size={13} strokeWidth={2.6} />,
  off: <Minus size={14} strokeWidth={3} />,
};

function Hero({ m, g, now }: { m: Market; g: Guard; now: number }) {
  const n = m.nav;
  const limit = gapLimit(now);
  const notice = marketNotice(m, limit);
  const gap = n.max_gap_bps;
  const fresh = now - Number(n.oldest_check);
  const d = m.dollar;
  const checks: { k: string; v: string; of?: string; note?: string; tone: Tone; meter?: number; tip: string }[] = [
    { k: "US market", v: g.open ? "Open" : "Closed", note: g.tone === "closed" ? `Opens in ${until(g.next, now)}` : `Closes in ${until(Number(n.closes_at), now)}`, tone: g.open ? "ok" : "off", tip: "US market hours, from the MarketClock contract" },
    { k: "Largest gap", v: `${(gap / 100).toFixed(2)}%`, of: `${limit / 100}%`, tone: g.gap, meter: gap / limit, tip: `Largest gap between the two sources that price a stock · limit ${limit / 100}%` },
    { k: "Price age", v: age(fresh), of: `${MAX_AGE / 60}m`, tone: g.fresh, meter: fresh / MAX_AGE, tip: `Age of the last confirmed price · limit ${MAX_AGE / 60}m` },
  ];
  if (d) checks.push({ k: "USDC off $1", v: `${(d.depeg_bps / 100).toFixed(2)}%`, of: `${DOLLAR_LIMIT / 100}%`, tone: d.depeg_bps > DOLLAR_LIMIT ? "bad" : "ok", meter: d.depeg_bps / DOLLAR_LIMIT, tip: `USDC on Reflector's oracle: $${(Number(d.price) / 1e8).toFixed(4)} · limit ${DOLLAR_LIMIT / 100}% from $1` });
  checks.push({ k: "Fill delay", v: `+${FILL_DELAY}s`, note: "after the order", tone: "ok", tip: "An order fills only at a price confirmed after it was placed" });
  // A pause is the vault's own switch, not a price check: name it, so the verdict has a reason in the list.
  if (notice.state === "paused") checks.unshift({ k: "Vault", v: "Paused", note: "new buys", tone: "bad", tip: "The vault is not accepting new buys" });
  const state: Tone = notice.state === "open" ? "ok" : notice.state === "closed" ? "off" : notice.state === "paused" ? "bad" : "warn";
  const big = notice.state === "open" ? <ShieldCheck size={30} /> : notice.state === "closed" ? <Moon size={28} /> : notice.state === "paused" ? <Pause size={28} /> : <Hourglass size={28} />;
  return (
    <section className={`card hero gd-hero ${g.tone} ${g.paused ? "paused" : ""}`} data-state={state} aria-label="Price guard status">
      <div className="gd-verdict">
        <div className="hero-word">
          <span className="gd-mark" aria-hidden>{big}</span>
          <b>{notice.title}</b>
        </div>
        <p className="guard-reason">{notice.detail}</p>
        <a className="text-link" href="#studio/proof">Check source rounds <ExternalLink size={14} /></a>
      </div>
      <ul className="gd-checks" aria-label="Guard checks">
        {checks.map((c) => (
          <li key={c.k} className={`gd-check ${c.tone}`} title={c.tip}>
            <span className="gd-dot" aria-label={c.tone === "ok" ? "Pass" : c.tone === "bad" ? "Fail" : "Not checked"}>{TONE_ICON[c.tone]}</span>
            <span className="gd-k">{c.k}</span>
            <span className="gd-v">
              <b>{c.v}</b>
              {c.of && <small> / {c.of}</small>}
              {c.note && <small className="gd-note"> {c.note}</small>}
            </span>
            {c.meter !== undefined && (
              <span className="gd-meter" aria-hidden>
                <i style={{ width: `${Math.max(2, Math.min(1, c.meter) * 100)}%` }} />
              </span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/* ---------- three weeks of sessions, from the MarketClock contract ---------- */
type Day = { t: number; d: number; open: [number, number][]; kind: "open" | "weekend" | "holiday" | "early" | "unknown"; past: boolean; today: boolean };

function Calendar({ hist, now }: { hist: History | null; now: number }) {
  const [sessions, setSessions] = useState<[number, number][] | null>(null);
  const [live, setLive] = useState(false);
  const today = nyParts(now);
  const todayStart = nyMidnight(today.y, today.m, today.d);
  const wd0 = new Date(Date.UTC(today.y, today.m - 1, today.d)).getUTCDay();
  // Whole weeks: this one (days gone by are dimmed) and the next two.
  const start = nyMidnight(...ymdAfter(today.y, today.m, today.d, -wd0));
  useEffect(() => {
    let on = true;
    readSessions(start - 86400, start + 22 * 86400)
      .then((s) => on && (setSessions(s), setLive(true)))
      .catch(() => on && setSessions(hist?.sessions ?? null));
    return () => {
      on = false;
    };
  }, [start, hist]);
  const days: Day[] = useMemo(() => {
    if (!sessions) return [];
    // Read from the bundled archive (not the contract), the calendar only knows the days up to its
    // last recorded session; later days are shown as unknown, not as closed.
    const known = live ? Infinity : Math.max(0, ...sessions.map(([, b]) => b));
    const out: Day[] = [];
    for (let i = 0; i < 21; i++) {
      const p = nyParts(start + i * 86400 + 43200);
      const t = nyMidnight(p.y, p.m, p.d);
      const end = nyMidnight(...ymdAfter(p.y, p.m, p.d, 1));
      const open = sessions.filter(([a, b]) => b > t && a < end).map(([a, b]) => [Math.max(0, (a - t) / (end - t)), Math.min(1, (b - t) / (end - t))] as [number, number]);
      const wd = new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay();
      const weekday = wd >= 1 && wd <= 5;
      // A weekday's own session ends at 20:00 New York, or 13:00 on an early close.
      const dayOpen = open.some(([a, b]) => a < 0.5 && b > 0.5);
      const early = open.some(([a, b]) => a < 0.5 && Math.abs(b - 13 / 24) < 0.02);
      const kind = t >= known ? "unknown" : !weekday ? "weekend" : !dayOpen ? "holiday" : early ? "early" : "open";
      out.push({ t, d: p.d, open, kind, past: t < todayStart, today: t === todayStart });
    }
    return out;
  }, [sessions, start, todayStart, live]);
  const nowF = (now - todayStart) / 86400;
  return (
    <div className="card cal">
      <Head
        icon={<CalendarDays size={18} />}
        title="Market hours"
        right={
          <a className="src" href={contractUrl(C.clock)} target="_blank" rel="noreferrer" title="Read from the MarketClock contract">
            {live ? <span className="dot-live" /> : null} New York <ExternalLink size={12} />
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
          {days.map((d) => (
            <div key={d.t} className={`cal-day ${d.kind}${d.today ? " today" : ""}${d.past ? " past" : ""}`} title={`${new Date(d.t * 1000).toLocaleDateString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric" })} · ${d.kind === "holiday" ? "NYSE holiday" : d.kind === "early" ? "Early close 1pm" : d.kind === "weekend" ? "Weekend" : d.kind === "unknown" ? "Not in the archive" : "Open"}`}>
              <b>{d.d}</b>
              <span className="cal-bar">
                {d.open.map(([a, b], k) => (
                  <i key={k} style={{ left: `${a * 100}%`, width: `${(b - a) * 100}%` }} />
                ))}
                {d.today && nowF >= 0 && nowF <= 1 && <em style={{ left: `${nowF * 100}%` }} />}
              </span>
              <small>{d.kind === "holiday" ? <><span className="cal-long">Holiday</span><span className="cal-short">Off</span></> : d.kind === "early" ? "1pm" : d.today ? "Today" : " "}</small>
            </div>
          ))}
        </div>
      )}
      <div className="legend cal-legend">
        <span><i className="sw cal-open" /> Trading hours</span>
        <span><i className="sw cal-hol" /> Holiday</span>
        <span><i className="sw cal-now" /> Now</span>
      </div>
    </div>
  );
}
function ymdAfter(y: number, m: number, d: number, n: number): [number, number, number] {
  const x = new Date(Date.UTC(y, m - 1, d + n));
  return [x.getUTCFullYear(), x.getUTCMonth() + 1, x.getUTCDate()];
}

/* ---------- each stock's agreeing prices now ---------- */
/** Two-letter source tags, so they never read like the one-letter stock monograms beside them.
 * Each carries its full name as a tooltip. */
const SOURCE_TAG = ["CB", "BN", "AR"] as const;
const SOURCE_NAME = [
  "Coinbase: Chainlink's feed of Coinbase's stock tokens on Base",
  "Binance: Binance's stock-token market",
  "Arbitrum: Chainlink's US stock feed on Arbitrum",
] as const;
function GapNow({ m, now }: { m: Market; now: number }) {
  const pick = (i: number) => m.sources?.[i];
  const [prices, setPrices] = useState(false);
  const limit = gapLimit(now);
  const scale = Math.max(limit * 1.5, ...m.components.map(c => c.gap_bps));
  const limitAt = `${(limit / scale) * 100}%`;
  const pairs = !!m.sources;
  return (
    <div className="card gd-agree">
      <Head icon={<Scale size={18} />} title="Two of three agree" right={
        <button className="gap-switch" aria-pressed={prices} onClick={() => setPrices(!prices)}>
          {prices ? "Show gap bars" : "Compare source prices"}
        </button>
      } />
      {prices ? (
        <div className="gap-labels"><span>Stock</span><span>Price</span><span>Agreed</span><span>Gap</span></div>
      ) : (
        <div className={"gd-axis" + (pairs ? " pairs" : "")} aria-hidden>
          <span />
          {pairs && <span>Agreed</span>}
          <span className="gd-axis-bar"><em style={{ left: limitAt }}>{limit / 100}% limit</em></span>
          <span>Gap</span>
        </div>
      )}
      <div className={"gaps" + (prices ? " prices" : "") + (pairs ? " pairs" : "")}>
        {m.components.map((c, i) => {
          const p = pick(i);
          const by = p ? `${SOURCE[p.price]} · ${SOURCE[p.check]}` : "";
          const f = Math.min(1, c.gap_bps / scale);
          const tone = c.gap_bps > limit ? "bad" : c.gap_bps > limit / 2 ? "warm" : "ok";
          return (
            <div key={c.symbol} className="gap-row" title={`${NAMES[c.symbol]}: ${p ? SOURCE[p.price] : "price"} $${fmt(c.price, 8)} · ${p ? SOURCE[p.check] : "agreed"} $${fmt(c.check_price, 8)}`}>
              {!prices && <Badge sym={c.symbol} size={26} />}
              <b className="gap-sym">{c.symbol}</b>
              {prices ? <>
                <span>${fmt(c.price, 8, 2)}</span>
                <span>${fmt(c.check_price, 8, 2)}</span>
              </> : <>
                {pairs && (
                  <span className="gd-pair" aria-label={by ? `Agreed: ${by}` : "Sources"}>
                    {[0, 1, 2].map((k) => <i key={k} className={p && (p.price === k || p.check === k) ? "on" : ""} title={SOURCE_NAME[k]}>{SOURCE_TAG[k]}</i>)}
                  </span>
                )}
                <span className="gap-bar">
                  <span className={tone} style={{ width: `${Math.max(1.5, f * 100)}%` }} />
                  <i style={{ left: limitAt }} />
                </span>
              </>}
              <b className={`gap-val ${tone}`}>{(c.gap_bps / 100).toFixed(2)}%</b>
            </div>
          );
        })}
      </div>
      {pairs && !prices && (
        <div className="legend gd-key" aria-label="Price sources">
          {SOURCE.slice(0, 3).map((s, k) => <span key={s} title={SOURCE_NAME[k]}><i className="gd-chip">{SOURCE_TAG[k]}</i> {s}</span>)}
        </div>
      )}
    </div>
  );
}

/* ---------- the gap over time ---------- */
function GapHistory({ hist, now, live }: { hist: History | null; now: number; live: number | null }) {
  const [range, setRange] = useState<Range>("1W");
  const [hover, setHover] = useState<Pt | null>(null);
  const narrow = useNarrow();
  const series = useMemo(() => (hist ? gapSeries(hist) : []), [hist]);
  const data = useMemo(() => {
    if (!hist || series.length === 0) return null;
    // Offline, the archive's last sample stands in for now.
    const ref = live === null ? hist.t0 + (hist.n - 1) * hist.step : now;
    const from = ref - RANGES[range];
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
    if (live !== null && pts.length && now > pts.at(-1)!.t) {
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
    if (cur < ref) shade.push([cur, ref]);
    return { pts, shade, pass: open ? under / open : 1 };
  }, [hist, series, range, now, live]);
  if (!hist || !hist.checks) return null;
  const last = data && data.pts.length > 1 ? data.pts.at(-1)! : null;
  const shown = hover ?? last;
  const peak = data ? Math.max(...data.pts.map((q) => q.v)) : 0;
  const limit = gapLimit(now) / 100;
  return (
    <div className="card gd-hist">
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
      {data && shown && (
        <>
          <div className="gaphist-top">
            <div className="gd-stat">
              <small>{hover || live === null ? nyTime(shown.t, { date: true }) : "Now"}</small>
              <b className={shown.v > limit ? "down" : ""}>{shown.v.toFixed(2)}%</b>
            </div>
            <div className="gd-stat">
              <small>Peak · {range}</small>
              <b className={peak > limit ? "down" : ""}>{peak.toFixed(2)}%</b>
            </div>
            <div className="gd-stat" title="Share of open hours the gap was under the limit">
              <small>In limit while open</small>
              <b>{Math.round(data.pass * 100)}%</b>
            </div>
            <div className="legend">
              <span><i className="sw y" /> Gap</span>
              <span><i className="sw lim" /> Limit</span>
              <span><i className="sw hatch" /> Closed</span>
            </div>
          </div>
          <Chart key={range} unit="percent" pts={data.pts} shade={data.shade} hline={limit} floor color="var(--yellow)" height={narrow ? 140 : 180} up long={range !== "1D"} onHover={setHover} animKey={range} label="Largest gap between the two sources the guard used, over time" />
          <TimeScale pts={data.pts} day={range === "1D"} />
        </>
      )}
    </div>
  );
}

/** A card that starts folded: its header carries the summary, the detail opens on demand. */
function Fold({ head, label, children }: { head: ReactNode; label: string; children: ReactNode }) {
  return (
    <details className="card fold">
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
  "Old session", "All agree", "Coinbase off", "All apart", "Direct price read", "Back within 3%", "Silent 65s",
  "Coinbase down", "Over cap", "Over $200", "USDC $0.96", "Direct price read", "USDC $1", "Arbitrum rotated",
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
  const tally = new Map<string, { n: number; tone: string; icon: ReactNode }>(["Filled", "Held", "Skipped", "Refunded", "Refused"].map((w) => [w, { n: 0, tone: "", icon: null }]));
  for (const st of steps) {
    const o = outcome(st.got);
    const t = tally.get(o.word)!;
    tally.set(o.word, { n: t.n + 1, tone: o.tone, icon: o.icon });
  }
  for (const [w, t] of tally) if (!t.n) tally.delete(w);
  return (
    <Fold
      label="Tested on-chain"
      head={
        <Head
          icon={<FlaskConical size={18} />}
          title="Tested on-chain"
          right={
            <span className="gd-tally" aria-label={[...tally].map(([w, t]) => `${t.n} ${w}`).join(", ")}>
              {[...tally].map(([w, t]) => (
                <span key={w} className={t.tone} title={w}>
                  {t.icon}
                  <b>{t.n}</b>
                  <small>{w}</small>
                </span>
              ))}
            </span>
          }
        />
      }
    >
      <a className="src" href={contractUrl(scenarios.contracts.guard)} target="_blank" rel="noreferrer">
        Scripted guard · {nyTime(Date.parse(scenarios.ranAt) / 1000, { date: true })} <ExternalLink size={13} />
      </a>
      <ol className="proof">
        {steps.map((st, i) => {
          const o = outcome(st.got);
          const body = (
            <>
              <span className="proof-n">{i + 1}</span>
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
function Pipeline({ m, now }: { m: Market | null; now: number }) {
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
          <div className="node src" title={SOURCE_NAME[0]}>
            <b>Coinbase</b>
            <span>CB</span>
          </div>
          <div className="node src" title={SOURCE_NAME[1]}>
            <b>Binance</b>
            <span>BN</span>
          </div>
          <div className="node src" title={SOURCE_NAME[2]}>
            <b>Arbitrum</b>
            <span>AR</span>
          </div>
        </div>
        <div className="pipe-arrow">
          <i />
        </div>
        <div className="node relay" title="A relayer copies the prices to Stellar">
          <Server size={18} />
          <span>{m ? `Relayer · ${age(now - Number(m.nav.oldest_check))}` : "Relayer"}</span>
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
        <div className="node fill-node" title="The order fills">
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
