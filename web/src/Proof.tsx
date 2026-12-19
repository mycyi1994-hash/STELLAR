import ProofBoard from "./ProofBoard";
import type { Market } from "./chain";
import { ReactNode, useState } from "react";
import { ArrowRight, ArrowUpRight, ChevronDown, Fingerprint, Layers3, ShieldCheck, Wallet } from "lucide-react";
import { hash } from "@stellar/stellar-sdk";
import { contractUrl, fmt, server, txUrl, reader } from "./chain";
import { short } from "./lib";
import backing from "../../deployments/backing-testnet.json";
import hybrid from "../../deployments/backing-hybrid-testnet.json";
import factory from "../../deployments/factory-testnet.json";
import trip from "../../deployments/factory-roundtrip-testnet.json";
import example from "../../deployments/factory-example-testnet.json";
import early from "../../deployments/lab-testnet.json";
import quorum from "../../deployments/quorum-proof.json";
import plan from "../../docs/factory-example.json";
import { BRAND } from "./viz";

import { Titled } from "./ui";
// Target weights of the sAI example vault, from the plan the factory created it with.
const WEIGHTS = plan.components.map((sym, i) => [sym, plan.weights_bps[i] / 100, BRAND[sym] ?? "#555"] as const);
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
function Participation() {
  const [text, show] = useState("");
  const [working, setWorking] = useState(false);
  async function load() {
    setWorking(true);
    try {
      const result = (await (await reader(quorum.contracts.indexRelay)).health()).result;
      const minutes = Math.floor(Number(result.as_of) / 60) - Math.floor(Number(result.since) / 60) + 1;
      const rates = quorum.signers
        .map((_, i) => "ABC"[i] + " " + ((Number(result.active_minutes[i]) * 100) / minutes).toFixed(2) + "%")
        .join(" · ");
      show(
        "Index feed over " +
          minutes.toLocaleString() +
          " ledger minutes · " +
          rates +
          ". The demo stopped after two votes. These rates include all subsequent downtime.",
      );
    } catch {
      show("Testnet unavailable. Try again later.");
    } finally {
      setWorking(false);
    }
  }
  return (
    <div style={{ marginTop: 14 }}>
      <button className="chip in" onClick={load} disabled={working}>
        {working ? "Reading…" : "Read signer participation"}
      </button>
      <p role="status">{text}</p>
    </div>
  );
}
export default function Proof({market}:{market:Market|null}) {
  const [mixed, setMixed] = useState(false);
  const [step, select] = useState(0);
  const run = mixed ? hybrid : backing;
  const check = run.checks[step];
  return (
    <div className="o7-factory">
      <div className="o7-heading">
        <div>
          <h1>Proof center</h1>
        </div>
        <span>Testnet reads · No signature needed</span>
      </div>
      <ProofBoard market={market}/>
      <details className="tool-extra proof-history">
        <summary>Recorded experiments · reserves, signers, launches and market hours</summary>
      <div className="grid2 o7-records">
        <section className="card">
          <Titled
            title={
              <>
                <Layers3 size={21} /> Basket reserves
              </>
            }
          >
            Replay the issuance and in-kind redemption of fixed lots. Both examples use mock tokens. The hybrid
            example designates one synthetic leg. Neither holds real shares.
          </Titled>
          <div className="o7-presets">
            {["Fully backed", "Hybrid"].map((s, i) => (
              <button key={s} aria-pressed={mixed === !!i} onClick={() => setMixed(!!i)}>
                {s}
              </button>
            ))}
          </div>
          <div className="o7-steps">
            {run.checks.map((c, i) => (
              <button key={c.remaining} aria-pressed={step === i} onClick={() => select(i)}>
                {["Issue 8", "Redeem 3", "Redeem 5"][i]}
                <b>{c.remaining} lots</b>
              </button>
            ))}
          </div>
          <dl className="o7-facts">
            <dt>Reserve asset</dt>
            <dd>Held / required</dd>
            {check.reserves.map((r, i) => (
              <div key={r.leg.token}>
                <dt>{run.assets[i].code}</dt>
                <dd className={r.held === r.required ? "up" : "down"}>
                  {fmt(BigInt(r.held), 7, 3)} / {fmt(BigInt(r.required), 7, 3)}
                </dd>
              </div>
            ))}
          </dl>
          <Receipt
            tx={run.transactions[run.transactions.length - 3 + step].hash}
            label="View selected transaction"
          />
          <Checks key={run.contract} items={[{ id: run.contract, digest: run.wasmHash }]} />
        </section>
        <section className="card">
          <Titled
            title={
              <>
                <ShieldCheck size={21} /> Two of three signers
              </>
            }
          >
            Two disposable keys signed each scripted feed. A third key stayed offline. This isolated run
            demonstrates consensus. The public sMAG7 vault and Factory still use the original relayer.
          </Titled>
          <div className="o7-steps">
            {quorum.signers.map((s, i) => (
              <span key={s} title={s}>
                {short(s)}
                <b
                  className={
                    quorum.feeds.index.participants & quorum.feeds.check.participants & (1 << i) ? "up" : "muted"
                  }
                >
                  {quorum.feeds.index.participants & quorum.feeds.check.participants & (1 << i)
                    ? "Both feeds"
                    : "Offline"}
                </b>
              </span>
            ))}
          </div>
          <dl className="o7-facts">
            <dt>Largest gap</dt>
            <dd>{quorum.verdict.maxGapBps / 100}%</dd>
            <dt>PriceGuard</dt>
            <dd>{quorum.verdict.reason === 0 ? "Accepted" : "Held"}</dd>
            {Object.entries(quorum.feeds).map(([name, f]) => (
              <div key={name}>
                <dt>{name === "index" ? "Index" : "Check"} relay</dt>
                <dd>
                  {f.transactions.map((tx, i) => (
                    <Receipt key={tx} tx={tx} label={"Vote " + (i + 1)} />
                  ))}
                </dd>
              </div>
            ))}
          </dl>
          <Checks
            items={[
              { id: quorum.contracts.indexRelay, digest: quorum.wasm.quorum },
              { id: quorum.contracts.checkRelay, digest: quorum.wasm.quorum },
            ]}
          >
            <Participation />
          </Checks>
        </section>
        <section className="card">
          <Titled
            title={
              <>
                <Wallet size={21} /> Weighted index
              </>
            }
          >
            One transaction created {example.symbol} and seeded its pool with 100 test USDC. The round trip was
            scripted. The next buy fee rose while the position was open.
          </Titled>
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
            <dt>Buy fee</dt>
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
        <section className="card">
          <Titled
            title={
              <>
                <ShieldCheck size={21} /> Early close
              </>
            }
          >
            With both scripted feeds in agreement, the isolated guard still refused the 13:00 New York close on
            December 24. The fixture supplies a test date.
          </Titled>
          <dl className="o7-facts">
            <dt>Price gap</dt>
            <dd>{early.gap / 100}%</dd>
            <dt>Decision</dt>
            <dd>Closed · {early.reason}</dd>
          </dl>
          <Receipt tx={early.tx} label="Guard verdict" />
          <a className="o7-ticket" href="#studio/lab">
            Guard lab <ArrowUpRight size={13} />
          </a>
        </section>
      </div>
      </details>
    </div>
  );
}
