// The borrowing side of the lending pool's page (loans.tsx): dollars from the pool lenders fill, against any of our tokens one holds:
// the index, a basket, a single stock, or several at once. One debt, backed by everything posted. The
// page picks the tokens, takes an amount, and says what it would take for the loan to be sold off.
import { ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { Check, LoaderCircle, Lock, Minus, Moon, Plus } from "lucide-react";
import blend from "../../deployments/blend-testnet.json";
import type { Account } from "./account";
import { SAFE, type Stake, borrowAsks, limitOf, repayAsks, roomToFall, unpriced, worthOf } from "./borrowDesk";
import { C, Holdings, type Market, explainError, fmt, parse7, reader, txUrl, usd7 } from "./chain";
import { CASH } from "./lend";
import type { Toast } from "./lib";
import { isClosed, reopening } from "./marketStatus";
import type { BlendReserve } from "./portfolioModel";
import { MAIN_KEY } from "./pools";
import { PRODUCTS } from "./products";
import { newerPrices, withPrices } from "./signed";
import { cleanAmount, grouped } from "./trade";
import { Badge } from "./viz";

const R12 = 1_000_000_000_000n;
const CENT = 100_000n;
type Reserve = { index: number; c_factor: number; l_factor: number };
const cash = (blend as { cash?: { router?: string; reserves?: Record<string, Reserve | undefined> } }).cash;
const DOLLAR = C.usd as string;
/** Every token the pool takes, the index first. */
const TAKEN = [{ key: MAIN_KEY, title: "Magnificent 7", vault: C.vault as string }, ...PRODUCTS].flatMap((p) => {
  const r = cash?.reserves?.[p.vault];
  return r ? [{ key: p.key, name: p.title, token: p.vault, reserve: r }] : [];
});
const L_FACTOR = cash?.reserves?.[DOLLAR]?.l_factor ?? 0;
/** The most one can borrow of what is posted, as a share of its worth. */
const PART = `${((TAKEN[0]?.reserve.c_factor ?? 0) / 1e7) * (L_FACTOR / 1e7) * 100}%`;
/** The pool keeps a loan to this many positions in all, and the debt is one of them. */
const MOST_TOKENS = 5;

type Desk = { address: string | undefined; stakes: Stake[]; debt: bigint; free: bigint };

async function readDesk(address: string | undefined): Promise<Desk> {
  const pool = await reader(CASH!.pool);
  const router = await reader(cash!.router!);
  const [res, pos] = await Promise.all([pool.get_reserve({ asset: DOLLAR }), address ? pool.get_positions({ address }) : null]);
  const r = res.result as BlendReserve;
  const p = pos?.result as { collateral: [number, bigint][]; liabilities: [number, bigint][] } | undefined;
  const posted = new Map(p?.collateral ?? []);
  const owed = new Map(p?.liabilities ?? []).get(CASH!.index) ?? 0n;
  const stakes = await Promise.all(TAKEN.map(async (t): Promise<Stake> => {
    const v = await reader(t.token);
    const held = posted.get(t.reserve.index) ?? 0n;
    const [nav, lent, wallet, own] = await Promise.all([
      v.nav_info(),
      router.lastprice({ asset: { tag: "Stellar", values: [t.token] } }),
      address ? v.balance({ id: address }) : null,
      held > 0n ? pool.get_reserve({ asset: t.token }) : null,
    ]);
    const lender = (lent.result as { price: bigint } | undefined)?.price;
    return {
      key: t.key, token: t.token, cFactor: t.reserve.c_factor,
      wallet: (wallet?.result as bigint | undefined) ?? 0n,
      posted: own ? (held * (own.result as BlendReserve).data.b_rate) / R12 : 0n,
      // Without the lender's price the vault's last one is shown, and counts for nothing.
      price: lender ?? (nav.result as { nav: bigint }).nav,
      priced: lender !== undefined,
    };
  }));
  const supplied = (r.data.b_supply * r.data.b_rate) / R12, borrowed = (r.data.d_supply * r.data.d_rate) / R12;
  // The pool lends no more than 95% of what is supplied.
  const free = (supplied * 95n) / 100n - borrowed;
  return { address, stakes, debt: (owed * r.data.d_rate + R12 - 1n) / R12, free: free > 0n ? free : 0n };
}

export function BorrowTab({ m, me, connecting, h, now, refresh, toast, start }: { m: Market | null; me: Account | null; /** A saved account is still connecting: its own list is on the way. */ connecting: boolean; h: Holdings | null; now: number; refresh: () => Promise<unknown>; toast: (t: Toast) => void; start: ReactNode }) {
  const [desk, setDesk] = useState<Desk | null>(null);
  const address = me?.address;
  const load = useCallback(async () => {
    try {
      setDesk(await readDesk(address));
    } catch (e) {
      console.warn("lending pool read failed, keeping the last one:", explainError(e));
    }
  }, [address]);
  useEffect(() => {
    void load();
    const t = setInterval(load, 20_000);
    return () => clearInterval(t);
  }, [load]);
  const d = desk && desk.address === address ? desk : null;

  const [back, setBack] = useState(false);
  const [amt, setAmt] = useState("");
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false);
  // What one put aside or took in by hand; until then, the five largest holdings.
  const [chosen, setChosen] = useState<ReadonlySet<string> | null>(null);
  const stakes = useMemo(() => [...(d?.stakes ?? [])].sort((a, b) => Number(worthOf(b, b.wallet + b.posted) - worthOf(a, a.wallet + a.posted))), [d]);
  const picked = useMemo(() => {
    if (chosen) return chosen;
    let room = MOST_TOKENS - stakes.filter((s) => s.posted > 0n).length;
    return new Set(stakes.filter((s) => s.wallet > 0n && (s.posted > 0n || room-- > 0)).map((s) => s.key));
  }, [chosen, stakes]);
  const used = stakes.filter((s) => s.posted > 0n || (picked.has(s.key) && s.wallet > 0n)).length;
  const toggle = (key: string) => {
    const next = new Set(picked);
    if (!next.delete(key)) next.add(key);
    setChosen(next);
  };

  const debt = d?.debt ?? 0n;
  const limit = limitOf(stakes, picked, L_FACTOR);
  const safe = (limit * BigInt(Math.round(SAFE * 1000))) / 1000n;
  const most = [safe > debt ? safe - debt : 0n, d?.free ?? 0n].reduce((a, b) => (a < b ? a : b));
  const v = back && all ? debt : parse7(amt || "0");
  const after = back ? (debt > v ? debt - v : 0n) : debt + v;
  const wall = back ? limitOf(stakes, new Set(), L_FACTOR) : limit;
  const part = wall > 0n ? Math.min(1, Number(after) / Number(wall)) : 0;
  const fall = roomToFall(after, wall);
  const mine = h?.usd ?? 0n;
  const held = stakes.some((s) => s.wallet > 0n || s.posted > 0n);
  const posted = stakes.some((s) => s.posted > 0n);

  // The pool prices everything posted and picked before it lends: one token without a price stops
  // the loan, and a token of its own that has one borrows while another's is refused.
  const blind = unpriced(stakes, picked);
  // Nothing the account has is priced: the market is shut, or the guard refuses every one of them.
  const dark = held && stakes.every((s) => s.priced === false || (s.wallet === 0n && s.posted === 0n));
  const opens = m && isClosed(m.nav) ? reopening(m.nav.next_open, now) : null;
  const noPrice = !blind.length && !dark ? null
    : opens ? `Opens ${opens}`
    : blind.length === 1 ? `No ${TAKEN.find((t) => t.key === blind[0].key)!.name} price now`
    : blind.length ? "Some have no price now" : "Waiting for a price";
  const error = !d ? "Reading…"
    : back ? (debt < CENT && !posted ? "Nothing to repay" : all ? (mine < debt ? "Not enough cash" : null) : v === 0n ? "Enter amount" : v > debt ? "More than you owe" : v > mine ? "Not enough cash" : null)
    : !held ? "No tokens to borrow against"
    : noPrice ? noPrice
    : used > MOST_TOKENS ? `Pick ${MOST_TOKENS} tokens at most`
    : v === 0n ? "Enter amount" : v > (d.free) ? "More than the pool has" : v > most ? "Over the limit" : null;

  const run = async () => {
    if (!me || !d) return;
    setBusy(true);
    try {
      const requests = back ? repayAsks(stakes, DOLLAR, debt, v, all) : borrowAsks(stakes, picked, DOLLAR, v);
      // A loan brings Chainlink's newest signed prices along in its own transaction.
      const [prices] = back ? [[]] : await Promise.all([newerPrices(), me.usdcReady()]);
      const args = { from: me.address, spender: me.address, to: me.address, requests };
      const hash = await me.send(async (w) => withPrices(w, me.address, prices, await w.at(CASH!.pool), CASH!.pool, "submit", args));
      toast({ kind: "ok", text: back ? "Repaid" : `Borrowed ${usd7(v)}`, href: txUrl(hash) });
      setAmt("");
      setAll(false);
      setChosen(null);
      await Promise.all([load(), refresh()]);
    } catch (e) {
      toast({ kind: "err", text: explainError(e) });
    } finally {
      setBusy(false);
    }
  };
  const share = (p: number) => { const n = back ? (debt * BigInt(p)) / 100n : (most * BigInt(p)) / 100n; setAll(false); setAmt((Number(n / CENT) / 100).toFixed(2)); };

  if (!CASH || !cash?.router) return null;
  const list = me && held ? stakes : d?.stakes ?? null;
  return (
      <div className="grid pl" key="borrow">
        <section className="main pl-main">
          <section className="pl-card bw-list" aria-label="Against" aria-busy={!d}>
            <h2>{connecting || (me && (held || !d)) ? "Borrow against" : "What you can borrow against"}</h2>
            <ul>
              {/* Whose tokens they are decides their order: until that is read, the rows are only placeholders. */}
              {connecting || (me && !d) ? TAKEN.map((t) => <li key={`wait ${t.key}`} aria-hidden><div><span className="sk" /></div></li>) : (list ?? TAKEN.map((t): Stake => ({ key: t.key, token: t.token, wallet: 0n, posted: 0n, price: 0n, cFactor: 0 }))).map((s, row) => {
                const name = TAKEN.find((t) => t.key === s.key)!.name;
                const has = s.wallet + s.posted;
                const on = s.posted > 0n || (picked.has(s.key) && s.wallet > 0n);
                const inside = (
                  <>
                    {me && held && <span className={"bw-tick" + (on ? " on" : "")} aria-hidden>{s.posted > 0n ? <Lock size={14} /> : on ? <Check size={16} /> : null}</span>}
                    <span className="bw-ico">{s.key === MAIN_KEY ? <img alt="" width={36} height={36} src="./smag7.svg" /> : <Badge sym={s.key} size={36} />}</span>
                    <b>{name}</b>
                    <span>{me && held ? (has > 0n ? fmt(has, 7, 4) : "–") : ""}</span>
                    <b>{!d ? <span className="sk" /> : me && held && has === 0n ? "–" : s.priced === false ? "No price now" : me && held ? usd7(worthOf(s, has)) : `$${fmt(s.price, 8)}`}</b>
                  </>
                );
                return (
                  <li key={s.key} style={{ ["--row" as string]: row }} className={me && held && has === 0n ? "none" : ""}>
                    {me && held && s.wallet > 0n && s.posted === 0n && !back
                      ? <button type="button" aria-pressed={on} disabled={busy} onClick={() => toggle(s.key)} aria-label={`${name}, ${usd7(worthOf(s, has))}`}>{inside}</button>
                      : <div>{inside}</div>}
                  </li>
                );
              })}
            </ul>
          </section>
        </section>
        <aside className="side pl-side">
          <section className="card pl-panel ld-panel" aria-label="Borrow or repay">
            {me && (debt >= CENT || posted) ? (
              <div className="seg" role="tablist" aria-label="Borrow or repay">
                {["Borrow", "Repay"].map((label, i) => <button key={label} role="tab" aria-selected={back === !!i} className={back === !!i ? "on" : ""} disabled={busy} onClick={() => { setBack(!!i); setAll(false); setAmt(""); }}>{label}</button>)}
              </div>
            ) : <h2>Borrow USDC</h2>}
            <label className="lq-field ld-field">
              <span>USDC</span>
              <input inputMode="decimal" maxLength={12} placeholder="0" value={back && all ? grouped((Number(debt) / 1e7).toFixed(2)) : grouped(amt)} disabled={busy}
                onChange={(e) => { setAll(false); setAmt(cleanAmount(e.target.value, amt)); }} aria-label={back ? "USDC to repay" : "USDC to borrow"} />
            </label>
            <div className="presets">
              {(back ? [25, 50, 100] : [25, 50, 75, 100]).map((p) => (
                <button key={p} disabled={busy || (back ? debt === 0n && !posted : most === 0n)} aria-pressed={p === 100 && back && all} className={p === 100 && back && all ? "on" : ""}
                  onClick={() => (p === 100 && back ? setAll(true) : share(p))}>{p === 100 ? (back ? "All" : "Max") : `${p}%`}</button>
              ))}
            </div>
            <div className={`loan-gauge${part > SAFE ? " hot" : ""}`} role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(part * 100)} aria-label={`${Math.round(part * 100)}% of your limit`}>
              <svg viewBox="0 0 200 110" aria-hidden>
                <path className="lg-track" d="M18,100 A82,82 0 0 1 182,100" pathLength={100} />
                {part > 0 && <path className="lg-fill" d="M18,100 A82,82 0 0 1 182,100" pathLength={100} strokeDasharray={`${Math.max(2, part * 100)} 100`} />}
              </svg>
              <b className="lg-num">{Math.round(part * 100)}%<small>of your limit</small></b>
            </div>
            <dl className="ld-sum">
              {me && held ? <div><dt>Your limit</dt><dd>{d ? usd7(limit) : <span className="sk" />}</dd></div>
                : <div><dt>Borrow up to</dt><dd>{PART} of their worth</dd></div>}
              <div><dt>You would owe</dt><dd>{usd7(after)}</dd></div>
              <div><dt>Sold if they fall by</dt><dd>{fall === null ? "–" : `${(fall * 100).toFixed(0)}%`}</dd></div>
            </dl>
            {me ? (
              <button className="cta" disabled={busy || !!error} onClick={() => void run()}>
                {busy ? <><LoaderCircle className="spin-ico" size={20} /> Signing…</> : error ? <>{error.startsWith("Opens") && <Moon size={18} />} {error}</> : back ? <><Minus size={18} /> {debt < CENT ? "Take tokens back" : "Repay"}</> : <><Plus size={18} /> Borrow</>}
              </button>
            ) : <div className="onboard pl-start">{start}</div>}
          </section>
        </aside>
      </div>
  );
}
