// Borrow on Blend against your sMAG7. Blend's own pool contracts hold the collateral and lend Blend's
// testnet USDC; the price Blend uses is NavFeed: the vault's NAV, and nothing while PriceGuard refuses
// the prices, so Blend then lends nothing against sMAG7. The Portfolio page reads the position (with
// the balances, so its total is right on first paint) and passes it in.
import { ReactNode, useEffect, useState } from "react";
import { ExternalLink, FingerprintPattern, Landmark, LoaderCircle, ShieldOff, Undo2 } from "lucide-react";
import type { Account } from "./account";
import { BLEND, C, Holdings, Loan, contractUrl, explainError, reader, txUrl, usd7 } from "./chain";
import { BlendReserve, aprText, borrowApr, repayPlan } from "./portfolioModel";
import ERRORS from "./guardErrors";
import type { Toast } from "./lib";
import { newerPrices, withPrices } from "./signed";

const P8 = 100_000_000n;
const D7 = 10_000_000n;
/** One tap borrows up to this share of the collateral's value (Blend allows cFactor x lFactor = 47.5%). */
const TARGET_BPS = 4_000n;
/** Blend's limit as a fraction of the collateral's value, and how far sMAG7 can fall from a one-tap
 * loan before that limit is reached and Blend may sell collateral. */
const LIMIT = (BLEND.cFactor * BLEND.lFactor) / 1e14;
const FALL = Math.round((1 - Number(TARGET_BPS) / 10_000 / LIMIT) * 100);
// A liquidation is an auction: the collateral goes for less than it is worth. Interest grows the debt,
// and NavFeed gives no price while the market is closed, so a weekend fall arrives in one step.
const RISK = `If sMAG7 falls about ${FALL}% after you borrow, part can be sold below its value to repay. Interest brings that closer; weekend falls land at once.`;
const RISK_AT_LIMIT = "At 100%, part of your sMAG7 can be sold below its value to repay. Interest moves you closer; weekend falls land at once.";
const ask = (type: number, address: string, amount: bigint) => ({ request_type: type, address, amount });

/** Blend's borrow rate now (a fraction a year): read from the pool's USDC reserve, the same read the
 * loan uses, at most once a minute for the whole page. undefined while reading, null if unreadable. */
let rate: { at: number; apr: number | null } | null = null;
let rateRead: Promise<void> | null = null;
function readRate() {
  if (rate && Date.now() - rate.at < 60_000) return Promise.resolve();
  rateRead ??= reader(BLEND.pool)
    .then((pool) => pool.get_reserve({ asset: BLEND.usdc }))
    .then((x: { result: BlendReserve }) => void (rate = { at: Date.now(), apr: borrowApr(x.result) }))
    .catch(() => void (rate = { at: Date.now(), apr: rate?.apr ?? null }))
    .finally(() => void (rateRead = null));
  return rateRead;
}
function useRate() {
  const [, bump] = useState(0);
  useEffect(() => {
    let live = true;
    const go = () => readRate().then(() => live && bump((x) => x + 1));
    void go();
    const t = setInterval(go, 60_000);
    return () => { live = false; clearInterval(t); };
  }, []);
  return rate ? rate.apr : undefined;
}
/** ", at 0.05% a year now": its width is held by a hidden stand-in while the rate is read. */
function Rate({ apr }: { apr: number | null | undefined }): ReactNode {
  if (apr === null) return <>, interest rate unavailable</>;
  return <>, at <span className="borrow-apr" style={apr === undefined ? { visibility: "hidden" } : undefined}>{apr === undefined ? "0.00%" : aprText(apr)}</span> a year now</>;
}

/** Something is on Blend: a debt of a cent or more, or ten cents or more of sMAG7 posted. A repay
 * leaves a sliver of each (interest accrues every second); that is not a loan to show. */
export const onBlend = (loan: Loan, nav: bigint) => loan.debt >= 100_000n || (loan.collateral * (loan.price ?? nav)) / P8 >= 1_000_000n;

export function Borrow(p: {
  me: Account;
  h: Holdings;
  /** The Blend position, or null while unknown or unreadable. */
  loan: Loan | null;
  nav: bigint;
  /** What the guard says now: its code, 0 for a price, and the same in words. */
  guard: { code: number; title: string; detail: string };
  refresh: () => Promise<unknown>;
  /** Read the Blend position again. */
  reload: () => Promise<unknown>;
  toast: (t: Toast) => void;
  onDone: () => void;
}) {
  const { me, h, loan, nav, guard, refresh, reload, toast, onDone } = p;
  const [busy, setBusy] = useState<"borrow" | "repay" | null>(null);
  const apr = useRate();

  if (!loan) return null;
  const posted = onBlend(loan, nav);

  const live = loan.price !== null;
  const price = loan.price ?? nav;
  const postedValue = (loan.collateral * price) / P8;
  const allValue = ((loan.collateral + h.shares) * price) / P8;
  const borrowNow = (allValue * TARGET_BPS) / 10_000n - loan.debt;
  const canBorrow = live && borrowNow >= D7;
  // The limit counts every sMAG7 you have, because the borrow button posts what is still in the wallet.
  const max = (allValue * BigInt(BLEND.cFactor) * BigInt(BLEND.lFactor)) / 100_000_000_000_000n;
  const topUp = posted && h.shares > 0n;
  const used = max > 0n ? Math.min(1, Number((loan.debt * 1000n) / max) / 1000) : 0;

  const run = async (kind: "borrow" | "repay", requests: ReturnType<typeof ask>[], done: string) => {
    setBusy(kind);
    try {
      // A loan brings Chainlink's newest signed prices along in its own transaction.
      const [prices] = kind === "borrow" ? await Promise.all([newerPrices(), me.blendReady()]) : [[]];
      const args = { from: me.address, spender: me.address, to: me.address, requests };
      const hash = await me.send((w) => withPrices(w, me.address, prices, w.pool, BLEND.pool, "submit", args));
      toast({ kind: "ok", text: done, href: txUrl(hash) });
      await Promise.all([refresh(), reload()]);
      onDone();
    } catch (e) {
      toast({ kind: "err", text: explainError(e) });
    } finally {
      setBusy(null);
    }
  };

  const borrow = () => {
    const reqs = [];
    if (h.shares > 0n) reqs.push(ask(2, C.vault, h.shares));
    if (borrowNow >= D7) reqs.push(ask(4, BLEND.usdc, borrowNow));
    return run("borrow", reqs, `Borrowed ${usd7(borrowNow > 0n ? borrowNow : 0n)}`);
  };

  const repay = () => {
    const { pay, take } = repayPlan(loan, price, live);
    const reqs = [];
    if (pay > 0n) reqs.push(ask(5, BLEND.usdc, pay));
    if (take > 0n) reqs.push(ask(3, C.vault, take));
    return run("repay", reqs, "Repaid");
  };

  const spin = (size: number) => (me.kind === "passkey" ? <FingerprintPattern className="pulse-ico" size={size} /> : <LoaderCircle className="spin-ico" size={size} />);
  const borrowBtn = (h.shares > 0n || canBorrow) && (
    <button className="borrow-go" disabled={!!busy || !canBorrow} onClick={borrow} aria-label={canBorrow ? `Borrow ${usd7(borrowNow)} cash against your sMAG7` : "Borrow cash against your sMAG7"}>
      {busy === "borrow" ? spin(20) : <><Landmark size={18} /> {canBorrow ? (topUp ? "Post sMAG7 & borrow " : "Borrow ") + usd7(borrowNow) : "Borrow"}</>}
    </button>
  );
  const head = (
    <div className="borrow-top">
      <span className="borrow-ico" aria-hidden><Landmark size={18} /></span>
      <h2 className="borrow-title">Borrow cash</h2>
      <a className="tag" href={contractUrl(BLEND.pool)} target="_blank" rel="noreferrer" aria-label="Blend pool contract">
        Blend <ExternalLink size={14} />
      </a>
    </div>
  );
  const paused = !live && (
    <div className="borrow-paused" role="status">
      <ShieldOff size={18} aria-hidden />
      <div>
        <b>Borrowing paused</b>
        <span>{guard.code ? `${guard.title}. ${guard.detail}` : "Blend has no sMAG7 price now."}</span>
        {ERRORS[guard.code] && <code>Error {guard.code} · {ERRORS[guard.code]}</code>}
      </div>
    </div>
  );

  // Nothing to borrow against yet: say what borrowing is and what it risks, with no button.
  if (!posted && h.shares === 0n)
    return (
      <div className="card borrow ahead">
        {head}
        <p className="borrow-line">Once you own sMAG7: borrow Blend test USDC, up to {Number(TARGET_BPS) / 100}% of its value<Rate apr={apr} />.</p>
        <p className="borrow-risk">{RISK}</p>
      </div>
    );

  // Before a loan: one line and one button; the numbers come once there is something to watch.
  if (!posted)
    return (
      <div className="card borrow">
        {head}
        {paused || <p className="borrow-line">Blend test USDC against your sMAG7<Rate apr={apr} />. Repay any time.</p>}
        <p className="borrow-risk">{RISK}</p>
        <div className="borrow-acts">{borrowBtn}</div>
      </div>
    );

  const pct = Math.round(used * 100);
  return (
    <div className={`card borrow ${loan.debt >= 100_000n ? "has-debt" : ""}`}>
      {head}
      <dl className="borrow-nums">
        <div>
          <dt>Owed</dt>
          <dd>{usd7(loan.debt)}</dd>
        </div>
        <div>
          <dt>{topUp ? "All your sMAG7" : "sMAG7 locked"}</dt>
          <dd>{usd7(topUp ? allValue : postedValue)}</dd>
        </div>
      </dl>
      <p className="borrow-line borrow-rate">{apr === null ? "Interest rate unavailable" : <>Interest <span className="borrow-apr" style={apr === undefined ? { visibility: "hidden" } : undefined}>{apr === undefined ? "0.00%" : aprText(apr)}</span> a year now</>}, added to Owed.</p>
      {max > 0n && (
        <div className={`borrow-meter ${used > 0.9 ? "hot" : ""}`}>
          <span className="meter-track" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label="Borrow limit used">
            <span style={{ width: `${Math.max(used > 0 ? 2 : 0, pct)}%` }} />
          </span>
          <span className="meter-foot">
            <span>{pct}% of limit used</span>
            <span>Limit {usd7(max)}</span>
          </span>
          <span className="borrow-risk">{RISK_AT_LIMIT}</span>
        </div>
      )}
      {paused}
      <div className="borrow-acts">
        {borrowBtn}
        <button className="ghost" disabled={!!busy} onClick={repay} aria-label="Repay and take back your sMAG7">
          {busy === "repay" ? <LoaderCircle className="spin-ico" size={18} /> : <><Undo2 size={18} /> Repay</>}
        </button>
      </div>
    </div>
  );
}
