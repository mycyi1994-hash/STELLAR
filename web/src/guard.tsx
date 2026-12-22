// The Guard tab: whether a lending app gets prices now, and if not, why. The verdict and the checks
// behind it, each stock's gap, the market calendar read from the MarketClock contract, the gap over
// time with the closed hours shaded, the guard tested on-chain, and the evidence (Evidence.tsx).
import { ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, ArrowUpRight, Ban, CalendarDays, Check, ChevronDown, ExternalLink, FlaskConical, History as HistoryIcon, Hourglass, Minus, Moon, Pause, Scale, ShieldCheck, Undo2, X } from "lucide-react";
import { C, DEPLOY, Market, NAMES, contractUrl, fmt, readSessions, txUrl } from "./chain";
import scenarios from "../../deployments/scenarios-testnet.json";
import { FLOOR_USD, Guard, HOURS, History, RANGES, SOURCE, SOURCE_NAME, gapLimit, Range, gapSeries, inSession, loadHistory, nyMidnight, nyParts, nyTime, regularHours, until, useNarrow } from "./lib";
import { Head } from "./ui";
import { Badge, Pt } from "./viz";
import { sessionPart } from "./chartTime";
import { GapChart, GapScale } from "./guardChart";
import { BlendPool } from "./blend";
import { MoreGuards, RelayerRecord } from "./moreGuards";
import { Evidence } from "./Evidence";
import ERRORS from "./guardErrors";

const MAX_AGE = DEPLOY.guard.max_age;
const DOLLAR_LIMIT = DEPLOY.guard.dollar.Checked.max_depeg_bps;
/** A duration that never breaks across lines ("1d 9h"). */
const nb = (s: string) => s.replace(/ /g, "\u00a0");
/** A price age in seconds or minutes ("45 s", "5 min"), hours past one hour ("2 h"). */
const ageIn = (s: number) => {
  s = Math.max(0, Math.floor(s));
  return s < 60 ? `${s}\u00a0s` : s < 3600 ? `${Math.floor(s / 60)}\u00a0min` : `${Math.floor(s / 3600)}\u00a0h`;
};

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
/** The app's one stale stamp, "As of Thu 01:00 New York", for data read from the bundled archive, not
 * the chain. Past six days a weekday alone would mislead, so the date is named instead. */
const savedAt = (h: History) => {
  const t = lastSample(h);
  return `As of ${nyTime(t, { date: Date.now() / 1000 - t > 6 * 86400 })}`;
};

/** What "confirmed" means, under the row that counts its age: the price's own age is "Signed at". */
const CONFIRMED = "A watcher's key said it is still Chainlink's newest";
/** The heads of the two price columns in Prices now, by source: who signs, and which feed. */
const HEADS: [string, string][] = [["Chainlink", "Coinbase feed"], ["Binance", "not signed"], ["Chainlink", "Arbitrum feed"]];
/** "Mon 15:55": when Chainlink's nodes signed a price, in New York. A week or older names its date. */
const signedAt = (t: bigint, now: number) => (t > 0n ? nyTime(Number(t), { date: now - Number(t) > 6 * 86400 }).replace(" New York", "") : "–");
/** The column heads of Prices now. Before the sources are known, the two price columns are unnamed. */
function PriceHeads({ price, check }: { price?: number; check?: number }) {
  const head = (k: number | undefined, none: string) => {
    const [a, b] = k !== undefined && HEADS[k] ? HEADS[k] : [none, "\u00a0"];
    return <span>{a}<small>{b}</small></span>;
  };
  return (
    <div className="gap-labels">
      <span>Stock</span>{head(price, "Price")}<span>Signed at<small>New York</small></span>{head(check, "Check")}<span>Gap</span>
    </div>
  );
}

/** The page title, shared by the live, offline and loading Guard pages. */
function GuardHead() {
  return (
    <header className="gd-head">
      <h1>Price guard</h1>
      <p>A stock price, or the reason there is none.</p>
    </header>
  );
}

/** `#guard/proof`, `#guard/code`, `#guard/tests` and `#guard/blend` open Guard at that card. */
function useSection() {
  const ref = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState(() => location.hash.split("/")[1] ?? "");
  useEffect(() => {
    const on = () => setAt(location.hash.split("/")[1] ?? "");
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);
  useEffect(() => {
    if (!at) return;
    // After the app's own scroll to the top.
    const t = setTimeout(() => ref.current?.querySelector(`#g-${CSS.escape(at)}`)?.scrollIntoView({ block: "start" }), 60);
    return () => clearTimeout(t);
  }, [at]);
  return { ref, at };
}

export function GuardTab({ m, g, hist, now }: { m: Market; g: Guard; hist: History | null; now: number }) {
  const { ref, at } = useSection();
  return (
    <div className="guard-tab" ref={ref}>
      <GuardHead />
      <Hero m={m} g={g} now={now} />
      <div className="grid2 guard-panels">
        <GapNow m={m} now={now} />
        <Calendar hist={hist} now={now} />
      </div>
      <BlendPool />
      <MoreGuards />
      <GapHistory hist={hist} now={now} live={maxGap(m) === null ? null : maxGap(m)! / 100} />
      <RelayerRecord />
      <Proof open={at === "tests"} />
      <Evidence />
    </div>
  );
}

/** Stellar testnet unreachable: what needs no network still shows. The calendar and the gap
 * archive come from the bundled history file, the tests and the contracts are static.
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
        <RelayerRecord />
        <Proof />
        <Evidence />
      </div>
    </main>
  );
}

/** Before the first read: only the price checks and the live gaps wait for the chain. Whether the
 * market is open, and when it opens, comes from the calendar (the contract read if it has landed,
 * else the bundled archive), so the verdict shows at once. */
export function GuardSkeleton({ hist = null, now: given }: { hist?: History | null; now?: number } = {}) {
  const now = given ?? Math.floor(Date.now() / 1000);
  const [note, setNote] = useState("");
  useEffect(() => {
    const a = setTimeout(() => setNote("Connecting to Stellar testnet…"), 2000);
    const b = setTimeout(() => setNote("Stellar testnet is slow · still trying"), 10000);
    return () => {
      clearTimeout(a);
      clearTimeout(b);
    };
  }, []);
  return (
    <main className="view" aria-label="Loading">
      <div className="guard-tab gd-loading">
        <GuardHead />
        <SkHero hist={hist} now={now} />
        <div className="grid2 guard-panels">
          <SkGaps note={note} />
          <Calendar hist={null} now={now} />
        </div>
        <BlendPool />
        <MoreGuards />
        <GapHistory hist={null} now={now} live={null} />
        <RelayerRecord />
        <Proof />
        <Evidence />
      </div>
    </main>
  );
}

/** The loading verdict: the market's state from the calendar, the price checks still waiting. Same
 * shape as the live hero, so nothing moves when the chain answers. Unknown hours keep the plain skeleton. */
function SkHero({ hist: given, now }: { hist: History | null; now: number }) {
  const { hist } = useArchive(given);
  const s = sessionCache?.live ? sessionCache.s : hist?.sessions;
  const known = !s ? -1 : sessionCache?.live ? Infinity : Math.max(0, ...s.map(([, b]) => b));
  if (!s || now >= known) {
    return <div className="card gd-sk gd-sk-hero" aria-busy="true"><span className="sk sk-label" /><span className="sk sk-big" /><span className="sk sk-row" /></div>;
  }
  const cur = s.find(([a, b]) => now >= a && now < b);
  const next = Math.min(...s.map(([a]) => a).filter((a) => a > now));
  const wait = <span className="sk sk-val" />;
  return (
    <section className="card hero gd-hero" data-state={cur ? "ok" : "off"} aria-label="Price guard status" aria-busy="true">
      <div className="gd-verdict">
        <div className="hero-word">
          <span className="gd-mark" aria-hidden>{cur ? <ShieldCheck size={30} /> : <Moon size={28} />}</span>
          <b>{cur ? "Checking prices" : "No price"}</b>
        </div>
        <p className="guard-reason">{cur ? "The market is open." : closedDetail(next, now)}</p>
        <Acts />
      </div>
      <ul className="gd-checks" aria-label="Checking prices…">
        <li className={`gd-check ${cur ? "ok" : "off bare"}`}>
          <span className="gd-dot" role="img" aria-label={cur ? "Pass" : "Closed"}>{TONE_ICON[cur ? "ok" : "off"]}</span>
          <span className="gd-k">US market</span>
          <span className="gd-v"><b>{cur ? sessionPart(now) : "Closed"}</b>{cur && <small className="gd-note"> market open until {nyTime(cur[1]).replace(" New York", "")}</small>}</span>
          {cur && <small className="gd-under">{HOURS}</small>}
        </li>
        {["Largest gap", "Last confirmed"].map((k) => (
          <li key={k} className={"gd-check off" + (cur ? "" : " bare")}>
            <span className="gd-dot" role="img" aria-label="Checking">{TONE_ICON.off}</span>
            <span className="gd-k">{k}</span>
            <span className="gd-v">{wait}{!cur && <small className="gd-note sk-hold" aria-hidden>{"\u00a0"}</small>}</span>
            {cur && k === "Last confirmed" && <small className="gd-under">{CONFIRMED}</small>}
            {cur && <span className="gd-meter" aria-hidden />}
          </li>
        ))}
        <li className="gd-check off">
          <span className="gd-dot" role="img" aria-label="Checking">{TONE_ICON.off}</span>
          <span className="gd-k">USDC vs $1</span>
          <span className="gd-v">{wait}</span>
          <span className="gd-meter" aria-hidden />
        </li>
      </ul>
    </section>
  );
}

/** The loading gaps card: the live card's own frame (title, a row per stock, the sources), so it keeps
 * its height at every width; the values and bars wait for the chain, and the sub-line says why. */
function SkGaps({ note }: { note: string }) {
  return (
    <div className="card gd-agree gd-sk-gaps" aria-busy="true">
      <Head icon={<Scale size={18} />} title="Prices now" right={<button className="gap-switch" disabled>Show gap bars</button>} />
      <p className="gd-sub sk-note" role="status">{note || "\u00a0"}</p>
      <PriceHeads />
      <div className="gaps prices">
        {Object.keys(NAMES).map((sym) => (
          <div key={sym} className="gap-row">
            <b className="gap-sym">{sym}</b>
            {[0, 1, 2, 3].map((k) => <span key={k} className="gap-val"><span className="sk sk-val" /></span>)}
          </div>
        ))}
      </div>
      <Sources />
    </div>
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

/** Why the guard gives no prices now: its error code, or 0. */
export const reasonOf = (m: Market) => m.verdict?.reason ?? m.nav.blocked_by;
/** The largest gap of the seven, or null when a stock has no two prices to compare. */
const maxGap = (m: Market) => readable(m.verdict?.max_gap_bps ?? m.nav.max_gap_bps);
const readable = (bps: number) => (bps < 10_000 ? bps : null);
const gapText = (bps: number) => (readable(bps) === null ? "–" : `${(bps / 100).toFixed(2)}%`);

/** What an app that asks the guard for the seven prices is told, in words. */
function verdict(m: Market, now: number): { title: string; detail: string; tone: Tone; code: number } {
  const code = reasonOf(m);
  const limit = `${gapLimit(now) / 100}%`;
  if (m.nav.state !== 0 || code === 4) return { title: "No price", detail: closedDetail(Number(m.nav.next_open ?? 0), now), tone: "off", code: 4 };
  switch (code) {
    case 0:
      return { title: "Prices available", detail: `${m.components.length} stocks, each within ${limit} of a second source.`, tone: "ok", code };
    case 5:
      return { title: "No price", detail: `A price was not confirmed in the last ${MAX_AGE / 60} minutes.`, tone: "warn", code };
    case 9:
      return { title: "No price", detail: gapDetail(m, limit), tone: "warn", code };
    case 19:
      return { title: "No price", detail: `USDC is more than ${DOLLAR_LIMIT / 100}% off $1.`, tone: "warn", code };
    case 24:
      return { title: "No price", detail: "The calendar says open, but no price has moved yet.", tone: "warn", code };
    default:
      return { title: "No price", detail: "The price checks have not passed.", tone: "warn", code };
  }
}
function closedDetail(t: number, now: number) {
  const opens = t > now ? ` It opens ${nyTime(t).replace(" New York", "\u00a0New\u00a0York")} (in\u00a0${nb(until(t, now))}).` : "";
  return `The US market is closed.${opens}`;
}
function gapDetail(m: Market, limit: string) {
  const worst = m.components.reduce((a, c) => (c.gap_bps > a.gap_bps ? c : a));
  return `${worst.symbol} sources are ${gapText(worst.gap_bps)} apart, more than ${limit}.`;
}
/** The page's one yellow action, and the way to the evidence. */
function Acts() {
  return (
    <div className="gd-acts">
      <a className="gd-cta" href="#build">Use it in your contract</a>
      <a className="text-link" href="#guard/proof">Check it yourself <ArrowRight size={15} aria-hidden /></a>
    </div>
  );
}

type Row = { k: string; v: string; of?: string; note?: string; under?: string; tone: Tone; meter?: number; dot?: string };

function Hero({ m, g, now }: { m: Market; g: Guard; now: number }) {
  const n = m.nav;
  const limit = gapLimit(now);
  const { title, detail, tone: state, code } = verdict(m, now);
  const gap = maxGap(m) ?? 0;
  const fresh = now - Number(m.verdict?.oldest_confirmed ?? n.oldest_check);
  const d = m.dollar;
  // Only checks that can fail are listed. Closed, the price checks do not run: they show the last reading against its limit, greyed, with no meter.
  // Every fact is in the row's own text (touch has no tooltips).
  const checks: Row[] = [
    g.open
      ? { k: "US market", v: sessionPart(now), note: `market open until ${nyTime(Number(n.closes_at)).replace(" New York", "")}`, under: HOURS, tone: "ok" }
      : { k: "US market", v: "Closed", tone: "off", dot: "Closed" },
    g.open
      ? { k: "Largest gap", v: maxGap(m) === null ? "–" : gapText(gap), of: `${limit / 100}%`, tone: g.gap, meter: gap / limit }
      : { k: "Largest gap", v: maxGap(m) === null ? "–" : gapText(gap), of: `${limit / 100}%`, note: "last check", tone: "off" },
    g.open
      ? { k: "Last confirmed", v: ageIn(fresh), of: `${MAX_AGE / 60}\u00a0min`, under: CONFIRMED, tone: g.fresh, meter: fresh / MAX_AGE }
      : { k: "Last confirmed", v: ageIn(fresh), note: "checked at open", tone: "off" },
  ];
  if (d) checks.push({ k: "USDC", v: `$${(Number(d.price) / 1e8).toFixed(4)}`, of: `$1\u00a0±\u00a0${DOLLAR_LIMIT / 100}%`, tone: d.depeg_bps > DOLLAR_LIMIT ? "bad" : "ok", meter: d.depeg_bps / DOLLAR_LIMIT });
  if (code === 24) checks[0] = { k: "US market", v: "No trades", tone: "bad" };
  const big = state === "ok" ? <ShieldCheck size={30} /> : state === "off" ? <Moon size={28} /> : <Hourglass size={28} />;
  return (
    <section className={`card hero gd-hero ${g.tone}`} data-state={state} aria-label="Price guard status">
      <div className="gd-verdict">
        <div className="hero-word">
          <span className="gd-mark" aria-hidden>{big}</span>
          <b>{title}</b>
        </div>
        <p className="guard-reason">{detail}{code !== 0 && <> <code className="gd-code">Error {code} · {ERRORS[code] ?? "Unknown"}</code></>}</p>
        <Acts />
      </div>
      <ul className="gd-checks" aria-label="Guard checks">
        {checks.map((c) => (
          <li key={c.k} className={`gd-check ${c.tone}${c.under || (c.meter !== undefined && c.tone !== "off") ? "" : " bare"}`}>
            <span className="gd-dot" role="img" aria-label={c.dot ?? (c.tone === "ok" ? "Pass" : c.tone === "bad" ? "Fail" : c.tone === "warn" ? "Waiting" : "Not checked")}>{TONE_ICON[c.tone]}</span>
            <span className="gd-k">{c.k}</span>
            <span className="gd-v">
              {c.v && <b>{c.v}</b>}
              {c.of && <small> / {c.of}</small>}
              {c.note && <small className="gd-note"> {c.note}</small>}
            </span>
            {c.under && <small className="gd-under">{c.under}</small>}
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
          <a className="src" href={contractUrl(C.clock)} target="_blank" rel="noreferrer" aria-label="Calendar contract">
            <span className="dot-live" aria-hidden style={live ? undefined : { visibility: "hidden" }} /> Contract <ExternalLink size={14} aria-hidden />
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

/* ---------- each stock's price now, the source that agrees, and how close ---------- */
function GapNow({ m, now }: { m: Market; now: number }) {
  const [prices, setPrices] = useState(true);
  const closed = m.nav.state !== 0 || reasonOf(m) === 4;
  const limit = gapLimit(now);
  const scale = Math.max(limit * 1.5, ...m.components.map((c) => readable(c.gap_bps) ?? 0));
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
      <Head icon={<Scale size={18} />} title={closed ? "Last prices" : "Prices now"} right={
        <button className="gap-switch" aria-pressed={prices} onClick={() => setPrices(!prices)}>
          {prices ? "Show gap bars" : "Show prices"}
        </button>
      } />
      {shared && (
        <p className="gd-sub">
          {SOURCE_NAME[shared.price]} vs {SOURCE_NAME[shared.check]}
          {shared.spare === 2 && !closed && !regularHours(now) && <> · Arbitrum feed rests until 09:30</>}
        </p>
      )}
      {prices ? (
        <PriceHeads price={shared?.price} check={shared?.check} />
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
          const note = over ? "No price" : other && p ? `${SOURCE[p.price]} vs ${SOURCE[p.check]}` : null;
          return (
            <div key={c.symbol} className={"gap-row" + (note && !prices ? " noted" : "")} aria-label={NAMES[c.symbol]} role="group">
              {!prices && <Badge sym={c.symbol} size={26} />}
              <b className="gap-sym">{c.symbol}</b>
              {prices ? <>
                <span>${fmt(c.price, 8, 2)}{other && p && <small className="gd-by">{SOURCE[p.price]}</small>}</span>
                <span className="gd-at">{signedAt(c.source_time, now)}</span>
                <span>${fmt(c.check_price, 8, 2)}{other && p && <small className="gd-by">{SOURCE[p.check]}</small>}</span>
              </> : <>
                <span className="gap-bar">
                  <span className={tone} style={{ width: `${Math.max(1.5, f * 100)}%` }} />
                  <i style={{ left: limitAt }} />
                </span>
              </>}
              <b className={`gap-val ${tone}`}>{gapText(c.gap_bps)}</b>
              {note && !prices && <small className={"gd-row-note" + (over ? " bad" : "")}>{note}</small>}
            </div>
          );
        })}
      </div>
      <Sources />
    </div>
  );
}

/** What each source is, and who copies them: visible text, not a tooltip (touch has none). */
function Sources() {
  return (
    <div className="gd-srcs">
      <dl aria-label="Price sources">
        <div><dt>Coinbase feed</dt><dd>signed by Chainlink's nodes on Base</dd></div>
        <div><dt>Arbitrum feed</dt><dd>signed by Chainlink's nodes, regular hours</dd></div>
        <div><dt>Binance</dt><dd>not signed: confirms or blocks, never the price</dd><dd>no vote under ${FLOOR_USD} traded in the hour</dd></div>
      </dl>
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
      <p className="gd-sub">{!hist ? "\u00a0" : live === null ? savedAt(hist) : `Largest source gap of the ${Object.keys(hist.prices).length} stocks`}</p>
      {data && shown && hist ? (
        <>
          <div className="gaphist-top">
            <div className="gd-stat">
              <small>{hover ? nyTime(shown.t, { date: true }) : live === null ? "Last record" : shownOpen ? "Now" : "Last check"}</small>
              <b className={!shownOpen ? "off" : shown.v > limit ? "down" : ""}>{shown.v.toFixed(2)}%</b>
            </div>
            <div className="gd-stat">
              <small>Peak while open</small>
              <b className={data.peak !== null && data.peak > limit ? "down" : ""}>{data.peak === null ? "–" : `${data.peak.toFixed(2)}%`}</b>
            </div>
            <div className="gd-stat">
              <small>In limit while open</small>
              <b>{data.pass === null ? "–" : data.pass === 1 ? "100%" : `${(Math.floor(data.pass * 1000) / 10).toFixed(1)}%`}</b>
            </div>
            <div className="legend">
              <span><i className="sw y" /> Open</span>
              <span><i className="sw hatch" /> Closed</span>
              <span><i className="sw lim" /> Limit</span>
            </div>
          </div>
          <GapChart key={range} pts={data.pts} open={hist.sessions} step={hist.step} hline={limit} height={narrow ? 140 : 180} onHover={setHover} animKey={range} label="Largest source gap over time" />
          <GapScale pts={data.pts} day={range === "1D"} />
        </>
      ) : (
        <div className="gd-hist-wait" aria-busy="true"><span className="sk" /></div>
      )}
    </div>
  );
}

/** A card that starts folded: its header carries the summary, the detail opens on demand. The summary
 * is named by its visible text (title and headline), so the spoken name matches what is shown. */
function Fold({ head, children, className = "", id, open }: { head: ReactNode; children: ReactNode; className?: string; id?: string; open?: boolean }) {
  return (
    <details className={"card fold " + className} id={id} open={open}>
      <summary>
        {head}
        <ChevronDown size={18} className="fold-chev" aria-hidden />
      </summary>
      {children}
    </details>
  );
}

/* ---------- the guard tested on-chain (npm run scenarios) ---------- */
type Outcome = { icon: ReactNode; tone: string };
function outcome(got: string): Outcome {
  if (got.startsWith("fills") || got.startsWith("the other")) return { icon: <Check size={16} />, tone: "g" };
  if (got.startsWith("waits")) return { icon: <Pause size={16} />, tone: "o" };
  if (got.startsWith("refunded")) return { icon: <Undo2 size={16} />, tone: "o" };
  return { icon: <Ban size={16} />, tone: "r" };
}
const sentence = (s: string) => { const t = s.trim(); return t[0].toUpperCase() + t.slice(1); };

function Proof({ open = false }: { open?: boolean }) {
  const steps = scenarios.steps;
  const ok = steps.filter((s) => s.ok).length;
  return (
    <Fold
      className="gd-proof"
      id="g-tests"
      open={open}
      head={
        <Head
          icon={<FlaskConical size={18} />}
          title="Broken on purpose"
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
          Test copy, invented prices · {nyTime(Date.parse(scenarios.ranAt) / 1000, { date: true })} <ExternalLink size={14} />
        </a>
      </div>
      <ol className="proof">
        {steps.map((st, i) => {
          const o = outcome(st.got);
          const body = (
            <>
              <span className="proof-n">{i + 1}</span>
              <span className={`proof-ico ${o.tone}`}>{o.icon}</span>
              <b>{sentence(st.scene)}</b>
              <small className="proof-er">
                <span className={st.ok ? "hit" : "miss"}>{sentence(st.got)} {!st.ok && <X size={13} strokeWidth={3} aria-label="not as expected" />}</span>
              </small>
              {st.tx ? <ArrowUpRight size={15} className="proof-go" aria-label="Transaction" /> : null}
            </>
          );
          return (
            <li key={i}>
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
