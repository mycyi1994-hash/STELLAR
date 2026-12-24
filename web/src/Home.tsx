// The front page: what the product is, for the person who would use it. The index card reads the vault,
// and the replay asks the deployed contracts; nothing on this page is sample data.
import { lazy, ReactNode, Suspense, useEffect, useState } from "react";
import { ArrowRight, HandCoins, Minus, Percent, Plus, Repeat, SlidersHorizontal } from "lucide-react";
import { DEPLOY, savedAccount } from "./units";
import { Boundary } from "./Boundary";
import { Code } from "./Code";
import { RUST } from "./snippets";
import { ThemeToggle } from "./theme";
import { BandArt, CheckArt, Orbits, useInView } from "./homeArt";
import "./home.css";

const Replay = lazy(() => import("./Replay"));
const HomeIndex = lazy(() => import("./HomeIndex"));

const REPO = "https://github.com/mycyi1994-hash/STELLAR";
const LIMIT = `${DEPLOY.guard.max_gap_bps / 100}%`;
const SPREAD = `${DEPLOY.guard.max_spread_bps / 100}%`;

const reduceMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const go = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: reduceMotion() ? "auto" : "smooth", block: "start" });

export default function Home() {
  // An account saved on this device, read from storage before the first paint (no network).
  const [back] = useState(savedAccount);
  useEffect(() => { document.title = "Orbit7: the Magnificent 7 in one token, on Stellar"; }, []);
  const app = back ? "#portfolio" : "#market";
  return (
    <div className="home">
      <div className="home-bg" aria-hidden><Orbits /></div>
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
        <ThemeToggle />
        <a className="home-cta sm" href={app}>Launch App <ArrowRight size={14} /></a>
      </header>

      <main id="main">
      <section className="h-hero">
        <div className="hero-copy">
          <h1><span className="nowrap">The Magnificent 7,</span> <span className="nowrap"><u>in one token.</u></span></h1>
          <p className="hero-sub">Buy seven US tech stocks as one token, borrow against it, or earn from every trade.</p>
          <div className="hero-actions">
            <a className="home-cta" href={app}>Launch App <ArrowRight size={16} /></a>
            <button className="home-ghost" onClick={() => go("security")}>How prices are checked</button>
          </div>
        </div>
        <div className="hero-card-wrap">
          <Boundary area="index">
            <Suspense fallback={<div className="hi hi-loading" aria-busy="true" />}><HomeIndex /></Suspense>
          </Boundary>
        </div>
      </section>

      <section className="h-facts" aria-label="What you can do">
        <Fact href="#market/MY" icon={<SlidersHorizontal size={18} />}>A basket of your own</Fact>
        <Fact href="#market" icon={<Repeat size={18} />}>Buy a little every week</Fact>
        <Fact href="#portfolio" icon={<HandCoins size={18} />}>Borrow cash against it</Fact>
        <Fact href="#pool" icon={<Percent size={18} />}>Lend USDC, or earn from trades</Fact>
      </section>

      <Checks />

      <section className="home-sec replay-sec">
        <div>
          <h2>A wrong price, refused.</h2>
          <p className="sec-p">Real incidents, judged again by the live contract.</p>
        </div>
        <Boundary area="replay">
          <Suspense fallback={<div className="rp rp-wait" aria-busy="true" />}><Replay /></Suspense>
        </Boundary>
      </section>

      <section className="home-sec use-sec">
        <div>
          <h2>Building a lender? One call.</h2>
          <a className="home-ghost" href="#build">Developers <ArrowRight size={14} /></a>
        </div>
        <Code code={RUST} lang="Rust" />
      </section>

      <Faq />

      <section className="home-final">
        <BandArt />
        <h2>Start with the Magnificent 7.</h2>
        <div className="hero-actions">
          <a className="home-cta" href={app}>Launch App <ArrowRight size={16} /></a>
        </div>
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
      </footer>
    </div>
  );
}

/** One thing the product does, and the way into it. */
function Fact({ icon, href, children }: { icon: ReactNode; href: string; children: ReactNode }) {
  return <a className="fact" href={href}><span className="fact-ico">{icon}</span><b>{children}</b></a>;
}

const CHECKS: { title: string; body: ReactNode }[] = [
  { title: "Signed", body: <>4 of 10 Chainlink nodes signed it.</> },
  { title: "Agreed", body: <>A second source is within {LIMIT}.</> },
  { title: "In session", body: <>The US market is open.</> },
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
        <h2>Three checks, or no price.</h2>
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
  ["Do I own the shares?", "No. sMAG7 is a synthetic token: a pool of USDC pays what the seven stocks gain or lose."],
  ["Can you change a price?", "Not on our own word. A price needs the signatures of Chainlink's nodes; our keys can only hold one back."],
  ["When can I trade?", "Sunday 20:00 to Friday 20:00 New York, holidays aside. Outside those hours an order waits, or the sMAG7 pool fills it at once."],
  ["What does it cost?", `${(DEPLOY.config.fee_bps / 100).toFixed(2)}% a trade. Network fees are paid for you.`],
  ["Is it audited?", "No. It runs on Stellar testnet with test USDC, and the code is open."],
  ["Which stocks?", `${DEPLOY.config.components.join(", ")}. Each is also a token of its own, there are two smaller baskets, and you can make a basket of your own from the seven.`],
  ["Can I buy a little at a time?", "Yes. Auto-buy takes a fixed amount of a basket every day, week or month. You sign once; a buy waits while the market is shut or the price is over the ceiling you set."],
  ["Where does a loan's cash come from?", "From people who lend USDC in Earn. What borrowers pay is what they earn."],
];

function Faq() {
  const [open, setOpen] = useState(-1);
  return (
    <section className="home-sec faq-sec" id="faq">
      <div className="faq-copy">
        <h2>Questions.</h2>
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
