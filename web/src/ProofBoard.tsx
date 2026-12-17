import { useEffect, useState } from "react";
import { ArrowUpRight, RefreshCw, ShieldCheck } from "lucide-react";
import { scValToNative } from "@stellar/stellar-sdk";
import { BLEND, C, DEPLOY, contractUrl, fmt, reader, server, txUrl, type Market } from "./chain";
import { age } from "./lib";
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
  ["Price mismatch · isolated guard", scenarios.steps[2].tx],
  ["Settlement · isolated vault", scenarios.steps.find((s) => s.step.startsWith("4."))!.tx],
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
const clocks = (t: number) => new Date(t * 1000).toISOString().slice(5, 19).replace("T", " ") + " UTC";
type Audit = Awaited<ReturnType<typeof audit>>;
function AuditRounds() {
  const [result, set] = useState<{ rows: (Audit | null)[]; at: number }>();
  const [busy, wait] = useState(false);
  async function run() {
    wait(true);
    const read = async (key: "index" | "check") => (await import("./roundAudit")).audit(key);
    try {
      const rows = await Promise.all([timed(read("index")), timed(read("check"))]);
      set({ rows, at: Date.now() / 1000 });
    } finally {
      wait(false);
    }
  }
  return (
    <section className="card audit">
      <h2>
        <ShieldCheck size={20} /> Cross-check the relayer
      </h2>
      <p
        className="detail-line"
        title="Compares feed identities, rounds and timestamps through public RPCs. A matching round can still be stale; one operator still posts both feeds."
      >
        14 stored prices vs the same Chainlink rounds.
      </p>
      <div className="audit-grid" aria-label="Source rounds">
        {["Base", "Arbitrum"].map((net, i) => {
          const feed = result?.rows[i];
          return (
            <div key={net} className="audit-row">
              <span className="audit-net">{net}</span>
              {(DEPLOY.config.components as string[]).map((sym) => {
                const v = feed?.find((x) => x.symbol === sym);
                const state = busy ? "busy" : !result ? "idle" : !v ? "na" : v.matches ? "ok" : "bad";
                return (
                  <span key={sym} className={"audit-cell " + state} title={v ? `${sym} · round ${v.round}` : sym}>
                    {sym}
                  </span>
                );
              })}
            </div>
          );
        })}
      </div>
      <button className="chip in" onClick={run} disabled={busy}>
        {busy ? "Reading three networks…" : "Check source rounds"}
      </button>
      <div role="status">
        {!busy && result && (
          <>
            <p className="detail-line">Checked {clocks(result.at)}</p>
            {result.rows.map((feed, i) => (
              <details key={i}>
                <summary>
                  {i ? "Arbitrum" : "Base"} ·{" "}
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
async function activity() {
  const { sequence } = await server.getLatestLedger();
  const startLedger = Math.max(1, sequence - 199);
  const { events } = await server.getEvents({
    startLedger,
    endLedger: sequence + 1,
    limit: 200,
    filters: [{ type: "contract", contractIds: [C.indexRelay, C.checkRelay, C.vault, BLEND.pool] }],
  });
  const seen = new Set<string>();
  const rows = events
    .slice()
    .reverse()
    .flatMap((e) => {
      if (!e.topic.length) return [];
      const name = String(scValToNative(e.topic[0]));
      if (!["price", "order", "fill", "borrow", "repay", "held"].includes(name) || seen.has(name)) return [];
      seen.add(name);
      return [{ name, tx: e.txHash, ledger: e.ledger }];
    });
  return { sequence, rows, limited: events.length === 200 };
}
async function lending() {
  const [pool, feed] = await Promise.all([reader(BLEND.pool), reader(BLEND.navfeed)]);
  const [cfg, quote] = await Promise.all([
    pool.get_config(),
    feed.lastprice({ asset: { tag: "Stellar", values: [C.vault] } }),
  ]);
  return { status: Number(cfg.result.status), quote: quote.result?.price as bigint | undefined };
}
type Result = {
  events: Awaited<ReturnType<typeof activity>> | null;
  blend: Awaited<ReturnType<typeof lending>> | null;
  at: number;
};
export default function ProofBoard({ market }: { market: Market | null }) {
  const [snap, set] = useState<Result>();
  const [revision, refresh] = useState(0);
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
  const values = [
    ["MarketClock", C.clock, nav ? (nav.state === 0 ? "Open" : "Closed") : "Unavailable"],
    ["PriceGuard", C.guard, nav ? (nav.live ? "Accepted" : "Held · " + nav.blocked_by) : "Unavailable"],
    ["Vault NAV", C.vault, nav ? "$" + fmt(nav.nav, 8) + (nav.live ? "" : " · indicative") : "Unavailable"],
    [
      "Blend pool",
      BLEND.pool,
      !snap
        ? "Reading…"
        : snap.blend
          ? snap.blend.status === 0
            ? "Active"
            : "State " + snap.blend.status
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
            : "Withheld"
          : "Unavailable",
    ],
  ];
  return (
    <div className="grid2 proof-board">
      <section className="card">
        <h2>Market checks</h2>
        <p className="detail-line">
          {market
            ? "Vault read " +
              clocks(market.now) +
              " · Last confirmation " +
              age(market.now - Number(market.nav.oldest_check)) +
              " ago"
            : "Waiting for a current vault read"}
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
          <RefreshCw size={14} /> Refresh snapshot
        </button>
      </section>
      <AuditRounds />
      <section className="card">
        <h2>Recent events</h2>
        <p className="detail-line">
          {!snap
            ? "Reading…"
            : !snap.events
              ? "Event history unavailable"
              : "200 ledgers through " +
                snap.events.sequence +
                (snap.events.limited ? " · partial results" : " · one per type")}
        </p>
        {snap?.events?.rows.map((row) => (
          <a className="board-line" key={row.name} href={txUrl(row.tx)} target="_blank" rel="noreferrer">
            {row.name}
            <b>Ledger {row.ledger}</b>
            <ArrowUpRight size={15} />
          </a>
        ))}
        {snap?.events?.rows.length === 0 && <p className="detail-line">No matching events in this window.</p>}
        <a className="board-line" href="#studio/ops/quorum">
          2-of-3 failover records <ArrowUpRight size={15} />
        </a>
      </section>
      <section className="card">
        <h2>Recorded transactions</h2>
        {receipts.map(
          ([name, hash]) =>
            hash && (
              <a key={hash} className="board-line" href={txUrl(hash)} target="_blank" rel="noreferrer">
                {name}
                <ArrowUpRight size={15} />
              </a>
            ),
        )}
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
    </div>
  );
}
