// Build → "Try the loan": the strict pool's loan, run by an account made for it (strictLoan.ts).
// In regular hours Blend lends; outside them the strict guard has no price and Blend refuses.
import { ReactNode, useEffect, useState } from "react";
import { ArrowUpRight, Check, LoaderCircle, Minus, Play } from "lucide-react";
import { contractUrl, explainError, fmt } from "./chain";
import ERRORS from "./guardErrors";
import { LOAN, loanPrice, runLoan, type Progress } from "./strictLoan";
import { txUrl } from "./units";

const accountUrl = (a: string) => `https://stellar.expert/explorer/testnet/account/${a}`;
const Out = ({ href, children }: { href: string; children: ReactNode }) => (
  <a href={href} target="_blank" rel="noreferrer">{children} <ArrowUpRight size={13} aria-hidden /></a>
);

export default function StrictLoan() {
  /** undefined until read; null while the strict guard gives none. */
  const [price, setPrice] = useState<bigint | null>();
  const [down, setDown] = useState(false);
  const [p, setP] = useState<Progress>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => {
    let on = true;
    const read = () => loanPrice().then((x) => { if (on) { setPrice(x); setDown(false); } }, () => { if (on) setDown(true); });
    void read();
    const t = setInterval(read, 60_000);
    return () => { on = false; clearInterval(t); };
  }, [busy]);

  const run = async () => {
    setBusy(true);
    setErr("");
    setP({});
    try {
      await runLoan(setP);
    } catch (e) {
      setErr(explainError(e));
    } finally {
      setBusy(false);
    }
  };

  const o = p.outcome;
  const rows: [string, ReactNode][] = [
    ["A new test account", p.account && <Out href={accountUrl(p.account)}>{p.account.slice(0, 4)}…{p.account.slice(-4)}</Out>],
    [`Buys ${LOAN.posted} test ${LOAN.stock.ticker} from the test issuer`, p.bought && <Out href={txUrl(p.bought)}>Transaction</Out>],
    [
      `Posts them, borrows ${LOAN.borrowed} test USDC`,
      o?.kind === "lent" ? <Out href={txUrl(o.hash)}>Lent</Out> : o && <span>Refused · no price{o.reason ? <> · <code>Error {o.reason} · {ERRORS[o.reason] ?? "Unknown"}</code></> : null}</span>,
    ],
  ];
  // Paying back follows a loan only: a refusal ends the run at the third line.
  if (o?.kind !== "refused") rows.push(["Pays it back", p.repaid && <Out href={txUrl(p.repaid)}>Repaid</Out>]);
  const doing = busy ? rows.findIndex(([, done]) => !done) : -1;

  return (
    <section className="bd-step bd-run" id="b-loan" data-price={price === undefined ? undefined : price ? "yes" : "no"}>
      <div>
        <h2>Try the loan</h2>
        <p>A throwaway test account borrows from our Blend pool at the strict guard's price and pays it back. Nothing of yours is used.</p>
        <p className="bd-price" role="status">
          {price === undefined ? (down ? "The pool's price could not be read." : <span className="sk sk-val" />) : price ? <>Price now · <b>${fmt(price, 8)}</b></> : <>No price now · <b>Blend will refuse</b><small>The strict guard prices regular New York hours only.</small></>}
        </p>
        <button className="cta" onClick={run} disabled={busy}>
          {busy ? <LoaderCircle className="spin-ico" size={18} /> : <Play size={15} fill="currentColor" />} Run on testnet
        </button>
        <a className="text-link" href={contractUrl(LOAN.pool)} target="_blank" rel="noreferrer">The pool <ArrowUpRight size={15} aria-hidden /></a>
      </div>
      <ol className="bd-steps" aria-live="polite">
        {rows.map(([label, done], i) => {
          const refused = i === 2 && o?.kind === "refused";
          return (
            <li key={label} className={done ? (refused ? "off" : "ok") : i === doing ? "now" : ""}>
              <span className="bd-dot" aria-hidden>{done ? (refused ? <Minus size={13} strokeWidth={3} /> : <Check size={13} strokeWidth={3} />) : i === doing ? <LoaderCircle className="spin-ico" size={13} /> : i + 1}</span>
              <span className="bd-what">{label}</span>
              {done && <span className="bd-done">{done}</span>}
            </li>
          );
        })}
        {err && <li className="err" role="alert">{err}</li>}
      </ol>
    </section>
  );
}
