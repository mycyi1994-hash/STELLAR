// The Guard tab: whether a lending app gets prices now, and if not, why. The verdict and the checks
// behind it, each stock's gap, the market calendar read from the MarketClock contract, the gap over
// time with the closed hours shaded, the guard tested on-chain, and the evidence (Evidence.tsx).
import { Tick } from "./motion";
import { ReactNode, Suspense, lazy, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowUpRight, Ban, CalendarDays, Check, ChevronDown, FileSignature, FlaskConical, History as HistoryIcon, Hourglass, Minus, Moon, Pause, Scale, ShieldCheck, Undo2, X } from "lucide-react";
import { DEPLOY, Market, NAMES, type Pick, type Verdict, fmt, readSessions, reader, txUrl } from "./chain";
import { OPEN_GUARD, demoFor } from "./products";
import scenarios from "../../deployments/scenarios-testnet.json";
import { Guard, History, RANGES, gapLimit, Range, gapSeries, inSession, loadHistory, nyMidnight, nyParts, nyTime, priceText, until, useNarrow } from "./lib";
import { Head } from "./ui";
import { Logo, Pt } from "./viz";
import { sessionPart } from "./chartTime";
import { shortReason, shortStocks } from "./marketStatus";
import { GapChart, GapScale } from "./guardChart";
import { BlendPool } from "./blend";
import { MoreGuards, RelayerRecord } from "./moreGuards";
import { Evidence } from "./Evidence";
import { DayDial, PriceRail } from "./priceArt";
import { SceneArt } from "./sceneArt";

const Forge = lazy(() => import("./Forge"));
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

/** What "confirmed" means, under the row that counts its age: the price's own age is "Signed at". */
/** The heads of the two price columns in Prices now, by source. */
const HEADS = ["Coinbase", "Binance", "Arbitrum"];
/** The column heads of Prices now. Before the sources are known, the two price columns are unnamed. */
function PriceHeads({ price, check }: { price?: number; check?: number }) {
  return (
    <div className="gap-labels">
      <span>Stock</span><span>{(price !== undefined && HEADS[price]) || "Price"}</span><span>{(check !== undefined && HEADS[check]) || "Check"}</span><span>Gap</span>
    </div>
  );
}

/** The page title, shared by the live, offline and loading Guard pages. */
function GuardHead() {
  return (
    <header className="gd-head">
      <h1>Prices</h1>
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
  if (at) return (
    <div className="guard-tab gd-proofs" ref={ref}>
      <ProofHead />
      <ForgeCard />
      <BlendPool />
      <MoreGuards />
      <GapHistory hist={hist} now={now} live={maxGap(m) === null ? null : maxGap(m)! / 100} />
      <RelayerRecord />
      <Proof open={at === "tests"} />
      <Evidence />
    </div>
  );
  return (
    <div className="guard-tab" ref={ref}>
      <GuardHead />
      <Hero m={m} g={g} now={now} />
      <div className="grid2 guard-panels">
        <GapNow m={m} now={now} />
        <Calendar hist={hist} now={now} />
      </div>
    </div>
  );
}

/** Change what the nodes signed and send it to the live contract: it answers, not this page. */
function ForgeCard() {
  return (
    <section className="card gd-forge" id="g-forge">
      <Head icon={<FileSignature size={18} />} title="Fake a price" />
      <Suspense fallback={<div className="fg fg-wait" aria-busy="true" />}><Forge /></Suspense>
    </section>
  );
}

/** The second page of Guard: everything a reader can check for themselves. */
function ProofHead() {
  return (
    <header className="gd-head">
      <a className="gd-back" href="#guard" aria-label="Back to Prices"><ArrowLeft size={18} aria-hidden /></a>
      <h1>Check it yourself</h1>
    </header>
  );
}

/** Stellar testnet unreachable: what needs no network still shows. The calendar and the gap
 * archive come from the bundled history file, the tests and the contracts are static.
 * `children` is the app's offline notice (demo link and retry). */
export function GuardOffline({ hist, now, children }: { hist: History | null; now: number; children: ReactNode }) {
  const { ref, at } = useSection();
  return (
    <main className="view">
      {at ? (
        <div className="guard-tab gd-proofs gd-offline" ref={ref}>
          <ProofHead />
          <GapHistory hist={hist} now={now} live={null} />
          <RelayerRecord />
          <Proof open={at === "tests"} />
          <Evidence />
        </div>
      ) : (
        <div className="guard-tab gd-offline" ref={ref}>
          <GuardHead />
          <div className="grid2 guard-panels">
            {children}
            <Calendar hist={hist} now={now} />
          </div>
        </div>
      )}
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
  const { ref, at } = useSection();
  return (
    <main className="view" aria-label="Loading">
      {at ? (
        <div className="guard-tab gd-proofs gd-loading" ref={ref}>
          <ProofHead />
          <ForgeCard />
          <BlendPool />
          <MoreGuards />
          <GapHistory hist={null} now={now} live={null} />
          <RelayerRecord />
          <Proof open={at === "tests"} />
          <Evidence />
        </div>
      ) : (
        <div className="guard-tab gd-loading" ref={ref}>
          <GuardHead />
          <SkHero hist={hist} now={now} />
          <div className="grid2 guard-panels">
            <SkGaps note={note} />
            <Calendar hist={null} now={now} />
          </div>
        </div>
      )}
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
        {!cur && <p className="guard-reason">{closedDetail(next, now)}</p>}
        <Acts />
      </div>
      <ul className="gd-checks" aria-label="Checking prices…">
        <li className={`gd-check ${cur ? "ok" : "off"} bare`}>
          <span className="gd-dot" role="img" aria-label={cur ? "Pass" : "Closed"}>{TONE_ICON[cur ? "ok" : "off"]}</span>
          <span className="gd-k">Stock market</span>
          <span className="gd-v"><b>{cur ? sessionPart(now) : "Closed"}</b></span>
        </li>
        {["Biggest difference", "Last checked"].map((k) => (
          <li key={k} className={"gd-check off" + (cur ? "" : " bare")}>
            <span className="gd-dot" role="img" aria-label="Checking">{TONE_ICON.off}</span>
            <span className="gd-k">{k}</span>
            <span className="gd-v">{wait}</span>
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
      <Head icon={<Scale size={18} />} title="Prices now" />
      <p className="sr-only" role="status">{note}</p>
      <PriceHeads />
      <div className="gaps prices">
        {Object.keys(NAMES).map((sym) => (
          <div key={sym} className="gap-row">
            <b className="gap-sym"><Logo sym={sym} size={24} /> {NAMES[sym]}</b>
            <span><span className="sk sk-val" /></span><i /><span><span className="sk sk-val" /></span><span className="gap-val"><span className="sk sk-val" /></span>
          </div>
        ))}
      </div>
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
      return { title: "Prices available", detail: "", tone: "ok", code };
    case 5:
      return { title: "No price", detail: shortDetail(m), tone: "warn", code };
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
/** One quiet stock stops the seven together, not the others alone: say both. */
function shortDetail(m: Market) {
  const left = m.components.length - shortStocks(m.sources).length;
  return shortReason(m.sources) + (left > 0 && left < m.components.length ? ` The other ${left} have two sources.` : "");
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
      <a className="gd-cta" href="#guard/proof">Check it yourself</a>
      <a className="gd-ghost" href="#build">For developers</a>
    </div>
  );
}

type Row = { k: string; v: string; of?: string; tone: Tone; meter?: number; dot?: string };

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
      ? { k: "Stock market", v: sessionPart(now), tone: "ok" }
      : { k: "Stock market", v: "Closed", tone: "off", dot: "Closed" },
    g.open
      ? { k: "Biggest difference", v: maxGap(m) === null ? "–" : gapText(gap), of: `${limit / 100}%`, tone: g.gap, meter: gap / limit }
      : { k: "Biggest difference", v: maxGap(m) === null ? "–" : gapText(gap), of: `${limit / 100}%`, tone: "off" },
    g.open
      ? { k: "Last checked", v: ageIn(fresh), of: `${MAX_AGE / 60}\u00a0min`, tone: g.fresh, meter: fresh / MAX_AGE }
      : { k: "Last checked", v: ageIn(fresh), tone: "off" },
  ];
  if (d) checks.push({ k: "USDC", v: `$${(Number(d.price) / 1e8).toFixed(4)}`, of: `$1\u00a0±\u00a0${DOLLAR_LIMIT / 100}%`, tone: d.depeg_bps > DOLLAR_LIMIT ? "bad" : "ok", meter: d.depeg_bps / DOLLAR_LIMIT });
  // Short of a second source, the age shown would be the quiet stock's last one: count the stocks instead.
  const short = shortStocks(m.sources).length;
  if (code === 5 && short) checks[2] = { k: "Two sources", v: `${m.components.length - short} of ${m.components.length}`, tone: "bad" };
  if (code === 24) checks[0] = { k: "Stock market", v: "No trades", tone: "bad" };
  const big = state === "ok" ? <ShieldCheck size={30} /> : state === "off" ? <Moon size={28} /> : <Hourglass size={28} />;
  return (
    <section className={`card hero gd-hero ${g.tone}`} data-state={state} aria-label="Price guard status">
      <div className="gd-verdict">
        <div className="hero-word">
          <span className="gd-mark" aria-hidden>{big}</span>
          <b>{title}</b>
        </div>
        {(detail || code !== 0) && <p className="guard-reason">{detail}{code !== 0 && <> <code className="gd-code">Error {code} · {ERRORS[code] ?? "Unknown"}</code></>}</p>}
        <Acts />
      </div>
      <ul className="gd-checks" aria-label="Guard checks">
        {checks.map((c) => (
          <li key={c.k} className={`gd-check ${c.tone}${c.meter !== undefined && c.tone !== "off" ? "" : " bare"}`}>
            <span className="gd-dot" role="img" aria-label={c.dot ?? (c.tone === "ok" ? "Pass" : c.tone === "bad" ? "Fail" : c.tone === "warn" ? "Waiting" : "Not checked")}>{TONE_ICON[c.tone]}</span>
            <span className="gd-k">{c.k}</span>
            <span className="gd-v">
              {c.v && <b>{c.v}</b>}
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
  return (
    <div className="card cal">
      <Head icon={<CalendarDays size={18} />} title="Stock market hours" />
      {!sessions ? (
        <div className="cal-grid skel" />
      ) : (
        <div className="cal-body">
        <DayDial open={days.find((d) => d.today)?.open ?? []} now={now} part={sessions.some(([a, b]) => now >= a && now < b) ? sessionPart(now) : "Closed"} />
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
        </div>
      )}
    </div>
  );
}
function ymdAfter(y: number, m: number, d: number, n: number): [number, number, number] {
  const x = new Date(Date.UTC(y, m - 1, d + n));
  return [x.getUTCFullYear(), x.getUTCMonth() + 1, x.getUTCDate()];
}

/* ---------- each stock's price now, the source that agrees, and how close ---------- */
function GapNow({ m, now }: { m: Market; now: number }) {
  const closed = m.nav.state !== 0 || reasonOf(m) === 4;
  const limit = gapLimit(now);
  const src = m.sources;
  // The pair of sources most stocks are priced by; only a stock priced by another pair names its own.
  const shared = useMemo(() => {
    if (!src?.length) return null;
    const count = new Map<string, number>();
    for (const p of src) if (p.price < 3 && p.check < 3) count.set(`${p.price}-${p.check}`, (count.get(`${p.price}-${p.check}`) ?? 0) + 1);
    const top = [...count].sort((a, b) => b[1] - a[1])[0];
    if (!top) return null;
    const [price, check] = top[0].split("-").map(Number);
    return { price, check };
  }, [src]);
  const short = shortStocks(src);
  const [coins, setCoins] = useState(false);
  const kinds = (
    <div className="seg gd-kinds" role="tablist" aria-label="Kind">
      {["Stocks", "Coins"].map((k, i) => <button key={k} role="tab" aria-selected={coins === !!i} className={coins === !!i ? "on" : ""} onClick={() => setCoins(!!i)}>{k}</button>)}
    </div>
  );
  if (coins) return <CoinsNow>{kinds}</CoinsNow>;
  return (
    <div className={"card gd-agree" + (closed ? " closed" : "")}>
      <div className="gd-now"><Head icon={<Scale size={18} />} title={closed ? "Last prices" : "Prices now"} />{kinds}</div>
      <PriceHeads price={shared?.price} check={shared?.check} />
      <div className="gaps prices">
        {m.components.map((c) => {
          // No second source now: its last price there is old, and so is the gap to it.
          const alone = !closed && short.includes(c.symbol);
          const tone = alone ? "" : c.gap_bps > limit ? "bad" : c.gap_bps > limit / 2 ? "warm" : "ok";
          return (
            <div key={c.symbol} className="gap-row" aria-label={NAMES[c.symbol]} role="group">
              <b className="gap-sym"><Logo sym={c.symbol} size={24} /> {NAMES[c.symbol]}</b>
              <span><Tick v={Number(BigInt(c.price) / 1_000_000n)}>${fmt(c.price, 8, 2)}</Tick></span>
              <PriceRail gap={c.gap_bps} limit={limit} alone={alone} />
              <span>{alone ? "–" : <Tick v={Number(BigInt(c.check_price) / 1_000_000n)}>${fmt(c.check_price, 8, 2)}</Tick>}</span>
              <b className={`gap-val ${tone}`}>{alone ? "–" : gapText(c.gap_bps)}</b>
            </div>
          );
        })}
      </div>
    </div>
  );
}

const COIN_SOURCE = ["Chainlink", "Reflector", "RedStone", "–"];
/** The coins, priced the same way by the guard over the oracles Stellar already has. They never close. */
function CoinsNow({ children }: { children: ReactNode }) {
  const [got, setGot] = useState<[Verdict, Pick[]] | null>(null);
  useEffect(() => {
    let on = true;
    const load = () => void reader(OPEN_GUARD.contract).then((g) => g.verdict_and_sources({ assets: OPEN_GUARD.assets })).then((x) => { if (on) setGot(x.result); }, () => {});
    load();
    const t = setInterval(load, 20_000);
    return () => { on = false; clearInterval(t); };
  }, []);
  const usd = (v: bigint) => priceText(Number(v) / 1e8);
  return (
    <div className="card gd-agree">
      <div className="gd-now"><Head icon={<Scale size={18} />} title="Prices now" />{children}</div>
      <div className="gap-labels"><span>Coin</span><span>{(got && COIN_SOURCE[got[1][0].price]) || "Price"}</span><span>{(got && COIN_SOURCE[got[1][0].check]) || "Check"}</span><span>Gap</span></div>
      <div className="gaps prices">
        {OPEN_GUARD.assets.map((s, i) => (
          <div key={s} className="gap-row" role="group" aria-label={demoFor(s)?.title}>
            <b className="gap-sym"><Logo sym={s} size={24} /> {demoFor(s)?.title}</b>
            <span>{got ? usd(got[0].prices[i]) : <span className="sk sk-val" />}</span>
            {got ? <PriceRail gap={got[0].gaps[i]} limit={gapLimit()} /> : <i />}
            <span>{got ? usd(got[0].checks[i]) : <span className="sk sk-val" />}</span>
            <b className="gap-val ok">{got ? gapText(got[0].gaps[i]) : <span className="sk sk-val" />}</b>
          </div>
        ))}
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
      <ol className="proof">
        {steps.map((st, i) => {
          const o = outcome(st.got);
          const body = (
            <>
              <SceneArt scene={st.scene}><span className={`proof-ico ${o.tone}`}>{o.icon}</span></SceneArt>
              <b>{sentence(st.scene)}</b>
              <small className="proof-er">
                <span className={st.ok ? "hit" : "miss"}>{sentence(st.got.split(":")[0])} {!st.ok && <X size={13} strokeWidth={3} aria-label="not as expected" />}</span>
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
