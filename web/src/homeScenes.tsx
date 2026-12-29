// The front page's scenes: what one does in the app, drawn moving, each of them a way in; and the
// words of a heading arriving one after another. The shares, the days and the blocks are drawings of
// the thing, not anyone's figures.
import { Fragment, type ReactNode, useEffect, useState } from "react";
import { ArrowRight, Check } from "lucide-react";
import { useInView } from "./homeArt";
import { moving } from "./motion";
import { VaultArt } from "./vaultArt";
import { Logo, fluid } from "./viz";
import "./homeScenes.css";

/** 0, 1, … `n` - 1 and again, a step every `ms`, while it is on screen and things may move. */
export function useSteps(n: number, ms: number, first = 0) {
  const [ref, seen] = useInView<HTMLElement>(0.25);
  const [at, setAt] = useState(first);
  useEffect(() => {
    if (!seen) return;
    const t = setInterval(() => { if (moving()) setAt((i) => (i + 1) % n); }, ms);
    return () => clearInterval(t);
  }, [seen, n, ms]);
  return [ref, at, seen] as const;
}

/** A heading whose words come up one after another as it is reached. */
export function Words({ children }: { children: string }) {
  const [ref, seen] = useInView<HTMLHeadingElement>(0.6);
  const [on, setOn] = useState(false);
  useEffect(() => { if (seen) setOn(true); }, [seen]);
  return <h2 ref={ref} className={"words" + (on ? " on" : "")}>{children.split(" ").map((w, i) => <Fragment key={i}>{i ? " " : ""}<span style={{ ["--i" as string]: i }}>{w}</span></Fragment>)}</h2>;
}

const PARTS = [["AAPL", "NVDA", "BTC"], ["TSLA", "GOOGL", "AMZN"]];
const SHARES = [[20, 25, 15, 10, 15, 15], [10, 30, 25, 15, 10, 10], [30, 10, 10, 10, 25, 15], [15, 15, 30, 20, 10, 10]];
/** A basket as a wall of its parts, whose shares change. */
function Mosaic() {
  const [ref, at] = useSteps(SHARES.length, 2400);
  const dark = document.documentElement.dataset.theme !== "light";
  return (
    <span className="sc-mix" ref={ref}>
      {PARTS.map((row, r) => (
        <span key={r} style={{ flexGrow: row.reduce((a, _, i) => a + SHARES[at][r * 3 + i], 0) }}>
          {row.map((s, i) => <span key={s} style={{ flexGrow: SHARES[at][r * 3 + i], background: fluid(s, dark) }}><Logo sym={s} size={46} /><b>{SHARES[at][r * 3 + i]}%</b></span>)}
        </span>
      ))}
    </span>
  );
}

/** Five weeks, a buy in each; beside them, what is bought grows. */
function Weeks() {
  const [ref, at] = useSteps(7, 900, 3);
  const bought = Math.min(at, 5);
  return (
    <span className="sc-weeks" ref={ref}>
      <span className="sc-cal">
        {Array.from({ length: 35 }, (_, i) => {
          const buy = i % 7 === 1, done = buy && Math.floor(i / 7) < bought;
          return <i key={i} className={buy ? (done ? "buy on" : "buy") : ""}>{done && <img alt="" src="./smag7.svg" />}</i>;
        })}
      </span>
      <span className="sc-stack">{Array.from({ length: 5 }, (_, i) => <i key={i} className={i < bought ? "on" : ""} style={{ ["--i" as string]: i }} />)}</span>
    </span>
  );
}

const BLOCKS = [1, 2, 3, 3, 4, 5, 6, 7, 7, 7, 6, 5, 4, 3, 3, 2, 1];
const PATH = [8, 9, 10, 9, 8, 7, 6, 7];
/** A pool as blocks round its price; each trade moves the price a block and leaves a fee. */
function Blocks() {
  const [ref, at] = useSteps(PATH.length, 1100);
  const now = PATH[at];
  return (
    <span className="sc-pool" ref={ref}>
      {BLOCKS.map((n, x) => (
        <span key={x} className={x === now ? "now" : x < now ? "cash" : ""}>
          {x === now && <em key={at}><img alt="" src="./smag7.svg" /></em>}
          {Array.from({ length: n }, (_, i) => <i key={i} />)}
        </span>
      ))}
    </span>
  );
}

function Scene({ href, title, children }: { href: string; title: string; children: ReactNode }) {
  return (
    <a className="fact" href={href}>
      <span className="sc-art" aria-hidden>{children}</span>
      <span className="sc-foot"><b>{title}</b><i aria-hidden><ArrowRight size={18} /></i></span>
    </a>
  );
}

export function Scenes() {
  return (
    <div className="h-facts">
      <Scene href="#market/PICK" title="A basket of your own"><Mosaic /></Scene>
      <Scene href="#market" title="Buy a little every week"><Weeks /></Scene>
      <Scene href="#pool/borrow" title="Borrow cash against it"><VaultArt /></Scene>
      <Scene href="#pool" title="Lend USDC, or earn from trades"><Blocks /></Scene>
    </div>
  );
}

/** Code whose lines run one after another; `result` is what the last one gives. */
export function RunCode({ children, lines, result }: { children: ReactNode; lines: number; result: ReactNode }) {
  const [ref, at, seen] = useSteps(lines + 6, 620);
  const end = at >= lines;
  return (
    <div className={"rc-run" + (seen ? " seen" : "")} ref={ref as React.RefObject<HTMLDivElement>} style={{ ["--line" as string]: Math.min(at, lines - 1) }}>
      <i className="rc-line" aria-hidden data-end={end || undefined} />
      {children}
      <div className={"rc-out" + (end ? " on" : "")}>{result}</div>
    </div>
  );
}
export const Good = () => <i className="rc-ok" aria-hidden><Check size={15} strokeWidth={3.4} /></i>;
