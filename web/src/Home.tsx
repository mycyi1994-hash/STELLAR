// The front page: a price nobody can fake, shown with prices that were wrong. The replay and the forge
// ask the deployed contracts; nothing on this page is sample data.
import { lazy, ReactNode, Suspense, useEffect, useState } from "react";
import {
  ArrowRight, ArrowUpRight, Check, FileCode2, FolderGit2, HandCoins, Landmark, Layers, Minus,
  Plus, ReceiptText, ShieldCheck, TestTubes,
} from "lucide-react";
import { DEPLOY, savedAccount } from "./units";
import { HOURS } from "./sources";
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
          <button onClick={() => go("forge")}>Fake a price</button>
          <button onClick={() => go("faq")}>FAQ</button>
          <a href="#build">Build</a>
        </nav>
        <ThemeToggle />
        <a className="home-cta sm" href={back ? "#portfolio" : "#guard"}>{back ? "Portfolio" : "Live prices"} <ArrowRight size={14} /></a>
      </header>

      <main id="main">
      <section className="h-hero">
        <div className="hero-copy">
          <span className="hero-tag"><i />Stellar testnet · no real money</span>
          <h1><span className="nowrap">Stock prices</span> <span className="nowrap"><u>even we can't fake.</u></span></h1>
          <p className="hero-sub">A price needs the signatures of Chainlink's nodes. Our keys cannot make them; they can only hold a price back. A Stellar contract checks each signature and asks a second source. If they disagree, your app gets no price.</p>
          <div className="hero-actions">
            <a className="home-cta" href="#build">Use it in your app <ArrowRight size={16} /></a>
            <a className="home-ghost" href="#guard">See live prices</a>
          </div>
          <a className="hero-more" href="#demo">Or practice with no wallet <ArrowRight size={14} /></a>
        </div>
        <div className="hero-card-wrap">
          <span className="float-chip a"><i className="live" />Asked of the live contract</span>
          <Boundary area="replay">
            <Suspense fallback={<div className="rp rp-wait" aria-busy="true" />}><Replay /></Suspense>
          </Boundary>
          <span className="float-chip b"><Check size={13} />No admin key on a price</span>
        </div>
      </section>

      <section className="h-facts" aria-label="The rules, in numbers">
        <Fact n="4" unit="of 10">node signatures a price needs</Fact>
        <Fact n={LIMIT}>most a second source may differ</Fact>
        <Fact n="24/5">a market week kept on chain</Fact>
        <Fact n="0">admin keys on a signed price</Fact>
      </section>

      <Checks />

      <section className="home-sec forge-sec" id="forge">
        <div>
          <span className="home-eyebrow">Try it</span>
          <h2>Fake a price.</h2>
          <p className="sec-p">Change what the nodes signed and send it to the live contract.</p>
        </div>
        <Boundary area="forge">
          <Suspense fallback={<div className="fg fg-wait" aria-busy="true" />}><Forge /></Suspense>
        </Boundary>
      </section>

      <section className="home-sec use-sec">
        <div>
          <span className="home-eyebrow">For lenders and vaults</span>
          <h2>One call.</h2>
          <p className="sec-p">No price means the call fails, with the reason.</p>
          <a className="home-ghost" href="#build">Contracts, SDK, errors <ArrowRight size={14} /></a>
        </div>
        <Code code={RUST} lang="Rust" />
      </section>

      <section className="home-sec">
        <span className="home-eyebrow">Running on it</span>
        <h2>Three examples, all ours.</h2>
        <p className="sec-p">Nobody else uses it yet. Copy what you need.</p>
        <div className="uses">
          <Use href="#build/loan" icon={<HandCoins size={22} />} title="Blend pool">Run a test loan against a stock.</Use>
          <Use href="#market" icon={<Layers size={22} />} title="sMAG7">Seven stocks in one token.</Use>
          <Use href={`${REPO}/tree/main/examples/lender`} icon={<Landmark size={22} />} title="Example lender">One short contract.</Use>
        </div>
      </section>

      <section className="home-sec checks-sec" id="check">
        <div className="checks-card">
          <div className="checks-copy">
            <span className="home-eyebrow"><ShieldCheck size={14} /> Proof</span>
            <h2>Check it yourself.</h2>
            <p>Testnet and unaudited.</p>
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
        <div>
          <span className="home-eyebrow">Testnet · no real money</span>
          <h2>Put it in your contract.</h2>
        </div>
        <div className="hero-actions">
          <a className="home-cta ink" href="#build">Use it in your app <ArrowRight size={16} /></a>
          <a className="home-ghost" href="#guard">See live prices</a>
        </div>
      </section>
      </main>

      <footer className="home-foot">
        <span><img src="./logo.svg" alt="" width={18} height={18} /> Orbit7 · Stellar testnet · no real money · unaudited</span>
        <nav aria-label="Links">
          <a href={REPO} target="_blank" rel="noreferrer"><FolderGit2 size={15} /> GitHub</a>
          <a href="#demo">Practice</a>
          <a href={`${REPO}/blob/main/docs/contracts.md`} target="_blank" rel="noreferrer">Contracts <ArrowUpRight size={14} /></a>
          <a href={`${REPO}/blob/main/SECURITY.md`} target="_blank" rel="noreferrer">Security policy <ArrowUpRight size={14} /></a>
        </nav>
      </footer>
    </div>
  );
}

function Fact({ n, unit, children }: { n: string; unit?: string; children: ReactNode }) {
  return <div className="fact"><b>{n}{unit && <small>{unit}</small>}</b><span>{children}</span></div>;
}

const CHECKS: { title: string; body: ReactNode }[] = [
  { title: "Signed", body: <>At least 4 of 10 Chainlink nodes signed it. The contract checks each signature itself.</> },
  { title: "Agreed", body: <>A second source is within {LIMIT}, and none is over {SPREAD} away.</> },
  { title: "In session", body: <>The US market is open and prices are moving.</> },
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
        <span className="home-eyebrow">How it works</span>
        <h2>Three checks, or no price.</h2>
        <ol className={`steps ${auto && seen ? "auto" : ""}`}>
          {CHECKS.map((c, i) => (
            <li key={c.title} className={i === step ? "on" : i < step ? "done" : ""}>
              <button onClick={() => pick(i)} aria-current={i === step ? "step" : undefined}>
                <i>{String(i + 1).padStart(2, "0")}</i>
                <span><b>{c.title}</b><em>{c.body}</em></span>
              </button>
            </li>
          ))}
        </ol>
        <a className="home-ghost" href="#guard">Watch them live <ArrowRight size={14} /></a>
      </div>
      <div className="stage">
        <div className="stage-top">
          <span><img src="./logo.svg" alt="" width={20} height={20} /> Orbit7 guard</span>
          <code>check {String(step + 1).padStart(2, "0")} / 03</code>
        </div>
        <CheckArt step={step} limit={LIMIT} spread={SPREAD} hours={HOURS} />
      </div>
    </section>
  );
}

function Use({ icon, title, href, children }: { icon: ReactNode; title: string; href: string; children: ReactNode }) {
  const ext = href.startsWith("http");
  return (
    <a className="use-card" href={href} {...(ext ? { target: "_blank", rel: "noreferrer" } : {})}>
      <span className="use-ico">{icon}</span>
      <h3>{title}</h3>
      <p>{children}</p>
      <i>{ext ? <ArrowUpRight size={18} /> : <ArrowRight size={18} />}</i>
    </a>
  );
}

function Row({ icon, title, href }: { icon: ReactNode; title: string; href: string }) {
  return <li><a className="check-row" href={href}><span className="check-ico">{icon}</span><b>{title}</b><ArrowRight size={14} /></a></li>;
}

const FAQ: [string, string][] = [
  ["Can you change a price?", "Not on our own word. The contract takes a price only with the signatures of Chainlink's nodes, and it has no admin. If Chainlink replaces its nodes, the old ones sign for the new. When they cannot, one of our two keys can announce new nodes, a week ahead and in public. The present nodes' next signed report calls that off, and so can our other key. We can also stop confirming prices. Then there are none, for anyone."],
  ["What if the nodes sign a wrong price?", `It has happened: the replay above shows two. The contract compares each price with a second source and gives none when they are too far apart.`],
  ["What is the second source?", "In New York hours, Chainlink's feed on Arbitrum, also signed, and Binance's stock tokens. Outside them only Binance, whose prices nobody signs. We copy them. They can hold a price back but never set one. If someone stole that key, they could hold prices back, or wave through a wrong price that Chainlink's nodes had signed."],
  ["When is there no price?", "On weekends and NYSE holidays, when a stock is halted or prices stand still, when sources disagree, and when the dollar oracle is off its peg."],
  ["Which stocks?", `${DEPLOY.config.components.join(", ")}.`],
];

function Faq() {
  const [open, setOpen] = useState(0);
  return (
    <section className="home-sec faq-sec" id="faq">
      <div className="faq-copy">
        <span className="home-eyebrow">FAQ</span>
        <h2>Questions.</h2>
        <a className="home-ghost" href={`${REPO}/blob/main/SECURITY.md`} target="_blank" rel="noreferrer">Security policy <ArrowUpRight size={14} /></a>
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
