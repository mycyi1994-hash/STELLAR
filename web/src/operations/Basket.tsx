import { useEffect, useState } from "react";
import { ArrowDown, CheckCircle2, LoaderCircle, RefreshCw, ShieldCheck } from "lucide-react";
import type { StudioProps } from "../Studio";
import { fmt, explainError } from "../chain";
import { short } from "../lib";
import { quote, type Balance, type Trade } from "./model";
import { assets, maxLots, inspect } from "./receipt";
import { Tx, AddressLink } from "./shared";
import browser from "../../../deployments/basket-browser-testnet.json";
import proof from "../../../deployments/issuer-testnet.json";

import { More } from "../ui";
const id = proof.contract;
const display = (n: bigint) => fmt(n, 7, 7).replace(/\.?0+$/, "");
export default function Basket({ account, onboard }: StudioProps) {
  const [side, change] = useState<Trade>("issue");
  const [raw, set] = useState("4");
  const [snapshot, read] = useState<Balance | null>(null);
  const [refresh, trigger] = useState(0);
  const [error, warn] = useState("");
  const [review, confirm] = useState(false);
  const [loading, poll] = useState(true);
  const [busy, wait] = useState("");
  const [done, show] = useState<{ hash: string; message: string } | null>(null);
  const who = account?.address;
  useEffect(() => {
    let active = true;
    read(null);
    warn("");
    confirm(false);
    poll(true);
    inspect(id, who)
      .then((b) => {
        if (active) read(b);
      })
      .catch((e) => {
        if (active) warn(explainError(e));
      })
      .finally(() => {
        if (active) poll(false);
      });
    return () => {
      active = false;
    };
  }, [refresh, who]);
  const amount = /^[1-9]\d{0,2}$/.test(raw) && Number(raw) <= maxLots ? BigInt(raw) : 0n;
  let problem = amount ? "" : "Use 1–100 whole lots.";
  if (snapshot && account && amount)
    try {
      quote(assets, snapshot, raw, maxLots, side);
    } catch (e) {
      problem = explainError(e);
    }
  const issue = side === "issue";
  async function execute() {
    if (busy || !account || !review || !snapshot || problem || loading) return;
    show(null);
    warn("");
    wait("Checking issuer and balances…");
    try {
      await inspect(id, account.address, { side, lots: raw });
      wait("Confirming on testnet…");
      const hash = await account.send(async (w) =>
        (await w.at(id))[side]({ holder: account.address, lots: amount }),
      );
      if (!hash) throw Error("No receipt returned. Refresh your holdings before retrying.");
      if (!issue && snapshot.owned === amount) change("issue");
      show({ hash, message: (issue ? "Issued " : "Redeemed ") + amount + " lot" + (amount === 1n ? "" : "s") });
      trigger((n) => n + 1);
    } catch (e) {
      warn((e instanceof Error ? e.message : String(e)).split("\n")[0].slice(0, 180));
    } finally {
      wait("");
      confirm(false);
    }
  }
  async function getXlm() {
    if (!account?.testXlm || busy) return;
    show(null);
    warn("");
    wait("Requesting test XLM…");
    try {
      const hash = await account.testXlm();
      show({ hash, message: "Received 15 test XLM" });
      trigger((n) => n + 1);
    } catch (e) {
      warn(explainError(e));
    } finally {
      wait("");
    }
  }
  return (
    <div className="op-layout">
      <div className="op-stack">
        <section className="card">
          <div className="op-line">
            <h2>USDC + XLM</h2>
            <AddressLink id={id} />
          </div>
          <p>
            One receipt redeems for both tokens in the same transaction. It has no stock exposure. The USDC issuer
            can revoke authorization.
          </p>
          <div className="op-recipe">
            {assets.map((a, i) => (
              <article key={a.token}>
                <div className={"op-logo " + a.code}>{i ? "✳" : "$"}</div>
                <div>
                  <small>{a.code} per lot</small>
                  <b>{display(BigInt(a.units))}</b>
                </div>
              </article>
            ))}
          </div>
          <div className="op-line">
            <h3>Reserve coverage</h3>
            <button
              className="icon-btn sm"
              aria-label="Reload reserves"
              disabled={loading || !!busy}
              onClick={() => trigger((n) => n + 1)}
            >
              <RefreshCw size={15} className={loading ? "spin-ico" : ""} />
            </button>
          </div>
          {snapshot ? (
            <>
              <div className="op-table">
                <div>
                  <span>Asset</span>
                  <span>Required</span>
                  <span>Held</span>
                </div>
                {snapshot.rows.map((r, i) => (
                  <div key={r.leg.token}>
                    <span>{assets[i].code}</span>
                    <b>{display(r.required)}</b>
                    <b>{display(r.held)}</b>
                  </div>
                ))}
              </div>
              <div className="op-line op-check">
                <span>
                  <ShieldCheck size={16} /> Code and reserves checked
                </span>
                <b>{String(snapshot.supply)} lots</b>
              </div>
            </>
          ) : (
            <p>{loading ? "Verifying on-chain reserves…" : "No verified snapshot available."}</p>
          )}
        </section>
        <section className="card">
          <h3>Recorded issuance</h3>
          <More>
            A disposable wallet minted eight lots with Circle testnet USDC and native test XLM, then redeemed them
            in two transactions. This record is separate from current balances.
          </More>
          <div className="op-links">
            {proof.transactions.slice(-3).map((t) => (
              <Tx key={t.hash} id={t.hash} label={t.step} />
            ))}
          </div>
          <h3>Browser checks</h3>
          <small>Each test wallet issued and returned four lots.</small>
          {(["testKey", "virtualPasskey"] as const).map((k) => (
            <div className="op-line" key={k}>
              <small>{k === "testKey" ? "Test key" : "Virtual passkey"}</small>
              <div className="op-links">
                <Tx id={browser[k][0]} label="Issue" />
                <Tx id={browser[k][1]} label="Redeem" />
              </div>
            </div>
          ))}
        </section>
      </div>
      <aside className="op-stack">
        <section className="card op-form">
          <div className="op-line">
            <h2>Your receipts</h2>
            {who && <small>{short(who)}</small>}
          </div>
          <div className="op-toggle">
            {(["issue", "redeem"] as const).map((k) => (
              <button
                key={k}
                disabled={!!busy || review}
                aria-pressed={side === k}
                onClick={() => {
                  change(k);
                  show(null);
                }}
              >
                {k === "issue" ? "Issue" : "Redeem"}
              </button>
            ))}
          </div>
          <label>
            Whole lots
            <input
              value={raw}
              inputMode="numeric"
              maxLength={3}
              disabled={!!busy || review}
              onChange={(e) => set(e.target.value)}
            />
          </label>
          <div className="op-quote">
            <div className="op-line">
              <span>{issue ? "Deposit" : "Receive"}</span>
              <strong>{assets.map((a) => display(amount * BigInt(a.units)) + " " + a.code).join(" + ")}</strong>
            </div>
            <ArrowDown size={16} />
            <div className="op-line">
              <span>{issue ? "Mint" : "Burn"}</span>
              <strong>{String(amount)} bTEST</strong>
            </div>
          </div>
          {account && snapshot && (
            <>
              <dl>
                {assets.map((a, i) => (
                  <div key={a.code}>
                    <dt>Wallet · {a.code}</dt>
                    <dd>{display(snapshot.available[i])}</dd>
                  </div>
                ))}
                <div>
                  <dt>Wallet · bTEST</dt>
                  <dd>{String(snapshot.owned)}</dd>
                </div>
              </dl>
              {issue && account.testXlm && snapshot.available[1] < amount * BigInt(assets[1].units) && (
                <button className="ghost" disabled={!!busy} onClick={getXlm}>
                  Get 15 test XLM from fee account
                </button>
              )}
            </>
          )}
          {problem && <p className="down">{problem}</p>}
          {error && (
            <p className="down" role="alert">
              {error}
            </p>
          )}
          {done && (
            <div className="op-success" role="status">
              <CheckCircle2 size={16} />
              {done.message}
              <Tx id={done.hash} label="Receipt" />
            </div>
          )}
          {account ? (
            <>
              <button
                className="cta"
                disabled={!!problem || !snapshot || loading || !!busy}
                onClick={() => (review ? execute() : confirm(true))}
              >
                {busy ? (
                  <>
                    <LoaderCircle className="spin-ico" size={18} />
                    {busy}
                  </>
                ) : review ? (
                  "Confirm " + side
                ) : (
                  "Review " + side
                )}
              </button>
              {review && !busy && (
                <button className="ghost" onClick={() => confirm(false)}>
                  Back
                </button>
              )}
            </>
          ) : (
            <p>Connect a testnet wallet to issue or redeem receipts. Check the amounts before signing.</p>
          )}
        </section>
        {!account && onboard}
      </aside>
    </div>
  );
}
