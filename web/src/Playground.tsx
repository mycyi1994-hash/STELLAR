import { money, useNarrow } from "./lib";
import { useRef, useState } from "react";
import { Braces, Check, ChevronRight, CodeXml, Copy, Download, ExternalLink, LoaderCircle, Play, Terminal } from "lucide-react";
import { Orbit7, collateralCheck, SYMBOLS, jsonReplacer, reasonName, verifyVerdict, type Verdict, type NavInfo, type PriceData, type Symbol as Ticker } from "../../sdk/src";
import recording from "../../sdk/test/recording.json";
import pkg from "../../sdk/package.json";
import { contractUrl } from "./chain";
import { StudioHead, plainError, utcTime } from "./ToolRecord";
import { reopening } from "./marketStatus";
import "./playground.css";

const sdk = new Orbit7();
const file = `orbit7-sdk-${pkg.version}.tgz`;
const packed = (import.meta as ImportMeta & { env: { PROD: boolean } }).env.PROD;
const install = packed ? `npm install ./${file}` : "npm pack ./sdk && npm install ./" + file;
const endpoints = {
  credit: ["Collateral check", "navfeed", "lastprice", "Check seven feed pairs, vault NAV and the lending quote together. A mismatch or stale read blocks the result. This does not grant a loan."],
  price: ["PriceGuard", "guard", "lastprice", "Read one stock in USD. A blank quote (null) means you should wait."],
  verdict: ["Basket check", "guard", "verdict", "Inspect all seven feed pairs. Use the prices only if reason is zero."],
  config: ["Guard limits", "guard", "config", "Discover the clock, the three sources and the freshness and gap limits."],
  status: ["MarketClock", "clock", "status", "Read the feed session at ledger time. State 0 means open."],
  nav: ["Index NAV", "vault", "nav_info", "Check live before using NAV and tradable before placing a new buy."],
  sep: ["NavFeed", "navfeed", "lastprice", "Read the SEP-40 sMAG7 quote used by Blend. A null result blocks new loans."],
  assets: ["Constituents", "vault", "components", "Inspect the basket's weights and paired prices. Check the guard before using quotes."],
  pool: ["Liquidity", "vault", "pool", "Inspect assets, holder claims and pool value. Dollar and share amounts use seven decimals."],
} as const;
type Method = keyof typeof endpoints;

function request(ticker: Ticker) {
  return {
    credit: { code: "collateral()", run: () => sdk.collateral() },
    price: { code: `guard.price("${ticker}")`, run: () => sdk.guard.price(ticker) },
    verdict: { code: "guard.verdict()", run: sdk.guard.verdict },
    config: { code: "guard.config()", run: sdk.guard.config },
    status: { code: "market.status()", run: sdk.market.status },
    nav: { code: "index.info()", run: sdk.index.info },
    sep: { code: "navfeed.price()", run: sdk.navfeed.price },
    assets: { code: "index.components()", run: sdk.index.components },
    pool: { code: "index.pool()", run: sdk.index.pool },
  };
}
// `closed`: a blank quote read while the market is closed, with its reopening time.
type Output = { data: unknown; at: string; duration: number; closed?: string } | { error: string };

// 8-decimal price -> "$1,234.57". The raw JSON below keeps full precision.
const usd8 = (raw: unknown) => money(Number(BigInt(String(raw))) / 1e8);

function describe(method: Method, data: unknown) {
  if (data == null) return "No quote available";
  if (Array.isArray(data)) return `${data.length} components`;
  const d = data as Record<string, unknown>;
  if (method === "credit") return String(d.reason);
  if (method === "price" || method === "sep") return usd8(d.price);
  if (method === "status") return ["Open", "Weekend", "Holiday", "Early close", "Outside calendar"][Number(d.state)];
  if (method === "verdict") return "Guard · " + reasonName(Number(d.reason));
  if (method === "nav") return d.live ? usd8(d.nav) : reasonName(Number(d.blocked_by));
  if (method === "pool") return `${Number(d.exposure_bps) / 100}% exposure`;
  return `${Number(d.max_gap_bps) / 100}% gap limit`;
}

// These three recordings use decimal strings only for integer fields.
function revive<T>(raw:unknown): T {
  return JSON.parse(JSON.stringify(raw), (_,v)=>typeof v==="string" && /^\d+$/.test(v)?BigInt(v):v);
}
const recordedVerdict = revive<Verdict>(recording.verdict);
const creditSample = collateralCheck(
  recordedVerdict, revive<NavInfo>(recording.nav), revive<PriceData>(recording.sep),
  BigInt(Math.floor(Date.parse(recording.capturedAt)/1000)),
);

function CheckResult({ verdict, limit, captured }: { verdict: Verdict; limit: number; captured: string }) {
  const at = BigInt(Math.floor(Date.parse(captured) / 1000));
  const result = verifyVerdict(verdict, { max_gap_bps: limit, max_age: 300n, check_max_age: 172800n }, at);
  return <div className="sdk-check">
    <div className="sdk-line">
      <b>App policy at read time</b>
      <span className={result.accepted ? "up" : "down"}>{result.reason}</span>
    </div>
    {SYMBOLS.map((s, i) => {
      const gap = verdict.gaps[i];
      return <div key={s} className="sdk-gap">
        {s}
        <div><i style={{ width: Math.min(100, 100 * gap / Math.max(1, verdict.max_gap_bps, limit)) + "%",
          background: gap > limit ? "var(--red)" : "var(--blue)" }} /></div>
        <span>{gap} bp</span>
      </div>;
    })}
  </div>;
}

function CopyText({ text, name }: { text: string; name: string }) {
  const [state, set] = useState<"ready" | "done" | "blocked">("ready");
  return <button className="sdk-copy" aria-label={`Copy ${name}`} onClick={async () => {
    try {
      await navigator.clipboard.writeText(text);
      set("done");
    } catch {
      set("blocked");
    }
    setTimeout(() => set("ready"), 2200);
  }}>
    {state === "done" ? <Check size={15} /> : <Copy size={15} />}
    {state === "blocked" ? "Select text to copy" : state === "done" ? "Copied" : "Copy"}
  </button>;
}

/** Every click runs a fixed Soroban read. No eval, wallet access or transaction submission. */
export default function Playground() {
  const [method, choose] = useState<Method>("price");
  const [symbol, pick] = useState<Ticker>("AAPL");
  const [pending, wait] = useState(false);
  const [limit, setLimit] = useState(100);
  const [answer, setAnswer] = useState<Output | null>(null);
  const requestId = useRef(0);
  const [name, target, fn, explanation] = endpoints[method];
  const contract = sdk.contracts[target];
  const { code } = request(symbol)[method];
  const snippet = method === "verdict"
    ? `import { Orbit7, verifyVerdict } from "@orbit7/sdk";

const orbit = new Orbit7();
const v = await orbit.guard.verdict();
const decision = verifyVerdict(v, {
  max_gap_bps: ${limit},
  max_age: 300n,
  check_max_age: 172800n
});
console.log(v, decision);`
    : `import { Orbit7 } from "@orbit7/sdk";

const orbit = new Orbit7();
const result = await orbit.${code};
console.log(result);`;
  const archive = answer === null;
  const error = answer && "error" in answer ? answer.error : null;
  const data = answer && "data" in answer ? answer.data : method==="credit" ? creditSample : recording[method];
  const raw = JSON.stringify(data, jsonReplacer, 2);
  const captured = answer && "at" in answer ? answer.at : recording.capturedAt;
  const example = method !== "price" || symbol === "AAPL";
  const show = !pending && !error && (!archive || example);

  function reset() {
    requestId.current++;
    wait(false);
    setAnswer(null);
  }
  async function read(m: Method = method) {
    const id = ++requestId.current;
    const start = performance.now();
    wait(true);
    try {
      const data = await request(symbol)[m].run();
      const duration = Math.round(performance.now() - start);
      // A null quote on a weekend is the market's state, not a failure: say when it reopens.
      const clock = data == null && (m === "price" || m === "sep") ? await sdk.market.status().catch(() => null) : null;
      const closed = clock && clock.state !== 0 ? "Market closed" + (reopening(clock.next_open) ? " · opens " + reopening(clock.next_open) : "") : undefined;
      if (id === requestId.current) {
        setAnswer({ data, at: new Date().toISOString(), duration, closed });
      }
    } catch (e) {
      if (id === requestId.current) {
        setAnswer({ error: plainError(e) || "Read failed." });
      }
    } finally {
      if (id === requestId.current) wait(false);
    }
  }
  const compact = useNarrow("(max-width: 960px)");
  const installPanel = (
      <details className="sdk-install" open={!compact}>
        <summary>Install SDK</summary>
        <div className="sdk-line">
          <strong>@orbit7/sdk · {pkg.version}</strong>
          {packed && <a href={`./${file}`} download><Download size={14} /> Download SDK</a>}
        </div>
        <div className="sdk-line"><code>{install}</code><CopyText name="install command" text={install} /></div>
      </details>
  );
  return <section className="sdk-play" aria-label="Developer playground">
    <StudioHead title="API" sub="Read-only testnet queries · no wallet">
      {!compact && installPanel}
    </StudioHead>
    <div className="sdk-grid">
      {compact ? <label className="sdk-select">
        Contract read
        <select value={method} onChange={e => { reset(); choose(e.target.value as Method); }}>
          {(Object.keys(endpoints) as Method[]).map(key => <option key={key} value={key}>{endpoints[key][0]}</option>)}
        </select>
      </label> : <nav aria-label="Contract reads" className="card sdk-methods">
        {(Object.keys(endpoints) as Method[]).map(key => <button key={key}
          aria-pressed={key === method} onClick={() => { if (key !== method) { reset(); choose(key); } }}>
          {endpoints[key][0]}<ChevronRight size={15} />
        </button>)}
      </nav>}
      <article className="card sdk-work">
        <div className="sdk-line">
          <h3><CodeXml size={17} />{name}</h3>
          <a href={contractUrl(contract)} title={contract} target="_blank" rel="noreferrer">{fn} <ExternalLink size={13} /></a>
        </div>
        <p>{explanation}</p>
        {method === "price" && <div className="sdk-tickers" role="group" aria-label="Stock ticker">
          {SYMBOLS.map(t => <button key={t} aria-pressed={t === symbol} onClick={() => {
            if (symbol !== t) { reset(); pick(t); }
          }}>{t}</button>)}
        </div>}
        {method === "verdict" && <label className="sdk-policy">
          <span>App gap limit</span><strong>{limit} bp · {(limit / 100).toFixed(2)}%</strong>
          <input type="range" min={1} max={300} step={1} value={limit} aria-label="App gap limit in basis points"
            onChange={event => setLimit(Number(event.target.value))} />
        </label>}
        <details className="sdk-code" open={!compact}>
        <summary>Example code</summary>
        <div className="sdk-line sdk-meta"><span><Terminal size={15} /> JavaScript · ESM</span><CopyText text={snippet} name="JavaScript" /></div>
        <pre>{snippet}</pre>
        </details>
        <button className="cta" disabled={pending} onClick={() => read()}>
          {pending ? <LoaderCircle className="spin-ico" size={18} /> : <Play size={16} fill="currentColor" />}
          {pending ? "Reading testnet…" : "Run on testnet"}
        </button>
      </article>
      <article className="card sdk-response" aria-busy={pending}>
        <div className="sdk-line">
          <h3><Braces size={18} /> Response</h3>
          {show && <CopyText text={raw} name="response" />}
        </div>
        <div role="status">
          {pending ? <p>Waiting for a Soroban simulation…</p> : error ?
            <><strong className="down">Testnet unavailable</strong><p>{error}</p>
              <div className="sdk-line"><button className="sdk-copy" onClick={() => read()}>Retry</button>
              {example && <button className="sdk-copy" onClick={reset}>View recorded example</button>}</div></>
          : show ? <>
            <div className="sdk-line sdk-stamp">
              <b className={archive ? "sdk-sample" : "up"}>{archive ? "Recorded example" : "Testnet read"}</b>
              {answer && "duration" in answer && <span>{answer.duration} ms</span>}
            </div>
            <time dateTime={captured}>{utcTime(Date.parse(captured) / 1000, true)}</time>
            <div className="sdk-value">{answer && "closed" in answer && answer.closed || describe(method, data)}</div>
            {answer && "closed" in answer && answer.closed && <button className="sdk-copy" onClick={() => { choose("pool"); read("pool"); }}>Try Liquidity</button>}
          </> : <p>Run the request to read the {symbol} quote.</p>}
        </div>
        {method === "verdict" && show &&
          <CheckResult verdict={archive ? recordedVerdict : data as Verdict} limit={limit} captured={captured} />}
        {show && <details className="sdk-payload" open={!compact}><summary>Raw JSON</summary><pre tabIndex={0} aria-label="JSON result">{raw}</pre><p>Big integers appear as strings. Prices use 8 decimals. Times are Unix seconds.</p></details>}
      </article>
    </div>
    {compact && installPanel}
  </section>;
}
