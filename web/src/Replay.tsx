// Past moments when a price was wrong, shown to the guard again. The chart is what the sources said
// then (replays/moments.json, collected from Base, Arbitrum and Binance); the verdict is the deployed
// contract's answer now, to the reports Chainlink's nodes signed then. Reads only: no account, no fee.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, CircleSlash, Landmark, Play, RotateCcw, ShieldCheck, X } from "lucide-react";
import data from "../../replays/moments.json";
import { DEPLOY } from "./units";
import { SOURCE_NAME } from "./sources";
import { keyMoment, outcome, seenPrice, signedPrice, story, verdictText, type Incident, type Shown } from "./replayModel";
import { Logo } from "./viz";
import "./replay.css";

const calls = () => import("./replayCall");
const EVENTS = data.events as unknown as Incident[];
const all = data as Parameters<typeof signedPrice>[0];
const LIMIT = DEPLOY.guard.max_gap_bps;
const reduceMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

const CLOCK = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const DATE = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "short", day: "numeric" });
const clock = (t: number) => CLOCK.format(new Date(t * 1000));
const date = (t: number) => DATE.format(new Date(t * 1000));
const NAMES: Record<string, string> = { before: "Before", wrong: "Wrong price", after: "After", dropped: "The drop", closed: "Saturday" };

type Point = [number, number];
const W = 460, H = 150, TOP = 14, BOTTOM = 12;

function Curves({ e, at }: { e: Incident; at: number }) {
  const { signed, seen, x, y } = useMemo(() => {
    const steps = e.coinbase as unknown as Point[];
    const line = e.binance as unknown as Point[];
    const values = [...steps, ...line].map((p) => p[1]);
    const lo = Math.min(...values), hi = Math.max(...values);
    const x = (t: number) => ((Math.min(Math.max(t, e.from), e.to) - e.from) / (e.to - e.from)) * W;
    const y = (v: number) => TOP + (1 - (v - lo) / (hi - lo)) * (H - TOP - BOTTOM);
    let d = "";
    steps.forEach(([t, v], i) => { d += i ? `H${x(t).toFixed(1)}V${y(v).toFixed(1)}` : `M${x(t).toFixed(1)},${y(v).toFixed(1)}`; });
    return { signed: d + `H${W}`, seen: "M" + line.map(([t, v]) => `${x(t).toFixed(1)},${y(v).toFixed(1)}`).join("L"), x, y };
  }, [e]);
  const cut = x(at);
  const before = (list: Point[]) => list.reduce((v, p) => (p[0] <= at ? p[1] : v), list[0][1]);
  const id = `rp-${e.id}`;
  return (
    <svg className="rp-chart" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img"
      aria-label={`${e.symbol}: the signed Chainlink price and Binance, ${date(e.from)} ${clock(e.from)} to ${clock(e.to)} New York`}>
      <defs><clipPath id={id}><rect x="0" y="0" width={cut} height={H} /></clipPath></defs>
      <path d={seen} className="rp-seen dim" /><path d={signed} className="rp-signed dim" />
      <g clipPath={`url(#${id})`}><path d={seen} className="rp-seen" /><path d={signed} className="rp-signed" /></g>
      <line x1={cut} x2={cut} y1="0" y2={H} className="rp-now" />
      <line x1={cut} x2={cut} y1={y(before(e.coinbase as unknown as Point[]))} y2={y(before(e.binance as unknown as Point[]))} className="rp-gap" />
    </svg>
  );
}

/** The price on its way to the lender, and the guard in between: thrown back, or let through. */
function Gate({ e, price, verdict }: { e: Incident; price: number; verdict: "no" | "yes" | "wait" }) {
  return (
    <div className={"rs " + verdict} aria-hidden>
      <i className="rs-way" />
      <span className="rs-ball"><Logo sym={e.symbol} size={38} /><b>${price.toFixed(2)}</b></span>
      <span className="rs-gate">
        <i />
        <svg viewBox="0 0 120 138"><path d="M60 5 112 24v42c0 32-21 55-52 67C29 121 8 98 8 66V24Z" /></svg>
        {verdict === "no" ? <X size={46} strokeWidth={3} /> : verdict === "yes" ? <Check size={46} strokeWidth={3} /> : null}
      </span>
      <span className="rs-end"><Landmark size={34} /></span>
    </div>
  );
}

/** Play runs over the whole chart in this time, and rests on each moment. */
const RUN = 4200, REST = 1300;

export default function Replay({ start = 0 }: { start?: number }) {
  const [n, setN] = useState(start);
  const e = EVENTS[n];
  const [i, setI] = useState(() => keyMoment(e));
  const [now, setNow] = useState(e.moments[keyMoment(e)].at);
  const [playing, setPlaying] = useState(false);
  const [shown, setShown] = useState<Record<string, Shown>>({});
  const [down, setDown] = useState(false);
  const key = (k: number) => `${e.id}/${e.moments[k].name}`;

  // Every moment of the incident is asked at once, so the steps answer without a wait.
  const load = useCallback(() => {
    let live = true;
    setDown(false);
    for (const m of e.moments)
      calls().then((c) => c.ask(e, m)).then((s) => { if (live) setShown((all) => ({ ...all, [`${e.id}/${m.name}`]: s })); }).catch(() => { if (live) setDown(true); });
    return () => { live = false; };
  }, [e]);
  useEffect(load, [load]);

  const frame = useRef(0);
  const stop = () => { cancelAnimationFrame(frame.current); setPlaying(false); };
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  const pick = (k: number) => { stop(); setI(k); setNow(e.moments[k].at); };
  const open = (k: number) => {
    stop();
    const m = keyMoment(EVENTS[k]);
    setN(k); setI(m); setNow(EVENTS[k].moments[m].at);
  };
  const play = () => {
    if (reduceMotion()) return pick(e.moments.length - 1);
    stop();
    setPlaying(true); setI(0); setNow(e.from);
    const stops = e.moments.map((m) => m.at);
    let t = e.from, next = 0, rest = 0, last = performance.now();
    const step = (time: number) => {
      const passed = Math.min(time - last, 100);
      last = time;
      if (rest > 0) rest -= passed;
      else {
        t = Math.min(t + (passed / RUN) * (e.to - e.from), e.to);
        if (next < stops.length && t >= Math.min(stops[next], e.to)) { t = Math.min(stops[next], e.to); setI(next); next++; rest = REST; }
        setNow(t);
      }
      if (next < stops.length || rest > 0) frame.current = requestAnimationFrame(step);
      else setPlaying(false);
    };
    frame.current = requestAnimationFrame(step);
  };

  const m = e.moments[i];
  const s = shown[key(i)];
  const v = s ? verdictText(s, LIMIT) : null;
  const o = outcome(all, e, i, e.moments.map((x) => shown[`${e.id}/${x.name}`]?.reason ?? null));
  // The guarded outcome depends on every answer so far.
  const answered = e.moments.slice(0, i + 1).every((x) => shown[`${e.id}/${x.name}`]);
  return (
    <article className="rp" aria-label="Replay of real price incidents">
      <div className="rp-tabs" role="group" aria-label="Incident">
        {EVENTS.map((x, k) => <button key={x.id} type="button" aria-pressed={k === n} onClick={() => open(k)}>{story(all, x).tab}</button>)}
      </div>
      <div className="rp-side">
        <header>
          <div><b>{e.symbol}</b><span>{date(m.at)}, {clock(m.at)} New York</span></div>
          <button type="button" className="rp-play" onClick={play} disabled={playing}>
            {playing ? <><RotateCcw size={15} /> Playing</> : <><Play size={15} fill="currentColor" /> Play</>}
          </button>
        </header>
        <Curves e={e} at={now} />
        <div className="rp-steps" role="group" aria-label="Moment" style={{ gridTemplateColumns: `repeat(${e.moments.length}, 1fr)` }}>
          {e.moments.map((x, k) => (
            <button key={x.name} type="button" aria-pressed={k === i} onClick={() => pick(k)}><span>{NAMES[x.name]}</span></button>
          ))}
        </div>
      </div>
      <div className="rp-side">
        <Gate key={`${key(i)}${v ? "!" : ""}`} e={e} price={signedPrice(all, m)} verdict={v ? (s!.reason ? "no" : "yes") : "wait"} />
        <dl className="rp-prices">
          <div><dt><i className="signed" />Chainlink</dt><dd>${signedPrice(all, m).toFixed(2)}</dd></div>
          <div><dt><i className="seen" />{SOURCE_NAME[1]}</dt><dd>${seenPrice(m).toFixed(2)}</dd></div>
        </dl>
        <div className={`rp-verdict ${v ? (s!.reason ? "no" : "yes") : "wait"}`} aria-live="polite">
          {v ? (s!.reason ? <CircleSlash size={22} /> : <ShieldCheck size={22} />) : <ShieldCheck size={22} />}
          <span>
            <b>{v ? v.word : down ? "Testnet unreachable" : "Asking the contract"}</b>
            {v && <span className="rp-why">{v.why}</span>}
          </span>
          {!v && down && <button type="button" className="rp-retry" onClick={load}>Try again</button>}
        </div>
        <div className="rp-loan">
          <span className="rp-loan-t">{o.title}</span>
          <div><span>Without the guard</span><b className={o.harm ? "bad" : ""}>{o.alone}</b></div>
          <div><span>With the guard</span><b className={answered && o.harm ? "good" : ""}>{answered ? o.guarded : "…"}</b></div>
        </div>
      </div>
    </article>
  );
}
