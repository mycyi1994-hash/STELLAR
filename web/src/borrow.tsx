// Borrow on Blend against your sMAG7. Blend's own pool contracts hold the collateral and lend Blend's
// testnet USDC; the price Blend uses is NavFeed: the vault's NAV, and nothing while PriceGuard refuses
// the prices, so Blend then lends nothing against sMAG7. The Portfolio page reads the position (with
// the balances, so its total is right on first paint) and passes it in.
import { ReactNode, useEffect, useState } from "react";
import { ChevronDown, ExternalLink, FingerprintPattern, Landmark, LoaderCircle, ShieldOff, Undo2 } from "lucide-react";
import type { Account } from "./account";
import { BLEND, Holdings, type Lend, Loan, MAIN_LEND, contractUrl, explainError, fmt, reader, txUrl, usd7 } from "./chain";
import { BlendReserve, aprText, borrowApr, pricedWhole, repayPlan } from "./portfolioModel";
import ERRORS from "./guardErrors";
import type { Toast } from "./lib";
import { newerPrices, withPrices } from "./signed";

const P8 = 100_000_000n;
const D7 = 10_000_000n;
/** One tap borrows up to this share of the collateral's value (Blend allows cFactor x lFactor = 47.5%). */
const TARGET_BPS = 4_000n;
const ask = (type: number, address: string, amount: bigint) => ({ request_type: type, address, amount });

/** Blend's borrow rate now (a fraction a year): read from the pool's USDC reserve, the same read the
 * loan uses, at most once a minute for the whole page. undefined while reading, null if unreadable. */
const rates = new Map<string, { at: number; apr: number | null }>();
const rateReads = new Map<string, Promise<void>>();
function readRate(pool: string, dollar: string) {
  const rate = rates.get(pool);
  if (rate && Date.now() - rate.at < 60_000) return Promise.resolve();
  if (!rateReads.has(pool)) rateReads.set(pool, reader(pool)
    .then((c) => c.get_reserve({ asset: dollar }))
    .then((x: { result: BlendReserve }) => void rates.set(pool, { at: Date.now(), apr: borrowApr(x.result) }))
    .catch(() => void rates.set(pool, { at: Date.now(), apr: rates.get(pool)?.apr ?? null }))
    .finally(() => void rateReads.delete(pool)));
  return rateReads.get(pool)!;
}
function useRate(pool: string, dollar: string) {
  const [, bump] = useState(0);
  useEffect(() => {
    let live = true;
    const go = () => readRate(pool, dollar).then(() => live && bump((x) => x + 1));
    void go();
    const t = setInterval(go, 60_000);
    return () => { live = false; clearInterval(t); };
  }, [pool, dollar]);
  const rate = rates.get(pool);
  return rate ? rate.apr : undefined;
}
/** ", at 0.05% a year now": its width is held by a hidden stand-in while the rate is read. */
/** The loan's price, as its one line: "Interest 0.14% a year". */
function Rate({ apr }: { apr: number | null | undefined }): ReactNode {
  if (apr === null) return <>Interest rate unavailable</>;
  return <>Interest <span className="borrow-apr" style={apr === undefined ? { visibility: "hidden" } : undefined}>{apr === undefined ? "0.00%" : aprText(apr)}</span> a year</>;
}

/** Something is on Blend: a debt of a cent or more, or ten cents or more of sMAG7 posted. A repay
 * leaves a sliver of each (interest accrues every second); that is not a loan to show. */
export const onBlend = (loan: Loan, nav: bigint) => loan.debt >= 100_000n || (loan.collateral * (loan.price ?? nav)) / P8 >= 1_000_000n;

/** One token posted for a loan: how much of it (none for a sum of several) and its worth in dollars (7 decimals). */
export type Backing = { sym: string; icon?: ReactNode; amount?: bigint; value: bigint };

const LOAN_HINT = "orbit7.loan";
function noteLoan(symbol: string, on: boolean) {
  try { if (on) localStorage.setItem(`${LOAN_HINT}:${symbol}`, "1"); else localStorage.removeItem(`${LOAN_HINT}:${symbol}`); } catch { /* storage off */ }
}
/** The line of a loan that was there on the last visit, while this visit reads it: closed, nothing to
 * press. Nothing where there was no loan (a per-viewer hint only). */
export function BorrowWait({ symbol }: { symbol: string }) {
  let was = false;
  try { was = localStorage.getItem(`${LOAN_HINT}:${symbol}`) === "1"; } catch { /* storage off */ }
  if (!was) return null;
  return (
    <div className="card borrow fold-card" aria-busy="true">
      <h2 className="fold-h">
        <button type="button" className="fold" aria-expanded={false} disabled>
          <span className="borrow-ico" aria-hidden><Landmark size={18} /></span>
          <span className="fold-name">Owed</span>
          <b className="fold-num"><span className="sk" /></b>
          <ChevronDown size={18} className="fold-chev" aria-hidden />
        </button>
      </h2>
    </div>
  );
}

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
  /** Another token than sMAG7, on the pool that lends against it. */
  lend?: Lend;
  /** A pool that takes no new loans from the app: what is owed on it is repaid and what is posted
   *  taken back, nothing more. */
  closing?: boolean;
  /** Everything posted on the pool, token by token, where the caller has read it: the loan is one
   *  debt backed by all of it. Without it the card lists this token alone. */
  backing?: Backing[];
  /** Open from the start: the Portfolio, where the loan is looked after. Elsewhere it opens when asked. */
  open?: boolean;
}) {
  const { me, h, loan, nav, guard, refresh, reload, toast, onDone, lend = MAIN_LEND, closing = false } = p;
  const sym = lend.symbol;
  const [busy, setBusy] = useState<"borrow" | "repay" | null>(null);
  const [open, setOpen] = useState(!!p.open);
  // The dollar this pool lends: Blend's own test USDC, or the app's, which is cash in the account.
  const dollar = lend.usdc ?? BLEND.usdc;
  const apr = useRate(lend.pool, dollar);

  // What this card was, noted for the next visit: a loan's line keeps its place while it is read again.
  const shape = !loan ? undefined : onBlend(loan, nav) ? "loan" : null;
  useEffect(() => { if (shape !== undefined && !p.open) noteLoan(sym, shape === "loan"); }, [sym, shape, p.open]);
  if (!loan) return p.open ? null : <BorrowWait symbol={sym} />;
  const posted = onBlend(loan, nav);

  const live = loan.price !== null;
  // Every token posted for the loan has a price, not this one alone: the pool asks for all of them.
  const whole = pricedWhole(loan);
  const price = loan.price ?? nav;
  const postedValue = (loan.collateral * price) / P8;
  // Everything that backs the loan: this token, posted and still in the wallet, and what else is posted on the pool.
  const mineValue = ((loan.collateral + h.shares) * price) / P8;
  const allValue = mineValue + loan.others;
  const borrowNow = (allValue * TARGET_BPS) / 10_000n - loan.debt;
  const canBorrow = !closing && whole && borrowNow >= D7;
  // The limit counts every sMAG7 you have, because the borrow button posts what is still in the wallet.
  const max = (whole ? loan.limit : 0n) + (((h.shares * price) / P8) * BigInt(lend.cFactor) * BigInt(lend.lFactor)) / 100_000_000_000_000n;
  const topUp = !closing && posted && h.shares > 0n;
  const used = max > 0n ? Math.min(1, Number((loan.debt * 1000n) / max) / 1000) : 0;

  const run = async (kind: "borrow" | "repay", requests: ReturnType<typeof ask>[], done: string) => {
    setBusy(kind);
    try {
      // A loan brings Chainlink's newest signed prices along in its own transaction.
      const [prices] = kind === "borrow" ? await Promise.all([newerPrices(), lend.usdc ? me.usdcReady() : me.blendReady()]) : [[]];
      const args = { from: me.address, spender: me.address, to: me.address, requests };
      const hash = await me.send(async (w) => withPrices(w, me.address, prices, lend.pool === BLEND.pool ? w.pool : await w.at(lend.pool), lend.pool, "submit", args));
      toast({ kind: "ok", text: done, href: txUrl(hash) });
      setOpen(true);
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
    if (h.shares > 0n) reqs.push(ask(2, lend.token, h.shares));
    if (borrowNow >= D7) reqs.push(ask(4, dollar, borrowNow));
    return run("borrow", reqs, `Borrowed ${usd7(borrowNow > 0n ? borrowNow : 0n)}`);
  };

  const repay = () => {
    const { pay, take } = repayPlan(loan, price, whole);
    const reqs = [];
    if (pay > 0n) reqs.push(ask(5, dollar, pay));
    if (take > 0n) reqs.push(ask(3, lend.token, take));
    return run("repay", reqs, "Repaid");
  };

  const spin = (size: number) => (me.kind === "passkey" ? <FingerprintPattern className="pulse-ico" size={size} /> : <LoaderCircle className="spin-ico" size={size} />);
  const borrowBtn = !closing && (h.shares > 0n || canBorrow) && (
    <button className="borrow-go" disabled={!!busy || !canBorrow} onClick={borrow} aria-label={canBorrow ? `Borrow ${usd7(borrowNow)} cash against your ${sym}` : `Borrow cash against your ${sym}`}>
      {busy === "borrow" ? spin(20) : <><Landmark size={18} /> {canBorrow ? (topUp ? `Post ${sym} & borrow ` : "Borrow ") + usd7(borrowNow) : "Borrow"}</>}
    </button>
  );
  const head = (
    <div className="borrow-top">
      <span className="borrow-ico" aria-hidden><Landmark size={18} /></span>
      <h2 className="borrow-title">Borrow cash</h2>
      <a className="tag" href={contractUrl(lend.pool)} target="_blank" rel="noreferrer" aria-label="Blend pool contract">
        Blend <ExternalLink size={14} />
      </a>
    </div>
  );
  const paused = !whole && (
    <p className="borrow-paused" role="status">
      <ShieldOff size={18} aria-hidden />
      <span>{live ? "Another token you posted on this pool has no price now" : guard.code ? guard.detail || guard.title : `No ${sym} price now`}</span>
    </p>
  );

  // Nothing to borrow against yet, or nothing left on a pool that is being closed: no card.
  if (!posted && (closing || h.shares === 0n)) return null;

  // Before a loan: the rate and one button; the numbers come once there is something to watch.
  if (!posted)
    return (
      <div className="card borrow">
        {head}
        {paused || <p className="borrow-line borrow-rate"><Rate apr={apr} /></p>}
        <div className="borrow-acts">{borrowBtn}</div>
      </div>
    );

  const pct = Math.round(used * 100);
  const behind: Backing[] = p.backing ?? [
    ...(loan.collateral > 0n ? [{ sym, amount: loan.collateral, value: postedValue }] : []),
    ...(loan.others > 0n ? [{ sym: "Other tokens", value: loan.others }] : []),
  ];
  return (
    <div className={`card borrow fold-card ${loan.debt >= 100_000n ? "has-debt" : ""}${open ? " open" : ""}`}>
      <h2 className="fold-h">
        <button type="button" className="fold" aria-expanded={open} onClick={() => setOpen(!open)}>
          <span className="borrow-ico" aria-hidden><Landmark size={18} /></span>
          <span className="fold-name">{loan.debt >= 100_000n ? "Owed" : "Borrow cash"}</span>
          <b className="fold-num">{usd7(loan.debt)}</b>
          <ChevronDown size={18} className="fold-chev" aria-hidden />
        </button>
      </h2>
      {open && <>
      <ul className="borrow-back" aria-label="Posted for the loan">
        {behind.map((x) => (
          <li key={x.sym}>
            {x.icon}
            <b>{x.amount === undefined ? x.sym : `${fmt(x.amount, 7, 4)} ${x.sym}`}</b>
            <span>{usd7(x.value)}</span>
          </li>
        ))}
      </ul>
      {/* How much of the limit is borrowed, as a half ring; the limit and the rate beside it. With no
          price now the limit is not known, and the ring says so by standing empty. */}
      <div className="loan-fig">
        <div className={`loan-gauge${used > 0.9 ? " hot" : ""}${whole ? "" : " off"}`} role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={whole ? pct : undefined}
          aria-label={whole ? `${pct}% of the borrow limit used` : "The borrow limit is not known while there is no price"}>
          <svg viewBox="0 0 200 110" aria-hidden>
            <path className="lg-track" d="M18,100 A82,82 0 0 1 182,100" pathLength={100} />
            {whole && pct > 0 && <path className="lg-fill" d="M18,100 A82,82 0 0 1 182,100" pathLength={100} strokeDasharray={`${Math.max(2, pct)} 100`} />}
          </svg>
          <b className="lg-num">{whole ? `${pct}%` : "—"}</b>
        </div>
        <dl className="borrow-nums">
          <div>
            <dt>Limit</dt>
            <dd>{whole ? usd7(max) : "—"}</dd>
          </div>
          <div>
            <dt>Interest</dt>
            <dd>{apr == null ? "—" : aprText(apr)}</dd>
          </div>
        </dl>
      </div>
      {paused}
      <div className="borrow-acts">
        {borrowBtn}
        <button className="ghost" disabled={!!busy} onClick={repay} aria-label={`Repay and take back your ${sym}`}>
          {busy === "repay" ? <LoaderCircle className="spin-ico" size={18} /> : <><Undo2 size={18} /> {loan.debt >= 100_000n ? "Repay" : `Take ${sym} back`}</>}
        </button>
      </div>
      </>}
    </div>
  );
}
