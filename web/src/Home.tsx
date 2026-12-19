// The front page: what sMAG7 is, a live order preview, how an order fills, how to check it, and
// questions. Every number is read from the contracts (the vault, the guard) or the price history;
// nothing on this page is sample data.
import { ReactNode, useEffect, useRef, useState } from "react";
import {
  ArrowRight, ArrowUpRight, BadgeCheck, CalendarClock, Check, CircleDollarSign, Clock3, FileCode2,
  FingerprintPattern, FolderGit2, Landmark, Layers, Minus, Moon, Play, Plus, Scale, ShieldCheck, TestTubes,
} from "lucide-react";
import { DEPLOY, Market, fmt, quoteBuy, readMarket, usd7 } from "./chain";
import { FILL_DELAY, History, LAUNCH, RANGES, gapLimit, guard, loadHistory, slice, until } from "./lib";
import { Orbit } from "./Orbit";
import { ThemeToggle } from "./theme";
import { BRAND, Fan, Spark } from "./viz";

const REPO = "https://github.com/mycyi1994-hash/STELLAR";
const APP = "#market";
const PAY = 100n * 10_000_000n;

function useMarket() {
  const [m, setM] = useState<Market | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    let live = true;
    const load = () => readMarket().then((x) => { if (live) { setM(x); setErr(false); } }).catch(() => live && setErr(true));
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

const go = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });

export default function Home() {
  const { m, err } = useMarket();
  const [hist, setHist] = useState<History | null>(null);
  const now = useNow();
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
        <a className="home-cta sm" href={APP}>Launch app <ArrowRight size={15} /></a>
      </header>

      <section className="h-hero">
        <div className="hero-copy">
          <p className="hero-kicker"><s>A US brokerage account.</s> A passkey.</p>
          <h1><span className="nowrap">The Magnificent 7.</span><br /><em>In <u>one token</u>.</em></h1>
          <p className="hero-sub">
            sMAG7 follows Apple, Microsoft, NVIDIA, Amazon, Meta, Tesla and Alphabet in equal parts. Buy it with
            USDC on Stellar, 24 hours a day, five days a week.
          </p>
          <div className="hero-actions">
            <a className="home-cta" href={APP}>Launch app <ArrowRight size={17} /></a>
            <a className="home-ghost" href="#demo"><Play size={15} fill="currentColor" /> Try demo</a>
          </div>
          <ul className="hero-logos" aria-label="The seven stocks">
            {(m?.components.map((c) => c.symbol) ?? DEPLOY.config.components).map((s) => (
              <li key={s} style={{ ["--b" as string]: BRAND[s] }}>{s}</li>
            ))}
          </ul>
        </div>
        <HeroCard m={m} err={err} hist={hist} now={now} />
      </section>

      <section className="home-strip" aria-label="In short">
        <Feature icon={<Layers size={19} />} title="Seven stocks, one token">Equal parts, rebalanced every {DEPLOY.config.rebalance_interval / 86400} days.</Feature>
        <Feature icon={<Scale size={19} />} title="Two of three prices">Coinbase, Binance and Arbitrum must agree within {gapLimit() / 100}%.</Feature>
        <Feature icon={<CalendarClock size={19} />} title="Open 24/5">Pre-market, regular hours, after-hours and overnight. NYSE holidays off.</Feature>
        <Feature icon={<Landmark size={19} />} title="Borrow on Blend">Post sMAG7 and borrow USDC against it.</Feature>
      </section>

      <Steps m={m} />
      <Checks />
      <Faq />

      <section className="home-final">
        <div>
          <span className="home-eyebrow">Testnet</span>
          <h2>Start with $1,000 in test USDC.</h2>
          <p>A passkey makes the account. No seed phrase, no XLM.</p>
        </div>
        <div className="hero-actions">
          <a className="home-cta" href={APP}>Launch app <ArrowRight size={17} /></a>
          <a className="home-ghost" href="#demo"><Play size={15} fill="currentColor" /> Try demo</a>
        </div>
      </section>

      <footer className="home-foot">
        <span><img src="./logo.svg" alt="" width={18} height={18} /> Orbit7 · Stellar testnet · not shares · unaudited</span>
        <nav aria-label="Links">
          <a href={REPO} target="_blank" rel="noreferrer"><FolderGit2 size={15} /> GitHub</a>
          <a href="#studio/proof">Proof center</a>
          <a href={`${REPO}/blob/main/docs/contracts.md`} target="_blank" rel="noreferrer">Contracts</a>
          <a href={`${REPO}/blob/main/SECURITY.md`} target="_blank" rel="noreferrer">Security</a>
        </nav>
      </footer>
    </div>
  );
}

function Feature({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <div className="feature">
      <span className="feature-ico">{icon}</span>
      <b>{title}</b>
      <p>{children}</p>
    </div>
  );
}

/** The live order card: today's price, a week of history and what $100 buys now. */
function HeroCard({ m, err, hist, now }: { m: Market | null; err: boolean; hist: History | null; now: number }) {
  const [quote, setQuote] = useState<bigint | null | undefined>();
  const nav = m?.nav.nav;
  useEffect(() => {
    if (nav === undefined) return;
    let live = true;
    quoteBuy(PAY).then((q) => live && setQuote(q)).catch(() => live && setQuote(null));
    return () => { live = false; };
  }, [nav]);
  const g = m ? guard(m) : null;
  const price = nav !== undefined ? Number(nav) / 1e8 : null;
  const pts = m && hist ? slice(hist, hist.nav, RANGES["1W"], now - (now % 60), price ?? undefined) : [];
  const since = nav !== undefined ? Number(((nav - LAUNCH) * 10_000n) / LAUNCH) / 100 : 0;
  const fee = (PAY * BigInt(DEPLOY.config.fee_bps)) / 10_000n;
  const state = !g ? null : g.tone === "open" ? { cls: "ok", text: "Live" } : g.tone === "closed" ? { cls: "off", text: "Market closed" } : { cls: "warn", text: "Price on hold" };
  const chipTop = !g ? null : g.tone === "open" ? <><Check size={13} /> 2 of 3 prices agree</> : g.tone === "closed" ? <><Moon size={13} /> Opens in {until(g.next, now)}</> : <><Clock3 size={13} /> Waiting for prices to agree</>;
  return (
    <div className="hero-card-wrap">
      {chipTop && <span className="float-chip top">{chipTop}</span>}
      <article className="hero-card" aria-label="Order preview">
        <header>
          <span className="hc-title"><img src="./smag7.svg" alt="" width={22} height={22} /> Order preview</span>
          {state ? <span className={`hc-pill ${state.cls}`}><i />{state.text}</span> : err ? <span className="hc-pill off"><i />Testnet unreachable</span> : <span className="hc-pill"><i />Loading</span>}
        </header>
        <div className="hc-price">
          <div>
            <small>sMAG7</small>
            <b>{price === null ? "—" : "$" + price.toFixed(2)}</b>
            {price !== null && <span className={since >= 0 ? "up" : "down"}>{since >= 0 ? "+" : ""}{since.toFixed(2)}% since launch</span>}
          </div>
          {pts.length > 1 && <Spark values={pts.map((p) => p.v)} up={pts[pts.length - 1].v >= pts[0].v} w={150} h={46} />}
        </div>
        <div className="hc-trade">
          <div>
            <small>You pay</small>
            <b>$100 <i><CircleDollarSign size={15} /> USDC</i></b>
          </div>
          <ArrowRight size={18} className="hc-arrow" />
          <div>
            <small>You get about</small>
            <b>{quote === undefined ? "…" : quote === null ? "—" : fmt(quote, 7, 4)} <i>sMAG7</i></b>
          </div>
        </div>
        {m && <Fan components={m.components} usd={PAY} fee={fee} />}
        <a className="home-cta block" href={APP}>Buy sMAG7 <ArrowRight size={17} /></a>
        <p className="hc-foot">{usd7(fee)} fee · fills at the next confirmed price, {FILL_DELAY} s or more after you order</p>
      </article>
      {m && <span className="float-chip bottom"><BadgeCheck size={13} /> Prices checked on-chain</span>}
    </div>
  );
}

const STEPS = [
  { n: "01", title: "Pay with USDC", text: "A passkey makes a test account with $1,000 in test USDC. Pick an amount and sign once." },
  { n: "02", title: "The guard checks", text: `Your order waits at least ${FILL_DELAY} s for the next price. It fills only while the market is open and two of three sources agree.` },
  { n: "03", title: "Hold sMAG7", text: "One token for seven stocks. Sell it while the market is open, or borrow USDC against it on Blend." },
];

function Steps({ m }: { m: Market | null }) {
  const [at, setAt] = useState(0);
  const paused = useRef(false);
  useEffect(() => {
    const t = setInterval(() => { if (!paused.current) setAt((x) => (x + 1) % STEPS.length); }, 5000);
    return () => clearInterval(t);
  }, []);
  return (
    <section className="home-sec steps-sec" id="how" onMouseEnter={() => (paused.current = true)} onMouseLeave={() => (paused.current = false)}>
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
              {i === at && <p>{s.text}</p>}
            </li>
          ))}
        </ol>
        <a className="home-cta sm" href={APP}>Open the app <ArrowRight size={15} /></a>
      </div>
      <div className="steps-art" aria-hidden>
        {at === 0 && <ArtPay />}
        {at === 1 && <ArtGuard m={m} />}
        {at === 2 && m && (
          <div className="art-orbit">
            <Orbit nav={m.nav.nav} launch={LAUNCH} components={m.components} maxGap={gapLimit()} live={m.nav.live}
              center={<><img src="./smag7.svg" width="44" alt="" /><b>sMAG7</b></>} />
          </div>
        )}
      </div>
    </section>
  );
}

function ArtPay() {
  return (
    <div className="art art-pay">
      <div className="art-tile"><FingerprintPattern size={22} /><span><b>Passkey</b><small>No seed phrase</small></span></div>
      <div className="art-dots"><i /><i /><i /></div>
      <div className="art-tile big"><CircleDollarSign size={26} /><span><b>$1,000</b><small>Test USDC</small></span></div>
      <div className="art-dots"><i /><i /><i /></div>
      <div className="art-tile"><Check size={22} /><span><b>Order placed</b><small>One signature</small></span></div>
    </div>
  );
}

function ArtGuard({ m }: { m: Market | null }) {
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
        <span><small>Largest gap now</small><b>{gap === null ? "—" : gap.toFixed(2) + "%"}</b></span>
        <span><small>Limit</small><b>{gapLimit() / 100}%</b></span>
        <span><small>Market</small><b>{!g ? "—" : g.tone === "closed" ? "Closed" : "Open"}</b></span>
      </div>
    </div>
  );
}

function Checks() {
  const tiles: { icon: ReactNode; title: string; text: string; href: string }[] = [
    { icon: <FileCode2 size={20} />, title: "Code matches the chain", text: "npm run verify rebuilds every contract and compares it with the deployed wasm.", href: `${REPO}#three-minutes-try-it-and-verify-it` },
    { icon: <TestTubes size={20} />, title: "Tested and fuzzed", text: "149 contract tests, fuzzing and 90% line coverage in CI.", href: `${REPO}#how-to-run` },
    { icon: <ShieldCheck size={20} />, title: "Scout static analysis", text: "CoinFabrik's Scout runs in CI. Every finding is explained.", href: `${REPO}/blob/main/audits/SCOUT.md` },
    { icon: <Scale size={20} />, title: "Refusals on-chain", text: "A scripted run where the guard refuses bad prices, with every transaction.", href: `${REPO}#the-guard-refusing-on-chain` },
  ];
  return (
    <section className="home-sec checks-sec" id="check">
      <div className="checks-card">
        <div className="checks-copy">
          <span className="home-eyebrow"><ShieldCheck size={14} /> Security</span>
          <h2>Check it yourself.</h2>
          <p>Testnet and unaudited. Every price the vault stores can be compared with its Chainlink round or Binance candle.</p>
          <a className="home-link" href="#studio/proof">Open the proof center <ArrowUpRight size={15} /></a>
        </div>
        <div className="checks-art" aria-hidden>
          <span className="ring r1" /><span className="ring r2" />
          <div className="checks-shield"><img src="./logo.svg" alt="" width={44} height={44} /><Check size={18} /></div>
          {["MarketClock", "PriceGuard", "Vault", "NavFeed"].map((s, i) => <span key={s} className={`orbit-chip c${i}`}>{s}</span>)}
        </div>
        <div className="checks-tiles">
          {tiles.map((t) => (
            <a key={t.title} className="check-tile" href={t.href} target="_blank" rel="noreferrer">
              <span className="feature-ico">{t.icon}</span>
              <b>{t.title} <ArrowUpRight size={14} /></b>
              <p>{t.text}</p>
            </a>
          ))}
        </div>
      </div>
    </section>
  );
}

const FAQ: [string, string][] = [
  ["What is sMAG7?", "A token on Stellar testnet that follows seven US stocks in equal parts. It is a price exposure, not shares, and nothing here has real value."],
  ["When can I buy?", "While the US market is open 24/5: Sunday 20:00 to Friday 20:00 New York, NYSE holidays off. When it is closed, the demo works at any hour."],
  ["What price do I get?", `The next confirmed price at least ${FILL_DELAY} seconds after your order, less a ${DEPLOY.config.fee_bps / 100}% fee. You can cancel until it fills.`],
  ["What if one price source is wrong?", `Each stock needs two of three sources within ${gapLimit() / 100}%. One bad or missing source cannot move or stop the price alone.`],
  ["Who is on the other side?", "A pool of test USDC. Its liquidity providers gain when the index falls and lose when it rises."],
  ["Do I need a wallet?", "No. A passkey makes a test account with $1,000 in test USDC. Stellar wallets such as LOBSTR also work."],
];

function Faq() {
  const [open, setOpen] = useState(0);
  return (
    <section className="home-sec faq-sec" id="faq">
      <div className="faq-copy">
        <span className="home-eyebrow">FAQ</span>
        <h2>Questions.</h2>
        <a className="home-ghost" href={REPO} target="_blank" rel="noreferrer"><FolderGit2 size={15} /> Read the code</a>
      </div>
      <div className="faq-list">
        {FAQ.map(([q, a], i) => (
          <div key={q} className={`faq-item ${open === i ? "on" : ""}`}>
            <button onClick={() => setOpen(open === i ? -1 : i)} aria-expanded={open === i}>
              <span>{q}</span>
              <i>{open === i ? <Minus size={15} /> : <Plus size={15} />}</i>
            </button>
            {open === i && <p>{a}</p>}
          </div>
        ))}
      </div>
    </section>
  );
}

/** Background: faint grid and orbits with dots that travel along them. */
function Orbits() {
  const rings = [
    { rx: 520, ry: 190, rot: -14, dur: 38 },
    { rx: 700, ry: 260, rot: -14, dur: 52 },
    { rx: 880, ry: 330, rot: -14, dur: 70 },
  ];
  return (
    <svg viewBox="-900 -450 1800 900" preserveAspectRatio="xMidYMid slice">
      {rings.map((r, i) => {
        const d = `M ${-r.rx},0 a ${r.rx},${r.ry} 0 1,0 ${2 * r.rx},0 a ${r.rx},${r.ry} 0 1,0 ${-2 * r.rx},0`;
        return (
          <g key={i} transform={`translate(380,-40) rotate(${r.rot})`}>
            <path id={`orb${i}`} d={d} className="orb-path" />
            {[0, 0.5].map((o) => (
              <circle key={o} r={4} className="orb-dot">
                <animateMotion dur={`${r.dur}s`} repeatCount="indefinite" begin={`-${o * r.dur}s`}>
                  <mpath href={`#orb${i}`} />
                </animateMotion>
              </circle>
            ))}
          </g>
        );
      })}
    </svg>
  );
}
