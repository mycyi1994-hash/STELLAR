import { CSSProperties, ReactNode, useEffect, useState } from "react";
import {
  ArrowRight, CalendarClock, Check, ChevronLeft, ChevronRight, CircleDollarSign, CloudOff,
  ExternalLink, History, Landmark, LoaderCircle, Moon, Pause, Play, RotateCcw,
  Scale, ShieldCheck, ShieldAlert, TrendingDown, Undo2, Vote,
} from "lucide-react";
import { cases, display, evaluate, isRegular, sceneWhen, type Episode, type Result } from "./labModel";
import { matches, stepOf, type Receipt } from "./labProbe";
import deployment from "../../deployments/testnet.json";
import runs from "../../deployments/scenarios-testnet.json";
import recorded from "../../deployments/lab-testnet.json";
import outvote from "../../deployments/lab-outvoted-testnet.json";
import blend from "../../deployments/blend-testnet.json";
import { BLEND_STEPS, RUN_LABELS, StudioHead } from "./ToolRecord";
import "./lab.css";

const icons = [CircleDollarSign, Moon, Vote, Scale, History, CalendarClock, CloudOff, Landmark, TrendingDown];
const testnet = "https://stellar.expert/explorer/testnet/";
function run(n: number) { return runs.steps.find((s) => s.step.startsWith(n + "."))?.tx ?? null; }
// Recorded testnet runs per scenario, named as on Proof. Scenarios without one link the contract they model.
const archive: Record<string, [string, string | null][]> = {
  fill: [[RUN_LABELS.fill, run(2)], [RUN_LABELS.refund, run(8)]],
  outvoted: [[RUN_LABELS.outvoted, outvote.verdict], [RUN_LABELS.apart, run(4)]],
  gap: [[RUN_LABELS.outvoted, run(3)], [RUN_LABELS.apart, run(4)], [RUN_LABELS.recovered, run(5)]],
  early: [[RUN_LABELS.early, recorded.tx]],
  offline: [[RUN_LABELS.silence, run(6)], [RUN_LABELS.backup, run(7)]],
  borrow: [[RUN_LABELS.borrow, BLEND_STEPS.borrow?.tx ?? null], [RUN_LABELS.repay, BLEND_STEPS.repay?.tx ?? null]],
};
// No recorded run shows a pre-open price being held (that testnet step was skipped), so Old price links the guard itself.
const contract: Record<string, [string, string]> = {
  closed: ["MarketClock", deployment.contracts.clock], stale: ["PriceGuard", deployment.contracts.guard], crash: ["Blend pool", blend.pool],
};
// A scenario can be linked: #studio/lab/<id> (e.g. #studio/lab/crash).
const fromHash = () => Math.max(0, cases.findIndex((c) => c.id === location.hash.split("/")[2]));
// The three-source scene's second control: Binance wrong too, the other way.
const TWIN = "outvoted";
const REASONS: Record<number, string> = { 4: "market closed", 5: "stale price", 9: "sources disagree", 19: "dollar off peg", 20: "relay changed" };
const cash = (cents: number) => "$" + (cents / 100).toFixed(2);
// Each scenario's own default verdict, from the decision function itself.
const verdicts = cases.map((c) => evaluate(c, c.start, deployment).allowed);

/** One strip under the console: the recorded runs on the left, the live testnet check on the right. */
function Evidence({ item, children }: { item: Episode; children?: ReactNode }) {
  const links = archive[item.id];
  const model = contract[item.id];
  return <section className="olab-strip">
    <div className="olab-archive">
      <span>{links ? "Recorded:" : "Contract:"}</span>
      {links
        ? links.map(([title, tx]) => tx && <a key={tx} href={testnet + "tx/" + tx} target="_blank" rel="noreferrer">{title} <ExternalLink size={14}/></a>)
        : model && <a href={testnet + "contract/" + model[1]} target="_blank" rel="noreferrer">{model[0]} <ExternalLink size={14}/></a>}
    </div>
    {children}
  </section>;
}

// Show the accepted range for each scenario. Each segment samples the actual decision function.
// Pass is a full-height bar and Stop a short one, so the band reads without colour.
function Band({ item, value, both }: { item: Episode; value: number; both: boolean }) {
  const count = 60;
  const at = (v: number) => (v - item.min) / (item.max - item.min);
  const range = Array.from({ length: count }, (_, i) => {
    const sample = item.min + Math.round(((i + .5) / count) * ((item.max - item.min) / item.step)) * item.step;
    return evaluate(item, sample, deployment, { both }).allowed;
  });
  return <div className="olab-band" aria-hidden>
    {range.map((ok, i) => <i key={i} className={ok ? "olab-pass" : "olab-stop"}/>)}
    <b style={{ left: at(value) * 100 + "%" }}/>
  </div>;
}

/** The isolated testnet check. Its receipt keeps the value it tested, so moving the slider does not erase it. */
function Probe({ result, value, label, lock, busy }: { result: Result; value: number; label: string; lock: (v: boolean) => void; busy: boolean }) {
  const [receipt, save] = useState<Receipt & { value: number; label: string }>();
  const [stage, setStage] = useState("");
  const [error, fail] = useState(false);
  const [started, begin] = useState(0);
  const [now, tick] = useState(0);
  useEffect(() => {
    if (!started) return;
    const timer = window.setInterval(() => tick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [started]);
  const run = async () => {
    if (busy) return;
    lock(true);
    fail(false);
    begin(Date.now());
    tick(Date.now());
    try {
      setStage("");
      const [{ probe }, data] = await Promise.all([
        import("./labProbe"),
        fetch("./lab-fixture.wasm", { signal: AbortSignal.timeout(10000) }),
      ]);
      if (!data.ok || data.headers.get("content-type")?.includes("text/html"))
        throw new Error("Missing fixture WASM. Follow docs/lab.md to build it.");
      const r = await probe(deployment, result, new Uint8Array(await data.arrayBuffer()), setStage);
      save({ ...r, value, label });
    } catch (e) {
      fail(true);
      setStage(e instanceof Error && e.message.startsWith("Missing fixture") ? e.message
        : "Testnet verification stopped. Check Friendbot and Stellar RPC, then try again.");
    } finally { begin(0); lock(false); }
  };
  const same = receipt && matches(receipt);
  const stale = receipt && (receipt.value !== value || receipt.label !== label);
  // The check source votes only while the testnet ledger is in regular NYSE hours.
  const offHours = !!result.third && !isRegular(Date.now() / 1000);
  return <div className="olab-verify">
    {busy && started > 0 && <p role="status">Step {stepOf(stage)} of 3 · {stage || "Funding accounts"} · {Math.max(0, Math.round((now - started) / 1000))} s</p>}
    {receipt && <div role="status" className={stale ? "olab-stale" : ""}>
      <strong>{same ? "Matched" : "Different result"} {stale ? "for" : "at"} {receipt.label}</strong>
      {receipt.third && <span className="olab-priced">{receipt.reason ? "Held · " + (REASONS[receipt.reason] ?? "reason " + receipt.reason) : "NVDA priced at " + cash(receipt.price ?? 0)}{!receipt.regular && " · Arbitrum off-hours"}</span>}
      <a href={testnet + "tx/" + receipt.tx} title={"Guard reason " + receipt.reason + " · " + (receipt.gap / 100).toFixed(2) + "% gap"} target="_blank" rel="noreferrer">{receipt.pricesTx ? "Verdict" : "Transaction"} <ExternalLink size={14}/></a>
      {receipt.pricesTx && <a href={testnet + "tx/" + receipt.pricesTx} target="_blank" rel="noreferrer">Price <ExternalLink size={14}/></a>}
      <a href={testnet + "contract/" + receipt.guard} target="_blank" rel="noreferrer">Guard <ExternalLink size={14}/></a>
    </div>}
    {(!receipt || stale) && <>
      {!busy && <small className="olab-hint">{offHours ? "Testnet is off-hours now: Arbitrum sits out · no wallet" : "Temporary copy of the live guard · no wallet"}</small>}
      <button disabled={busy} onClick={run}>
        {busy && started > 0 ? <><LoaderCircle size={15} className="spin-ico"/>Checking…</> : <>{error ? "Retry on testnet" : "Run on testnet"} <ArrowRight size={15}/></>}
      </button>
    </>}
    {error && !busy && <p role="alert">{stage}</p>}
  </div>;
}

export default function Lab({ switcher }: { switcher?: ReactNode }) {
  const [index, select] = useState(fromHash);
  const [value, change] = useState<number>(() => cases[fromHash()].start);
  const [playing, play] = useState(false);
  const [paused, pause] = useState(false);
  const [busy, block] = useState(false);
  const [both, setBoth] = useState(false);
  const item = cases[index];
  const twin = item.id === TWIN;
  const result = evaluate(item, value, deployment, { both: twin && both });
  const loan = item.id === "borrow" || item.id === "crash";
  const Icon = result.allowed ? ShieldCheck : result.reason ? ShieldAlert : item.id === "fill" ? Undo2 : icons[index];

  function jump(n: number, auto = false) {
    if (busy) return;
    pause(false);
    play(auto);
    select(n);
    change(cases[n].start);
    setBoth(false);
    // The address names the scenario on screen, without a history entry per step.
    history.replaceState(history.state, "", "#studio/lab/" + cases[n].id);
  }
  // A link to another scenario while the lab is open (#studio/lab/<id>). An unknown id falls back to the first.
  useEffect(() => {
    const tidy = () => {
      const [, , id] = location.hash.split("/");
      if (id && !cases.some((c) => c.id === id)) history.replaceState(history.state, "", "#studio/lab/" + cases[0].id);
    };
    tidy();
    const follow = () => {
      if (!location.hash.startsWith("#studio/lab")) return;
      tidy();
      const n = fromHash();
      select((old) => {
        if (old !== n) { change(cases[n].start); setBoth(false); play(false); pause(false); }
        return n;
      });
    };
    addEventListener("hashchange", follow);
    return () => removeEventListener("hashchange", follow);
  }, []);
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
    <StudioHead title="Simulate" tabTitle sub="Move an input and watch the guard fill, hold or refund." nav={switcher}>
      <button disabled={busy} className="chip in olab-tour" onClick={toggleTour}>
        {playing ? <><Pause size={15}/> Pause</> : <><Play size={15}/> {paused ? "Resume" : "Play tour"}</>}
      </button>
    </StudioHead>
    <div className="olab-body">
      <nav aria-label="Lab scenarios" className="st-list">
        {cases.map(({ id, name }, n) => {
          const Mark = icons[n];
          return <button key={id} aria-pressed={index === n} disabled={busy} onClick={() => jump(n)}>
            <Mark size={17}/>{name}<i className={verdicts[n] ? "olab-dot-pass" : "olab-dot-stop"} aria-hidden/>
            <span className="st-sr">{verdicts[n] ? " · passes by default" : " · stops by default"}</span>
          </button>;
        })}
      </nav>
      <section className="card olab-console">
        <div className="olab-pager">
          <button aria-label="Previous scenario" disabled={busy} onClick={() => jump((index + cases.length - 1) % cases.length)}><ChevronLeft size={17}/></button>
          <b>{index + 1} / {cases.length}</b>
          <h2>{item.name}</h2>
          {/* the three-source scene is set on a weekday morning, not now: say so next to its title */}
          {result.third && <span className="olab-when">Simulated · {sceneWhen(result.scene.instant)}</span>}
          <select aria-label="Choose scenario" value={index} disabled={busy} onChange={(e) => jump(+e.target.value)}>
            {cases.map((c, i) => <option key={c.id} value={i}>{c.name}</option>)}
          </select>
          <button aria-label="Next scenario" disabled={busy} onClick={() => jump((index + 1) % cases.length)}><ChevronRight size={17}/></button>
        </div>
        <div className="olab-ruler">
          <div><label htmlFor="olab-param">{item.control}</label><output htmlFor="olab-param">{display(item, value)}</output></div>
          <Band item={item} value={value} both={twin && both}/>
          <input id="olab-param" className="st-range" type="range" min={item.min} max={item.max} step={item.step} value={value} aria-valuetext={display(item, value)} disabled={busy}
            style={{ "--p": ((value - item.min) / (item.max - item.min)) * 100 + "%" } as CSSProperties} onChange={(e) => set(+e.target.value)}/>
          <div><small>{display(item, item.min)}</small><small><i/>Pass <i/>Stop</small><small>{display(item, item.max)}</small></div>
        </div>
        <div className={"olab-output " + (result.allowed ? "olab-ok" : "")}>
          <div className="olab-verdict" aria-live="polite">
            <span><Icon size={30}/></span>
            <strong>{result.decision}</strong>
          </div>
          {twin
            ? <button disabled={busy} onClick={() => { if (both) set(item.start); setBoth(!both); }}>
              {!both ? <>{item.action} <ArrowRight size={15}/></> : <><RotateCcw size={15}/> Reset inputs</>}
            </button>
            : <button disabled={busy} onClick={() => set(value === item.start ? item.compare : item.start)}>
              {value === item.start ? <>{item.action} <ArrowRight size={15}/></> : <><RotateCcw size={15}/> Reset inputs</>}
            </button>}
        </div>
        <p className="lab-reason">{result.detail}</p>
        {/* a forecast of the other input, set apart from the result above */}
        {twin ? !both && <p className="lab-compare"><span>What if</span>{item.action} <ArrowRight size={14} aria-label="gives"/> {evaluate(item, value, deployment, { both: true }).decision}</p>
          : value === item.start && <p className="lab-compare"><span>What if</span>{display(item, item.compare)} <ArrowRight size={14} aria-label="gives"/> {evaluate(item, item.compare, deployment).decision}</p>}
        <dl>{result.facts.map(([k,v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
        {!loan && <div className="olab-checks">{result.guard.map(([name, label, ok], i) => {
          const skip = i > 0 && result.reason === 4 || i === 2 && result.reason === 5;
          return <span key={name} className={skip ? "olab-skip" : ok ? "olab-ok" : ""}>
            {skip ? "—" : ok ? <Check size={15}/> : <Pause size={14}/>} {name} · {skip ? "Skipped" : label}
          </span>;
        })}</div>}
      </section>
      <Evidence item={item}>
        {!loan && <Probe key={item.id} result={result} value={value} label={display(item, value) + (twin && both ? " · Binance " + display(item, 20000 - value) : "")} busy={busy} lock={(v) => { block(v); play(false); }}/>}
      </Evidence>
    </div>
  </div>;
}
