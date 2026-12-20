import ProofBoard, { RecordedReceipts } from "./ProofBoard";
import { ComponentType, lazy, ReactNode, Suspense, useEffect, useRef, useState } from "react";
import {
  Activity, ArrowLeftRight, ArrowRight, ArrowUpRight, ChevronDown, Clock3, Fingerprint, Landmark,
  LoaderCircle, ShieldCheck, Wallet,
} from "lucide-react";
import { hash } from "@stellar/stellar-sdk";
import { contractUrl, fmt, server, txUrl } from "./chain";
import { short } from "./lib";
import factory from "../../deployments/factory-testnet.json";
import trip from "../../deployments/factory-roundtrip-testnet.json";
import example from "../../deployments/factory-example-testnet.json";
import plan from "../../docs/factory-example.json";
import issuer from "../../deployments/issuer-testnet.json";
import quorum from "../../deployments/quorum-live.json";
import hedge from "../../deployments/hedge-testnet.json";
import keeper from "../../deployments/keeper-testnet.json";
import blend from "../../deployments/blend-testnet.json";
import stress from "../../deployments/stress-testnet.json";
import { BRAND } from "./viz";
import type { StudioProps } from "./Studio";
import { Boundary } from "./Boundary";
import { AddressLink, useSection } from "./operations/shared";
import { StudioHead, records } from "./ToolRecord";
import "./operations/operations.css";

// The four live records load their own code. A linked record is fetched before Proof first paints
// (Studio awaits preload), and the rest are fetched once Proof is open, so a record never appears
// in two steps and nothing below it moves.
const bodies = {
  basket: () => import("./operations/Basket"),
  quorum: () => import("./operations/Quorum"),
  hedge: () => import("./operations/Hedge"),
  keeper: () => import("./operations/Keeper"),
};
type Live = keyof typeof bodies;
const isLive = (id?: string): id is Live => !!id && id in bodies;
const ready: Partial<Record<Live, ComponentType<StudioProps>>> = {};
const later = {
  basket: lazy(bodies.basket),
  quorum: lazy(bodies.quorum),
  hedge: lazy(bodies.hedge),
  keeper: lazy(bodies.keeper),
};
export function preload(id?: string): Promise<void> {
  if (!isLive(id) || ready[id]) return Promise.resolve();
  return bodies[id]().then((m) => {
    ready[id] = m.default;
  });
}
// Target weights of the sAI example vault, from the plan the factory created it with.
const WEIGHTS = plan.components.map((sym, i) => [sym, plan.weights_bps[i] / 100, BRAND[sym] ?? "var(--muted)"] as const);
// Each record's New York date and size, from its own deployment file: "Dec 17 · 5 txs".
const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric" });
// Two runs on two days read as one range: "Dec 17–18".
const days = (a: string, b: string) => {
  const [x, y] = [day(a), day(b)].sort();
  return x === y ? x : x.split(" ")[0] === y.split(" ")[0] ? x + "–" + y.split(" ")[1] : x + " – " + y;
};
const META: Record<(typeof records)[number][0], string> = {
  basket: day(issuer.completedAt) + " · " + issuer.transactions.length + " txs",
  quorum: day(quorum.startedAt) + " · " + quorum.phases.reduce((n, p) => n + p.votes.length, 0) + " votes",
  hedge: day(hedge.completedAt) + " · open and close",
  keeper: day(keeper.observedAt) + " · " + keeper.settledCount + " settled",
  launch: day(factory.deployedAt) + " · 4 txs",
  receipts: days(stress.runs[0].from, blend.demo.at) + " · " + stress.confirmed_total.toLocaleString("en-US") + " scripted load txs",
};
function Verify({ id, digest }: { id: string; digest: string }) {
  const [status, set] = useState("Check code");
  async function verify() {
    set("Reading…");
    try {
      const wasm = await server.getContractWasmByContractId(id);
      const actual = Array.from(hash(wasm), (x) => x.toString(16).padStart(2, "0")).join("");
      set(actual === digest ? "Hash matches" : "Hash mismatch");
    } catch {
      set("Unavailable · Retry");
    }
  }
  return (
    <div className="o7-verify">
      <a href={contractUrl(id)} target="_blank" rel="noreferrer" title={id}>
        {short(id)} <ArrowUpRight size={13} />
      </a>
      <button
        className="chip in"
        title={"Expected SHA-256: " + digest}
        onClick={verify}
        disabled={status === "Reading…"}
      >
        <Fingerprint size={14} />
        <span aria-live="polite">{status}</span>
      </button>
    </div>
  );
}
/** Contract ids and their code checks, folded into one row per card. */
function Checks({ items, children }: { items: { id: string; digest: string }[]; children?: ReactNode }) {
  return (
    <details className="o7-checks">
      <summary>
        <Fingerprint size={15} /> On-chain checks <span>{items.length + (children ? 1 : 0)}</span>
        <ChevronDown size={15} />
      </summary>
      {items.map((c) => (
        <Verify key={c.id} id={c.id} digest={c.digest} />
      ))}
      {children}
      <small>Check code compares the deployed WebAssembly SHA-256 with the deployment record. Testnet records can expire.</small>
    </details>
  );
}
/** One transaction created the sAI example vault and seeded its pool; a scripted buy and sale followed. */
function Launch() {
  // The round trip's buy amount is recorded as `seed`; the pool's own seed is the plan's.
  const step = (label: string, tx: string) => (
    <a className="o7-trip-tx" href={txUrl(tx)} target="_blank" rel="noreferrer" title={label + " transaction"}>
      {label} <ArrowRight size={14} />
    </a>
  );
  return (
    <section className="card o7-records">
      <div className="op-line">
        <h3>{example.symbol} basket</h3>
        <AddressLink id={example.vault} />
      </div>
      <div className="o7-weights" aria-label="Target weights">
        {WEIGHTS.map(([sym, pct, color]) => (
          <span key={sym} style={{ flexGrow: pct, background: color }}>
            {sym} {pct}%
          </span>
        ))}
      </div>
      <div className="o7-trip" aria-label="Scripted round trip">
        <span>
          Paid
          <b>{Number(trip.seed).toFixed(2)} USDC</b>
        </span>
        {step("Buy", trip.buySettle)}
        <span>
          Held
          <b>{fmt(BigInt(trip.holding.shares), 7, 4)} {example.symbol}</b>
        </span>
        {step("Sale", trip.sellSettle)}
        <span>
          Got back
          <b>{fmt(BigInt(trip.after.cash), 7, 2)} USDC</b>
        </span>
      </div>
      <dl className="o7-facts">
        <dt>Seed</dt>
        <dd>{plan.seed_usdc} test USDC</dd>
        <dt>Buy fee while held</dt>
        <dd>
          {trip.before.buyFeeBps} → {trip.holding.buyFeeBps} bps
        </dd>
      </dl>
      <div className="proof-lines">
        <a className="board-line" href={txUrl(factory.deployTx)} target="_blank" rel="noreferrer">
          Factory deployed <ArrowUpRight size={15} />
        </a>
        <a className="board-line" href={txUrl(example.createTx)} target="_blank" rel="noreferrer">
          {example.symbol} created and seeded <ArrowUpRight size={15} />
        </a>
      </div>
      <Checks
        items={[
          { id: factory.factory, digest: factory.factoryHash },
          { id: example.vault, digest: factory.vaultHash },
        ]}
      />
    </section>
  );
}
const ICONS = { basket: ArrowLeftRight, quorum: Activity, hedge: ShieldCheck, keeper: Clock3, launch: Wallet, receipts: Landmark };
function Body({ id, props }: { id: (typeof records)[number][0]; props: StudioProps }) {
  if (id === "launch") return <Launch />;
  if (id === "receipts") return <RecordedReceipts />;
  const View = (ready[id] ?? later[id]) as ComponentType<StudioProps>;
  return <View key={id === "basket" ? props.account?.address ?? "guest" : id} {...props} />;
}
/** Every recorded testnet run in one list. One opens at a time, and its route (#studio/proof/<id>) can be linked. */
function Records(props: StudioProps) {
  const active = useSection();
  const heads = useRef<Record<string, HTMLElement | null>>({});
  useEffect(() => {
    const head = active && heads.current[active];
    if (!head) return;
    const top = head.getBoundingClientRect().top;
    if (top < 0 || top > innerHeight - 80) head.scrollIntoView({ block: "start" });
  }, [active]);
  return (
    <section className="proof-runs" aria-labelledby="proof-runs">
      <div className="proof-runs-head">
        <h2 id="proof-runs">Recorded runs</h2>
        <p>Past testnet runs. Open one for its transactions.</p>
      </div>
      {records.map(([id, title, line]) => {
        const open = active === id;
        const Icon = ICONS[id];
        return (
          <details key={id} className="proof-run" open={open}>
            <summary
              ref={(el) => {
                heads.current[id] = el;
              }}
              onClick={(e) => {
                e.preventDefault();
                location.hash = open ? "#studio/proof" : "#studio/proof/" + id;
              }}
            >
              <Icon size={18} aria-hidden />
              <span>
                <b>{title}</b>
                <small>{line}</small>
              </span>
              <em className="proof-meta">{META[id]}</em>
              <ChevronDown size={18} aria-hidden />
            </summary>
            {open && (
              <div className="op-panel proof-run-body">
                <Boundary area={id}>
                  <Suspense
                    fallback={
                      <div className="center-pad proof-run-wait" role="status">
                        <LoaderCircle className="spin-ico" aria-label="Loading" />
                      </div>
                    }
                  >
                    <Body id={id} props={props} />
                  </Suspense>
                </Boundary>
              </div>
            )}
          </details>
        );
      })}
    </section>
  );
}
export default function Proof(props: StudioProps) {
  // An open record may carry its own bright action; the audit button then steps back to secondary.
  const section = useSection();
  const open = records.some(([id]) => id === section);
  useEffect(() => {
    for (const id of Object.keys(bodies)) preload(id).catch(() => undefined);
  }, []);
  return (
    <div className={"o7-factory proof-page" + (open ? " has-run" : "")}>
      <StudioHead title="Proof center" tabTitle sub="Live checks of the testnet contracts, and recorded runs. Nothing to sign." />
      {/* An open record is the whole page; closing it brings the live checks back. */}
      {!open && <ProofBoard market={props.market} />}
      <Records {...props} />
    </div>
  );
}
