// The app: a price chart of sMAG7 and its seven stocks, the guard lights, and one action card.
// Prices are Chainlink's (history from web/public/history.json, the live point from the vault);
// balances, orders and fills are read from the contracts. Words only where a number or an icon
// cannot carry the meaning; every icon has a label for screen readers and a tooltip.
import { ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowDownRight,
  ArrowRight,
  ArrowUp,
  ArrowUpRight,
  Check,
  CircleDollarSign,
  CircleQuestionMark,
  Clock,
  ExternalLink,
  FingerprintPattern,
  Fuel,
  Hourglass,
  KeyRound,
  Layers,
  LoaderCircle,
  LogOut,
  Minus,
  Moon,
  Orbit as OrbitIcon,
  Pause,
  Plus,
  Radio,
  RefreshCw,
  Scale,
  Server,
  ShieldCheck,
  Timer,
  Wallet,
  X,
} from "lucide-react";
import * as acct from "./account";
import type { Account, Kind } from "./account";
import { C, DEPLOY, Fill, Holdings, Market, NAMES, contractUrl, explainError, fmt, parse7, quoteBuy, quoteSell, readHoldings, readMarket, txUrl, usd7 } from "./chain";
import { Orbit } from "./Orbit";
import { Badge, Chart, Donut, GapRing, Mark, Pt, Spark } from "./viz";

type Toast = { kind: "ok" | "err"; text: string; href?: string } | null;
type Sheet = "pool" | "info" | null;
type History = { generated: number; step: number; launch: number; t0: number; n: number; nav: number[]; prices: Record<string, number[]> };
type Range = "1D" | "1W" | "1M";

const LAUNCH = BigInt(DEPLOY.config.launch_nav);
const FILL_DELAY = DEPLOY.config.fill_delay;
const MAX_GAP = DEPLOY.config.max_gap_bps;
const RANGES: Record<Range, number> = { "1D": 86400, "1W": 7 * 86400, "1M": 30 * 86400 };

/* ---------- time ---------- */
function until(t: number, now: number) {
  let s = Math.max(0, t - now);
  const d = Math.floor(s / 86400);
  s -= d * 86400;
  const h = Math.floor(s / 3600);
  const m = Math.ceil((s - h * 3600) / 60);
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${m}m`;
  return `${m}m`;
}
function age(s: number) {
  s = Math.max(0, s);
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}
const money = (v: number, d = 2) => "$" + v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });

/** True on phone-width screens (matches the CSS breakpoint). */
function useNarrow() {
  const q = "(max-width: 900px)";
  const [narrow, setNarrow] = useState(() => matchMedia(q).matches);
  useEffect(() => {
    const mq = matchMedia(q);
    const on = () => setNarrow(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return narrow;
}

/* ---------- history ---------- */
async function loadHistory(): Promise<History | null> {
  try {
    const r = await fetch("./history.json", { cache: "no-cache" });
    return r.ok ? await r.json() : null;
  } catch {
    return null;
  }
}
/** The history inside the range, plus the live value as the last point. */
function slice(h: History | null, values: number[] | undefined, range: number, now: number, live: number): Pt[] {
  const pts: Pt[] = [];
  if (h && values) {
    const from = now - range;
    const start = Math.max(0, Math.ceil((from - h.t0) / h.step));
    for (let i = start; i < h.n; i++) pts.push({ t: h.t0 + i * h.step, v: values[i] });
  }
  pts.push({ t: Math.max(now, (pts.at(-1)?.t ?? 0) + 1), v: live });
  return pts;
}

/* ---------- the guard ---------- */
type Light = "ok" | "bad" | "off";
type Guard = { open: boolean; next: number; gap: Light; fresh: Light; paused: boolean; tone: "open" | "wait" | "closed" };
function guard(m: Market): Guard {
  const n = m.nav;
  const open = n.state === 0 && n.blocked_by !== 4;
  return {
    open,
    next: Number(n.next_open),
    gap: !open ? "off" : n.max_gap_bps <= MAX_GAP ? "ok" : "bad",
    fresh: !open ? "off" : n.blocked_by === 5 ? "bad" : "ok",
    // tradable = open, live and not paused, so only a live, open market that is not tradable is paused.
    paused: open && n.live && !n.tradable,
    tone: !open ? "closed" : n.live ? "open" : "wait",
  };
}

/* ---------- app ---------- */
export function App() {
  const [m, setM] = useState<Market | null>(null);
  const [mErr, setMErr] = useState<string | null>(null);
  const [me, setMe] = useState<Account | null>(null);
  const [h, setH] = useState<Holdings | null>(null);
  const [hist, setHist] = useState<History | null>(null);
  const [range, setRange] = useState<Range>("1W");
  const [focus, setFocus] = useState<string | null>(null);
  const [sheet, setSheet] = useState<Sheet>(null);
  const [toast, setToast] = useState<Toast>(null);
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));

  const loadMarket = useCallback(async () => {
    try {
      setM(await readMarket());
      setMErr(null);
    } catch (e) {
      console.warn("market read failed:", explainError(e));
      setMErr(explainError(e));
    }
  }, []);
  const hRef = useRef<Holdings | null>(null);
  const loadMe = useCallback(async () => {
    if (!me) return;
    let next: Holdings;
    try {
      next = await readHoldings(me.address);
    } catch (e) {
      console.warn("balance read failed, keeping the last one:", explainError(e));
      return;
    }
    // The fill and the order's removal land in one transaction: read the fills before showing it.
    if (hRef.current?.order && !next.order) await loadMarket();
    hRef.current = next;
    setH(next);
  }, [me, loadMarket]);

  useEffect(() => {
    loadMarket();
    const t = setInterval(loadMarket, 10_000);
    return () => clearInterval(t);
  }, [loadMarket]);
  useEffect(() => {
    loadHistory().then(setHist);
    const t = setInterval(() => loadHistory().then((x) => x && setHist(x)), 15 * 60_000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    acct.restore().then(setMe).catch(() => null);
  }, []);
  useEffect(() => {
    loadMe();
    const t = setInterval(loadMe, h?.order ? 4_000 : 15_000);
    return () => clearInterval(t);
  }, [loadMe, h?.order]);
  useEffect(() => {
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), toast.kind === "err" ? 7000 : 4000);
    return () => clearTimeout(t);
  }, [toast]);

  const refresh = useCallback(() => Promise.all([loadMarket(), loadMe()]), [loadMarket, loadMe]);
  const g = m ? guard(m) : null;
  const forget = () => {
    acct.forget();
    setMe(null);
    hRef.current = null;
    setH(null);
  };

  return (
    <div className="app">
      <header className="top">
        <a className="brand" href="./" aria-label="Orbit7">
          <img src="./logo.svg" alt="" width={28} height={28} />
          <span>Orbit7</span>
        </a>
        {g && <StatusPill g={g} now={now} />}
        <button className="icon-btn" onClick={() => setSheet("pool")} aria-label="Pool" title="Pool">
          <Layers size={19} />
        </button>
        <button className="icon-btn" onClick={() => setSheet("info")} aria-label="How it works" title="How it works">
          <CircleQuestionMark size={19} />
        </button>
        {me && <AccountChip me={me} onForget={forget} />}
      </header>

      {!m && !mErr && <Skeleton />}
      {mErr && !m && (
        <div className="card center error">
          <Server size={28} />
          <p>Stellar testnet unreachable</p>
          <button className="ghost" onClick={loadMarket} aria-label="Retry">
            <RefreshCw size={18} />
          </button>
        </div>
      )}

      {m && g && (
        <main className="grid">
          <section className="main">
            <PriceView m={m} hist={hist} range={range} setRange={setRange} focus={focus} setFocus={setFocus} me={me?.address} now={now} />
            <Lights m={m} g={g} now={now} />
            <Stocks m={m} hist={hist} range={range} focus={focus} setFocus={setFocus} now={now} />
          </section>
          <aside className="side">
            {me ? (
              <>
                <HoldingsCard m={m} h={h} />
                <Trade m={m} g={g} me={me} h={h} now={now} refresh={refresh} toast={setToast} />
              </>
            ) : (
              <Onboard
                m={m}
                g={g}
                onDone={(a) => {
                  setMe(a);
                  setToast({ kind: "ok", text: "$1,000 ready" });
                }}
                toast={setToast}
              />
            )}
            <Tape fills={m.fills} me={me?.address} now={now} />
          </aside>
        </main>
      )}

      <footer className="foot">
        <span>Testnet · test dollars · not shares · prices by Chainlink</span>
        <a href={contractUrl(C.vault)} target="_blank" rel="noreferrer" aria-label="Vault contract" title="Vault contract">
          <ExternalLink size={14} />
        </a>
      </footer>

      {m && sheet === "pool" && (
        <SheetView onClose={() => setSheet(null)} label="Pool">
          <PoolView m={m} me={me} h={h} refresh={refresh} toast={setToast} close={() => setSheet(null)} />
        </SheetView>
      )}
      {m && sheet === "info" && (
        <SheetView onClose={() => setSheet(null)} label="How it works">
          <How m={m} now={now} />
        </SheetView>
      )}

      {toast && (
        <div className={`toast ${toast.kind}`} role="status">
          {toast.kind === "ok" ? <Check size={18} /> : <X size={18} />}
          <span>{toast.text}</span>
          {toast.href && (
            <a href={toast.href} target="_blank" rel="noreferrer" aria-label="View transaction" title="View transaction">
              <ExternalLink size={16} />
            </a>
          )}
        </div>
      )}
    </div>
  );
}

function Skeleton() {
  return (
    <div className="skeleton" aria-label="Loading">
      <div className="orbit">
        <div className="ring" />
        <div className="ring r2" />
        <div className="core">
          <LoaderCircle className="spin-ico" size={30} />
        </div>
      </div>
    </div>
  );
}

function StatusPill({ g, now }: { g: Guard; now: number }) {
  const text = g.tone === "open" ? "Live" : g.tone === "closed" ? until(g.next, now) : "Waiting";
  const tip = g.tone === "open" ? "Orders fill now" : g.tone === "closed" ? "US market closed · orders wait for the open" : "Orders wait for confirmed prices";
  return (
    <span className={`pill ${g.tone}`} title={tip} aria-label={tip}>
      {g.tone === "open" ? <span className="pulse" /> : g.tone === "closed" ? <Moon size={14} /> : <Hourglass size={14} />}
      {text}
    </span>
  );
}

/* ---------- price header and chart ---------- */
function PriceView(p: { m: Market; hist: History | null; range: Range; setRange: (r: Range) => void; focus: string | null; setFocus: (s: string | null) => void; me?: string; now: number }) {
  const { m, hist, range, setRange, focus, setFocus, me, now } = p;
  const [hover, setHover] = useState<Pt | null>(null);
  const narrow = useNarrow();
  const comp = focus ? m.components.find((c) => c.symbol === focus) : undefined;
  const live = comp ? Number(comp.price) / 1e8 : Number(m.nav.nav) / 1e8;
  const pts = useMemo(
    () => slice(hist, comp ? hist?.prices[comp.symbol] : hist?.nav, RANGES[range], now - (now % 60), live),
    // Recompute once a minute, or when the price or the range changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [hist, comp?.symbol, range, Math.floor(now / 60), live],
  );
  const marks: Mark[] = useMemo(
    () => (comp ? [] : m.fills.map((f) => ({ t: Number(f.at), v: Number(f.nav) / 1e8, buy: f.buy, you: f.user === me }))),
    [m.fills, comp, me],
  );
  const first = pts[0].v;
  const shown = hover ?? pts[pts.length - 1];
  const diff = shown.v - first;
  const pct = first ? (diff / first) * 100 : 0;
  const up = (pts[pts.length - 1].v - first) >= 0;
  return (
    <div className="market">
      <div className="phead">
        <div className="phead-id">
          {comp ? <Badge sym={comp.symbol} size={26} /> : <img src="./logo.svg" alt="" width={26} height={26} />}
          <b>{comp ? comp.symbol : "sMAG7"}</b>
          <span className="muted">{comp ? NAMES[comp.symbol] : "Magnificent 7 · equal weight"}</span>
          {comp && (
            <button className="chip" onClick={() => setFocus(null)} aria-label="Back to sMAG7">
              <X size={14} /> sMAG7
            </button>
          )}
        </div>
        <div className="phead-price">{money(shown.v)}</div>
        <div className={`phead-chg ${diff >= 0 ? "up" : "down"}`}>
          {diff >= 0 ? <ArrowUpRight size={18} /> : <ArrowDownRight size={18} />}
          {money(Math.abs(diff))} ({Math.abs(pct).toFixed(2)}%)
          <span className="muted">{hover ? "" : range}</span>
          {comp && (
            <span className="muted gapnote" title="Difference between the two Chainlink sources">
              <Scale size={14} /> {(comp.gap_bps / 100).toFixed(2)}%
            </span>
          )}
        </div>
      </div>
      {hist ? (
        <Chart pts={pts} marks={marks} launch={comp ? undefined : hist.launch} height={narrow ? 180 : 250} up={up} long={range !== "1D"} onHover={setHover} animKey={`${range}${focus}`} />
      ) : (
        <div className="chart empty">
          <LoaderCircle className="spin-ico" size={22} />
        </div>
      )}
      <div className="ranges" role="tablist">
        {(Object.keys(RANGES) as Range[]).map((r) => (
          <button key={r} role="tab" aria-selected={range === r} className={range === r ? "on" : ""} onClick={() => setRange(r)}>
            {r}
          </button>
        ))}
      </div>
    </div>
  );
}

/* ---------- the seven stocks ---------- */
function Stocks(p: { m: Market; hist: History | null; range: Range; focus: string | null; setFocus: (s: string | null) => void; now: number }) {
  const { m, hist, range, focus, setFocus, now } = p;
  return (
    <div className="stocks" aria-label="The seven stocks">
      {m.components.map((c) => {
        const live = Number(c.price) / 1e8;
        const pts = slice(hist, hist?.prices[c.symbol], RANGES[range], now - (now % 60), live);
        const chg = pts.length > 1 ? ((live - pts[0].v) / pts[0].v) * 100 : 0;
        return (
          <button key={c.symbol} className={`stock ${focus === c.symbol ? "on" : ""}`} onClick={() => setFocus(focus === c.symbol ? null : c.symbol)} aria-pressed={focus === c.symbol}>
            <Badge sym={c.symbol} />
            <span className="stock-id">
              <b>{c.symbol}</b>
              <small>{NAMES[c.symbol]}</small>
            </span>
            <Spark values={pts.map((q) => q.v)} up={chg >= 0} />
            <span className="stock-px">
              <b>${fmt(c.price, 8)}</b>
              <small className={chg >= 0 ? "up" : "down"}>
                {chg >= 0 ? "+" : "−"}
                {Math.abs(chg).toFixed(2)}%
              </small>
            </span>
            <GapRing gap={c.gap_bps} max={MAX_GAP} />
          </button>
        );
      })}
    </div>
  );
}

/* ---------- holdings ---------- */
function HoldingsCard({ m, h }: { m: Market; h: Holdings | null }) {
  if (!h)
    return (
      <div className="card center small-card">
        <LoaderCircle className="spin-ico" size={22} />
      </div>
    );
  const value = (h.shares * m.nav.nav) / 100_000_000n;
  const parts = m.components.map((c) => ({ sym: c.symbol, w: c.weight_bps }));
  const each = Number(value) / 1e7 / Math.max(1, m.components.length);
  // An open order holds its dollars (buy) or its sMAG7 (sell) in the vault until it fills.
  const pending = h.order ? (h.order.buy ? h.order.amount : (h.order.amount * m.nav.nav) / 100_000_000n) : 0n;
  const total = h.usd + value + pending;
  return (
    <div className="card hold">
      <div className="hold-total">
        <span className="muted small">
          <Wallet size={14} /> Total
        </span>
        <b>{usd7(total)}</b>
      </div>
      <div className="hold-row">
        <Donut parts={parts} dim={h.shares === 0n} />
        <div className="hold-split">
          <div title="sMAG7">
            <OrbitIcon size={16} />
            <b>{usd7(value)}</b>
            <small>{fmt(h.shares, 7, 4)}</small>
          </div>
          {h.shares > 0n && (
            <div className="each" title="Your exposure to each stock">
              7 × {money(each)}
            </div>
          )}
          <div title="Test dollars">
            <CircleDollarSign size={16} />
            <b>{usd7(h.usd)}</b>
          </div>
          {pending > 0n && (
            <div title="In your open order">
              <Hourglass size={16} />
              <b>{usd7(pending)}</b>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/* ---------- sheet ---------- */
function SheetView({ children, onClose, label }: { children: ReactNode; onClose: () => void; label: string }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="scrim" onClick={onClose}>
      <div className="sheet" role="dialog" aria-label={label} onClick={(e) => e.stopPropagation()}>
        <button className="icon-btn close" onClick={onClose} aria-label="Close">
          <X size={18} />
        </button>
        {children}
      </div>
    </div>
  );
}

/* ---------- account ---------- */
function hue(a: string) {
  let x = 0;
  for (const ch of a) x = (x * 31 + ch.charCodeAt(0)) >>> 0;
  return x % 360;
}
function Avatar({ addr, size = 30 }: { addr: string; size?: number }) {
  const a = hue(addr);
  return <span className="avatar" style={{ width: size, height: size, background: `conic-gradient(from ${a}deg, hsl(${a} 90% 60%), hsl(${(a + 120) % 360} 90% 55%), hsl(${(a + 240) % 360} 90% 60%), hsl(${a} 90% 60%))` }} />;
}
function AccountChip({ me, onForget }: { me: Account; onForget: () => void }) {
  const [open, setOpen] = useState(false);
  const explorer = `https://stellar.expert/explorer/testnet/${me.address.startsWith("G") ? "account" : "contract"}/${me.address}`;
  return (
    <div className="acct">
      <button className="addr" onClick={() => setOpen(!open)} aria-expanded={open} aria-label="Account" title={me.address}>
        <Avatar addr={me.address} />
        {me.kind === "passkey" ? <FingerprintPattern size={15} /> : <KeyRound size={15} />}
      </button>
      {open && (
        <div className="menu">
          <a className="menu-row" href={explorer} target="_blank" rel="noreferrer">
            <ExternalLink size={16} /> {me.address.slice(0, 4)}…{me.address.slice(-4)}
          </a>
          <button className="menu-row danger" onClick={() => confirm("Forget this account on this device?") && onForget()}>
            <LogOut size={16} /> Forget
          </button>
        </div>
      )}
    </div>
  );
}

/* ---------- guard lights ---------- */
function Lights({ m, g, now }: { m: Market; g: Guard; now: number }) {
  const [tip, setTip] = useState<number | null>(null);
  const gap = m.nav.max_gap_bps;
  const lights: { key: string; state: Light; icon: ReactNode; value: string; meter?: number; tip: string }[] = [
    {
      key: "clock",
      state: g.open ? "ok" : "off",
      icon: g.open ? <Clock size={18} /> : <Moon size={18} />,
      value: g.open ? "Open" : until(g.next, now),
      tip: g.open ? "US market open (NYSE calendar on-chain)" : "US market closed · orders wait",
    },
    {
      key: "gap",
      state: g.gap,
      icon: <Scale size={18} />,
      value: `${(gap / 100).toFixed(2)}%`,
      meter: Math.min(1, gap / MAX_GAP),
      tip: `Largest gap between 2 Chainlink sources · limit ${MAX_GAP / 100}%`,
    },
    {
      key: "fresh",
      state: g.fresh,
      icon: <Radio size={18} />,
      value: age(now - Number(m.nav.oldest_check)),
      tip: "Age of the last confirmed price",
    },
  ];
  if (g.paused) lights.push({ key: "pause", state: "bad", icon: <Pause size={18} />, value: "Buys", tip: "New buys paused · selling works" });
  return (
    <div className="lights-wrap">
      <div className="lights">
        <span className={`shield ${g.tone}`} title="Price guard" aria-hidden>
          <ShieldCheck size={20} />
        </span>
        {lights.map((l, i) => (
          <button key={l.key} className={`light ${l.state} ${tip === i ? "on" : ""}`} onClick={() => setTip(tip === i ? null : i)} aria-label={`${l.tip}: ${l.value}`} title={l.tip}>
            <span className="light-ico">{l.icon}</span>
            <span className="light-val">{l.value}</span>
            {l.meter !== undefined && (
              <span className="meter">
                <span style={{ width: `${Math.max(4, l.meter * 100)}%` }} />
              </span>
            )}
          </button>
        ))}
      </div>
      <p className={`tip ${tip === null ? "hidden" : ""}`}>{tip !== null ? lights[tip]?.tip : " "}</p>
    </div>
  );
}

/* ---------- progress track ---------- */
type Step = { icon: ReactNode; label: string; state: "done" | "now" | "todo" };
function Track({ steps }: { steps: Step[] }) {
  return (
    <ol className="track">
      {steps.map((s, i) => (
        <li key={i} className={s.state}>
          <span className="node">{s.state === "done" ? <Check size={20} /> : s.icon}</span>
          <span className="lbl">{s.label}</span>
        </li>
      ))}
    </ol>
  );
}
function Countdown({ left, total }: { left: number; total: number }) {
  const r = 15;
  const c = 2 * Math.PI * r;
  return (
    <span className="countdown">
      <svg viewBox="0 0 36 36" aria-hidden>
        <circle cx="18" cy="18" r={r} className="track-c" />
        <circle cx="18" cy="18" r={r} className="prog" strokeDasharray={`${(left / total) * c} ${c}`} />
      </svg>
      <b>{left}</b>
    </span>
  );
}

/* ---------- onboarding ---------- */
function Onboard({ m, g, onDone, toast }: { m: Market; g: Guard; onDone: (a: Account) => void; toast: (t: Toast) => void }) {
  const [step, setStep] = useState(-1);
  const [kind, setKind] = useState<Kind>("passkey");
  const passkeys = acct.passkeysSupported();
  const go = async (k: Kind) => {
    setKind(k);
    try {
      onDone(await acct.create(k, setStep));
    } catch (e) {
      toast({ kind: "err", text: explainError(e) });
      setStep(-1);
    }
  };
  if (step >= 0) {
    const icons = [<Fuel size={20} />, kind === "passkey" ? <FingerprintPattern size={20} /> : <KeyRound size={20} />, <CircleDollarSign size={20} />];
    const labels = ["Fee", kind === "passkey" ? "Passkey" : "Key", "$1,000"];
    return (
      <div className="card setup" aria-live="polite">
        <Track steps={icons.map((icon, i) => ({ icon, label: labels[i], state: i < step ? "done" : i === step ? "now" : "todo" }))} />
      </div>
    );
  }
  return (
    <div className="card onboard">
      <div className="onboard-orbit">
        <Orbit
          nav={m.nav.nav}
          launch={LAUNCH}
          components={m.components}
          maxGap={MAX_GAP}
          live={g.tone === "open"}
          center={
            <>
              <CircleDollarSign size={22} className="gift-ico" />
              <div className="core-num">$1,000</div>
              <div className="core-label">test</div>
            </>
          }
        />
      </div>
      <div className="gift">
        <CircleDollarSign size={28} />
        <b>$1,000</b>
        <span>test</span>
      </div>
      <button className="cta" onClick={() => go(passkeys ? "passkey" : "key")}>
        {passkeys ? <FingerprintPattern size={20} /> : <KeyRound size={20} />}
        Start
      </button>
      <div className="perks">
        <span title="Sign with Face ID, Touch ID or Windows Hello. No seed phrase.">
          <FingerprintPattern size={16} /> No seed phrase
        </span>
        <span title="Fees are paid for you on testnet">
          <Fuel size={16} /> No fees
        </span>
      </div>
      {passkeys && (
        <button className="link" onClick={() => go("key")}>
          <Wallet size={15} /> Test key
        </button>
      )}
    </div>
  );
}

/* ---------- trade ---------- */
const BUY_PRESETS = [25, 50, 100, 250];
const SELL_PRESETS = [25, 50, 100];

function Trade(p: { m: Market; g: Guard; me: Account; h: Holdings | null; now: number; refresh: () => Promise<unknown>; toast: (t: Toast) => void }) {
  const { m, g, me, h, now, refresh, toast } = p;
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [amt, setAmt] = useState("100");
  const [pct, setPct] = useState(100);
  const [quote, setQuote] = useState<bigint | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [done, setDone] = useState<Fill | null>(null);
  const lastOrder = useRef<boolean>(false);
  const before = useRef<bigint>(-1n);

  const shares = h?.shares ?? 0n;
  const sellShares = (shares * BigInt(pct)) / 100n;
  const usdIn = parse7(amt);

  useEffect(() => {
    let live = true;
    setQuote(null);
    const t = setTimeout(async () => {
      const q = side === "buy" ? (usdIn > 0n ? await quoteBuy(usdIn).catch(() => null) : null) : sellShares > 0n ? await quoteSell(sellShares).catch(() => null) : null;
      if (live) setQuote(q);
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [side, usdIn, sellShares, m.nav.nav]);

  // An order that disappears either filled (a new fill of ours) or was refunded.
  useEffect(() => {
    const has = !!h?.order;
    if (lastOrder.current && !has) {
      const mine = m.fills.find((f) => f.user === me.address);
      if (mine && mine.at !== before.current) {
        setDone(mine);
        before.current = mine.at;
      } else toast({ kind: "err", text: "Refunded · pool limit" });
    }
    if (!lastOrder.current && has) before.current = m.fills.find((f) => f.user === me.address)?.at ?? -1n;
    lastOrder.current = has;
  }, [h?.order, m.fills, me.address, toast]);

  const act = async (label: string, build: (w: acct.Writers) => Promise<unknown>, ok: string) => {
    setBusy(label);
    try {
      const hash = await me.send(build as never);
      toast({ kind: "ok", text: ok, href: txUrl(hash) });
      await refresh();
    } catch (e) {
      toast({ kind: "err", text: explainError(e) });
    } finally {
      setBusy(null);
    }
  };

  if (!h) return null;

  if (done)
    return (
      <button className="card filled" onClick={() => setDone(null)} aria-label="Close">
        <span className="burst" />
        <span className="big-ico">
          <Check size={34} strokeWidth={3} />
        </span>
        <span className="filled-line">{done.buy ? <>+{fmt(done.shares, 7, 4)} <OrbitIcon size={20} /></> : <>+{usd7(done.usd)}</>}</span>
        <span className="muted">
          {done.buy ? <>−{usd7(done.usd)}</> : <>−{fmt(done.shares, 7, 4)} sMAG7</>} · @ ${fmt(done.nav, 8)}
        </span>
      </button>
    );

  if (h.order) return <OrderCard m={m} g={g} me={me} h={h} now={now} busy={busy} act={act} />;

  const buyErr = usdIn === 0n ? "Enter amount" : usdIn > h.usd ? "Not enough $" : usdIn > BigInt(DEPLOY.config.max_trade) ? "Max $1,000" : null;
  const sellErr = shares === 0n ? "No sMAG7" : null;
  const waitIco = g.tone === "closed" ? <Moon size={18} /> : g.tone === "wait" ? <Hourglass size={18} /> : null;
  const busyIco = me.kind === "passkey" ? <FingerprintPattern className="pulse-ico" size={22} /> : <LoaderCircle className="spin-ico" size={22} />;
  return (
    <div className="card trade">
      <div className="seg" role="tablist">
        <button role="tab" aria-selected={side === "buy"} className={side === "buy" ? "on" : ""} onClick={() => setSide("buy")}>
          <ArrowDown size={16} /> Buy
        </button>
        <button role="tab" aria-selected={side === "sell"} className={side === "sell" ? "on" : ""} onClick={() => setSide("sell")}>
          <ArrowUp size={16} /> Sell
        </button>
      </div>

      {side === "buy" ? (
        <>
          <div className="presets">
            {BUY_PRESETS.map((v) => (
              <button key={v} className={amt === String(v) ? "on" : ""} onClick={() => setAmt(String(v))}>
                ${v}
              </button>
            ))}
          </div>
          <label className="amount">
            <span>$</span>
            <input inputMode="decimal" value={amt} onChange={(e) => setAmt(e.target.value)} aria-label="Dollars to spend" />
          </label>
          <p className="quote">{quote !== null ? <>≈ {fmt(quote, 7, 4)} <OrbitIcon size={15} /></> : " "}</p>
          <button
            className="cta"
            disabled={!!buyErr || !!busy}
            onClick={() => act("buy", (w) => w.vault.place_buy({ user: me.address, usd_in: usdIn }), "Order placed")}
          >
            {busy ? busyIco : (buyErr ?? <>{waitIco}Buy ${fmt(usdIn, 7)}</>)}
          </button>
        </>
      ) : (
        <>
          <div className="presets">
            {SELL_PRESETS.map((v) => (
              <button key={v} className={pct === v ? "on" : ""} onClick={() => setPct(v)}>
                {v === 100 ? "All" : `${v}%`}
              </button>
            ))}
          </div>
          <p className="quote big">{sellShares > 0n ? <>{fmt(sellShares, 7, 4)} <OrbitIcon size={16} /> <ArrowRight size={16} /> {quote !== null ? usd7(quote) : "…"}</> : " "}</p>
          <button
            className="cta"
            disabled={!!sellErr || !!busy || sellShares === 0n}
            onClick={() => act("sell", (w) => w.vault.place_sell({ user: me.address, shares: sellShares }), "Order placed")}
          >
            {busy ? busyIco : (sellErr ?? <>{waitIco}Sell</>)}
          </button>
        </>
      )}
    </div>
  );
}

function OrderCard(p: {
  m: Market;
  g: Guard;
  me: Account;
  h: Holdings;
  now: number;
  busy: string | null;
  act: (label: string, build: (w: acct.Writers) => Promise<unknown>, ok: string) => Promise<void>;
}) {
  const { m, g, me, h, now, busy, act } = p;
  const o = h.order!;
  const waited = now - Number(o.placed_at);
  const priceIn = h.ready;
  const closed = g.tone === "closed";
  const mid: ReactNode = closed ? (
    <Moon size={20} />
  ) : waited < FILL_DELAY ? (
    <Countdown left={FILL_DELAY - waited} total={FILL_DELAY} />
  ) : (
    <Radio size={20} className="pulse-ico" />
  );
  const steps: Step[] = [
    { icon: <Check size={20} />, label: "Placed", state: "done" },
    { icon: mid, label: closed ? until(Number(m.nav.next_open), now) : "Price", state: priceIn ? "done" : "now" },
    { icon: <OrbitIcon size={20} />, label: "Filled", state: priceIn ? "now" : "todo" },
  ];
  return (
    <div className="card order">
      <button
        className="icon-btn cancel"
        disabled={!!busy || (priceIn && !closed)}
        onClick={() => act("cancel", (w) => w.vault.cancel({ user: me.address }), "Cancelled")}
        aria-label="Cancel order"
        title="Cancel order"
      >
        {busy === "cancel" ? <LoaderCircle className="spin-ico" size={18} /> : <X size={18} />}
      </button>
      <div className="order-amt">
        {o.buy ? (
          <>
            {usd7(o.amount)} <ArrowRight size={20} /> <OrbitIcon size={22} />
          </>
        ) : (
          <>
            {fmt(o.amount, 7, 4)} <OrbitIcon size={22} /> <ArrowRight size={20} /> $
          </>
        )}
      </div>
      <Track steps={steps} />
    </div>
  );
}

/* ---------- latest fills ---------- */
function Tape({ fills, me, now }: { fills: Fill[]; me?: string; now: number }) {
  if (fills.length === 0) return null;
  return (
    <div className="tape-wrap">
      <span className="tape-head muted small" title="Latest fills on the vault">
        <Radio size={13} /> Fills
      </span>
      <div className="tape" aria-label="Latest fills">
        {fills.slice(0, 8).map((f, i) => (
          <span
            key={i}
            className={`fill ${f.buy ? "b" : "s"} ${f.user === me ? "you" : ""}`}
            title={`${f.buy ? "Buy" : "Sell"} ${usd7(f.usd)} @ $${fmt(f.nav, 8)} · ${age(now - Number(f.at))} ago${f.user === me ? " · you" : ""}`}
          >
            {f.buy ? <ArrowDown size={13} /> : <ArrowUp size={13} />}
            {usd7(f.usd, 0)}
          </span>
        ))}
      </div>
    </div>
  );
}

/* ---------- pool ---------- */
function PoolView(p: { m: Market; me: Account | null; h: Holdings | null; refresh: () => Promise<unknown>; toast: (t: Toast) => void; close: () => void }) {
  const { m, me, h, refresh, toast, close } = p;
  const [amt, setAmt] = useState("500");
  const [busy, setBusy] = useState(false);
  const pool = m.pool;
  const exposure = Number(pool.exposure_bps) / 100;
  const v = parse7(amt);
  const run = async (build: (w: acct.Writers) => Promise<unknown>, ok: string) => {
    if (!me) return;
    setBusy(true);
    try {
      const hash = await me.send(build as never);
      toast({ kind: "ok", text: ok, href: txUrl(hash) });
      await refresh();
    } catch (e) {
      toast({ kind: "err", text: explainError(e) });
    } finally {
      setBusy(false);
    }
  };
  const lpShares = h && h.lpValue > 0n ? (h.lp * v) / h.lpValue : 0n;
  return (
    <div className="pool">
      <div className="donut" style={{ ["--p" as string]: Math.min(1, exposure / 80) }} aria-label={`Exposure ${exposure.toFixed(1)}% of the 80% limit`}>
        <div>
          <Layers size={20} />
          <b>{usd7(pool.assets, 0)}</b>
          <span>
            {exposure.toFixed(1)}% / 80%
          </span>
        </div>
      </div>
      <p className="muted small center-text">The pool takes the other side of every trade.</p>
      {!me || !h ? (
        <button className="cta" onClick={close}>
          <FingerprintPattern size={20} /> Start
        </button>
      ) : (
        <>
          <div className="bal one" title="Your share">
            <div>
              <Layers size={18} />
              <b>{usd7(h.lpValue)}</b>
            </div>
          </div>
          <label className="amount">
            <span>$</span>
            <input inputMode="decimal" value={amt} onChange={(e) => setAmt(e.target.value)} aria-label="Dollars" />
          </label>
          <div className="row2">
            <button className="cta" disabled={busy || v === 0n || v > h.usd} onClick={() => run((w) => w.vault.lp_deposit({ user: me.address, usd_in: v }), "Added")} aria-label="Add to pool">
              <Plus size={20} />
            </button>
            <button
              className="ghost"
              disabled={busy || lpShares === 0n || lpShares > h.lp}
              onClick={() => run((w) => w.vault.lp_withdraw({ user: me.address, lp_shares: lpShares }), "Withdrawn")}
              aria-label="Withdraw from pool"
            >
              <Minus size={20} />
            </button>
          </div>
        </>
      )}
    </div>
  );
}

/* ---------- how it works: one diagram ---------- */
function How({ m, now }: { m: Market; now: number }) {
  const rows: [ReactNode, string, string][] = [
    [<Clock size={16} />, "Market clock", C.clock],
    [<Radio size={16} />, "Index prices", C.indexRelay],
    [<Scale size={16} />, "Check prices", C.checkRelay],
    [<OrbitIcon size={16} />, "Vault · sMAG7", C.vault],
    [<CircleDollarSign size={16} />, "Test dollar", C.usd],
  ];
  return (
    <div className="how">
      <div className="flow" aria-label="Two Chainlink prices, copied by a relayer, pass three checks before an order fills">
        <div className="srcs">
          <div className="node src">
            <b>Chainlink</b>
            <span>Base</span>
          </div>
          <div className="node src">
            <b>Chainlink</b>
            <span>Arbitrum</span>
          </div>
        </div>
        <div className="arrow">
          <i />
        </div>
        <div className="node">
          <Server size={18} />
          <span>{age(now - Number(m.nav.oldest_check))}</span>
        </div>
        <div className="arrow">
          <i />
        </div>
        <div className="node guard3">
          <span title="US market open">
            <Clock size={22} />
            <small>Open</small>
          </span>
          <span title={`Gap under ${MAX_GAP / 100}%`}>
            <Scale size={22} />
            <small>&lt; {MAX_GAP / 100}%</small>
          </span>
          <span title={`Price confirmed ${FILL_DELAY}s after the order`}>
            <Timer size={22} />
            <small>+{FILL_DELAY}s</small>
          </span>
        </div>
        <div className="arrow">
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
              <ExternalLink size={14} />
            </a>
          </li>
        ))}
      </ul>
      <p className="muted small center-text">
        <code>npm run verify</code> checks every price against Chainlink.
      </p>
    </div>
  );
}
