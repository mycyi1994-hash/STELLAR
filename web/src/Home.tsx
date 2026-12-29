// The front page: a price a lender can trust, a wrong one refused right under it, how it is checked, how a
// contract asks for it, and the app that runs on it. The glass reads the vaults and the replay asks the
// deployed contracts; nothing on this page is sample data.
import { lazy, ReactNode, Suspense, useEffect, useState } from "react";
import { ArrowRight, Minus, Plus } from "lucide-react";
import { DEPLOY, savedAccount } from "./units";
import { OFFERED } from "./products";
import { Boundary } from "./Boundary";
import { Code } from "./Code";
import { RUST } from "./snippets";
import { ThemeToggle } from "./theme";
import { CheckArt, useInView } from "./homeArt";
import { RunCode, Scenes, Words } from "./homeScenes";
import { MotionToggle, OrbitField } from "./motion";
import { Pile } from "./pile";
import { Logo } from "./viz";
import "./home.css";
import "./motion.css";
import "./shared.css";

const Replay = lazy(() => import("./Replay"));
const index = () => import("./HomeIndex");
const HomeIndex = lazy(index);
const HomeStrip = lazy(() => index().then((m) => ({ default: m.HomeStrip })));
const HomeRing = lazy(() => index().then((m) => ({ default: m.HomeRing })));
const CodeResult = lazy(() => index().then((m) => ({ default: m.CodeResult })));

const REPO = "https://github.com/mycyi1994-hash/STELLAR";
const LIMIT = `${DEPLOY.guard.max_gap_bps / 100}%`;
const SPREAD = `${DEPLOY.guard.max_spread_bps / 100}%`;

const reduceMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const go = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: reduceMotion() ? "auto" : "smooth", block: "start" });

export default function Home() {
  // An account saved on this device, read from storage before the first paint (no network).
  const [back] = useState(savedAccount);
  useEffect(() => { document.title = "Orbit7: a stock price lenders can trust, on Stellar"; }, []);
  const app = back ? "#portfolio" : "#market";
  return (
    <div className="home">
      <div className="home-bg" aria-hidden />
      <OrbitField home />
      <div className="home-rails" aria-hidden />
      <header className="home-top">
        <a className="brand" href="./" aria-label="Orbit7 home">
          <img src="./logo.svg" alt="" width={28} height={28} />
          <span>Orbit7</span>
        </a>
        <nav aria-label="Page">
          <button onClick={() => go("security")}>Security</button>
          <a href="#guard">Prices</a>
          <a href="#build">Developers</a>
        </nav>
        <a className="home-cta sm" href={app}>Launch App <ArrowRight size={14} /></a>
      </header>

      <main id="main">
      <section className="h-hero">
        <div className="hero-copy">
          <h1><span className="nowrap">A stock price</span> <span className="nowrap">lenders can trust</span></h1>
          <p className="hero-sub">Or the reason there is none. Checked on Stellar, with the signatures of Chainlink's own nodes.</p>
          <div className="hero-actions">
            <a className="home-cta" href={app}>Launch App <ArrowRight size={16} /></a>
            <button className="home-ghost" onClick={() => go("use")}>Use it in your contract</button>
          </div>
        </div>
        <div className="hero-card-wrap">
          <Boundary area="index">
            <Suspense fallback={<div className="hi hi-loading" style={{ ["--hi-rows" as string]: 7 }} aria-busy="true" />}><HomeIndex /></Suspense>
          </Boundary>
        </div>
      </section>

      <Boundary area="strip"><Suspense fallback={<div className="hs-strip" style={{ height: 68 }} />}><HomeStrip /></Suspense></Boundary>

      <section className="home-sec replay-sec">
        <Words>A wrong price, refused</Words>
        <Boundary area="replay">
          <Suspense fallback={<div className="rp rp-wait" aria-busy="true" />}><Replay /></Suspense>
        </Boundary>
      </section>

      <Checks />

      <section className="home-sec use-sec" id="use">
        <div>
          <Words>Use it in your contract</Words>
          <a className="home-ghost" href="#build">Developers <ArrowRight size={14} /></a>
        </div>
        <RunCode lines={RUST.split("\n").length} result={<Boundary area="result"><Suspense fallback={null}><CodeResult /></Suspense></Boundary>}><Code code={RUST} lang="Rust" /></RunCode>
      </section>

      <section className="home-sec app-sec">
        <Words>An app on that price</Words>
        <Scenes />
      </section>

      <section className="home-sec ring-sec">
        <Words>Pick a basket</Words>
        <Boundary area="ring"><Suspense fallback={<div className="hs-ring" />}><HomeRing /></Suspense></Boundary>
      </section>

      <Faq />

      <section className="home-end">
        <div>
          <Words>Start with 1,000 test USDC</Words>
          <a className="home-cta" href={app}>Launch App <ArrowRight size={16} /></a>
        </div>
        <Pile sizes={HEAP.map(([, d]) => d)}>{HEAP.map(([s, d], i) => <span key={i}>{s === "MAG7" ? <img alt="" src="./smag7.svg" draggable={false} /> : <Logo sym={s} size={d} />}</span>)}</Pile>
      </section>
      </main>

      <footer className="home-foot">
        <span><img src="./logo.svg" alt="" width={18} height={18} /> Orbit7 · testnet · unaudited</span>
        <nav aria-label="Links">
          <a href="#guard">Prices</a>
          <a href="#build">Developers</a>
          <a href={REPO} target="_blank" rel="noreferrer">GitHub</a>
          <a href={`${REPO}/blob/main/SECURITY.md`} target="_blank" rel="noreferrer">Security</a>
        </nav>
        <span className="foot-set"><ThemeToggle /><MotionToggle /></span>
      </footer>
      <div className="foot-word" aria-hidden><span>Orbit7</span></div>
    </div>
  );
}

/** What falls in at the end of the page: everything the guard prices, and the index of seven. */
const HEAP: [string, number][] = [["NVDA", 112], ["MAG7", 150], ["AAPL", 104], ["BTC", 118], ["TSLA", 96], ["GOOGL", 108], ["MSFT", 100], ["ETH", 92], ["AMZN", 110], ["META", 102], ["MAG7", 88], ["XLM", 98], ["NVDA", 74], ["BTC", 78], ["AAPL", 82], ["GOOGL", 72]];

const CHECKS: { title: string; body: ReactNode }[] = [
  { title: "Signed", body: <>4 of 10 Chainlink nodes signed it.</> },
  { title: "Agreed", body: <>A second source is within {LIMIT}.</> },
  { title: "Market open", body: <>The US market is trading.</> },
];
const STEP_MS = 5200;

/** How it works: the three checks down the left, each one drawn on the stage as it is picked. The
 *  steps advance by themselves once while they are on screen, then rest (WCAG 2.2.2); a click or a
 *  key picks one and ends that. */
function Checks() {
  const [step, setStep] = useState(0);
  const [auto, setAuto] = useState(() => !reduceMotion());
  const [ref, seen] = useInView<HTMLElement>(0.35);
  useEffect(() => {
    if (!auto || !seen) return;
    const id = setTimeout(() => (step < CHECKS.length - 1 ? setStep(step + 1) : setAuto(false)), STEP_MS);
    return () => clearTimeout(id);
  }, [auto, seen, step]);
  const pick = (i: number) => { setAuto(false); setStep(i); };
  return (
    <section className="home-sec how-sec" id="security" ref={ref}>
      <div className="how-copy">
        <Words>How a price is checked</Words>
        <ol className={`steps ${auto && seen ? "auto" : ""}`}>
          {CHECKS.map((c, i) => (
            <li key={c.title} className={i === step ? "on" : i < step ? "done" : ""}>
              <button onClick={() => pick(i)} aria-current={i === step ? "step" : undefined}>
                <i>{String(i + 1).padStart(2, "0")}</i>
                <span><b>{c.title}</b>{i === step && <em>{c.body}</em>}</span>
              </button>
            </li>
          ))}
        </ol>
        <a className="home-ghost" href="#guard/proof">Check it yourself <ArrowRight size={14} /></a>
      </div>
      <div className="stage">
        <CheckArt step={step} limit={LIMIT} spread={SPREAD} />
      </div>
    </section>
  );
}

const FAQ: [string, string][] = [
  ["Can you change a price?", "Not on our own word. A price needs the signatures of Chainlink's nodes; our keys can only hold one back."],
  ["Do I own the shares?", "No. sMAG7 is a synthetic token: a pool of USDC pays what the seven stocks gain or lose."],
  ["When can I trade?", "Coins at any time. Stocks from Sunday 20:00 to Friday 20:00 New York, holidays aside; outside those hours an order waits, or the sMAG7 pool fills it at once."],
  ["What does it cost?", `${(DEPLOY.config.fee_bps / 100).toFixed(2)}% a trade. Network fees are paid for you.`],
  ["Is it audited?", "No. It runs on Stellar testnet with test USDC, and the code is open."],
  ["What can a basket hold?", `Up to twelve of ${OFFERED.length} stocks and coins, in the shares you choose. The Magnificent 7, Bitcoin, Ethereum and Stellar are checked against two sources; the ones marked Demo follow Binance's price and are not checked.`],
  ["Can I buy a little at a time?", "Yes. Auto-buy takes a fixed amount of a basket every day, week or month. You sign once; a buy waits while the market is shut or the price is over the ceiling you set."],
  ["Where does a loan's cash come from?", "From people who lend USDC in Earn. What borrowers pay is what they earn."],
];

function Faq() {
  const [open, setOpen] = useState(-1);
  return (
    <section className="home-sec faq-sec" id="faq">
      <div className="faq-copy">
        <Words>Questions</Words>
      </div>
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
