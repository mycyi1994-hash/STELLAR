// The front page: a price nobody can fake, shown with prices that were wrong. The replay and the forge
// ask the deployed contracts; nothing on this page is sample data.
import { lazy, ReactNode, Suspense, useEffect, useState } from "react";
import { ArrowRight, ArrowUpRight, Clock3, FileCode2, HandCoins, KeyRound, Landmark, Layers, Minus, Plus, ReceiptText, Scale, Signature, TestTubes } from "lucide-react";
import { DEPLOY, savedAccount } from "./units";
import { Boundary } from "./Boundary";
import { Code } from "./Code";
import { RUST } from "./snippets";
import { ThemeToggle } from "./theme";
import { BandArt, CheckArt, Orbits, SealArt, useInView } from "./homeArt";
import "./home.css";

const Replay = lazy(() => import("./Replay"));
const Forge = lazy(() => import("./Forge"));

const REPO = "https://github.com/mycyi1994-hash/STELLAR";
const LIMIT = `${DEPLOY.guard.max_gap_bps / 100}%`;
const SPREAD = `${DEPLOY.guard.max_spread_bps / 100}%`;

const reduceMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const go = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: reduceMotion() ? "auto" : "smooth", block: "start" });

export default function Home() {
  // An account saved on this device, read from storage before the first paint (no network).
  const [back] = useState(savedAccount);
  useEffect(() => { document.title = "Orbit7: signed stock prices for Stellar"; }, []);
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
          <button onClick={() => go("how")}>How it works</button>
          <a href="#build">Build</a>
        </nav>
        <ThemeToggle />
        <a className="home-cta sm" href={back ? "#portfolio" : "#guard"}>{back ? "Portfolio" : "Open app"} <ArrowRight size={14} /></a>
      </header>

      <main id="main">
      <section className="h-hero">
        <div className="hero-copy">
          <span className="hero-tag"><i />Stellar testnet</span>
          <h1><span className="nowrap">Stock prices</span> <span className="nowrap"><u>even we can't fake.</u></span></h1>
          <p className="hero-sub">A Stellar contract checks every Chainlink signature and a second source. If they disagree, there is no price.</p>
          <div className="hero-actions">
            <a className="home-cta" href="#build">Use it in your app <ArrowRight size={16} /></a>
            <a className="home-ghost" href="#guard">See live prices</a>
          </div>
        </div>
        <div className="hero-card-wrap">
          <Boundary area="replay">
            <Suspense fallback={<div className="rp rp-wait" aria-busy="true" />}><Replay /></Suspense>
          </Boundary>
        </div>
      </section>

      <section className="h-facts" aria-label="The rules, in numbers">
        <Fact icon={<Signature size={18} />}>4 of 10 signatures</Fact>
        <Fact icon={<Scale size={18} />}>{LIMIT} largest gap</Fact>
        <Fact icon={<Clock3 size={18} />}>24/5 market hours</Fact>
        <Fact icon={<KeyRound size={18} />}>No admin key</Fact>
      </section>

      <Checks />

      <section className="home-sec forge-sec" id="forge">
        <div>
          <h2>Fake a price.</h2>
          <p className="sec-p">Change what the nodes signed and send it to the live contract.</p>
        </div>
        <Boundary area="forge">
          <Suspense fallback={<div className="fg fg-wait" aria-busy="true" />}><Forge /></Suspense>
        </Boundary>
      </section>

      <section className="home-sec use-sec">
        <div>
          <h2>One call.</h2>
          <a className="home-ghost" href="#build">Build <ArrowRight size={14} /></a>
        </div>
        <Code code={RUST} lang="Rust" />
      </section>

      <section className="home-sec">
        <h2>Three examples, all ours.</h2>
        <div className="uses">
          <Use href="#build/loan" icon={<HandCoins size={22} />} title="Blend pool" />
          <Use href="#market" icon={<Layers size={22} />} title="sMAG7 index" />
          <Use href={`${REPO}/tree/main/examples/lender`} icon={<Landmark size={22} />} title="Example lender" />
        </div>
      </section>

      <section className="home-sec checks-sec" id="check">
        <div className="checks-card">
          <div className="checks-copy">
            <h2>Check it yourself.</h2>
          </div>
          <div className="checks-art"><SealArt /></div>
          <ul className="checks-list">
            <Row icon={<ReceiptText size={18} />} title="Every price against its chain" href="#guard/proof" />
            <Row icon={<FileCode2 size={18} />} title="Code matches the chain" href="#guard/code" />
            <Row icon={<TestTubes size={18} />} title="What broke in tests" href="#guard/tests" />
          </ul>
        </div>
      </section>

      <Faq />

      <section className="home-final">
        <BandArt />
        <h2>Put it in your contract.</h2>
        <div className="hero-actions">
          <a className="home-cta ink" href="#build">Use it in your app <ArrowRight size={16} /></a>
        </div>
      </section>
      </main>

      <footer className="home-foot">
        <span><img src="./logo.svg" alt="" width={18} height={18} /> Orbit7 · testnet · unaudited</span>
        <nav aria-label="Links">
          <a href={REPO} target="_blank" rel="noreferrer">GitHub</a>
          <a href={`${REPO}/blob/main/docs/contracts.md`} target="_blank" rel="noreferrer">Contracts</a>
          <a href={`${REPO}/blob/main/SECURITY.md`} target="_blank" rel="noreferrer">Security</a>
        </nav>
      </footer>
    </div>
  );
}

function Fact({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return <div className="fact"><span className="fact-ico">{icon}</span><b>{children}</b></div>;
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
    <section className="home-sec how-sec" id="how" ref={ref}>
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
      </div>
      <div className="stage">
        <div className="stage-top">
          <span><img src="./logo.svg" alt="" width={20} height={20} /> Orbit7</span>
        </div>
        <CheckArt step={step} limit={LIMIT} spread={SPREAD} />
      </div>
    </section>
  );
}

function Use({ icon, title, href }: { icon: ReactNode; title: string; href: string }) {
  const ext = href.startsWith("http");
  return (
    <a className="use-card" href={href} {...(ext ? { target: "_blank", rel: "noreferrer" } : {})}>
      <span className="use-ico">{icon}</span>
      <h3>{title}</h3>
      <i>{ext ? <ArrowUpRight size={18} /> : <ArrowRight size={18} />}</i>
    </a>
  );
}

function Row({ icon, title, href }: { icon: ReactNode; title: string; href: string }) {
  return <li><a className="check-row" href={href}><span className="check-ico">{icon}</span><b>{title}</b><ArrowRight size={14} /></a></li>;
}

const FAQ: [string, string][] = [
  ["Can you change a price?", "Not on our own word. A price needs the signatures of Chainlink's nodes; our keys can only hold one back."],
  ["What if the nodes sign a wrong price?", "It has happened: the replay above shows two. A second source must agree, or there is no price."],
  ["What is the second source?", "In New York hours, Chainlink's second feed and Binance. Outside them, Binance alone."],
  ["When is there no price?", "Weekends, holidays, halts, and whenever the sources disagree."],
  ["Which stocks?", `${DEPLOY.config.components.join(", ")}.`],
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
