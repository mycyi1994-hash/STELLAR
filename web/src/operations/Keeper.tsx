import run from "../../../deployments/keeper-testnet.json";
import factory from "../../../deployments/factory-testnet.json";
import { reader, fmt, server } from "../chain";
import { nyTime, short } from "../lib";
import { utcTime } from "../ToolRecord";
import { Tx, AddressLink, Query } from "./shared";
import { verifyWasm } from "./receipt";

import { Titled } from "../ui";
async function scan() {
  const [f, v] = await Promise.all([
    reader(run.factory),
    reader(run.vault),
    verifyWasm(run.vault, factory.vaultHash),
  ]);
  const [record, config, pool, nav, ledger] = await Promise.all([
    f.lookup({ creator: run.creator, symbol: run.symbol }),
    v.config(),
    v.pool(),
    v.nav_info(),
    server.getHealth(),
  ]);
  if (record.result !== run.vault || config.result.guard !== factory.guard || config.result.admin !== run.creator)
    throw Error("Unexpected factory record.");
  const due = Number(pool.result.last_rebalance) + Number(config.result.rebalance_interval);
  const now = Number("latestLedgerCloseTime" in ledger ? ledger.latestLedgerCloseTime : undefined);
  if (!Number.isSafeInteger(now) || now < 1) throw Error("Ledger close time unavailable.");
  return { n: Number(pool.result.open_orders), live: !!nav.result.live, due, now };
}

export default function Keeper() {
  return (
    <div className="op-layout">
      <section className="card">
        <div className="tool-status done">
          <strong>Recorded order settled</strong>
          <span>The demo worker has stopped. Check the current queue below.</span>
        </div>
          <Query load={scan} title="Read queue and schedule">
            {(s) => (
              <div className="op-stack">
                <b>
                  {s.n} open orders · {s.live ? "Price available" : "Price on hold"}
                </b>
                <small>
                  {s.now >= s.due ? "Rebalance interval elapsed" : "Next eligible time"} ·{" "}
                  {nyTime(s.due, { date: true })}
                </small>
              </div>
            )}
          </Query>
        <div className="op-line">
          <Titled inline title={run.symbol + " order"}>
            The buyer and keeper used separate keys. The keeper waited for the next eligible price, settled one order
          and found nothing to submit on its next check.
          </Titled>
          <AddressLink id={run.vault} />
        </div>
        <div className="op-stats">
          <article>
            <small>Test USDC paid</small>
            <b>25.00</b>
          </article>
          <article>
            <small>{run.symbol} received</small>
            <b>{fmt(BigInt(run.shares), 7, 7)}</b>
          </article>
        </div>
        <div className="op-rows keeper-steps">
          {[
            ["Create isolated vault", run.createTx],
            ["Place buy order", run.orderTx],
            ["Keeper settles", run.settleTx],
          ].map(([label, tx], i) => (
            <div key={tx}>
              <i>{i + 1}</i>
              <div className="op-line">
                <b>{label}</b>
                <Tx id={tx} label={["Creation receipt", "Buy receipt", "Settlement receipt"][i]} />
              </div>
            </div>
          ))}
        </div>
        <div className="op-line">
          <small className="muted">Recorded {utcTime(Date.parse(run.observedAt) / 1000, true)}</small>
          <a className="op-tx" href={"#studio/factory/" + run.creator + "/" + run.symbol}>
            Inspect vault →
          </a>
        </div>
      </section>
      <aside className="op-stack">
        <section className="card op-form">
          <Titled as="h3" title="Keeper policy">
            A worker discovers new vaults, checks the factory registration and only sends transactions to approved
            vaults. It can settle the queue or rebalance once the configured interval elapses.
          </Titled>
          <dl>
            <div>
              <dt>Creator</dt>
              <dd>{short(run.creator)}</dd>
            </div>
            <div>
              <dt>Keeper</dt>
              <dd>{short(run.signer)}</dd>
            </div>
            <div>
              <dt>Settlement fee ceiling</dt>
              <dd>{fmt(BigInt(run.feeStroops), 7, 7)} XLM</dd>
            </div>
          </dl>
          <p>Time-based rebalancing was tested locally.</p>

        </section>
      </aside>
    </div>
  );
}
