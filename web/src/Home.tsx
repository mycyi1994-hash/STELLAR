// The front page: what sMAG7 is, a live order card, how an order fills, how to check it, and
// questions. Every number is read from the contracts (the vault, the guard) or the recorded price
// history; nothing on this page is sample data.
import { CSSProperties, useEffect, useRef, useState } from "react";
import {
  ArrowRight, ArrowUpRight, Check, CircleDollarSign, FileCheck2, FileCode2, FingerprintPattern,
  FolderGit2, Minus, Pause, Play, Plus, Scale, ShieldCheck, TestTubes,
} from "lucide-react";
import { BUY_DEFAULT, BUY_PRESETS, saveBuyPreset } from "./buyPreset";
import { DEPLOY, RELAYER_KEYS, type Market, fmt, savedAccount, usd7 } from "./units";
import { FILL_DELAY, History, RANGES, gapLimit, guard, loadHistory, nyTime, orderNote, slice } from "./lib";
import { marketNotice } from "./marketStatus";
import { ThemeToggle } from "./theme";
import "./home.css";
import { BRAND, Fan, Spark } from "./viz";

// The network code (Stellar SDK) loads after the page paints; the page itself needs none of it.
const chain = () => import("./chain");

const REPO = "https://github.com/mycyi1994-hash/STELLAR";
const APP = "#market";
const SYMBOLS = DEPLOY.config.components;
// Where passkeys cannot work (an IP host, an old browser) the app makes a local test key instead,
// so the page never promises a face or fingerprint sign-in it cannot give. The same test as
// account.ts passkeysSupported(), kept here so Home needs no account code to say it.
const PASSKEY = typeof window !== "undefined" && !!window.PublicKeyCredential && window.isSecureContext &&
  !/^(?:\d+\.){3}\d+$/.test(location.hostname) && !location.hostname.includes(":");

function useMarket() {
  const [m, setM] = useState<Market | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    let live = true;
    // A slow read can outlast the poll: skip the tick while one runs, so reads never pile up.
    let busy = false;
    const load = () => {
      if (busy) return;
      busy = true;
      chain().then((c) => c.readNav()).then((x) => { if (live) { setM(x); setErr(false); } }).catch(() => live && setErr(true)).finally(() => { busy = false; });
    };
    load();
    const t = setInterval(load, 15_000);
    return () => { live = false; clearInterval(t); };
  }, []);
  return { m, err };
}

function useNow() {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 30_000);
    return () => clearInterval(t);
  }, []);
  return now;
}

const reduceMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const canHover = () => typeof matchMedia === "function" && matchMedia("(hover: hover)").matches;
const go = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: reduceMotion() ? "auto" : "smooth", block: "start" });

/** True while the element is on screen (decorative motion runs only then). */
function useInView<T extends Element>(threshold = 0) {
  const ref = useRef<T>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver !== "function") { setSeen(true); return; }
    const io = new IntersectionObserver(([e]) => setSeen(e.isIntersecting), { threshold });
    io.observe(el);
    return () => io.disconnect();
  }, [threshold]);
  return [ref, seen] as const;
}

/** A grey bar where a number will be: shimmering while it loads, still when it cannot load. */
const Sk = ({ w, off }: { w: string; off?: boolean }) => <span className={off ? "sk off" : "sk"} style={{ width: w }} aria-hidden />;

export default function Home() {
  const { m, err } = useMarket();
  const [hist, setHist] = useState<History | null>(null);
  const now = useNow();
  // An account saved on this device, read from storage before the first paint (no network).
  const [back] = useState(savedAccount);
  useEffect(() => { loadHistory().then(setHist); }, []);
  useEffect(() => { document.title = "Orbit7: the Magnificent Seven in one token, on Stellar"; }, []);

  return (
    <div className="home">
      <div className="home-bg" aria-hidden><Orbits /></div>
      <header className="home-top">
        <a className="brand" href="./" aria-label="Orbit7 home">
          <img src="./logo.svg" alt="" width={28} height={28} />
          <span>Orbit7</span>
        </a>
        <nav aria-label="Page">
          <button onClick={() => go("how")}>How it works</button>
          <button onClick={() => go("check")}>Security</button>
          <button onClick={() => go("faq")}>FAQ</button>
          <a href="#studio">Studio</a>
        </nav>
        <ThemeToggle />
        {back
          ? <a className="home-ghost sm" href="#portfolio">Portfolio <ArrowRight size={14} /></a>
          : <a className="home-ghost sm" href={APP}>Launch app <ArrowRight size={14} /></a>}
      </header>

      <main id="main">
      <section className="h-hero">
        <div className="hero-copy">
          <span className="hero-tag"><i />Stellar testnet · no real money</span>
          <h1><span className="nowrap">The Magnificent 7.</span><br />In <u>one token</u>.</h1>
          {/* right under the headline, so a cropped hero still says what the token is not */}
          <p className="hero-fine">Synthetic · not shares</p>
          <p className="hero-sub">Tracks seven US tech giants in equal parts. <span className="nowrap">Buy and sell 24/5.</span></p>
          <div className="hero-actions">
            <a className="home-cta" href={APP}>Launch app <ArrowRight size={14} /></a>
            <a className="home-ghost" href="#demo"><Play size={15} fill="currentColor" /> Practice</a>
          </div>
        </div>
        <HeroCard m={m} err={err} hist={hist} now={now} />
      </section>

      <Steps m={m} err={err} />
      <Checks />
      <Faq />

      <section className="home-final">
        <div>
          <span className="home-eyebrow">Testnet · no real money</span>
          <h2>{back ? "Pick up where you left off." : "Start with $1,000 in test USDC."}</h2>
          <p>{back ? "Your account is saved on this device." : PASSKEY ? "No wallet needed. Sign in with your face or fingerprint." : "No wallet needed. A local test account is made in this browser."}</p>
        </div>
        <div className="hero-actions">
          <a className="home-cta" href={APP}>Launch app <ArrowRight size={14} /></a>
          <a className="home-ghost" href="#demo"><Play size={15} fill="currentColor" /> Practice</a>
        </div>
      </section>
      </main>

      <footer className="home-foot">
        <span><img src="./logo.svg" alt="" width={18} height={18} /> Orbit7 · Stellar testnet · no real money · not shares · unaudited</span>
        <nav aria-label="Links">
          <a href={REPO} target="_blank" rel="noreferrer"><FolderGit2 size={15} /> GitHub</a>
          <a href="#studio/proof">Proof center</a>
          <a href={`${REPO}/blob/main/docs/contracts.md`} target="_blank" rel="noreferrer">Contracts <ArrowUpRight size={14} /></a>
          <a href={`${REPO}/blob/main/SECURITY.md`} target="_blank" rel="noreferrer">Security policy <ArrowUpRight size={14} /></a>
        </nav>
      </footer>
    </div>
  );
}

/** The order card: today's price, a week of history, and what the chosen amount buys now. Every
 * part keeps its final size while the market loads (grey bars, never a dash), so nothing moves or
 * changes its words when the numbers arrive. */
function HeroCard({ m, err, hist, now }: { m: Market | null; err: boolean; hist: History | null; now: number }) {
  const [usd, setUsd] = useState(BUY_DEFAULT);
  const [quote, setQuote] = useState<{ usd: number; q: bigint | null } | null>(null);
  const nav = m?.nav.nav;
  useEffect(() => {
    if (nav === undefined) return;
    let live = true;
    chain().then((c) => c.quoteBuy(BigInt(usd) * 10_000_000n)).then((q) => live && setQuote({ usd, q })).catch(() => live && setQuote({ usd, q: null }));
    return () => { live = false; };
  }, [nav, usd]);
  const pay = BigInt(usd) * 10_000_000n;
  const fee = (pay * BigInt(DEPLOY.config.fee_bps)) / 10_000n;
  // A quote counts only for the amount on screen; until the new one is back it reads "…".
  const q = quote && quote.usd === usd ? quote.q : undefined;
  // A slow testnet: after 4 s the card says it is still connecting and shows its button (disabled).
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (m) return;
    const t = setTimeout(() => setLate(true), 4000);
    return () => clearTimeout(t);
  }, [m]);
  const loading = !m && !err;
  const g = m ? guard(m) : null;
  const notice = m ? marketNotice(m, gapLimit()) : null;
  const live = nav !== undefined ? Number(nav) / 1e8 : null;
  // Until the vault answers (or when it cannot): the last price the history recorded, at once and
  // with its time. Never shown as a live price.
  const lastT = hist && hist.n > 0 ? hist.t0 + (hist.n - 1) * hist.step : null;
  const last = live === null && hist && lastT !== null ? { v: hist.nav[hist.n - 1], t: lastT } : null;
  const price = live ?? last?.v ?? null;
  const pts = hist && live !== null ? slice(hist, hist.nav, RANGES["1W"], now - (now % 60), live)
    : hist && last ? slice(hist, hist.nav, RANGES["1W"], last.t + 1) : [];
  // The change is over the week the sparkline draws. Before the launch the history is rebuilt from
  // the stocks' past prices, so while the week reaches back past it, the card measures from the
  // launch price instead (the contract's launch NAV) and says so.
  const launch = hist ? hist.launch : 0;
  const since = pts.length > 1 && pts[0].t < launch;
  const span = since ? [{ t: launch, v: Number(DEPLOY.config.launch_nav) / 1e8 }, ...pts.filter((p) => p.t > launch)] : pts;
  const week = live !== null && span.length > 1 ? (span[span.length - 1].v / span[0].v - 1) * 100 : null;
  const state = err ? { cls: "off", text: "Testnet unreachable" } : !g ? (late ? { cls: "warn", text: "Connecting…" } : null) : g.tone === "open" ? { cls: "ok", text: "Live" } : g.tone === "closed" ? { cls: "off", text: "Market closed" } : { cls: "warn", text: "Price on hold" };
  // Without a market read, or while buys are paused, no order can be placed: offer the practice run.
  const practice = err || notice?.state === "paused";
  return (
    <div className="hero-card-wrap">
      <article className="hero-card" aria-label="Order preview" aria-busy={loading}>
        <header>
          <span className="hc-title"><img src="./smag7.svg" alt="" width={22} height={22} /> Order preview</span>
          {state ? <span className={`hc-pill ${state.cls}`}><i />{state.text}</span> : <Sk w="104px" />}
        </header>
        <div className="hc-price">
          <div>
            <small>sMAG7</small>
            <b>{price === null ? <Sk w="128px" off={err} /> : "$" + price.toFixed(2)}</b>
            {last ? <span className="hc-stamp">As of {nyTime(last.t)}</span>
              : week !== null ? <span className={week >= 0 ? "up" : "down"}>{`${week >= 0 ? "+" : "−"}${Math.abs(week).toFixed(2)}% ${since ? "since launch" : "past week"}`}</span>
              : <Sk w="120px" off={err} />}
          </div>
          {span.length > 1 && <Spark values={span.map((p) => p.v)} up={span[span.length - 1].v >= span[0].v} w={150} h={46} />}
        </div>
        <div className="hc-pay">
          <small id="hc-pay-l">You pay in USDC</small>
          <div className="hc-presets" role="group" aria-labelledby="hc-pay-l">
            {BUY_PRESETS.map((v) => (
              <button key={v} type="button" aria-pressed={usd === v} onClick={() => setUsd(v)}>{`$${v}`}</button>
            ))}
          </div>
        </div>
        <div className="hc-get">
          <small>You get about</small>
          <b aria-live="polite"><span className="hc-q">{loading || err || q === null ? <Sk w="100%" off={!loading} /> : q === undefined ? "…" : fmt(q, 7, 4)}</span> <i>sMAG7</i></b>
        </div>
        {m ? <Fan components={m.components} usd={pay} fee={fee} /> : <FanWait off={err} />}
        {loading
          ? late ? <button type="button" className="home-ghost block" disabled>Queue a buy <ArrowRight size={14} /></button> : <span className="sk sk-btn" aria-hidden />
          : practice
            ? <a className="home-ghost block" href="#demo"><Play size={15} fill="currentColor" /> Practice</a>
            : <a className="home-ghost block" href={APP} onClick={() => saveBuyPreset(usd)}>{m && !m.nav.live ? "Queue a buy" : "Buy sMAG7"} <ArrowRight size={14} /></a>}
        <p className="hc-foot">{usd7(fee)} fee{m ? " · " + keepTogether(orderNote(m.nav, notice, "buy")) : ""}</p>
      </article>
    </div>
  );
}

/** "… Sun 20:00 New York (in 1d 6h)." breaks only before the time, never inside it or its countdown. */
const keepTogether = (note: string) => note.replace(/(\w{3} \d\d:\d\d New York)( \(in [^)]*\))?/, (t) => t.replace(/ /g, "\u00a0"));

/** The fan's shape before the split is known: same lines and tickers, grey bars for the amounts. */
function FanWait({ off }: { off: boolean }) {
  const n = SYMBOLS.length;
  const xs = SYMBOLS.map((_, i) => (320 * (i + 0.5)) / n);
  return (
    <div className="fan fan-wait" aria-hidden={!off}>
      <div className="fan-head"><b>{n} stocks</b><span>{off ? "Needs the testnet" : "One order"}</span></div>
      <svg viewBox="0 0 320 70" preserveAspectRatio="none" aria-hidden>
        {SYMBOLS.map((s, i) => <path key={s} d={`M160,2 C160,40 ${xs[i]},30 ${xs[i]},68`} style={{ ["--b" as string]: BRAND[s] ?? "#8a8f9c" }} />)}
        <circle cx="160" cy="3" r="3" />
      </svg>
      <ol style={{ gridTemplateColumns: `repeat(${n}, 1fr)` }}>
        {SYMBOLS.map((s) => (
          <li key={s} style={{ ["--b" as string]: BRAND[s] ?? "#8a8f9c" }}>
            <div className="fan-cell"><b>{s}</b><Sk w="44px" off={off} /></div>
          </li>
        ))}
      </ol>
    </div>
  );
}

const STEPS = [
  { n: "01", title: "Pay with USDC", text: `${PASSKEY ? "Sign in with your face or fingerprint." : "Create a local test account."} Pick an amount and confirm once.` },
  { n: "02", title: "The guard checks", text: `Your order waits at least ${FILL_DELAY} s for the next price. It fills only while the market is open and two price sources agree.` },
  { n: "03", title: "Hold sMAG7", text: "One token for seven stocks. Sell it while the market is open, or borrow test USDC on Blend against it." },
];
const STEP_MS = 5000;

function Steps({ m, err }: { m: Market | null; err: boolean }) {
  const [at, setAt] = useState(0);
  // Auto-advance only without reduced motion, while on screen, and not while the reader points at or
  // tabs into the section. The play/pause button turns it off for good. The bar under the current
  // step is the timer: the next step comes when its fill ends, so a pause holds both.
  const [play, setPlay] = useState(() => !reduceMotion());
  const [hover, setHover] = useState(false);
  const [focus, setFocus] = useState(false);
  const [ref, seen] = useInView<HTMLElement>(0.3);
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const q = matchMedia("(prefers-reduced-motion: reduce)");
    const f = () => { if (q.matches) setPlay(false); };
    q.addEventListener?.("change", f);
    return () => q.removeEventListener?.("change", f);
  }, []);
  // Pointing pauses only with a real mouse: a touch screen has no hover to end (a tap would leave it on).
  const running = play && seen && !(hover && canHover()) && !focus;
  const art = useRef<HTMLDivElement>(null);
  useEffect(() => { art.current?.setAttribute("inert", ""); }, []);
  return (
    <section ref={ref} className="home-sec steps-sec" id="how"
      onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}
      onFocus={() => setFocus(true)}
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocus(false); }}>
      <div className="steps-col">
        <span className="home-eyebrow">How it works</span>
        <h2>Three steps, one signature.</h2>
        <ol className="steps">
          {STEPS.map((s, i) => (
            <li key={s.n} className={i === at ? "on" : ""}>
              <button onClick={() => setAt(i)} aria-expanded={i === at}>
                <span className="step-n">{s.n}</span>
                <span className="step-t">{s.title}</span>
              </button>
              {/* Every text sits in the same cell, so the list keeps the tallest step's height. */}
              {i === at && (
                <div className="step-body">
                  {STEPS.map((x, j) => <p key={x.n} className={j === i ? "on" : undefined} aria-hidden={j === i ? undefined : true}>{x.text}</p>)}
                  <span className="step-bar" aria-hidden>
                    {play && <i style={{ animationDuration: `${STEP_MS}ms`, animationPlayState: running ? "running" : "paused" }}
                      onAnimationEnd={() => setAt((x) => (x + 1) % STEPS.length)} />}
                  </span>
                </div>
              )}
            </li>
          ))}
        </ol>
        <div className="steps-foot">
          <a className="home-cta sm" href={APP}>Launch app <ArrowRight size={14} /></a>
          <button className="steps-play" onClick={() => setPlay(!play)} aria-label={play ? "Pause steps" : "Play steps"} title={play ? "Pause" : "Play"}>
            {play ? <Pause size={15} /> : <Play size={15} />}
          </button>
        </div>
      </div>
      <div className="steps-art" aria-hidden ref={art}>
        <div className={`art-slot ${at === 0 ? "on" : ""}`}><ArtPay /></div>
        <div className={`art-slot ${at === 1 ? "on" : ""}`}><ArtGuard m={m} err={err} /></div>
        <div className={`art-slot ${at === 2 ? "on" : ""}`}><ArtHold /></div>
      </div>
    </section>
  );
}

function ArtPay() {
  return (
    <div className="art art-pay">
      {PASSKEY
        ? <div className="art-tile"><FingerprintPattern size={22} /><span><b>Face or fingerprint</b><small>No password</small></span></div>
        : <div className="art-tile"><ShieldCheck size={22} /><span><b>Local test key</b><small>No password</small></span></div>}
      <div className="art-dots"><i /><i /><i /></div>
      <div className="art-tile big"><CircleDollarSign size={26} /><span><b>$1,000</b><small>Test USDC</small></span></div>
      <div className="art-dots"><i /><i /><i /></div>
      <div className="art-tile"><Check size={22} /><span><b>Order placed</b><small>One signature</small></span></div>
    </div>
  );
}

function ArtGuard({ m, err }: { m: Market | null; err: boolean }) {
  const g = m ? guard(m) : null;
  const gap = m ? Math.max(...m.components.map((c) => c.gap_bps)) / 100 : null;
  return (
    <div className="art art-guard">
      <div className="art-srcs">
        {["Coinbase", "Binance", "Arbitrum"].map((s) => <span key={s} className="art-src">{s}</span>)}
      </div>
      <svg className="art-lines" viewBox="0 0 300 70" preserveAspectRatio="none">
        <path d="M50,0 C50,40 150,30 150,70" /><path d="M150,0 L150,70" /><path d="M250,0 C250,40 150,30 150,70" />
      </svg>
      <div className="art-shield"><ShieldCheck size={40} /></div>
      <div className="art-read">
        <span><small>Source gap</small><b>{gap === null ? <Sk w="52px" off={err} /> : gap.toFixed(2) + "%"}</b></span>
        <span><small>Limit</small><b>{gapLimit() / 100}%</b></span>
        <span><small>Market</small><b>{!g ? <Sk w="52px" off={err} /> : g.tone === "closed" ? "Closed" : "Open"}</b></span>
      </div>
    </div>
  );
}

/** Step 3: one token, seven stocks. A still picture (the live orbit is on the Market tab). */
function ArtHold() {
  return (
    <div className="art art-hold">
      <span className="hold-ring" />
      {SYMBOLS.map((s, i) => {
        const a = (i / SYMBOLS.length) * 2 * Math.PI - Math.PI / 2;
        const style = { left: `${50 + 40 * Math.cos(a)}%`, top: `${50 + 40 * Math.sin(a)}%`, ["--b" as string]: BRAND[s] } as CSSProperties;
        return <span key={s} className="hold-chip" style={style}>{s}</span>;
      })}
      <span className="hold-core"><img src="./smag7.svg" width={44} height={44} alt="" /><b>sMAG7</b></span>
    </div>
  );
}

function Checks() {
  const rows = [
    // Each row opens the page that shows what its words promise, inside the app.
    { icon: <FileCheck2 size={18} />, title: "See the live price check", href: "#guard" },
    { icon: <FileCode2 size={18} />, title: "Code matches the chain", href: "#studio/proof" },
    { icon: <TestTubes size={18} />, title: "Tested and stress-tested", href: "#studio/proof/receipts" },
    { icon: <Scale size={18} />, title: "Watch the guard refuse", href: "#studio/lab/gap" },
  ];
  return (
    <section className="home-sec checks-sec" id="check">
      <div className="checks-card">
        <div className="checks-copy">
          <span className="home-eyebrow"><ShieldCheck size={14} /> Security</span>
          <h2>Check it yourself.</h2>
          <p>Testnet and unaudited.</p>
        </div>
        <ul className="checks-list">
          {rows.map((t) => {
            const ext = t.href.startsWith("http");
            return (
              <li key={t.title}>
                <a className="check-row" href={t.href} {...(ext ? { target: "_blank", rel: "noreferrer" } : {})}>
                  <span className="check-ico">{t.icon}</span>
                  <b>{t.title}</b>
                  {ext ? <ArrowUpRight size={14} /> : <ArrowRight size={14} />}
                </a>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}

const FAQ: [string, string][] = [
  ["What is sMAG7?", `A token on Stellar testnet that follows seven US stocks in equal parts, rebalanced every ${DEPLOY.config.rebalance_interval / 86400} days. It is a price exposure, not shares, and nothing here has real value.`],
  ["Who holds my money?", "Your own Stellar account holds your test USDC and sMAG7. Open orders wait in the vault. A filled buy joins the pool that sMAG7 is a claim on. We can pause new buys and pool deposits, not sells or cancels. We run the price relay, and nothing fills without prices."],
  ["When can I buy?", "While the US market is open 24/5: Sun 20:00 to Fri 20:00 New York, NYSE holidays off. When it is closed, you can queue a buy for the next open."],
  ["What price do I get?", `The next confirmed price at least ${FILL_DELAY} s after your order, less a ${DEPLOY.config.fee_bps / 100}% fee each way. You can cancel until that price arrives.`],
  ["What if one price source is wrong?", `In regular hours, any two of Coinbase, Binance and Arbitrum must agree within ${gapLimit() / 100}%. Outside them, Coinbase and Binance must both agree, so one missing source pauses fills. ${RELAYER_KEYS === 1 ? "One relayer posts all three today." : "Each source has its own relayer key; we run all three."}`],
  ["Who is on the other side?", "A pool of test cash. The people who fund it gain when the index falls and lose when it rises. If the pool ever runs short, buys are refunded and sellers share what is left instead of the full price."],
];

function Faq() {
  const [open, setOpen] = useState(0);
  return (
    <section className="home-sec faq-sec" id="faq">
      <span className="home-eyebrow">FAQ</span>
      <h2>Questions.</h2>
      <div className="faq-list">
        {FAQ.map(([q, a], i) => (
          <div key={q} className={`faq-item ${open === i ? "on" : ""}`}>
            <button onClick={() => setOpen(open === i ? -1 : i)} aria-expanded={open === i} aria-controls={`faq-a${i}`}>
              <span>{q}</span>
              <i>{open === i ? <Minus size={15} /> : <Plus size={15} />}</i>
            </button>
            {open === i && <p id={`faq-a${i}`}>{a}</p>}
          </div>
        ))}
      </div>
    </section>
  );
}

/** Background: faint grid and orbits with dots that travel each orbit once, then rest (WCAG 2.2.2). */
function Orbits() {
  const rings = [
    { rx: 520, ry: 190, rot: -14, dur: 38 },
    { rx: 700, ry: 260, rot: -14, dur: 52 },
    { rx: 880, ry: 330, rot: -14, dur: 70 },
  ];
  const [ref, seen] = useInView<SVGSVGElement>();
  useEffect(() => {
    const svg = ref.current;
    if (!svg?.pauseAnimations) return;
    if (seen) svg.unpauseAnimations(); else svg.pauseAnimations();
  }, [seen, ref]);
  // The dots stay clear of text: they fade out below the hero and left of the hero card, where the
  // headline sits (the hero is centred like the viewBox, so its copy ends near x = 40 at every desktop
  // width). Below 980 px the copy spans the page, so the orbits are hidden there (home.css).
  // Each ring's second dot rides the same ellipse turned half a turn, so the two rest apart.
  return (
    <svg ref={ref} viewBox="-900 -450 1800 900" preserveAspectRatio="xMidYMid slice">
      <defs>
        <linearGradient id="orb-fade" gradientUnits="userSpaceOnUse" x1="0" y1="-450" x2="0" y2="450">
          <stop offset="0.58" stopColor="#fff" />
          <stop offset="0.66" stopColor="#000" />
        </linearGradient>
        <linearGradient id="orb-side" gradientUnits="userSpaceOnUse" x1="40" y1="0" x2="110" y2="0">
          <stop offset="0" stopColor="#000" />
          <stop offset="1" stopColor="#fff" />
        </linearGradient>
        <linearGradient id="orb-copy" gradientUnits="userSpaceOnUse" x1="-60" y1="0" x2="90" y2="0">
          <stop offset="0" stopColor="#262626" />
          <stop offset="1" stopColor="#fff" />
        </linearGradient>
        <mask id="orb-mask" maskUnits="userSpaceOnUse" x="-2000" y="-450" width="4000" height="900">
          <rect x="-2000" y="-450" width="4000" height="900" fill="url(#orb-fade)" />
        </mask>
        <mask id="orb-mask-side" maskUnits="userSpaceOnUse" x="-2000" y="-450" width="4000" height="900">
          <rect x="-2000" y="-450" width="4000" height="900" fill="url(#orb-side)" />
        </mask>
        <mask id="orb-mask-copy" maskUnits="userSpaceOnUse" x="-2000" y="-450" width="4000" height="900">
          <rect x="-2000" y="-450" width="4000" height="900" fill="url(#orb-copy)" />
        </mask>
      </defs>
      {/* The lines fade to a trace behind the headline and paragraph, so they never cross the text. */}
      <g mask="url(#orb-mask-copy)">{rings.map((r, i) => (
        <g key={i} transform={`translate(380,-40) rotate(${r.rot})`}>
          <path id={`orb${i}`} d={`M ${-r.rx},0 a ${r.rx},${r.ry} 0 1,0 ${2 * r.rx},0 a ${r.rx},${r.ry} 0 1,0 ${-2 * r.rx},0`} className="orb-path" />
        </g>
      ))}</g>
      <g mask="url(#orb-mask)"><g mask="url(#orb-mask-side)">
        {rings.map((r, i) => (
          <g key={i} transform={`translate(380,-40) rotate(${r.rot})`}>
            {[0, 180].map((turn) => (
              <g key={turn} transform={`rotate(${turn})`}>
                <circle r={4} className="orb-dot">
                  <animateMotion dur={`${r.dur}s`} repeatCount="1" fill="freeze">
                    <mpath href={`#orb${i}`} />
                  </animateMotion>
                </circle>
              </g>
            ))}
          </g>
        ))}
      </g></g>
    </svg>
  );
}
