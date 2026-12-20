import { money, short, useNarrow } from "./lib";
import { NetStatus, isNetError } from "./ui";
import { useRef, useState } from "react";
import { Braces, Check, CodeXml, Copy, Download, ExternalLink, LoaderCircle, Play, Terminal } from "lucide-react";
import { Orbit7, collateralCheck, SYMBOLS, jsonReplacer, reasonName, verifyVerdict, type Verdict, type NavInfo, type PriceData, type Symbol as Ticker } from "../../sdk/src";
import recording from "../../sdk/test/recording.json";
import pkg from "../../sdk/package.json";
import { contractUrl } from "./chain";
import { StudioHead, isSlow, plainError, utcTime } from "./ToolRecord";
import { nyTime } from "./marketStatus";
import "./playground.css";

const sdk = new Orbit7();
const file = `orbit7-sdk-${pkg.version}.tgz`;
const packed = (import.meta as ImportMeta & { env: { PROD: boolean } }).env.PROD;
// The packed SDK is served next to the app, so the command installs it in one step from any folder.
const install = packed
  ? `npm install ${location.origin}${location.pathname.replace(/[^/]*$/, "")}${file}`
  : "npm pack ./sdk && npm install ./" + file;
const endpoints = {
  price: ["Price", "guard", "lastprice", "Read one stock in USD. A blank quote (null) means you should wait."],
  verdict: ["Basket check", "guard", "verdict", "Inspect all seven feed pairs. Use the prices only if reason is zero."],
  config: ["Limits", "guard", "config", "Discover the clock, the three sources and the freshness and gap limits."],
  credit: ["Collateral check", "navfeed", "lastprice", "Check seven feed pairs, vault NAV and the lending quote together. A mismatch or stale read blocks the result. This does not grant a loan."],
  nav: ["NAV", "vault", "nav_info", "Check live before using NAV and tradable before placing a new buy."],
  assets: ["Constituents", "vault", "components", "Inspect the basket's weights and paired prices. Check the guard before using quotes."],
  pool: ["Liquidity", "vault", "pool", "Inspect assets, holder claims and pool value. Dollar and share amounts use seven decimals."],
  status: ["Status", "clock", "status", "Read the feed session at ledger time. State 0 means open."],
  sep: ["Last price", "navfeed", "lastprice", "Read the SEP-40 sMAG7 quote used by Blend. A null result blocks new loans."],
} as const;
type Method = keyof typeof endpoints;
// Reads grouped by the contract that answers them.
const groups: [string, Method[]][] = [
  ["Guard", ["price", "verdict", "config", "credit"]],
  ["Index", ["nav", "assets", "pool"]],
  ["Clock", ["status"]],
  ["NavFeed", ["sep"]],
];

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
type Output = { data: unknown; at: string; duration: number; closed?: string } | { error: string; slow?: boolean };

// 8-decimal price -> "$1,234.57". The raw JSON below keeps full precision.
const usd8 = (raw: unknown) => money(Number(BigInt(String(raw))) / 1e8);

function describe(method: Method, data: unknown) {
  if (data == null) return "No quote available";
  if (Array.isArray(data)) {
    // The one number a builder wants from the list: the widest gap between paired prices.
    const top = (data as { symbol: string; gap_bps: number }[]).reduce((a, b) => (Number(b.gap_bps) > Number(a.gap_bps) ? b : a), data[0]);
    return top && "gap_bps" in top ? `${data.length} components · max gap ${(Number(top.gap_bps) / 100).toFixed(2)}% (${top.symbol})` : `${data.length} components`;
  }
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
  const error = answer && "error" in answer ? answer.error : null;
  const slow = !!answer && "error" in answer && !!answer.slow;
  const live = answer && "data" in answer ? answer : null;
  // The recorded example lives only in its own fold, labelled; the value line waits for a run.
  const example = method !== "price" || symbol === "AAPL";
  const sample = method === "credit" ? creditSample : recording[method];
  const sampleRaw = JSON.stringify(sample, jsonReplacer, 2);
  const raw = live ? JSON.stringify(live.data, jsonReplacer, 2) : "";
  const lines = raw.split("\n").length;
  const bigints = (text: string) => /"\d{6,}"/.test(text) ? "Big integers appear as strings. Prices use 8 decimals. Times are Unix seconds." : undefined;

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
      const opens = clock ? Number(clock.next_open) : 0;
      const closed = clock && clock.state !== 0 ? "Market closed" + (opens > Date.now() / 1000 ? " · opens " + nyTime(opens) : "") : undefined;
      if (id === requestId.current) {
        setAnswer({ data, at: new Date().toISOString(), duration, closed });
      }
    } catch (e) {
      if (id === requestId.current) {
        setAnswer(isSlow(e) ? { error: "Testnet is slow", slow: true } : { error: (plainError(e) || "Read failed").replace(/\.$/, "") });
      }
    } finally {
      if (id === requestId.current) wait(false);
    }
  }
  const compact = useNarrow("(max-width: 960px)");
  const switchTo = (key: Method) => { if (key !== method) { reset(); choose(key); } };
  return <section className="sdk-play" aria-label="Developer playground">
    <StudioHead title="API" sub="Read-only · no wallet" />
    <div className="sdk-install" role="group" aria-label="Install SDK">
      <strong>@orbit7/sdk {pkg.version}</strong>
      <code>{install}</code>
      <CopyText name="install command" text={install} />
      {packed && <a href={`./${file}`} download><Download size={14} /> Download</a>}
    </div>
    <div className="sdk-grid">
      {compact ? <label className="sdk-select">
        Contract read
        <select value={method} onChange={e => switchTo(e.target.value as Method)}>
          {groups.map(([group, keys]) => <optgroup key={group} label={group}>
            {keys.map(key => <option key={key} value={key}>{endpoints[key][0]}</option>)}
          </optgroup>)}
        </select>
      </label> : <nav aria-label="Contract reads" className="card sdk-methods st-list">
        {groups.map(([group, keys]) => <div key={group} role="group" aria-label={group}>
          <small>{group}</small>
          {keys.map(key => <button key={key} aria-pressed={key === method} onClick={() => switchTo(key)}>{endpoints[key][0]}</button>)}
        </div>)}
      </nav>}
      <article className="card sdk-work">
        <div className="sdk-line">
          <h3><CodeXml size={17} />{name}</h3>
          <a href={contractUrl(contract)} title={fn + " on " + contract} target="_blank" rel="noreferrer">{short(contract)} <ExternalLink size={13} /></a>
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
        <button className="cta" disabled={pending} onClick={() => read()}>
          {pending ? <LoaderCircle className="spin-ico" size={18} /> : <Play size={16} fill="currentColor" />}
          {pending ? "Reading testnet…" : "Run on testnet"}
        </button>
        <details className="sdk-code">
        <summary>Example code</summary>
        <div className="sdk-line sdk-meta"><span><Terminal size={15} /> JavaScript · ESM</span><CopyText text={snippet} name="JavaScript" /></div>
        <pre>{snippet}</pre>
        </details>
      </article>
      <article className="card sdk-response" aria-busy={pending}>
        <div className="sdk-line">
          <h3><Braces size={18} /> Response</h3>
          {live && <CopyText text={raw} name="response" />}
        </div>
        <div role="status">
          {pending ? <p>Waiting for a Soroban simulation…</p> : error ? (
            slow || isNetError(error) ? <NetStatus slow={slow} retry={() => read()} /> : (
            <div className="sdk-line">
              <strong className="down">{error}</strong>
              <button className="chip in" onClick={() => read()}>Retry</button>
            </div>
            )
          ) : live ? <>
            <div className="sdk-line sdk-stamp">
              <b className="up">Testnet read</b>
              <span>{live.duration} ms</span>
            </div>
            <time dateTime={live.at}>{utcTime(Date.parse(live.at) / 1000, true)}</time>
            <div className="sdk-value">{live.closed ? "null" : describe(method, live.data)}</div>
            {live.closed && <div className="tool-status held sdk-closed">
              <span>{live.closed}</span>
              <button className="chip in" onClick={() => { choose("pool"); read("pool"); }}>Try Liquidity</button>
            </div>}
          </> : <>
            <div className="sdk-value" aria-label="No result yet">—</div>
            <p>Run the request to read {method === "price" ? "the " + symbol + " quote" : "this contract"}.</p>
          </>}
        </div>
        {method === "verdict" && live &&
          <CheckResult verdict={live.data as Verdict} limit={limit} captured={live.at} />}
        {live && <details className="sdk-payload" open={!compact && lines <= 20}>
          <summary title={bigints(raw)}>Raw JSON</summary>
          <pre tabIndex={0} aria-label="JSON result">{raw}</pre>
        </details>}
        {!live && example && <details className="sdk-payload">
          <summary title={bigints(sampleRaw)}>Example JSON</summary>
          <p className="sdk-sample">Recorded {utcTime(Date.parse(recording.capturedAt) / 1000, true)} · {describe(method, sample)}</p>
          {method === "verdict" && <CheckResult verdict={recordedVerdict} limit={limit} captured={recording.capturedAt} />}
          <pre tabIndex={0} aria-label="Example JSON">{sampleRaw}</pre>
        </details>}
      </article>
    </div>
  </section>;
}
