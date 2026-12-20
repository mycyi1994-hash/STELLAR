import { plainError } from "../ToolRecord";
import { NetStatus, Titled, isNetError } from "../ui";
import { useEffect, useState } from "react";
import { ArrowDown, ArrowUpRight, CheckCircle2, ChevronDown, Minus, Plus, LoaderCircle, RefreshCw, ShieldCheck } from "lucide-react";
import type { StudioProps } from "../Studio";
import { fmt, txUrl } from "../chain";
import { short } from "../lib";
import { quote, type Balance, type Trade } from "./model";
import { assets, maxLots, inspect } from "./receipt";
import { Tx, AddressLink } from "./shared";
import browser from "../../../deployments/basket-browser-testnet.json";
import proof from "../../../deployments/issuer-testnet.json";

const id = proof.contract;
// Recorded steps read "issue 8" / "redeem 3": shown as "Issue 8 lots".
const receiptLabel = (step: string) =>
  step.replace(/^(issue|redeem) (\d+)$/, (_, verb: string, n: string) => verb[0].toUpperCase() + verb.slice(1) + " " + n + (n === "1" ? " lot" : " lots"));
const display = (n: bigint) => fmt(n, 7, 7).replace(/\.?0+$/, "");
// Seven recorded receipts, each named by what it did: three from the issuer run, four browser checks.
const browserLots = receiptLabel("issue " + browser.lots).replace(/^Issue /, "");
const receipts: [string, string][] = [
  ...proof.transactions.slice(-3).map((t) => [receiptLabel(t.step), t.hash] as [string, string]),
  ["Issue " + browserLots + " · test key", browser.testKey[0]],
  ["Redeem " + browserLots + " · test key", browser.testKey[1]],
  ["Issue " + browserLots + " · passkey", browser.virtualPasskey[0]],
  ["Redeem " + browserLots + " · passkey", browser.virtualPasskey[1]],
];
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
  // The record is read-only until the reader asks to try the form.
  const [trying, tryIt] = useState(false);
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
        if (active) warn(plainError(e));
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
      problem = plainError(e);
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
      warn(plainError(e, "backing"));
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
      warn(plainError(e));
    } finally {
      wait("");
    }
  }
  const tokens = assets.map(a => display(amount * BigInt(a.units)) + " " + a.code).join(" + ");
  const lots = amount + (amount === 1n ? " basket token" : " basket tokens");
  const locked = !!busy || review;
  return (
    <div className="op-layout reserve-layout">
      <div className="op-stack">
        <section className="card reserve-coverage">
          <div className="op-line">
            <h2>Test basket · USDC + XLM</h2>
            <AddressLink id={id} />
          </div>
          <p>No stock exposure. The USDC issuer can revoke access.</p>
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
              {/* with no lots out, a table of zeros says nothing the line below does not */}
              {Number(snapshot.supply) > 0 && <div className="op-table">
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
              </div>}
              <div className={"op-line " + (Number(snapshot.supply) ? "op-check" : "op-empty")}>
                <span>
                  <ShieldCheck size={16} /> Contract &amp; reserves checked
                </span>
                <b>{Number(snapshot.supply) ? String(snapshot.supply) + " lots" : "No lots out · nothing to back"}</b>
              </div>
            </>
          ) : (
            <div className="op-line">
              {loading ? <p>Verifying on-chain reserves…</p> : isNetError(error) ? <NetStatus slow={/slow/i.test(error)} /> : <p>No verified snapshot available.</p>}
            </div>
          )}
          <button className="chip in reserve-try" aria-expanded={trying} onClick={() => tryIt((x) => !x)}>
            Try it <ChevronDown size={14} aria-hidden />
          </button>
        </section>
        {trying && (
        <section className="card op-form reserve-form">
          <div className="op-line">
            <h2>Issue or redeem</h2>
            {who && <small>{short(who)}</small>}
          </div>
          <div className="op-toggle st-seg">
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
          <div className="lot-picker">
            <label htmlFor="receipt-lots">Whole lots <small>1–{maxLots}</small></label>
            <div className="lot-controls">
              <button disabled={locked || amount <= 1n} onClick={() => set(String(amount - 1n))} aria-label="Remove one lot">
                <Minus size={17} />
              </button>
              <input id="receipt-lots" value={raw} inputMode="numeric" maxLength={3} disabled={locked}
                aria-invalid={!amount} onChange={e => set(e.target.value)} />
              <button disabled={locked || amount >= maxLots} onClick={() => set(String(amount + 1n))} aria-label="Add one lot">
                <Plus size={17} />
              </button>
            </div>
          </div>
          <small className="lot-basis">
            Per lot · {assets.map(a => display(BigInt(a.units)) + " " + a.code).join(" + ")}
          </small>
          <div className="op-quote" role="status">
            <div className="op-line">
              <span>{issue ? "Deposit" : "Burn"}</span>
              <strong>{!amount ? "—" : issue ? tokens : lots}</strong>
            </div>
            <ArrowDown size={16} />
            <div className="op-line">
              <span>{issue ? "Mint" : "Receive"}</span>
              <strong>{!amount ? "—" : issue ? lots : tokens}</strong>
            </div>
          </div>
          {account && snapshot && (
            <>
              <dl>
                {assets.map((a, i) => (
                  <div key={a.code}>
                    <dt>Wallet · {a.code}</dt>
                    <dd>{fmt(snapshot.available[i], 7, 2)}</dd>
                  </div>
                ))}
                <div>
                  <dt>Wallet · basket tokens</dt>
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
          {error && snapshot && (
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
          {review && account && !busy && (
            <p className="op-auth">
              Sign as {short(account.address)}: {issue ? "deposit " + tokens + ", receive " + lots : "return " + lots + ", receive " + tokens}.
            </p>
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
            onboard
          )}
        </section>
        )}
      </div>
      <aside className="op-stack">
        <section className="card proof-receipts reserve-receipts">
          <Titled as="h3" title="Testnet receipts">
            A disposable wallet issued eight lots with Circle testnet USDC and test XLM, then redeemed them in two
            transactions. Each browser test wallet issued and returned {browserLots}.
          </Titled>
          {receipts.map(([name, hash]) => (
            <a key={hash} className="board-line" href={txUrl(hash)} target="_blank" rel="noreferrer">
              {name}
              <ArrowUpRight size={15} />
            </a>
          ))}
        </section>
      </aside>
    </div>
  );
}
