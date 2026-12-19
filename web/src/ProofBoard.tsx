import { ToolRecord, utcTime } from "./ToolRecord";
import { useEffect, useRef, useState } from "react";
import { ArrowRight, ArrowUpRight, RefreshCw, ShieldCheck } from "lucide-react";
import { scValToNative, type rpc } from "@stellar/stellar-sdk";
import { BLEND, C, DEPLOY, contractUrl, fmt, reader, server, txUrl, type Market } from "./chain";
import { marketNotice } from "./marketStatus";
import { age, MAX_GAP } from "./lib";
import type { audit } from "./roundAudit";
import blend from "../../deployments/blend-testnet.json";
import scenarios from "../../deployments/scenarios-testnet.json";
import stress from "../../deployments/stress-testnet.json";

// The Blend demo's own receipts (npm run blend -- --demo), labelled from what each step did.
const demo = (what: RegExp) => blend.demo.steps.find((s) => what.test(s.what));
const borrowed = demo(/borrow/);
const repaid = demo(/^repay/);
const receipts = [
  ["Blend pool deployment", blend.poolDeploy],
  ["Buy order", demo(/^order/)?.tx],
  [`Borrow ${/borrow ([\d.,]+) USDC/.exec(borrowed?.what ?? "")?.[1] ?? ""} USDC`, borrowed?.tx],
  [`Repay ${/repay ([\d.,]+) USDC/.exec(repaid?.what ?? "")?.[1] ?? ""} USDC`, repaid?.tx],
  ["Price mismatch · isolated guard", scenarios.steps.find((s) => s.step.startsWith("4."))?.tx],
  ["Settlement · isolated vault", scenarios.steps.find((s) => s.step.startsWith("5."))?.tx],
].filter((r): r is [string, string] => !!r[1]);
async function timed<T>(read: Promise<T>) {
  let timer: number | undefined;
  const limit = new Promise<null>((resolve) => {
    timer = window.setTimeout(() => resolve(null), 18000);
  });
  return Promise.race([read, limit])
    .catch(() => null)
    .finally(() => clearTimeout(timer));
}
// Proof records keep UTC (one format for every raw record in Studio).
const clocks = (t: number) => utcTime(t, true);
// The two feeds whose rounds are audited, named as everywhere else, with what each one is.
const FEEDS = [
  { name: "Coinbase", long: "Coinbase on Base", tip: "Coinbase: Chainlink's feed of Coinbase's stock tokens on Base" },
  { name: "Arbitrum", long: "Arbitrum", tip: "Arbitrum: Chainlink's US stock feed on Arbitrum" },
];
type Audit = Awaited<ReturnType<typeof audit>>;
function AuditRounds({ market, late }: { market: Market | null; late: boolean }) {
  const [result, set] = useState<{ rows: (Audit | null)[]; at: number }>();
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
      const rows = await Promise.all([timed(read("index")), timed(read("check"))]);
      set({ rows, at: Date.now() / 1000 });
    } finally {
      wait(false);
    }
  }
  const rows = result?.rows.flatMap(feed => feed ?? []) ?? [];
  const count = rows.filter(row => row.matches).length;
  const expected = 2 * DEPLOY.config.components.length;
  const detail = selected && result?.rows[selected.network]?.find(row => row.symbol === selected.ticker);
  const status = market && marketNotice(market, MAX_GAP);
  return (
    <section className="card audit">
      <h2>
        <ShieldCheck size={20} /> Cross-check the relayer
      </h2>
      <p className="detail-line">One relayer posts both feeds. A match shows faithful copies, not that prices agree.</p>
      <div className="audit-verdict" role="status">
        <strong className={!busy && rows.length === expected && count === expected ? "up" : ""}>
          {busy ? "Checking rounds…" : !result ? "Sources not checked" : !rows.length ? "Sources unavailable" :
            rows.length !== expected ? count + "/" + rows.length + " match · " + (expected - rows.length) + " unavailable" :
            count + "/" + expected + " source rounds match"}
        </strong>
        {status ? <a className={"tool-status "+status.state} href="#guard">
          <strong>{status.title} <ArrowUpRight size={15}/></strong><span>{status.detail}</span>
        </a> : <div className="tool-status">
          <strong>{late ? "Vault status unavailable" : "Vault status"}</strong>
          <span>{late ? "Retrying every 10 s." : "Reading…"}</span>
        </div>}
      </div>
      <button className="chip in" onClick={run} disabled={busy}>
        {busy ? "Reading three networks…" : result && rows.length < expected ? "Retry source rounds" : "Check source rounds"}
      </button>
      {(busy || result) && <div className="audit-grid" aria-label="Source rounds">
        {FEEDS.map(({ name: net, tip }, i) => {
          const feed = result?.rows[i];
          return (
            <div key={net} className="audit-row">
              <span className="audit-net" title={tip}>{net}</span>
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
        {!busy && result && (
          <>
            {detail && selected ? <div ref={panel} className="round-info">
              <strong>{FEEDS[selected.network].name} · {detail.symbol} · {detail.matches ? "Match" : "Mismatch"}</strong>
              <span>Round {detail.round}</span>
              <span>Source {clocks(detail.source)}</span>
              <span>Confirmed {clocks(detail.confirmed)}</span>
            </div> : rows.length > 0 && <p className="detail-line">Select a stock to inspect its source round.</p>}
            <p className="detail-line">Checked {clocks(result.at)}</p>
            {result.rows.map((feed, i) => (
              <details key={i}>
                <summary>
                  {FEEDS[i].long} ·{" "}
                  {feed ? (
                    <span className={feed.every((v) => v.matches) ? "up" : "down"}>
                      {feed.filter((v) => v.matches).length}/7 match
                    </span>
                  ) : (
                    "Unavailable"
                  )}
                </summary>
                {feed ? (
                  feed.map((v) => (
                    <p key={v.symbol} className="detail-line">
                      <b className={v.matches ? "up" : "down"}>
                        {v.symbol} · {v.matches ? "Match" : "Mismatch"}
                      </b>{" "}
                      · Round {v.round}
                      <br />
                      Source {clocks(v.source)} · Confirmed {clocks(v.confirmed)}
                    </p>
                  ))
                ) : (
                  <p className="detail-line">Network read failed. Retry or run npm run verify locally.</p>
                )}
              </details>
            ))}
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
const HELD: Record<number, string> = { 4: "market closed", 5: "price not confirmed", 9: "sources disagree", 19: "USDC off peg", 20: "relay changed" };
// Blend v2 PoolStatus: the admin-set and backstop-set variants of each state.
const POOL_STATUS = ["Active", "Active", "On ice", "On ice", "Frozen", "Frozen", "Setup"];
type Result = {
  events: Awaited<ReturnType<typeof activity>> | null;
  blend: Awaited<ReturnType<typeof lending>> | null;
  at: number;
};
/** The recorded receipts that are not part of a tool: the Blend loan demo, the isolated guard and the load run. */
export function RecordedReceipts() {
  return (
    <section className="card proof-receipts">
      {receipts.map(([name, hash]) => (
        <a key={hash} className="board-line" href={txUrl(hash)} target="_blank" rel="noreferrer">
          {name}
          <ArrowUpRight size={15} />
        </a>
      ))}
      <a
        className="board-line"
        href="https://github.com/mycyi1994-hash/STELLAR/blob/main/deployments/stress-testnet.json"
        target="_blank"
        rel="noreferrer"
      >
        {stress.confirmed_total.toLocaleString("en-US")} confirmed · {stress.wallets.length} scripted wallets{" "}
        <ArrowUpRight size={15} />
      </a>
    </section>
  );
}
// RPC event windows are counted in ledgers; one testnet ledger closes about every 5 s.
const WINDOW_MIN = Math.round((200 * 5) / 60);
export default function ProofBoard({ market }: { market: Market | null }) {
  const [snap, set] = useState<Result>();
  const [revision, refresh] = useState(0);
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
      const [events, blend] = await Promise.all([timed(activity()), timed(lending())]);
      if (active) set({ events, blend, at: Date.now() / 1000 });
    }
    void read();
    const timer = window.setInterval(read, 60000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [revision]);
  const nav = market?.nav;
  const none = late ? "Unavailable" : "Reading…";
  const values = [
    ["MarketClock", C.clock, nav ? (nav.state === 0 ? "Open" : "Closed") : none],
    ["PriceGuard", C.guard, nav ? (nav.live ? "Accepted" : "Held · " + (HELD[nav.blocked_by] ?? "code " + nav.blocked_by)) : none],
    ["Vault NAV", C.vault, nav ? "$" + fmt(nav.nav, 8) + (nav.live ? "" : " · indicative") : none],
    [
      "Blend pool",
      BLEND.pool,
      !snap
        ? "Reading…"
        : snap.blend
          ? (POOL_STATUS[snap.blend.status] ?? "State " + snap.blend.status)
          : "Unavailable",
    ],
    [
      "NavFeed",
      BLEND.navfeed,
      !snap
        ? "Reading…"
        : snap.blend
          ? snap.blend.quote
            ? "$" + fmt(snap.blend.quote, 8)
            : "No price · guard held"
          : "Unavailable",
    ],
  ];
  return (
    <div className="grid2 proof-board">
      <AuditRounds market={market} late={late} />
      <section className="card">
        <h2>Market checks</h2>
        <p className="detail-line">
          {market
            ? "Vault read " +
              clocks(market.now) +
              " · Last confirmation " +
              age(market.now - Number(market.nav.oldest_check)) +
              " ago"
            : late
              ? "Vault read unavailable · retrying every 10 s"
              : "Reading the vault…"}
        </p>
        {values.map(([name, id, value]) => (
          <a className="board-line" key={id} href={contractUrl(id)} target="_blank" rel="noreferrer">
            {name}
            <b>{value}</b>
            <ArrowUpRight size={15} />
          </a>
        ))}
        <p className="detail-line">Pool, NavFeed &amp; events · {snap ? clocks(snap.at) : "Reading…"}</p>
        <button
          className="chip in"
          disabled={!snap}
          onClick={() => {
            set(undefined);
            refresh(revision + 1);
          }}
        >
          <RefreshCw size={14} /> {snap && (!snap.blend || !snap.events || late) ? "Retry" : "Refresh snapshot"}
        </button>
      </section>

      <ToolRecord title="Recent events">
        <p className="detail-line">
          {!snap
            ? "Reading…"
            : !snap.events
              ? "Event history unavailable · Retry above"
              : (snap.events.rows.length ? "" : "No matching events · ") +
                "Last " + WINDOW_MIN + " min" +
                (snap.events.limited ? " · partial results" : snap.events.rows.length ? " · latest per type" : "")}
        </p>
        {snap?.events?.rows.map((row) => (
          <a className="board-line" key={row.name} href={txUrl(row.tx)} target="_blank" rel="noreferrer">
            {row.name}
            <b>{Number.isFinite(row.at) ? clocks(row.at) : "Recent"}</b>
            <ArrowUpRight size={15} />
          </a>
        ))}
        <a className="board-line" href="#studio/proof/quorum">
          Two of three signers · recorded run <ArrowRight size={15} />
        </a>
      </ToolRecord>
    </div>
  );
}
