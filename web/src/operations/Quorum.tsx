import { ToolRecord, utcTime } from "../ToolRecord";
import { useState } from "react";
import { Radio } from "lucide-react";
import live from "../../../deployments/quorum-live.json";
import factory from "../../../deployments/threshold-factory.json";
import vault from "../../../deployments/threshold-vault.json";
// tools/threshold-check.mjs seeds the threshold vault from the same example plan.
import plan from "../../../docs/factory-example.json";
import { AddressLink, Query, Tx } from "./shared";
import { reader, fmt } from "../chain";
import { health } from "./model";
import { age, short } from "../lib";

import { Titled } from "../ui";
const groups = ["index", "check"] as const;
const source = { index: "Coinbase", check: "Arbitrum" };
const kind = { index: "Chainlink's feed of Coinbase's stock tokens, as NAV", check: "Chainlink's US stock feed on Arbitrum, in USD" };
async function latest() {
  const [index, check, guard] = await Promise.all(
    [live.contracts.indexRelay, live.contracts.checkRelay, live.contracts.guard].map(reader),
  );
  const [a, b, g] = await Promise.all([
    index.health(),
    check.health(),
    guard.verdict({ assets: live.phases[0].feeds.index.quotes.map((x) => x.symbol) }),
  ]);
  return { feeds: [health(a.result), health(b.result)], reason: Number(g.result.reason) };
}
export default function Quorum() {
  const [phase, set] = useState(1);
  const s = live.phases[phase];
  return (
    <div className="op-layout relay-layout">
      <div className="op-stack">
        <section className="card">
          <div className="op-line">
            <Titled as="h3" inline title="Votes">
              Each price needed two matching signatures. Signer C stopped for a full voting window; both feeds kept
              moving with A and B.
            </Titled>
            <small>Recorded votes</small>
          </div>
          <div className="op-toggle st-seg">
            {live.phases.map((p, i) => (
              <button key={p.name} aria-pressed={i === phase} onClick={() => set(i)}>
                {i ? "Signer C offline" : "All signers"}
              </button>
            ))}
          </div>
          <div className="op-stats">
            <article>
              <small>Active signers</small>
              <b>{s.workers.length} / 3</b>
            </article>
            <article>
              <small>Largest gap</small>
              <b>{s.verdict.maxGapBps / 100}%</b>
            </article>
          </div>
          <div className="op-table">
            <div>
              <span>Signer</span>
              {groups.map((k) => (
                <span key={k} title={kind[k]}>{source[k]}</span>
              ))}
            </div>
            {live.signers.map((id, i) => (
              <div key={id}>
                <b title={id}>{"ABC"[i]}</b>
                {groups.map((k) => {
                  const feed = s.feeds[k],
                    vote = s.votes.filter((v) => v.source === k && v.signer === i).at(-1);
                  return (
                    <span key={k}>
                      {vote ? (
                        <Tx id={vote.tx} label={feed.participants & (1 << i) ? "Signed" : "Posted"}
                          name={"ABC"[i] + " · " + source[k] + " vote · " + (feed.participants & (1 << i) ? "signed" : "posted")} />
                      ) : (
                        <span className="muted">Offline</span>
                      )}
                    </span>
                  );
                })}
              </div>
            ))}
          </div>
          <div className="op-line">
            <span className="op-check">
              <Radio size={16} /> {s.verdict.reason === 0 ? "Accepted then" : "Held then"} · {utcTime(s.verdict.oldestConfirmed)}
            </span>
            <Tx id={s.verdict.tx} label="View verdict" />
          </div>
        </section>
      </div>
      <aside className="op-stack">
        <section className="card">
          <div className="op-line">
            <Titled as="h3" inline title="Test guard (retired)">
              All temporary signers have stopped. A stale reading is expected once the 300-second freshness window
            expires.
            </Titled>
            <AddressLink id={live.contracts.guard} />
          </div>
          <p title="Signers retired after the test. sMAG7 uses one relayer.">sMAG7 uses one relayer</p>
          <Query load={latest} title="Check current feed age">
            {(result) => (
              <div className="op-stack">
                <b className={result.reason === 0 ? "up" : "down"}>
                  {(() => {
                    const ages = result.feeds.map((f) => f.age).filter((x): x is number => x !== null);
                    return ages.length ? "Last relay " + age(Math.min(...ages)) + " ago" : "No relay votes";
                  })()}
                </b>
                <small>{result.reason === 0 ? "Fresh guard verdict" : "Price held · reason " + result.reason}</small>
                {result.feeds.map((f, i) => (
                  <div key={i}>
                    <div className="op-line">
                      <strong>{source[groups[i]]}</strong>
                      <small>{f.age === null ? "No votes" : age(f.age) + " ago"}</small>
                    </div>
                    <div className="op-meters">
                      {f.workers.map((w, j) => (
                        <label key={j}>
                          {"ABC"[j]}
                          <span>
                            {w.active} / {f.minutes} min
                          </span>
                          <progress value={w.rate} max="100" />
                        </label>
                      ))}
                    </div>
                  </div>
                ))}
                <small>Active minutes include any submitted vote. Elapsed minutes include downtime.</small>
              </div>
            )}
          </Query>
        </section>
        <section className="card">
          <div className="op-line">
            <h3>Downstream vault</h3>
            <AddressLink id={vault.vault} />
          </div>
          <p>A test {vault.symbol} ({short(vault.vault)}) launched on this guard with {plan.seed_usdc} test USDC. Inspection only.</p>
          <div className="op-links">
            <Tx id={factory.deployTx} label="Factory" />
            <Tx id={vault.createTx} label="Funded launch" />
          </div>
        </section>
      </aside>
      <div className="op-span">
        <ToolRecord title="Recorded round prices" closed>
          <div className="op-table">
            <div>
              <span>Stock</span>
              <span title={kind.index}>Coinbase</span>
              <span title={kind.check}>Arbitrum</span>
            </div>
            {s.feeds.index.quotes.map((q, i) => (
              <div key={q.symbol}>
                <b>{q.symbol}</b>
                {groups.map((k) => (
                  <span key={k} title={"Round " + s.feeds[k].quotes[i].round + " · $" + fmt(BigInt(s.feeds[k].quotes[i].price), 8, 4)}>
                    {"$" + fmt(BigInt(s.feeds[k].quotes[i].price), 8, 2)}
                  </span>
                ))}
              </div>
            ))}
          </div>
          <small>Oldest confirmation {utcTime(s.verdict.oldestConfirmed, true)}</small>
        </ToolRecord>
      </div>
    </div>
  );
}
