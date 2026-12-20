import { BLEND_STEPS, RUN_LABELS, ToolRecord, nyStamp } from "./ToolRecord";
import { NetStatus } from "./ui";
import { useEffect, useRef, useState } from "react";
import { ArrowRight, ArrowUpRight, FileJson, RefreshCw, ShieldCheck } from "lucide-react";
import { scValToNative, type rpc } from "@stellar/stellar-sdk";
import { BLEND, C, DEPLOY, RELAYER_KEYS, contractUrl, fmt, reader, server, txUrl, type Market } from "./chain";
import { age, nyTime } from "./lib";
import type { audit } from "./roundAudit";
import blend from "../../deployments/blend-testnet.json";
import stress from "../../deployments/stress-testnet.json";

// The Blend loan demo's receipts, named as in Guard lab, and the scripted load run.
const day = (iso: string) => nyTime(Date.parse(iso) / 1000, { date: true }).split(",")[0];
// The load run's span on the New York clock: "00:20–01:30 New York".
const span = (from: string, to: string) =>
  [from, to].map((t) => nyTime(Date.parse(t) / 1000).split(" ")[1]).join("–") + " New York";
const loan = [
  [RUN_LABELS.deploy, blend.poolDeploy],
  [RUN_LABELS.order, BLEND_STEPS.order?.tx],
  [RUN_LABELS.borrow, BLEND_STEPS.borrow?.tx],
  [RUN_LABELS.repay, BLEND_STEPS.repay?.tx],
].filter((r): r is [string, string] => !!r[1]);
// A read's value, or null with why: `slow` when it ran out of the 18 s limit, else the testnet failed it.
type Read<T> = { value: T | null; slow: boolean };
async function timed<T>(read: Promise<T>): Promise<Read<T>> {
  let timer: number | undefined;
  const limit = new Promise<Read<T>>((resolve) => {
    timer = window.setTimeout(() => resolve({ value: null, slow: true }), 18000);
  });
  return Promise.race([read.then((value) => ({ value, slow: false }), () => ({ value: null, slow: false })), limit])
    .finally(() => clearTimeout(timer));
}
// Proof shows the one New York clock, to the second for raw rounds and events.
const clocks = (t: number) => nyStamp(t, true);
// The two feeds whose rounds are audited, named as everywhere else, with what each one is.
const FEEDS = [
  { name: "Coinbase", tip: "Coinbase: Chainlink's feed of Coinbase's stock tokens on Base" },
  { name: "Arbitrum", tip: "Arbitrum: Chainlink's US stock feed on Arbitrum" },
];
type Audit = Awaited<ReturnType<typeof audit>>;
function AuditRounds() {
  const [result, set] = useState<{ rows: (Audit | null)[]; slow: boolean; at: number }>();
  const [busy, wait] = useState(false);
  const [selected, select] = useState<{network: number; ticker: string} | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (selected) panel.current?.scrollIntoView({ block: "nearest" });
  }, [selected]);
  async function run() {
    select(null);
    wait(true);
    const read = async (key: "index" | "check") => (await import("./roundAudit")).audit(key);
    try {
      const reads = await Promise.all([timed(read("index")), timed(read("check"))]);
      set({ rows: reads.map((r) => r.value), slow: reads.some((r) => r.slow), at: Date.now() / 1000 });
    } finally {
      wait(false);
    }
  }
  const rows = result?.rows.flatMap(feed => feed ?? []) ?? [];
  const count = rows.filter(row => row.matches).length;
  const expected = 2 * DEPLOY.config.components.length;
  const detail = selected && result?.rows[selected.network]?.find(row => row.symbol === selected.ticker);
  return (
    <section className="card audit">
      <h2>
        <ShieldCheck size={20} /> Cross-check the relayer
      </h2>
      <p className="detail-line">
        Compares the Coinbase and Arbitrum rounds on Stellar with their source chains. {RELAYER_KEYS === 1 ? "One relayer posts both feeds." : "Each feed is posted by its own relayer key."} A
        match shows faithful copies, not that prices agree. Binance has no on-chain rounds to check here;{" "}
        <a href="#guard">Guard compares its prices <ArrowRight size={14} aria-hidden /></a>
      </p>
      <div className="audit-verdict" role="status">
        <strong className={!busy && rows.length === expected && count === expected ? "up" : ""}>
          {busy ? "Checking rounds…" : !result ? expected + " rounds · not checked yet" : !rows.length ? (result.slow ? "Sources are slow" : "Sources unavailable") :
            rows.length !== expected ? count + "/" + rows.length + " match · " + (expected - rows.length) + " unavailable" :
            count + "/" + expected + " source rounds match"}
        </strong>
      </div>
      {/* the one bright action until the first check; then a plain secondary button */}
      <button className={"chip in" + (result && !busy ? " audit-again" : "")} onClick={run} disabled={busy}>
        {busy ? "Reading three networks…" : result && rows.length < expected ? "Retry source rounds" : result ? "Check again" : "Check source rounds"}
      </button>
      {(busy || rows.length > 0) && <div className="audit-grid" aria-label="Source rounds">
        {FEEDS.map(({ name: net, tip }, i) => {
          const feed = result?.rows[i];
          return (
            <div key={net} className="audit-row">
              <span className="audit-net" title={tip}>{net}{result && !busy && !feed ? " · Unavailable" : ""}</span>
              {(DEPLOY.config.components as string[]).map((sym) => {
                const v = feed?.find((x) => x.symbol === sym);
                const state = busy ? "busy" : !result ? "idle" : !v ? "na" : v.matches ? "ok" : "bad";
                const active = selected?.network === i && selected.ticker === sym;
                return v && !busy ? (
                  <button key={sym} className={"audit-cell " + state} aria-pressed={active}
                    aria-label={net + " " + sym + (v.matches ? " match" : " mismatch")}
                    onClick={() => select(active ? null : { network: i, ticker: sym })}>
                    {sym}
                  </button>
                ) : <span key={sym} className={"audit-cell " + state}>{sym}</span>;
              })}
            </div>
          );
        })}
      </div>}
      <div role="status">
        {!busy && result && rows.length > 0 && (
          <>
            {detail && selected ? <div ref={panel} className="round-info">
              <strong>{FEEDS[selected.network].name} · {detail.symbol} · {detail.matches ? "Match" : "Mismatch"}</strong>
              <span>Round {detail.round}</span>
              <span>Source {clocks(detail.source)}</span>
              <span>Confirmed {clocks(detail.confirmed)}</span>
            </div> : null}
            <p className="detail-line">
              Checked {clocks(result.at)}
              {result.rows.some((feed) => !feed) && (result.slow ? " · a network is slow" : " · a network read failed")}
            </p>
          </>
        )}
      </div>
    </section>
  );
}
// The RPC returns events oldest first, so read the newest ledgers first and step back: the latest
// event of each kind wins even when scripted traffic fills thousands of vault events per window.
// The quiet contracts (relays, Blend pool) are read apart from the busy vault so it cannot crowd them out.
type Row = { name: string; tx: string; ledger: number; at: number };
async function latest(sequence: number, contractIds: string[], kinds: string[]) {
  const filters: rpc.Api.EventFilter[] = [{ type: "contract", contractIds }];
  const found = new Map<string, Row>();
  let end = sequence + 1;
  let limited = false;
  for (const span of [10, 50, 200]) {
    const start = Math.max(1, sequence - span + 1);
    const batch: rpc.Api.EventResponse[] = [];
    let page = await server.getEvents({ startLedger: start, endLedger: end, limit: 200, filters });
    for (let n = 1; ; n++) {
      batch.push(...page.events.filter((e) => e.ledger < end));
      const last = page.events.at(-1);
      if (page.events.length < 200 || !last || last.ledger >= end) break;
      if (n === 5) {
        limited = true;
        break;
      }
      page = await server.getEvents({ cursor: page.cursor, limit: 200, filters });
    }
    for (const e of batch.reverse()) {
      if (!e.topic.length) continue;
      const name = String(scValToNative(e.topic[0]));
      if (kinds.includes(name) && !found.has(name)) found.set(name, { name, tx: e.txHash, ledger: e.ledger, at: Date.parse(e.ledgerClosedAt) / 1000 });
    }
    end = start;
    if (start === 1 || found.size === kinds.length) break;
  }
  return { rows: [...found.values()], limited };
}
async function activity() {
  const { sequence } = await server.getLatestLedger();
  const [quiet, busy] = await Promise.all([
    latest(sequence, [C.indexRelay, C.checkRelay, BLEND.pool], ["price", "borrow", "repay"]),
    latest(sequence, [C.vault], ["order", "fill", "held"]),
  ]);
  const rows = [...quiet.rows, ...busy.rows].sort((x, y) => y.ledger - x.ledger);
  return { sequence, rows, limited: quiet.limited || busy.limited };
}
async function lending() {
  const [pool, feed] = await Promise.all([reader(BLEND.pool), reader(BLEND.navfeed)]);
  const [cfg, quote] = await Promise.all([
    pool.get_config(),
    feed.lastprice({ asset: { tag: "Stellar", values: [C.vault] } }),
  ]);
  return { status: Number(cfg.result.status), quote: quote.result?.price as bigint | undefined };
}
// Why the guard holds, by the vault error it reports (MarketClosed, StalePrice, PriceMismatch).
const HELD: Record<number, string> = { 4: "market closed", 5: "price not confirmed", 9: "sources disagree", 19: "USDC off peg", 20: "relay changed", 90: "NAV too large to compute" };
// Blend v2 PoolStatus: the admin-set and backstop-set variants of each state.
const POOL_STATUS = ["Active", "Active", "On ice", "On ice", "Frozen", "Frozen", "Setup"];
type Result = {
  events: Awaited<ReturnType<typeof activity>> | null;
  blend: Awaited<ReturnType<typeof lending>> | null;
  slow: boolean;
  at: number;
};
/** The recorded receipts that are not part of a tool: the Blend loan demo and the load run. */
export function RecordedReceipts() {
  return (
    <section className="card proof-receipts">
      <h3>Blend loan · {day(blend.demo.at)} · {nyTime(Date.parse(blend.demo.at) / 1000).split(" ")[1]} New York</h3>
      {loan.map(([name, hash]) => (
        <a key={hash} className="board-line" href={txUrl(hash)} target="_blank" rel="noreferrer">
          {name}
          <ArrowUpRight size={15} />
        </a>
      ))}
      <h3>Scripted load test · {day(stress.runs[0].from)} · {span(stress.runs[0].from, stress.runs.at(-1)!.to)}</h3>
      <a
        className="board-line"
        href="https://github.com/mycyi1994-hash/STELLAR/blob/main/deployments/stress-testnet.json"
        target="_blank"
        rel="noreferrer"
      >
        {stress.confirmed_total.toLocaleString("en-US")} confirmed · {stress.wallets.length} scripted wallets, not users · data file
        <FileJson size={15} />
      </a>
    </section>
  );
}
// RPC event windows are counted in ledgers; one testnet ledger closes about every 5 s.
const WINDOW_MIN = Math.round((200 * 5) / 60);
// "held", not "hold": the global .hold rule (styles.css, an old card) would make the dot a reordered flex box
type Tone = "up" | "held" | "down" | "";
export default function ProofBoard({ market }: { market: Market | null }) {
  const [snap, set] = useState<Result>();
  const [revision, refresh] = useState(0);
  const [busy, wait] = useState(true);
  // Every read failed (not timed out): the board becomes one banner and stays so until Retry,
  // so a late answer never swaps the page back on its own.
  const [down, setDown] = useState(false);
  // The vault read belongs to the app. Until it arrives say "Reading…"; only after the same 18 s
  // limit as every other read does a missing value become "Unavailable", with Retry.
  const [late, expire] = useState(false);
  useEffect(() => {
    if (market) return;
    expire(false);
    const timer = window.setTimeout(() => expire(true), 18000);
    return () => clearTimeout(timer);
  }, [!market, revision]);
  useEffect(() => {
    let active = true;
    async function read() {
      wait(true);
      const [events, blend] = await Promise.all([timed(activity()), timed(lending())]);
      if (active) {
        const slow = events.slow || blend.slow;
        set({ events: events.value, blend: blend.value, slow, at: Date.now() / 1000 });
        if (!events.value && !blend.value && !slow) setDown(true);
        wait(false);
      }
    }
    void read();
    const timer = window.setInterval(read, 60000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [revision]);
  const retry = () => {
    setDown(false);
    refresh(revision + 1);
  };
  // One cause, one message: with every testnet read failing, the board is a single banner. A read that
  // only ran out of time keeps the board and says so in its "Read" line.
  if (!market && down)
    return (
      <div className="proof-offline"><NetStatus retry={retry} /></div>
    );
  const nav = market?.nav;
  const none: [string, Tone] = late ? ["Slow", "held"] : ["Reading…", ""];
  const lost: [string, Tone] = snap?.slow ? ["Slow", "held"] : ["Unavailable", "down"];
  const pool = snap?.blend;
  // [plain name, contract name, contract id, value, more]: the plain name on the row, the contract's own name in its tooltip.
  const values: [string, string, string, [string, Tone], string?][] = [
    ["Market calendar", "MarketClock", C.clock, nav ? (nav.state === 0 ? ["Open", "up"] : ["Closed", "held"]) : none],
    [
      "Price guard",
      "PriceGuard",
      C.guard,
      // why it holds, on the row itself (a tooltip never shows on touch)
      nav ? (nav.live ? ["Accepted", "up"] : ["Held · " + (HELD[nav.blocked_by] ?? "code " + nav.blocked_by), "held"]) : none,
      nav && market ? "Last confirmation " + age(market.now - Number(nav.oldest_check)) + " ago" : undefined,
    ],
    ["sMAG7 NAV", "Vault", C.vault, nav ? ["$" + fmt(nav.nav, 8) + (nav.live ? "" : " indicative"), nav.live ? "up" : "held"] : none],
    [
      "Blend pool",
      "Blend pool",
      BLEND.pool,
      !snap ? ["Reading…", ""] : pool ? [POOL_STATUS[pool.status] ?? "State " + pool.status, pool.status < 2 ? "up" : pool.status < 4 || pool.status === 6 ? "held" : "down"] : lost,
    ],
    [
      "Price sent to Blend",
      "NavFeed",
      BLEND.navfeed,
      !snap ? ["Reading…", ""] : pool ? (pool.quote ? ["$" + fmt(pool.quote, 8), "up"] : ["Held", "held"]) : lost,
      pool && !pool.quote ? "No price while the guard holds" : undefined,
    ],
  ];
  const events = snap?.events;
  // "Read <time>" only for a value that was read.
  const at = (snap && (snap.events || snap.blend) ? snap.at : undefined) ?? market?.now;
  return (
    <div className="grid2 proof-board">
      <AuditRounds />
      <section className={"card proof-checks" + (busy && snap ? " is-refreshing" : "")} aria-busy={busy}>
        <h2>Market checks</h2>
        {values.map(([name, contract, id, [value, tone], tip]) => (
          <a className="board-line" key={id} href={contractUrl(id)} target="_blank" rel="noreferrer" title={contract + " contract" + (tip ? " · " + tip : "")}>
            {name}
            <b>
              {tone && <i className={"proof-dot " + tone} aria-hidden />}
              {value}
            </b>
            <ArrowUpRight size={15} />
          </a>
        ))}
        {events && !events.rows.length && (
          <div className="board-line">
            Events
            <b>None in last {WINDOW_MIN} min</b>
          </div>
        )}
        {!events && (
          <div className="board-line">
            Events
            <b>
              {snap && <i className={"proof-dot " + lost[1]} aria-hidden />}
              {snap ? lost[0] : "Reading…"}
            </b>
          </div>
        )}
        <p className="detail-line proof-read">
          {at ? "Read " + nyTime(at) : snap?.slow || late ? "Testnet slow" : "Reading…"}
          <button className="icon-btn sm" aria-label="Refresh snapshot" disabled={busy} onClick={retry}>
            <RefreshCw size={15} className={busy && snap ? "spin-ico" : ""} />
          </button>
        </p>
      </section>
      {events && events.rows.length > 0 && (
        <ToolRecord title="Recent events">
          <p className="detail-line">
            Last {WINDOW_MIN} min{events.limited ? " · partial results" : " · latest per type"}
          </p>
          {events.rows.map((row) => (
            <a className="board-line" key={row.name} href={txUrl(row.tx)} target="_blank" rel="noreferrer">
              {row.name}
              <b>{Number.isFinite(row.at) ? clocks(row.at) : "Recent"}</b>
              <ArrowUpRight size={15} />
            </a>
          ))}
        </ToolRecord>
      )}
    </div>
  );
}
