import { ReactNode, useEffect, useState } from "react";
import {
  ArrowRight, CalendarClock, Check, ChevronLeft, ChevronRight, CircleDollarSign, CloudOff,
  ExternalLink, FlaskConical, History, Landmark, LoaderCircle, Moon, Pause, Play, RotateCcw,
  Scale, ShieldCheck, ShieldAlert, TrendingDown, Undo2,
} from "lucide-react";
import { cases, display, evaluate, type Episode, type Result } from "./labModel";
import type { Receipt } from "./labProbe";
import deployment from "../../deployments/testnet.json";
import runs from "../../deployments/scenarios-testnet.json";
import recorded from "../../deployments/lab-testnet.json";
import blend from "../../deployments/blend-testnet.json";
import { Titled } from "./ui";
import { StudioHead } from "./ToolRecord";
import "./lab.css";

const icons = [CircleDollarSign, Moon, Scale, History, CalendarClock, CloudOff, Landmark, TrendingDown];
const testnet = "https://stellar.expert/explorer/testnet/";
function run(n: number) { return runs.steps.find((s) => s.step.startsWith(n + "."))?.tx ?? null; }
function step(what: RegExp) { return blend.demo.steps.find((s) => what.test(s.what)); }
const archive: Record<string, [string, string | null][]> = {
  fill: [["Order filled", run(2)], ["Cap refund", run(8)]],
  gap: [["Coinbase outvoted", run(3)], ["Sources apart, held", run(4)], ["Filled after recovery", run(5)]],
  early: [["13:00 ET · guard #4", recorded.tx]],
  stale: [["Fresh prices filled", run(2)]],
  offline: [["65s silence held", run(6)], ["Filled on Binance + Arbitrum", run(7)]],
  borrow: [
    [`$${/borrow ([\d.,]+) USDC/.exec(step(/borrow/)?.what ?? "")?.[1] ?? ""} borrowed`, step(/borrow/)?.tx ?? null],
    [`$${/repay ([\d.,]+) USDC/.exec(step(/^repay/)?.what ?? "")?.[1] ?? ""} repaid`, step(/^repay/)?.tx ?? null],
  ],
};
// The date each archive was recorded, from its own record.
const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const recordedOn: Record<string, string> = { early: day(recorded.at), borrow: day(blend.demo.at) };

function Evidence({ item }: { item: Episode }) {
  const links = archive[item.id];
  const stress = item.id === "crash";
  return <section className="olab-archive">
    <h3><History size={16}/> {links ? "Recorded testnet runs" : stress ? "Model assumptions" : "Calendar source"}</h3>
    <p>{links
      ? (recordedOn[item.id] ?? day(runs.ranAt)) + " · Separate from this simulation." + (item.id === "offline" ? " The recorded test used a 60s timeout." : "")
      : stress
      ? "The loan starts at 40% of collateral value. The reserve factors come from Orbit7’s testnet pool on Blend."
      : "The clock applies the US equity feed calendar to the selected time in 2026. Check its status_at method on testnet."}</p>
    <div>{links
      ? links.map(([title, tx]) => tx && <a key={tx} href={testnet + "tx/" + tx} target="_blank" rel="noreferrer">{title} <ExternalLink size={13}/></a>)
      : <a href={testnet + "contract/" + (stress ? blend.pool : deployment.contracts.clock)} target="_blank" rel="noreferrer">
        {stress ? "Blend pool" : "MarketClock"} <ExternalLink size={13}/>
      </a>}</div>
  </section>;
}

// Show the accepted range for each scenario. Each segment samples the actual decision function.
function Band({ item, value }: { item: Episode; value: number }) {
  const count = 60;
  const at = (v: number) => (v - item.min) / (item.max - item.min);
  const range = Array.from({ length: count }, (_, i) => {
    const sample = item.min + Math.round(((i + .5) / count) * ((item.max - item.min) / item.step)) * item.step;
    return evaluate(item, sample, deployment).allowed;
  });
  return <div className="olab-band" aria-hidden>
    {range.map((ok, i) => <i key={i} className={ok ? "olab-pass" : ""}/>)}
    <b style={{ left: at(value) * 100 + "%" }}/>
  </div>;
}

function Probe({ result, lock, busy }: { result: Result; lock: (v: boolean) => void; busy: boolean }) {
  const [receipt, save] = useState<Receipt>();
  const [stage, setStage] = useState("");
  const [error, fail] = useState(false);
  const run = async () => {
    if (busy) return;
    lock(true);
    fail(false);
    try {
      setStage("Loading test inputs");
      const [{ probe }, data] = await Promise.all([
        import("./labProbe"),
        fetch("./lab-fixture.wasm", { signal: AbortSignal.timeout(10000) }),
      ]);
      if (!data.ok || data.headers.get("content-type")?.includes("text/html"))
        throw new Error("Missing fixture WASM. Follow docs/lab.md to build it.");
      save(await probe(deployment, result, new Uint8Array(await data.arrayBuffer()), setStage));
    } catch (e) {
      fail(true);
      setStage(e instanceof Error && e.message.startsWith("Missing fixture") ? e.message
        : "Testnet verification stopped. Check Friendbot and Stellar RPC, then try again.");
    } finally { lock(false); }
  };
  return <section className="olab-verify">
    <Titled as="h3" title={<><FlaskConical size={16}/> Separate testnet check</>}>Deploy two simulated feeds and a guard copy with a temporary Friendbot account. This submits the price check only. No wallet or trade.</Titled>
    <p>Deploys a temporary guard with simulated feeds. No trade.</p>
    {receipt ? <div role="status">
      <strong>{receipt.reason === receipt.expected ? "Matched" : "Different result"} · reason {receipt.reason} · {(receipt.gap / 100).toFixed(2)}% gap</strong>
      <a href={testnet + "tx/" + receipt.tx} target="_blank" rel="noreferrer">Transaction <ExternalLink size={13}/></a>
      <a href={testnet + "contract/" + receipt.guard} target="_blank" rel="noreferrer">Guard <ExternalLink size={13}/></a>
    </div> : <>
      <button disabled={busy} onClick={run}>{busy ? <><LoaderCircle size={15} className="spin-ico"/>{stage}…</> : <>{error ? "Retry on testnet" : "Run on testnet"} <ArrowRight size={15}/></>}</button>
      {error && <p role="alert">{stage}</p>}
    </>}
  </section>;
}

export default function Lab({ switcher }: { switcher?: ReactNode }) {
  const [index, select] = useState(0);
  const [value, change] = useState<number>(cases[0].start);
  const [playing, play] = useState(false);
  const [paused, pause] = useState(false);
  const [busy, block] = useState(false);
  const item = cases[index];
  const result = evaluate(item, value, deployment);
  const loan = item.id === "borrow" || item.id === "crash";
  const Icon = result.allowed ? ShieldCheck : result.reason ? ShieldAlert : item.id === "fill" ? Undo2 : icons[index];

  function jump(n: number, auto = false) {
    if (busy) return;
    pause(false);
    play(auto);
    select(n);
    change(cases[n].start);
  }
  function set(v: number) { if (playing) pause(true); play(false); change(v); }
  function toggleTour() {
    if (playing) { pause(true); play(false); }
    else if (paused) { pause(false); play(true); }
    else jump(0, true);
  }
  useEffect(() => {
    if (!playing || busy) return;
    const next = window.setTimeout(() => {
      if (index === cases.length - 1) play(false);
      else jump(index + 1, true);
    }, 8500);
    return () => window.clearTimeout(next);
  }, [playing, index, busy]);

  return <div className="olab">
    <StudioHead title="Simulate" nav={switcher} sub={playing ? "Auto tour · pause to explore each scenario" : paused ? "Tour paused · resume here or choose a scenario" : "Simulated prices · eight scenarios"}>
      <button disabled={busy} className="olab-tour" onClick={toggleTour}>
        {playing ? <><Pause size={15}/> Pause</> : <><Play size={15}/> {paused ? "Resume" : "Play tour"}</>}
      </button>
    </StudioHead>
    <div className="olab-body">
      <nav aria-label="Lab scenarios">
        {cases.map(({ id, name }, n) => {
          const Mark = icons[n];
          return <button key={id} aria-pressed={index === n} disabled={busy} onClick={() => jump(n)}>
            <Mark size={17}/>{name}<small>0{n + 1}</small>
          </button>;
        })}
      </nav>
      <div className="olab-content">
        <section className="card olab-console">
          <div className="olab-pager">
            <button aria-label="Previous scenario" disabled={busy} onClick={() => jump((index + cases.length - 1) % cases.length)}><ChevronLeft size={17}/></button>
            <b>{index + 1} / 8</b>
            <h2>{item.name}</h2>
            <select aria-label="Choose scenario" value={index} disabled={busy} onChange={(e) => jump(+e.target.value)}>
              {cases.map((c, i) => <option key={c.id} value={i}>{c.name}</option>)}
            </select>
            <button aria-label="Next scenario" disabled={busy} onClick={() => jump((index + 1) % cases.length)}><ChevronRight size={17}/></button>
          </div>
          <div className="scenario-steps" aria-hidden="true">
            {cases.map(({ id }, i) => <i className={i === index ? "selected" : ""} key={id} />)}
          </div>
          <div className="olab-ruler">
            <div><label htmlFor="olab-param">{item.control}</label><output htmlFor="olab-param">{display(item, value)}</output></div>
            <Band item={item} value={value}/>
            <input id="olab-param" type="range" min={item.min} max={item.max} step={item.step} value={value} aria-valuetext={display(item, value)} disabled={busy} onChange={(e) => set(+e.target.value)}/>
            <div><small>{display(item, item.min)}</small><small><i/>Pass <i/>Stop</small><small>{display(item, item.max)}</small></div>
          </div>
          <div className={"olab-output " + (result.allowed ? "olab-ok" : "")}>
            <div className="olab-verdict" aria-live="polite">
              <span><Icon size={30}/></span>
              <div><small>SIMULATION · {loan ? "HEALTH CHECK" : result.reason ? "GUARD #" + result.reason : "VAULT"}</small>
                <strong>{result.decision}</strong></div>
            </div>
            <button disabled={busy} onClick={() => set(value === item.start ? item.compare : item.start)}>
              {value === item.start ? <>{item.action} <ArrowRight size={15}/></> : <><RotateCcw size={15}/> Reset inputs</>}
            </button>
          </div>
          <p className="lab-reason">{result.detail}</p>
          {value === item.start && <p className="lab-compare">At {display(item, item.compare)} · {evaluate(item, item.compare, deployment).decision}</p>}
          <dl>{result.facts.map(([k,v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
          {!loan && <div className="olab-checks">{result.guard.map(([name, label, ok], i) => {
            const skip = i > 0 && result.reason === 4 || i === 2 && result.reason === 5;
            return <span key={name} className={skip ? "olab-skip" : ok ? "olab-ok" : ""}>
              {skip ? "—" : ok ? <Check size={15}/> : <Pause size={14}/>} {name} · {skip ? "Skipped" : label}
            </span>;
          })}</div>}
        </section>
        <div className={"olab-evidence" + (loan ? " olab-wide" : "")}>
          <Evidence item={item}/>
          {!loan && <Probe key={item.id + "." + value} result={result} busy={busy} lock={(v) => { block(v); play(false); }}/>}
        </div>
      </div>
    </div>
  </div>;
}
