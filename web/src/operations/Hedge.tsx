import { ToolRecord } from "../ToolRecord";
import { useState } from "react";
import run from "../../../deployments/hedge-testnet.json";
import { reader, fmt } from "../chain";
import { verifyWasm } from "./receipt";
import { Tx, AddressLink, Query } from "./shared";

import { Titled } from "../ui";
async function observe() {
  await verifyWasm(run.contract, run.wasmHash);
  const v = await reader(run.contract);
  const [s, c] = await Promise.all([v.state(), v.config()]);
  if (c.result.vault !== run.vault || c.result.lp !== run.lp || c.result.owner !== run.owner)
    throw Error("Unexpected operator or vault.");
  return {
    halted: !!s.result.halted,
    nonce: String(s.result.nonce),
    turnover: BigInt(s.result.turnover),
    at: Number(s.result.last),
  };
}
export default function Hedge() {
  const [open, select] = useState(true);
  const [precise, precision] = useState(false);
  const item = open ? run.open : run.close;
  const share = Number(run.open.lp_balance) / Number(run.open.lp_supply);
  // Compare exposure at the recorded leg prices, excluding execution fees.
  const exposure = (phase: "before" | "after") => item.legs.reduce((total, leg) => {
    const short = Number(item.supply) / 1e7 * share * Number(leg.units) / 1e12;
    return total + Math.abs(short - Number(leg[phase]) / 1e7) * Number(leg.price) / 1e8;
  }, 0);
  const before = exposure("before");
  const after = exposure("after");
  const peak = Math.max(before, after, Number.EPSILON);
  const onTarget = item.legs.every(leg => leg.target === leg.after);
  return (
    <div className="op-layout">
      <div className="op-stack">
        <section className="card">
          <div className="op-line">
            <Titled inline title="Exposure hedge">
              The operator traded mock SEP-41 tokens at a dedicated testnet venue. Both legs settled in one
            transaction. The position closed when the index holder sold. No real stocks changed hands.
            </Titled>
            <small>Recorded · Test assets</small>
          </div>
          <div className="op-toggle">
            {["Open hedge", "Close hedge"].map((name, i) => (
              <button key={name} aria-pressed={open === (i === 0)} onClick={() => select(i === 0)}>
                {name}
              </button>
            ))}
          </div>
          <div className={"tool-status " + (onTarget ? "open" : "held")} aria-live="polite">
            <strong>LP exposure · H7USD</strong>
            <div className="exposure-compare">
              {[before, after].map((value, i) => <div key={i}>
                <span>{i ? "After" : "Before"}</span>
                <span className="exposure-track" aria-hidden><i style={{width: (100 * value / peak) + "%"}} /></span>
                <b>{value.toFixed(2)}</b>
              </div>)}
            </div>
            <span>{open ? run.coverageBps/100 + "% hedge target" : "Holder sold · zero target"} · {onTarget ? "Both legs on target" : "Position differs from target"}</span>
            <small>Absolute value at recorded prices, before fees.</small>
          </div>
          <div className="op-line">
            <span>{open ? "Spent" : "Received"} {fmt(BigInt(item.notionalUsd), 7, 4)} H7USD</span>
            <button className="chip in" aria-pressed={precise} onClick={() => precision(!precise)}>{precise ? "Round values" : "Full precision"}</button>
          </div>
          <div className="op-table">
            <div>
              <span>Asset</span>
              <span>Before</span>
              <span>After</span>
            </div>
            {item.legs.map((l) => (
              <div key={l.symbol}>
                <span>H7{l.symbol}</span>
                <span>{fmt(BigInt(l.before), 7, precise ? 7 : 4)}</span>
                <b className="up">{fmt(BigInt(l.after), 7, precise ? 7 : 4)}</b>
              </div>
            ))}
          </div>
          <div className="op-line">
            <small>{new Date(Number(item.at) * 1000).toUTCString()}</small>
            <Tx id={item.tx} label="Hedge trade" />
          </div>
        </section>
        <ToolRecord title="Execution sequence">
          <div className="op-rows">
            {[
              ["Index bought", run.transactions.buySettle],
              ["Test hedge entered", run.open.tx],
              ["Index sold", run.transactions.sellSettle],
              ["Hedge unwound", run.close.tx],
              ["Venue halted", run.transactions.halt],
            ].map(([label, tx], i) => (
              <div key={tx}>
                <i>{i + 1}</i>
                <div className="op-line">
                  <span>{label}</span>
                  <Tx id={tx} label={["Buy receipt", "Entry receipt", "Sale receipt", "Exit receipt", "Halt receipt"][i]} />
                </div>
              </div>
            ))}
          </div>
        </ToolRecord>
      </div>
      <aside className="op-stack">
        <section className="card op-form">
          <Titled as="h3" title="Operator limits">
            The second pass found no position change and sent no duplicate order. The contract also checks quote
            age, price drift, authorization and order sequence.
          </Titled>
          <dl>
            <div>
              <dt>LP share</dt>
              <dd>{(share * 100).toFixed(2)}%</dd>
            </div>
            <div>
              <dt>Coverage of LP exposure</dt>
              <dd>{run.coverageBps / 100}%</dd>
            </div>
            <div>
              <dt>Net fraction hedged at entry</dt>
              <dd>{((share * run.coverageBps) / 100).toFixed(2)}%</dd>
            </div>
            <div>
              <dt>Per adjustment</dt>
              <dd>{fmt(BigInt(run.config.max_order), 7)} H7USD</dd>
            </div>
            <div>
              <dt>Daily turnover</dt>
              <dd>{fmt(BigInt(run.config.max_day), 7)} H7USD</dd>
            </div>
          </dl>
          <a className="op-tx" href="#studio/risk">
            Model a different hedge →
          </a>
        </section>
        <section className="card">
          <div className="op-line">
            <h3>Execution venue</h3>
            <AddressLink id={run.contract} />
          </div>
          <p>Anyone can read this test venue. Only its configured operator can resume or submit trades.</p>
          <Query load={observe} title="Read current state">
            {(s) => (
              <div className="op-stack">
                <b>
                  {s.halted ? "Halted" : "Enabled"} · Sequence {s.nonce}
                </b>
                <small>
                  Last execution {new Date(s.at * 1000).toUTCString()} · Recorded turnover {fmt(s.turnover, 7)}{" "}
                  H7USD
                </small>
              </div>
            )}
          </Query>
        </section>
      </aside>
    </div>
  );
}
