// The Guard tab: whether an order fills now, and if not, when. The verdict and the checks behind it,
// each stock's price gap, the market calendar read from the MarketClock contract, the gap over time
// with the closed hours shaded, the guard tested on-chain in a scripted run, and the contracts.
import { ReactNode, useEffect, useMemo, useState } from "react";
import { ArrowUpRight, Ban, CalendarDays, Check, ChevronDown, CircleDollarSign, Clock, ExternalLink, FlaskConical, History as HistoryIcon, Hourglass, Landmark, Minus, Moon, Orbit as OrbitIcon, Pause, Radio, Scale, Server, ShieldCheck, SkipForward, Timer, Undo2, X } from "lucide-react";
import { BLEND, C, DEPLOY, Market, NAMES, contractUrl, fmt, readSessions, txUrl } from "./chain";
import scenarios from "../../deployments/scenarios-testnet.json";
import { FILL_DELAY, Guard, History, RANGES, SOURCE, gapLimit, Range, age, gapSeries, inSession, loadHistory, nyMidnight, nyParts, nyTime, until, useNarrow } from "./lib";
import { isClosed, marketNotice, type MarketNotice } from "./marketStatus";
import { Head } from "./ui";
import { Badge, Pt } from "./viz";
import { GapChart, GapScale } from "./guardChart";

const MAX_AGE = DEPLOY.guard.max_age;
const DOLLAR_LIMIT = DEPLOY.guard.dollar.Checked.max_depeg_bps;
/** A duration that never breaks across lines ("1d 9h"). */
const nb = (s: string) => s.replace(/ /g, "\u00a0");

/* ---------- the bundled archive (web/public/history.json), read once for the whole page ---------- */
// The loading and offline pages show the archive before the app has it, so the page reads it itself.
let archive: Promise<History | null> | null = null;
let archived: History | null | undefined;
function useArchive(given: History | null) {
  const [h, setH] = useState<History | null | undefined>(archived);
  useEffect(() => {
    if (given || h !== undefined) return;
    let on = true;
    (archive ??= loadHistory().then((x) => (archived = x))).then((x) => on && setH(x));
    return () => {
      on = false;
    };
  }, [given, h]);
  return { hist: given ?? h ?? null, done: !!given || h !== undefined };
}
const lastSample = (h: History) => h.t0 + (h.n - 1) * h.step;
/** "Saved · Dec 18, 19:45 New York": data read from the bundled archive, not the chain. */
const savedAt = (h: History) => `Saved · ${nyTime(lastSample(h), { date: true })}`;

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
        <div className="grid2 guard-panels">
          {children}
          <Calendar hist={hist} now={now} />
        </div>
        <GapHistory hist={hist} now={now} live={null} />
        <Proof />
        <Pipeline m={null} now={now} />
      </div>
    </main>
  );
}

/** Before the first read: only the verdict and the live gaps wait for the chain. The calendar, the
 * archived gap chart, the scripted run and the contracts need no RPC, so they show at once. */
export function GuardSkeleton() {
  const now = Math.floor(Date.now() / 1000);
  return (
    <main className="view" aria-label="Loading">
      <div className="guard-tab gd-loading">
        <GuardHead />
        <div className="card gd-sk gd-sk-hero" aria-busy="true"><span className="sk sk-label" /><span className="sk sk-big" /><span className="sk sk-row" /></div>
        <div className="grid2 guard-panels">
          <div className="card gd-sk gd-sk-panel" aria-busy="true"><span className="sk sk-label" /><span className="sk sk-row" /><span className="sk sk-row" /><span className="sk sk-row" /></div>
          <Calendar hist={null} now={now} />
        </div>
        <GapHistory hist={null} now={now} live={null} />
        <Proof />
        <Pipeline m={null} now={now} />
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

/** The verdict as an outcome: does an order fill now, and if not, what has to happen first. */
function verdict(m: Market, now: number): MarketNotice {
  const limitBps = gapLimit(now);
  const notice = marketNotice(m, limitBps);
  const n = m.nav;
  const limit = `${limitBps / 100}%`;
  switch (notice.state) {
    case "paused":
      return { ...notice, detail: "New buys are off until the vault resumes." };
    case "closed": {
      const t = Number(n.next_open ?? 0);
      const opens = t > now ? `Opens ${nyTime(t).replace(" New York", "\u00a0New\u00a0York")} (in\u00a0${nb(until(t, now))}). ` : "";
      return { ...notice, detail: `${opens}Queued buys fill then, if two sources agree within ${limit}.` };
    }
    case "open":
      return { ...notice, title: "Orders fill now", detail: `All ${m.components.length} stocks priced within ${limit} by two sources.` };
  }
  const detail =
    n.blocked_by === 20 ? "A price feed changed hands. Orders fill once it's restored."
    : n.blocked_by === 19 ? `USDC is more than ${DOLLAR_LIMIT / 100}% off $1. Orders fill once it's back.`
    : n.blocked_by === 5 ? "Waiting for a fresh price. Orders fill once one arrives."
    : n.blocked_by === 9 && n.max_gap_bps > limitBps ? gapDetail(m, limit)
    : "Waiting for the price checks. Orders fill once they pass.";
  return { state: "held", title: "Orders on hold", detail };
}
function gapDetail(m: Market, limit: string) {
  const gap = `${(m.nav.max_gap_bps / 100).toFixed(2)}%`;
  const stock = m.components.find((c) => c.gap_bps === m.nav.max_gap_bps);
  return `${stock ? stock.symbol + " prices" : "Prices"} differ by ${gap} (limit ${limit}). Orders fill once back within ${limit}.`;
}

type Row = { k: string; v: string; of?: string; note?: string; tone: Tone; meter?: number; tip: string; dot?: string };

function Hero({ m, g, now }: { m: Market; g: Guard; now: number }) {
  const n = m.nav;
  const limit = gapLimit(now);
  const notice = verdict(m, now);
  const gap = n.max_gap_bps;
  const fresh = now - Number(n.oldest_check);
  const d = m.dollar;
  // Only checks that can fail are listed. While the market is closed the price checks do not run:
  // they say so, with no reading and no meter.
  const checks: Row[] = [
    g.open
      ? { k: "US market", v: "Open", note: `Closes in ${nb(until(Number(n.closes_at), now))}`, tone: "ok", tip: "US market hours, from the MarketClock contract" }
      : { k: "US market", v: "Closed", tone: "off", dot: "Closed", tip: "US market hours, from the MarketClock contract" },
    g.open
      ? { k: "Sources differ", v: `${(gap / 100).toFixed(2)}%`, of: `${limit / 100}%`, tone: g.gap, meter: gap / limit, tip: `Largest gap between the two sources that price a stock · limit ${limit / 100}%` }
      : { k: "Sources differ", v: `${(gap / 100).toFixed(2)}%`, note: "last check", tone: "off", tip: "Largest gap at the last check. The guard checks again when the market opens" },
    g.open
      ? { k: "Price age", v: age(fresh), of: `${MAX_AGE / 60}m`, tone: g.fresh, meter: fresh / MAX_AGE, tip: `Age of the last confirmed price · limit ${MAX_AGE / 60}m` }
      : { k: "Price age", v: "", note: "Checked at open", tone: "off", tip: "The guard checks prices while the market is open" },
  ];
  if (d) checks.push({ k: "USDC off $1", v: `${(d.depeg_bps / 100).toFixed(2)}%`, of: `${DOLLAR_LIMIT / 100}%`, tone: d.depeg_bps > DOLLAR_LIMIT ? "bad" : "ok", meter: d.depeg_bps / DOLLAR_LIMIT, tip: `USDC on Reflector's oracle: $${(Number(d.price) / 1e8).toFixed(4)} · limit ${DOLLAR_LIMIT / 100}% from $1` });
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
        {/* the page's one yellow action: buy when orders fill, otherwise practise while they wait */}
        <div className="gd-acts">
          {notice.state === "open" ? <a className="gd-cta" href="#market">Buy sMAG7</a> : notice.state === "paused" ? <a className="gd-cta" href="#demo">Practice</a> : <a className="gd-cta" href="#market">Queue a buy</a>}
          <a className="text-link" href="#studio/proof">Proof center <ArrowUpRight size={15} /></a>
        </div>
      </div>
      <ul className="gd-checks" aria-label="Guard checks">
        {checks.map((c) => (
          <li key={c.k} className={`gd-check ${c.tone}${c.meter !== undefined && c.tone !== "off" ? "" : " bare"}`} title={c.tip}>
            <span className="gd-dot" role="img" aria-label={c.dot ?? (c.tone === "ok" ? "Pass" : c.tone === "bad" ? "Fail" : c.tone === "warn" ? "Waiting" : "Not checked")}>{TONE_ICON[c.tone]}</span>
            <span className="gd-k">{c.k}</span>
            <span className="gd-v">
              {c.v && <b>{c.v}</b>}
              {c.of && <small> / {c.of}</small>}
              {c.note && <small className="gd-note"> {c.note}</small>}
            </span>
            {c.meter !== undefined && c.tone !== "off" && (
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
type Day = { t: number; d: number; m: number; open: [number, number][]; kind: "open" | "weekend" | "holiday" | "early" | "unknown"; past: boolean; today: boolean };
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** NYSE holidays that fall on a fixed date, named in their cell. The red cell itself comes from the
 * MarketClock contract (a weekday with no session); this only gives it a name. */
const FIXED_HOLIDAY: Record<string, string> = { "1-1": "New Year", "6-19": "Juneteenth", "7-4": "July 4", "12-25": "Christmas" };
// The calendar's sessions, kept across the loading, live and offline pages so the grid never blanks.
let sessionCache: { start: number; s: [number, number][]; live: boolean } | null = null;
let lateFor = -1;
let sessionRead: { start: number; p: Promise<[number, number][]> } | null = null;
const READ_TIMEOUT = 4000;

function Calendar({ hist: given, now }: { hist: History | null; now: number }) {
  const { hist, done } = useArchive(given);
  const today = nyParts(now);
  const todayStart = nyMidnight(today.y, today.m, today.d);
  const wd0 = new Date(Date.UTC(today.y, today.m - 1, today.d)).getUTCDay();
  // Whole weeks: this one (days gone by are dimmed) and the next two.
  const start = nyMidnight(...ymdAfter(today.y, today.m, today.d, -wd0));
  const cached = sessionCache?.start === start ? sessionCache : null;
  const [read, setRead] = useState<{ s: [number, number][]; live: boolean } | null>(cached);
  const [late, setLate] = useState(lateFor === start);
  useEffect(() => {
    if (sessionCache?.start === start && sessionCache.live) return;
    let on = true;
    const giveUp = () => {
      lateFor = start;
      if (on) setLate(true);
    };
    // The contract read can take long on a slow network: after 4 s the archive stands in until it answers.
    const timer = setTimeout(giveUp, READ_TIMEOUT);
    // A remount while the read is still running joins it instead of starting over.
    if (sessionRead?.start !== start) {
      const p = readSessions(start - 86400, start + 22 * 86400);
      sessionRead = { start, p };
      p.then((s) => { sessionCache = { start, s, live: true }; }, () => { if (sessionRead?.p === p) sessionRead = null; });
    }
    sessionRead.p
      .then(() => {
        if (on && sessionCache?.start === start) setRead(sessionCache);
      })
      .catch(giveUp)
      .finally(() => clearTimeout(timer));
    return () => {
      on = false;
      clearTimeout(timer);
    };
  }, [start]);
  const fallback = late && done ? { s: hist?.sessions ?? [], live: false } : null;
  const shown = read ?? fallback;
  const sessions = shown?.s ?? null;
  const live = !!shown?.live;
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
      out.push({ t, d: p.d, m: p.m, open, kind, past: t < todayStart, today: t === todayStart });
    }
    return out;
  }, [sessions, start, todayStart, live]);
  const nowF = (now - todayStart) / 86400;
  const first = nyParts(start + 43200);
  const last = nyParts(start + 20 * 86400 + 43200);
  const span = `${MON[first.m - 1]} ${first.d} – ${MON[last.m - 1]} ${last.d}`;
  return (
    <div className="card cal">
      <Head
        icon={<CalendarDays size={18} />}
        title="Market hours"
        right={
          <a className="src" href={contractUrl(C.clock)} target="_blank" rel="noreferrer" aria-label="MarketClock contract">
            {live ? <span className="dot-live" /> : null} MarketClock <ExternalLink size={12} />
          </a>
        }
      />
      <p className="gd-sub">
        {span} · {sessions && !live && hist ? savedAt(hist) : "New York time"}
      </p>
      {!sessions ? (
        <div className="cal-grid skel" />
      ) : (
        <div className="cal-grid">
          {["S", "M", "T", "W", "T", "F", "S"].map((w, i) => (
            <span key={i} className="cal-wd" aria-hidden>
              {w}
            </span>
          ))}
          {days.map((d, i) => {
            const label = `${d.today ? "Today · " : ""}${MON[d.m - 1]} ${d.d} · ${d.kind === "holiday" ? (FIXED_HOLIDAY[`${d.m}-${d.d}`] ?? "Holiday") + ", closed" : d.kind === "early" ? "Closes 13:00" : d.kind === "weekend" ? "Weekend" : d.kind === "unknown" ? "Not in the saved history" : "Open"}`;
            const newMonth = i > 0 && d.d === 1;
            return (
              <div key={d.t} className={`cal-day ${d.kind}${d.today ? " today" : ""}${d.past ? " past" : ""}`} aria-label={label} role="img">
                <b>{newMonth && <span className="cal-mo">{MON[d.m - 1]} </span>}{d.d}</b>
                <span className="cal-bar">
                  {d.open.map(([a, b], k) => (
                    <i key={k} style={{ left: `${a * 100}%`, width: `${(b - a) * 100}%` }} />
                  ))}
                  {d.today && nowF >= 0 && nowF <= 1 && <em style={{ left: `${nowF * 100}%` }} />}
                </span>
                <small>
                  {d.kind === "holiday" ? "Off"
                    : d.kind === "early" ? "13:00"
                    : d.today ? "Today" : " "}
                </small>
              </div>
            );
          })}
        </div>
      )}
      <div className="legend cal-legend">
        <span><i className="sw cal-open" /> Open</span>
        <span><i className="sw cal-hol" /> Holiday</span>
        <span><i className="sw cal-early" /> Early close</span>
        <span><i className="sw cal-now" /> Now</span>
      </div>
    </div>
  );
}
function ymdAfter(y: number, m: number, d: number, n: number): [number, number, number] {
  const x = new Date(Date.UTC(y, m - 1, d + n));
  return [x.getUTCFullYear(), x.getUTCMonth() + 1, x.getUTCDate()];
}

/* ---------- each stock's price gap now ---------- */
function GapNow({ m, now }: { m: Market; now: number }) {
  const [prices, setPrices] = useState(false);
  const closed = isClosed(m.nav);
  const limit = gapLimit(now);
  const scale = Math.max(limit * 1.5, ...m.components.map((c) => c.gap_bps));
  const limitAt = `${(limit / scale) * 100}%`;
  const src = m.sources;
  // The pair of sources most stocks are priced by; only a stock priced by another pair names its own.
  const shared = useMemo(() => {
    if (!src?.length) return null;
    const count = new Map<string, number>();
    for (const p of src) if (p.price < 3 && p.check < 3) count.set(`${p.price}-${p.check}`, (count.get(`${p.price}-${p.check}`) ?? 0) + 1);
    const top = [...count].sort((a, b) => b[1] - a[1])[0];
    if (!top) return null;
    const [price, check] = top[0].split("-").map(Number);
    return { price, check, spare: [0, 1, 2].find((k) => k !== price && k !== check) };
  }, [src]);
  const pairOf = (i: number) => src?.[i];
  const differs = (i: number) => {
    const p = pairOf(i);
    return !!(p && shared && (p.price !== shared.price || p.check !== shared.check));
  };
  return (
    <div className={"card gd-agree" + (closed ? " closed" : "")}>
      <Head icon={<Scale size={18} />} title="Price gap by stock" right={
        <button className="gap-switch" aria-pressed={prices} onClick={() => setPrices(!prices)}>
          {prices ? "Show gap bars" : "Compare source prices"}
        </button>
      } />
      {shared && (
        <p className="gd-sub">
          {closed && <>Last prices · </>}{SOURCE[shared.price]} vs {SOURCE[shared.check]} · two must agree
          {shared.spare !== undefined && !closed && <> · {SOURCE[shared.spare]} on standby</>}
        </p>
      )}
      {prices ? (
        <div className="gap-labels"><span>Stock</span><span>{shared ? SOURCE[shared.price] : "Price"}</span><span>{shared ? SOURCE[shared.check] : "Check"}</span><span>Gap</span></div>
      ) : (
        <div className="gd-axis" aria-hidden>
          <span />
          <span className="gd-axis-bar"><em style={{ left: limitAt }}>{limit / 100}% limit</em></span>
          <span>Gap</span>
        </div>
      )}
      <div className={"gaps" + (prices ? " prices" : "")}>
        {m.components.map((c, i) => {
          const p = pairOf(i);
          const over = c.gap_bps > limit;
          const other = differs(i);
          const f = Math.min(1, c.gap_bps / scale);
          const tone = over ? "bad" : c.gap_bps > limit / 2 ? "warm" : "ok";
          const note = over ? "Held" : other && p ? `${SOURCE[p.price]} vs ${SOURCE[p.check]}` : null;
          return (
            <div key={c.symbol} className={"gap-row" + (note && !prices ? " noted" : "")} title={`${NAMES[c.symbol]}: ${p ? SOURCE[p.price] : "price"} $${fmt(c.price, 8)} · ${p ? SOURCE[p.check] : "check"} $${fmt(c.check_price, 8)}`}>
              {!prices && <Badge sym={c.symbol} size={26} />}
              <b className="gap-sym">{c.symbol}</b>
              {prices ? <>
                <span>${fmt(c.price, 8, 2)}{other && p && <small className="gd-by">{SOURCE[p.price]}</small>}</span>
                <span>${fmt(c.check_price, 8, 2)}{other && p && <small className="gd-by">{SOURCE[p.check]}</small>}</span>
              </> : <>
                <span className="gap-bar">
                  <span className={tone} style={{ width: `${Math.max(1.5, f * 100)}%` }} />
                  <i style={{ left: limitAt }} />
                </span>
              </>}
              <b className={`gap-val ${tone}`}>{(c.gap_bps / 100).toFixed(2)}%</b>
              {note && !prices && <small className={"gd-row-note" + (over ? " bad" : "")}>{note}</small>}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ---------- the gap over time ---------- */
function GapHistory({ hist: given, now, live }: { hist: History | null; now: number; live: number | null }) {
  const { hist, done } = useArchive(given);
  const [range, setRange] = useState<Range>("1W");
  const [hover, setHover] = useState<Pt | null>(null);
  const narrow = useNarrow();
  const series = useMemo(() => (hist ? gapSeries(hist) : []), [hist]);
  const data = useMemo(() => {
    if (!hist || series.length === 0) return null;
    // Offline or loading, the archive's last sample stands in for now.
    const ref = live === null ? lastSample(hist) : now;
    const from = ref - RANGES[range];
    const pts: Pt[] = [];
    let open = 0;
    let under = 0;
    let peak = -1;
    const add = (t: number, v: number) => {
      pts.push({ t, v });
      // The first sample at an open still carries the closed-market price: count a sample as open
      // only when the one before it was too.
      if (inSession(hist.sessions, t) && inSession(hist.sessions, t - hist.step)) {
        open++;
        if (v <= gapLimit(t) / 100) under++;
        peak = Math.max(peak, v);
      }
    };
    for (let i = 0; i < hist.n; i++) {
      const t = hist.t0 + i * hist.step;
      if (t >= from) add(t, series[i]);
    }
    // End on the gap the guard sees now, so the headline matches the card above. More than two
    // samples after the archive, it is a lone point: no line is drawn through the hours between.
    if (live !== null && pts.length && now > pts.at(-1)!.t) add(now, live);
    return { pts, pass: open ? under / open : null, peak: open ? peak : null };
  }, [hist, series, range, now, live]);
  if (done && (!hist || !hist.checks)) return null;
  const last = data && data.pts.length > 1 ? data.pts.at(-1)! : null;
  const shown = hover ?? last;
  const limit = gapLimit(now) / 100;
  const shownOpen = !!(hist && shown && inSession(hist.sessions, shown.t));
  return (
    <div className="card gd-hist">
      <Head
        icon={<HistoryIcon size={18} />}
        title="Gap over time"
        right={
          <div className="ranges sm" role="tablist" aria-label="Range">
            {(Object.keys(RANGES) as Range[]).map((x) => (
              <button key={x} role="tab" aria-selected={range === x} className={range === x ? "on" : ""} onClick={() => { setHover(null); setRange(x); }}>
                {x}
              </button>
            ))}
          </div>
        }
      />
      {/* the same line live and saved, so the card keeps its height when the chain answers */}
      <p className="gd-sub">{!hist ? "\u00a0" : live === null ? savedAt(hist) : `Largest gap of the ${Object.keys(hist.prices).length} stocks`}</p>
      {data && shown && hist ? (
        <>
          <div className="gaphist-top">
            <div className="gd-stat">
              <small>{hover || live === null ? nyTime(shown.t, { date: true }) : shownOpen ? "Now" : "After close"}</small>
              <b className={!shownOpen ? "off" : shown.v > limit ? "down" : ""}>{shown.v.toFixed(2)}%</b>
            </div>
            <div className="gd-stat" title="Largest gap while the market was open, in this range">
              <small>Peak while open</small>
              <b className={data.peak !== null && data.peak > limit ? "down" : ""}>{data.peak === null ? "–" : `${data.peak.toFixed(2)}%`}</b>
            </div>
            <div className="gd-stat" title="Share of open hours the gap was under the limit">
              <small>In limit while open</small>
              <b>{data.pass === null ? "–" : data.pass === 1 ? "100%" : `${(Math.floor(data.pass * 1000) / 10).toFixed(1)}%`}</b>
            </div>
            <div className="legend">
              <span><i className="sw y" /> Open</span>
              <span><i className="sw hatch" /> Closed</span>
              <span><i className="sw lim" /> Limit</span>
            </div>
          </div>
          <GapChart key={range} pts={data.pts} open={hist.sessions} step={hist.step} hline={limit} height={narrow ? 140 : 180} onHover={setHover} animKey={range} label="Largest gap between the two sources the guard used, over time" />
          <GapScale pts={data.pts} day={range === "1D"} />
        </>
      ) : (
        <div className="gd-hist-wait" aria-busy="true"><span className="sk" /></div>
      )}
    </div>
  );
}

/** A card that starts folded: its header carries the summary, the detail opens on demand. */
function Fold({ head, label, children, className = "" }: { head: ReactNode; label: string; children: ReactNode; className?: string }) {
  return (
    <details className={"card fold " + className}>
      <summary aria-label={label}>
        {head}
        <ChevronDown size={18} className="fold-chev" aria-hidden />
      </summary>
      {children}
    </details>
  );
}

/* ---------- the guard tested on-chain (npm run scenarios) ---------- */
// What each scripted step did, in plain words; the outcome is the icon.
const STEP_LABEL = [
  "Price from before the open", "All sources agree", "Coinbase 10% off", "All three apart", "Another app asks", "Back within 3%",
  "No price for 65s", "Coinbase down", "Over the holding cap", "$250 order", "USDC at $0.96", "Another app asks", "USDC back at $1",
  "Arbitrum feed swapped", "Binance feed swapped", "Feeds restored",
];

type Outcome = { icon: ReactNode; tone: string; word: string };
function outcome(got: string): Outcome {
  if (got.startsWith("held")) return { icon: <Pause size={16} />, tone: "o", word: "Held" };
  if (got.startsWith("filled")) return { icon: <Check size={16} />, tone: "g", word: "Filled" };
  if (got.startsWith("skipped")) return { icon: <SkipForward size={16} />, tone: "m", word: "Skipped" };
  if (got.startsWith("refunded")) return { icon: <Undo2 size={16} />, tone: "o", word: "Refunded" };
  return { icon: <Ban size={16} />, tone: "r", word: "Refused" };
}

function Proof() {
  const steps = scenarios.steps;
  const ok = steps.filter((s) => s.ok).length;
  const tally = new Map<string, { n: number; o: Outcome }>(["Filled", "Held", "Refunded", "Refused", "Skipped"].map((w) => [w, { n: 0, o: outcome(w.toLowerCase()) }]));
  for (const st of steps) {
    const o = outcome(st.got);
    tally.set(o.word, { n: (tally.get(o.word)?.n ?? 0) + 1, o });
  }
  return (
    <Fold
      label={`Tested on-chain: ${ok} of ${steps.length} as expected`}
      className="gd-proof"
      head={
        <Head
          icon={<FlaskConical size={18} />}
          title="Tested on-chain"
          right={
            <span className={"gd-pass" + (ok === steps.length ? "" : " bad")}>
              {ok === steps.length ? <Check size={15} strokeWidth={3} /> : <X size={15} strokeWidth={3} />}
              {ok}/{steps.length} as expected
            </span>
          }
        />
      }
    >
      <div className="gd-proof-top">
        <a className="src" href={contractUrl(scenarios.contracts.guard)} target="_blank" rel="noreferrer">
          Scripted guard · {nyTime(Date.parse(scenarios.ranAt) / 1000, { date: true })} <ExternalLink size={13} />
        </a>
        <span className="gd-tally" aria-label={[...tally].filter(([, t]) => t.n).map(([w, t]) => `${t.n} ${w}`).join(", ")}>
          {[...tally].filter(([, t]) => t.n).map(([w, t]) => (
            <span key={w} className={t.o.tone}>
              {t.o.icon}
              <b>{t.n}</b> {w}
            </span>
          ))}
        </span>
      </div>
      <ol className="proof">
        {steps.map((st, i) => {
          const o = outcome(st.got);
          const want = outcome(st.expect);
          const body = (
            <>
              <span className="proof-n">{i + 1}</span>
              <span className={`proof-ico ${o.tone}`}>{o.icon}</span>
              <b>{STEP_LABEL[i] ?? st.step}</b>
              <small className="proof-er">
                <span>Expected {want.word.toLowerCase()}</span> → <span className={st.ok ? "hit" : "miss"}>{o.word} {st.ok ? <Check size={13} strokeWidth={3} aria-label="as expected" /> : <X size={13} strokeWidth={3} aria-label="not as expected" />}</span>
              </small>
              {st.tx ? <ArrowUpRight size={15} className="proof-go" aria-label="Transaction" /> : null}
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
  const SRC_TIP = [
    "Coinbase: Chainlink's feed of Coinbase's stock tokens on Base",
    "Binance: Binance's stock-token market",
    "Arbitrum: Chainlink's US stock feed on Arbitrum",
  ];
  return (
    <Fold label="How it works" className="gd-how" head={<Head icon={<Server size={18} />} title="How it works" />}>
      <div className="pipe" aria-label="Three price sources, copied by a relayer; two must agree before an order fills">
        <div className="pipe-src">
          {SOURCE.slice(0, 3).map((s, k) => (
            <div key={s} className="node src" title={SRC_TIP[k]}>
              <b>{s}</b>
            </div>
          ))}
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
