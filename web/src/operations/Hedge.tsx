import { ToolRecord, nyStamp } from "../ToolRecord";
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
              The operator traded test tokens at a testnet venue. Both legs settled in one transaction and closed when
              the holder sold. No real stocks.
            </Titled>
            <small>Recorded · Test assets</small>
          </div>
          <div className="op-toggle st-seg">
            {["Open hedge", "Close hedge"].map((name, i) => (
              <button key={name} aria-pressed={open === (i === 0)} onClick={() => select(i === 0)}>
                {name}
              </button>
            ))}
          </div>
          <div className={"tool-status " + (onTarget ? "open" : "held")} aria-live="polite" title="Absolute value at recorded prices, before fees.">
            <strong>LP exposure · test USD</strong>
            <div className="exposure-compare">
              {[before, after].map((value, i) => <div key={i}>
                <span>{i ? "After" : "Before"}</span>
                <span className="exposure-track" aria-hidden><i style={{width: (100 * value / peak) + "%"}} /></span>
                <b>{value.toFixed(2)}</b>
              </div>)}
            </div>
            <span>{open ? run.coverageBps/100 + "% target" : "Zero target"} · {onTarget ? "on target" : "off target"}</span>
          </div>
          <div className="op-line">
            <span>{open ? "Spent" : "Received"} {fmt(BigInt(item.notionalUsd), 7, 4)} test USD</span>
          </div>
          <div className="op-table hedge-legs">
            <div>
              <span>Asset</span>
              <span>Before</span>
              <span>After</span>
            </div>
            {item.legs.map((l) => (
              <div key={l.symbol}>
                <span>Test {l.symbol}</span>
                <span>{fmt(BigInt(l.before), 7, 4)}</span>
                <b className="up">{fmt(BigInt(l.after), 7, 4)}</b>
              </div>
            ))}
          </div>
          <div className="op-line">
            <small>{nyStamp(Number(item.at), true)}</small>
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
        <ToolRecord title="Operator limits" closed>
          <div className="op-form">
          <small>
            The second pass found no position change and sent no duplicate order. The contract also checks quote
            age, price drift, authorization and order sequence.
          </small>
          <dl>
            <div>
              <dt>LP share</dt>
              <dd>{Math.round(share * 100)}%</dd>
            </div>
            <div>
              <dt>Coverage of LP exposure</dt>
              <dd>{run.coverageBps / 100}%</dd>
            </div>
            <div>
              <dt>Net fraction hedged at entry</dt>
              <dd>{Math.round((share * run.coverageBps) / 100)}%</dd>
            </div>
            <div>
              <dt>Per adjustment</dt>
              <dd>{fmt(BigInt(run.config.max_order), 7)} test USD</dd>
            </div>
            <div>
              <dt>Daily turnover</dt>
              <dd>{fmt(BigInt(run.config.max_day), 7)} test USD</dd>
            </div>
          </dl>
          <a className="op-tx" href="#studio/risk">
            Model a different hedge →
          </a>
          </div>
        </ToolRecord>
        <section className="card">
          <div className="op-line">
            <h3>Execution venue</h3>
            <AddressLink id={run.contract} />
          </div>
          <p>Anyone can read it; only its operator can trade.</p>
          <Query load={observe} title="Read current state">
            {(s) => (
              <dl className="op-read">
                <div><dt>State</dt><dd>{s.halted ? "Halted" : "Enabled"}</dd></div>
                <div><dt>Last trade</dt><dd>{nyStamp(s.at)}</dd></div>
                <div><dt>Turnover</dt><dd>{fmt(s.turnover, 7, 2)} test USD</dd></div>
              </dl>
            )}
          </Query>
        </section>
      </aside>
    </div>
  );
}
