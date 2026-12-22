// The front page: a price nobody can fake, shown with prices that were wrong. The replay and the forge
// ask the deployed contracts; nothing on this page is sample data.
import { lazy, ReactNode, Suspense, useEffect, useRef, useState } from "react";
import {
  ArrowRight, ArrowUpRight, BadgeCheck, Clock, FileCode2, FolderGit2, HandCoins, Landmark, Layers, Minus,
  Plus, ReceiptText, Scale, ShieldCheck, TestTubes,
} from "lucide-react";
import { DEPLOY, savedAccount } from "./units";
import { HOURS } from "./sources";
import { Boundary } from "./Boundary";
import { Code } from "./Code";
import { RUST } from "./snippets";
import { ThemeToggle } from "./theme";
import "./home.css";

const Replay = lazy(() => import("./Replay"));
const Forge = lazy(() => import("./Forge"));

const REPO = "https://github.com/mycyi1994-hash/STELLAR";
const LIMIT = `${DEPLOY.guard.max_gap_bps / 100}%`;

const reduceMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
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

export default function Home() {
  // An account saved on this device, read from storage before the first paint (no network).
  const [back] = useState(savedAccount);
  useEffect(() => { document.title = "Orbit7: signed stock prices for Stellar"; }, []);
  return (
    <div className="home">
      <div className="home-bg" aria-hidden><Orbits /></div>
      <header className="home-top">
        <a className="brand" href="./" aria-label="Orbit7 home">
          <img src="./logo.svg" alt="" width={28} height={28} />
          <span>Orbit7</span>
        </a>
        <nav aria-label="Page">
          <button onClick={() => go("forge")}>Fake a price</button>
          <button onClick={() => go("how")}>How it works</button>
          <button onClick={() => go("faq")}>FAQ</button>
          <a href="#build">Build</a>
        </nav>
        <ThemeToggle />
        <a className="home-ghost sm" href={back ? "#portfolio" : "#guard"}>{back ? "Portfolio" : "Live prices"} <ArrowRight size={14} /></a>
      </header>

      <main id="main">
      <section className="h-hero">
        <div className="hero-copy">
          <span className="hero-tag"><i />Stellar testnet · no real money</span>
          <h1><span className="nowrap">Stock prices</span> <span className="nowrap"><u>even we can't fake</u>.</span></h1>
          <p className="hero-cond">A price needs the signatures of Chainlink's nodes. Our keys cannot make them. What our keys can do is hold a price back.</p>
          <p className="hero-sub">A Stellar contract checks the signatures and asks a second source. If they disagree, your app gets no price.</p>
          <div className="hero-actions">
            <a className="home-cta" href="#build">Use it in your app <ArrowRight size={14} /></a>
            <a className="home-ghost" href="#guard">See live prices</a>
            <a className="home-ghost" href="#demo">Practice, no wallet</a>
          </div>
        </div>
        <div className="hero-card-wrap">
          <Boundary area="replay">
            <Suspense fallback={<div className="rp rp-wait" aria-busy="true" />}><Replay /></Suspense>
          </Boundary>
        </div>
      </section>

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

      <section className="home-sec" id="how">
        <span className="home-eyebrow">How it works</span>
        <h2>Three checks, or no price.</h2>
        <div className="how">
          <How icon={<BadgeCheck size={20} />} title="Signed">At least 4 of 10 Chainlink nodes signed it. The contract checks each signature itself.</How>
          <How icon={<Scale size={20} />} title="Agreed">A second source is within {LIMIT}, and none is over {DEPLOY.guard.max_spread_bps / 100}% away.</How>
          <How icon={<Clock size={20} />} title="In session">The US market is open and prices are moving.<small>{HOURS}</small></How>
        </div>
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
        <div className="how">
          <Use href="#guard/blend" icon={<HandCoins size={20} />} title="Blend pool">Lends test USDC against stocks.</Use>
          <Use href="#market" icon={<Layers size={20} />} title="sMAG7">Seven stocks in one token.</Use>
          <Use href={`${REPO}/tree/main/examples/lender`} icon={<Landmark size={20} />} title="Example lender">One short contract.</Use>
        </div>
      </section>

      <section className="home-sec checks-sec" id="check">
        <div className="checks-card">
          <div className="checks-copy">
            <span className="home-eyebrow"><ShieldCheck size={14} /> Proof</span>
            <h2>Check it yourself.</h2>
            <p>Testnet and unaudited.</p>
          </div>
          <ul className="checks-list">
            <Row icon={<ReceiptText size={18} />} title="Every price against its chain" href="#guard/proof" />
            <Row icon={<FileCode2 size={18} />} title="Code matches the chain" href="#guard/code" />
            <Row icon={<TestTubes size={18} />} title="What broke in tests" href="#guard/tests" />
          </ul>
        </div>
      </section>

      <Faq />

      <section className="home-final">
        <div>
          <span className="home-eyebrow">Testnet · no real money</span>
          <h2>Put it in your contract.</h2>
        </div>
        <div className="hero-actions">
          <a className="home-cta" href="#build">Use it in your app <ArrowRight size={14} /></a>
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

function How({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return <div className="how-card"><span className="check-ico">{icon}</span><h3>{title}</h3><p>{children}</p></div>;
}

function Use({ icon, title, href, children }: { icon: ReactNode; title: string; href: string; children: ReactNode }) {
  const ext = href.startsWith("http");
  return (
    <a className="how-card" href={href} {...(ext ? { target: "_blank", rel: "noreferrer" } : {})}>
      <span className="check-ico">{icon}</span>
      <h3>{title} {ext ? <ArrowUpRight size={16} /> : <ArrowRight size={16} />}</h3>
      <p>{children}</p>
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
