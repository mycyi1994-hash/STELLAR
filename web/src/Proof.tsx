import ProofBoard, { RecordedReceipts } from "./ProofBoard";
import { lazy, ReactNode, Suspense, useEffect, useRef, useState } from "react";
import {
  Activity, ArrowLeftRight, ArrowRight, ArrowUpRight, CalendarClock, ChevronDown, Clock3, Fingerprint, Landmark,
  LoaderCircle, ShieldCheck, Wallet,
} from "lucide-react";
import { hash } from "@stellar/stellar-sdk";
import { contractUrl, fmt, server, txUrl } from "./chain";
import { short } from "./lib";
import factory from "../../deployments/factory-testnet.json";
import trip from "../../deployments/factory-roundtrip-testnet.json";
import example from "../../deployments/factory-example-testnet.json";
import early from "../../deployments/lab-testnet.json";
import plan from "../../docs/factory-example.json";
import { BRAND } from "./viz";
import type { StudioProps } from "./Studio";
import { Boundary } from "./Boundary";
import { useSection } from "./operations/shared";
import { StudioHead, records } from "./ToolRecord";
import "./operations/operations.css";

const Basket = lazy(() => import("./operations/Basket"));
const Quorum = lazy(() => import("./operations/Quorum"));
const Hedge = lazy(() => import("./operations/Hedge"));
const Keeper = lazy(() => import("./operations/Keeper"));
// Target weights of the sAI example vault, from the plan the factory created it with.
const WEIGHTS = plan.components.map((sym, i) => [sym, plan.weights_bps[i] / 100, BRAND[sym] ?? "var(--muted)"] as const);
function Receipt({ label, tx }: { label: string; tx: string }) {
  return (
    <a className="o7-ticket" target="_blank" rel="noreferrer" href={txUrl(tx)}>
      {label} <ArrowUpRight size={13} />
    </a>
  );
}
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
  return (
    <section className="card o7-records">
      <div className="o7-weights" aria-label="Target weights">
        {WEIGHTS.map(([sym, pct, color]) => (
          <span key={sym} style={{ flexGrow: pct, background: color }}>
            {sym} {pct}%
          </span>
        ))}
      </div>
      <div className="o7-trip" aria-label="Scripted round trip">
        <span>
          <b>{trip.seed}</b> USDC
        </span>
        <ArrowRight size={15} />
        <span>
          <b>{fmt(BigInt(trip.holding.shares), 7, 5)}</b> {example.symbol}
        </span>
        <ArrowRight size={15} />
        <span>
          <b>{fmt(BigInt(trip.after.cash), 7, 2)}</b> USDC
        </span>
      </div>
      <dl className="o7-facts">
        <dt>Seed</dt>
        <dd>100 test USDC</dd>
        <dt>Buy fee while held</dt>
        <dd>
          {trip.before.buyFeeBps} → {trip.holding.buyFeeBps} bps
        </dd>
      </dl>
      <div className="o7-tickets">
        <Receipt tx={factory.deployTx} label="Factory" />
        <Receipt tx={example.createTx} label="Launch" />
        <Receipt tx={trip.buySettle} label="Buy" />
        <Receipt tx={trip.sellSettle} label="Sale" />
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
/** With both test feeds in agreement, the isolated guard still refused the 13:00 New York close on Dec 24. */
function EarlyClose() {
  return (
    <section className="card o7-records">
      <dl className="o7-facts">
        <dt>Price gap</dt>
        <dd>{early.gap / 100}%</dd>
        <dt>Decision</dt>
        <dd>Closed · {early.reason}</dd>
      </dl>
      <div className="o7-tickets">
        <Receipt tx={early.tx} label="Guard verdict" />
        <a className="o7-ticket" href="#studio/lab">
          Try it in Guard lab <ArrowRight size={13} />
        </a>
      </div>
    </section>
  );
}
const ICONS = { basket: ArrowLeftRight, quorum: Activity, hedge: ShieldCheck, keeper: Clock3, launch: Wallet, close: CalendarClock, receipts: Landmark };
function Body({ id, props }: { id: (typeof records)[number][0]; props: StudioProps }) {
  switch (id) {
    case "basket": return <Basket key={props.account?.address ?? "guest"} {...props} />;
    case "quorum": return <Quorum />;
    case "hedge": return <Hedge />;
    case "keeper": return <Keeper />;
    case "launch": return <Launch />;
    case "close": return <EarlyClose />;
    case "receipts": return <RecordedReceipts />;
  }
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
      <h2 id="proof-runs">Recorded runs</h2>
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
                {(!active || open) && <small>{line}</small>}
              </span>
              <ChevronDown size={18} aria-hidden />
            </summary>
            {open && (
              <div className="op-panel proof-run-body">
                <Boundary area={id}>
                  <Suspense
                    fallback={
                      <div className="center-pad" role="status">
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
  return (
    <div className={"o7-factory proof-page" + (open ? " has-run" : "")}>
      <StudioHead title="Proof" sub="Testnet reads · no signature needed" />
      {/* An open record is the whole page; closing it brings the live checks back. */}
      {!open && <ProofBoard market={props.market} />}
      <Records {...props} />
    </div>
  );
}
