// Build → "Try the loan": a loan on Blend, run by an account made for it (loanRun.ts). In regular
// hours the strict pool lends; outside them its guard has no price, it refuses, and the next pool is asked.
import { ReactNode, useEffect, useState } from "react";
import { ArrowUpRight, Check, Clock, LoaderCircle, Play, ShieldCheck, UserRound, X } from "lucide-react";
import { contractUrl, explainError, fmt } from "./chain";
import ERRORS from "./guardErrors";
import { Usd } from "./vaultArt";
import { Logo } from "./viz";
import { LOAN, POOLS, loanPrice, runLoan, type Progress } from "./loanRun";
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

  const asked = p.asked ?? [];
  // The next pool is on the list once the one before it has refused, or is known to be about to.
  const pools = POOLS.slice(0, Math.max(asked.length + (asked.at(-1)?.kind === "refused" ? 1 : 0), price === null && !asked.length ? 2 : 1));
  const rows: [string, ReactNode][] = [
    ["A new test account", p.account && <Out href={accountUrl(p.account)}>{p.account.slice(0, 4)}…{p.account.slice(-4)}</Out>],
    [`Buys ${LOAN.posted} test ${LOAN.stock.ticker}`, p.bought && <Out href={txUrl(p.bought)}>Transaction</Out>],
    ...pools.map((x, i): [string, ReactNode] => {
      const o = asked[i];
      return [`Asks the ${x.name} for ${LOAN.borrowed} test USDC`,
        o?.kind === "lent" ? <Out href={txUrl(o.hash)}>Lent</Out> : o && <span>Refused · no price{o.reason ? <> · <code>Error {o.reason} · {ERRORS[o.reason] ?? "Unknown"}</code></> : null}</span>];
    }),
  ];
  if (asked.length < POOLS.length || asked.at(-1)?.kind !== "refused") rows.push(["Pays it back", p.repaid && <Out href={txUrl(p.repaid)}>Repaid</Out>]);
  const doing = busy ? rows.findIndex(([, done]) => !done) : -1;
  // What stands at each stop, and what travels on from it.
  const stop = (i: number): ReactNode => i === 0 ? <UserRound size={30} /> : i === 1 ? <Logo sym={LOAN.stock.ticker} size={44} /> : i - 2 < pools.length ? (i === 2 ? <ShieldCheck size={30} /> : <Clock size={30} />) : <Usd size={46} />;
  const cargo = (i: number): ReactNode => i === 0 || i - 2 >= 0 ? <Usd size={26} /> : <Logo sym={LOAN.stock.ticker} size={26} />;

  return (
    <section className="bd-step bd-run" id="b-loan" data-price={price === undefined ? undefined : price ? "yes" : "no"}>
      <div>
        <h2>Try the loan</h2>
        <p className="bd-price" role="status">
          {price === undefined ? (down ? "The pool's price could not be read." : <span className="sk sk-val" />) : price ? <>Price now · <b>${fmt(price, 8)}</b></> : <>No price now · <b>The strict pool will refuse</b></>}
        </p>
        <button className="cta" onClick={run} disabled={busy}>
          {busy ? <LoaderCircle className="spin-ico" size={18} /> : <Play size={15} fill="currentColor" />} Run on testnet
        </button>
        <a className="text-link" href={contractUrl(POOLS[0].pool)} target="_blank" rel="noreferrer">The pool <ArrowUpRight size={15} aria-hidden /></a>
      </div>
      <ol className={"bd-steps" + (busy || p.account ? "" : " idle")} aria-live="polite" style={{ ["--n" as string]: rows.length }}>
        {rows.map(([label, done], i) => {
          const refused = i > 1 && asked[i - 2]?.kind === "refused";
          return (
            <li key={label} className={done ? (refused ? "off" : "ok") : i === doing ? "now" : ""}>
              <span className="bd-stop" aria-hidden style={{ ["--i" as string]: i }}>
                {i < rows.length - 1 && <i className="bd-pipe"><i /><span>{cargo(i)}</span></i>}
                <span className="bd-ico">{stop(i)}</span>
                {done && <i className="bd-mark">{refused ? <X size={14} strokeWidth={3.4} /> : <Check size={14} strokeWidth={3.4} />}</i>}
              </span>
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
