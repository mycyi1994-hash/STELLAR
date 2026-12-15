import { useState } from "react";
import { ArrowUpRight, Fingerprint, Layers3, ShieldCheck, Wallet } from "lucide-react";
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

import { More } from "./ui";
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
export default function Proof() {
  const [mixed, setMixed] = useState(false);
  const [step, select] = useState(0);
  const run = mixed ? hybrid : backing;
  const check = run.checks[step];
  return (
    <div className="o7-factory">
      <div className="o7-heading">
        <div>
          <small>STELLAR TESTNET</small>
          <h1>Deployment records</h1>
        </div>
        <span>Recorded transactions · No signature needed</span>
      </div>
      <div className="grid2 o7-records">
        <section className="card">
          <h2>
            <Layers3 size={21} /> Basket reserves
          </h2>
          <More>
            Replay the issuance and in-kind redemption of fixed lots. Both examples use mock tokens. The hybrid
            example designates one synthetic leg. Neither holds real shares.
          </More>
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
          <Verify key={run.contract} id={run.contract} digest={run.wasmHash} />
        </section>
        <section className="card">
          <h2>
            <ShieldCheck size={21} /> Two of three signers
          </h2>
          <More>
            Two disposable keys signed each scripted feed. A third key stayed offline. This isolated run
            demonstrates consensus. The public sMAG7 vault and Factory still use the original relayer.
          </More>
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
          <Verify id={quorum.contracts.indexRelay} digest={quorum.wasm.quorum} />
          <Verify id={quorum.contracts.checkRelay} digest={quorum.wasm.quorum} />
          <Participation />
        </section>
        <section className="card">
          <h2>
            <Wallet size={21} /> Weighted index
          </h2>
          <p>
            One transaction created {example.symbol} and seeded its pool with 100 test USDC. Targets are 50%
            NVIDIA, 30% Microsoft and 20% Alphabet.
          </p>
          <Receipt tx={factory.deployTx} label="Factory deployment" />
          <Receipt tx={example.createTx} label="sAI launch" />
          <p>
            Scripted round trip · {trip.seed} test USDC → {fmt(BigInt(trip.holding.shares), 7, 5)} sAI →{" "}
            {fmt(BigInt(trip.after.cash), 7, 6)} test USDC. The next buy fee rose from {trip.before.buyFeeBps} to{" "}
            {trip.holding.buyFeeBps} bps while the position was open.
          </p>
          <Receipt tx={trip.buySettle} label="Buy settlement" />
          <Receipt tx={trip.sellSettle} label="Sale settlement" />
          <Verify id={factory.factory} digest={factory.factoryHash} />
          <Verify id={example.vault} digest={factory.vaultHash} />
        </section>
        <section className="card">
          <h2>
            <ShieldCheck size={21} /> Early close
          </h2>
          <More>
            With both scripted feeds in agreement, the isolated guard still refused the 13:00 New York close on
            December 24. The fixture supplies a test date.
          </More>
          <dl className="o7-facts">
            <dt>Price gap</dt>
            <dd>{early.gap / 100}%</dd>
            <dt>Decision</dt>
            <dd>Closed · {early.reason}</dd>
          </dl>
          <Receipt tx={early.tx} label="Guard verdict" />
          <a className="o7-ticket" href="#studio/lab">
            Demo lab <ArrowUpRight size={13} />
          </a>
        </section>
      </div>
      <More>
        Check code reads the deployed WebAssembly and compares its SHA-256 with the saved deployment record. This
        checks code identity only. Testnet records can expire.
      </More>
    </div>
  );
}
