// Earn → Lend USDC (#pool/lend): supply the dollar the app trades in to the Blend pool that lends it
// against sMAG7 and every other token, and earn what borrowers pay. One asset in, the same asset
// out with interest; withdrawals are open while the pool has dollars that are not lent out.
import { ReactNode, useCallback, useEffect, useState } from "react";
import { LoaderCircle, Minus, Plus } from "lucide-react";
import blend from "../../deployments/blend-testnet.json";
import type { Account } from "./account";
import { DEPLOY, Holdings, explainError, parse7, reader, txUrl, usd7 } from "./chain";
import { EarnHead } from "./EarnNav";
import type { Toast } from "./lib";
import { Facts } from "./Facts";
import { RateCurve } from "./RateCurve";
import { PRODUCTS } from "./products";
import { Badge } from "./viz";
import { type BlendReserve, aprText, borrowApr, rateAt } from "./portfolioModel";
import { cleanAmount, grouped } from "./trade";

type Reserves = Record<string, { index: number } | undefined>;
const POOL = (blend as { cash?: { pool?: string; reserves?: Reserves } }).cash;
/** The dollar the pool lends: Circle's testnet USDC, the one the vaults take. */
const USD: string = DEPLOY.contracts.usd;
/** The pool that lends the app's dollar, and that dollar's place among its reserves; null while there is none. */
export const CASH: { pool: string; index: number } | null = POOL?.pool && POOL.reserves?.[USD] ? { pool: POOL.pool, index: POOL.reserves[USD]!.index } : null;
const R12 = 1_000_000_000_000n;
const PRESETS = [25, 50, 100, 250];

/** The pool's dollar reserve now, and one account's part of it. */
export type Lent = {
  /** Supplied by everyone and borrowed from it, in dollars (7 decimals). */
  supplied: bigint; borrowed: bigint;
  /** What a supplier earns a year now, as a fraction: what borrowers pay, on the part that is lent, less the backstop's share. */
  apr: number;
  /** The same at any other use of the pool, 0 to 1. */
  aprAt: (used: number) => number;
  /** What a borrower pays a year now, and what the account owes the pool (null without an account). */
  cost: number; owed: bigint | null;
  /** The account's supply with its interest, or null without an account. */
  mine: bigint | null;
};

export async function readLent(address?: string): Promise<Lent | null> {
  if (!CASH) return null;
  const pool = await reader(CASH.pool);
  const [res, cfg, pos] = await Promise.all([
    pool.get_reserve({ asset: USD }),
    pool.get_config(),
    address ? pool.get_positions({ address }) : null,
  ]);
  const r = res.result as BlendReserve;
  const supplied = (r.data.b_supply * r.data.b_rate) / R12;
  const borrowed = (r.data.d_supply * r.data.d_rate) / R12;
  const util = supplied > 0n ? Math.min(1, Number(borrowed) / Number(supplied)) : 0;
  const take = Number((cfg.result as { bstop_rate: number }).bstop_rate) / 1e7;
  const held = pos ? new Map((pos.result as { supply: [number, bigint][] }).supply ?? []).get(CASH.index) ?? 0n : null;
  const debt = pos ? new Map((pos.result as { liabilities: [number, bigint][] }).liabilities ?? []).get(CASH.index) ?? 0n : null;
  return { supplied, borrowed, cost: borrowApr(r), owed: debt === null ? null : (debt * r.data.d_rate + R12 - 1n) / R12, apr: borrowApr(r) * util * (1 - take), aprAt: (u) => rateAt(r, u) * u * (1 - take), mine: held === null ? null : (held * r.data.b_rate) / R12 };
}

/** The reserve and the account's part, read every twenty seconds. Undefined until read. */
export function useLent(address: string | undefined) {
  const [got, setGot] = useState<{ address: string | undefined; lent: Lent | null } | null>(null);
  const load = useCallback(async () => {
    try {
      setGot({ address, lent: await readLent(address) });
    } catch (e) {
      console.warn("lending pool read failed, keeping the last one:", explainError(e));
    }
  }, [address]);
  useEffect(() => {
    if (!CASH) return;
    void load();
    const t = setInterval(load, 20_000);
    return () => clearInterval(t);
  }, [load]);
  return { lent: got && got.address === address ? got.lent : undefined, reload: load };
}

/** What borrowers have posted on the pool, token by token, in dollars at each vault's own price; the
 * most first, null until read. Every one of these tokens is on the pool only as collateral. */
function useBacking() {
  const [got, setGot] = useState<{ key: string; symbol: string; usd: bigint }[] | null>(null);
  useEffect(() => {
    if (!CASH) return;
    let live = true;
    const load = async () => {
      try {
        const all = await Promise.all([{ key: "MAG7", symbol: "sMAG7", vault: DEPLOY.contracts.vault }, ...PRODUCTS].map(async (t) => {
          const v = await reader(t.vault);
          const [held, nav] = await Promise.all([v.balance({ id: CASH!.pool }), v.nav_info()]);
          return { key: t.key, symbol: t.symbol, usd: ((held.result as bigint) * (nav.result as { nav: bigint }).nav) / 100_000_000n };
        }));
        if (live) setGot(all.filter((x) => x.usd >= 100_000n).sort((a, b) => (b.usd > a.usd ? 1 : -1)));
      } catch (e) {
        console.warn("collateral read failed, keeping the last one:", explainError(e));
      }
    };
    void load();
    const t = setInterval(load, 60_000);
    return () => { live = false; clearInterval(t); };
  }, []);
  return got;
}

export function LendTab({ me, h, refresh, toast, start }: { me: Account | null; h: Holdings | null; refresh: () => Promise<unknown>; toast: (t: Toast) => void; start: ReactNode }) {
  const { lent, reload } = useLent(me?.address);
  const backing = useBacking();
  const [out, setOut] = useState(false);
  const [amt, setAmt] = useState("100");
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!CASH) return null;
  const v = parse7(amt || "0");
  const mine = lent?.mine ?? 0n;
  const free = lent ? lent.supplied - lent.borrowed : 0n;
  const cash = h?.usd ?? 0n;
  const taking = all ? mine : v;
  const error = out
    ? (mine === 0n ? "Nothing to withdraw" : taking === 0n ? "Enter amount" : taking > mine ? "More than you supplied" : taking > free ? "Lent out right now" : null)
    : (v === 0n ? "Enter amount" : h && v > cash ? "Not enough cash" : null);

  const run = async () => {
    if (!me || !CASH) return;
    setBusy(true);
    try {
      // Everything: a little over, since interest is added every second; the pool gives back what there is.
      const amount = out ? (all ? mine + mine / 1000n + 1n : v) : v;
      const args = { from: me.address, spender: me.address, to: me.address, requests: [{ request_type: out ? 1 : 0, address: USD, amount }] };
      const hash = await me.send(async (w) => (await w.at(CASH.pool)).submit(args));
      toast({ kind: "ok", text: out ? "Withdrawn" : "Supplied", href: txUrl(hash) });
      setAll(false);
      await Promise.all([reload(), refresh()]);
    } catch (e) {
      toast({ kind: "err", text: explainError(e) });
    } finally {
      setBusy(false);
    }
  };
  const shown = grouped(amt);
  const nothing = lent === null ? "–" : null;
  const use = lent && lent.supplied > 0n ? Math.min(1, Number(lent.borrowed) / Number(lent.supplied)) : 0;
  const posted = backing?.reduce((a, x) => a + x.usd, 0n) ?? null;
  // A year at the rate now, on what is typed.
  const year = lent && !out ? Number(v) / 1e7 * lent.apr : 0;
  return (
    <div className="ld">
      <EarnHead title="Lend USDC" />
      <Facts label="The pool" of={[
        { k: "Earning a year", v: lent ? aprText(lent.apr) : nothing },
        { k: "Supplied", v: lent ? usd7(lent.supplied, 0) : nothing },
        { k: "Borrowed", v: lent ? usd7(lent.borrowed, 0) : nothing },
        { k: "Free to withdraw", v: lent ? usd7(free, 0) : nothing },
      ]} />
      <div className="grid pl">
      <section className="main pl-main">
        <section className="pl-card rc-card" aria-label="What lenders earn">
          <h2>What lenders earn</h2>
          {lent ? <RateCurve rate={lent.aprAt} now={use} /> : <div className="rc-wait"><span className="sk" /></div>}
        </section>
        <section className="pl-card bk" aria-label="Behind the loans" aria-busy={backing === null}>
          <h2>Behind the loans</h2>
          <b className="bk-sum">{posted === null ? <span className="sk" /> : usd7(posted, 0)}</b>
          <ul>
            {backing?.map((x) => (
              <li key={x.key}>
                {x.key === "MAG7" ? <img alt="" width={32} height={32} src="./smag7.svg" /> : <Badge sym={x.key} size={32} />}
                <b>{x.symbol}</b>
                <span className="bk-bar" aria-hidden><i style={{ width: `${Math.max(1.5, (Number(x.usd) / Number(backing[0].usd)) * 100)}%` }} /></span>
                <b>{usd7(x.usd)}</b>
              </li>
            )) ?? [0, 1, 2].map((i) => <li key={i}><span className="sk" /></li>)}
          </ul>
        </section>
      </section>
      <aside className="side pl-side">
          <section className="card pl-panel ld-panel" aria-label="Supply or withdraw">
            {mine >= 100_000n && <section className="pl-pos" aria-label="Supplied by you"><b>{usd7(mine)}</b></section>}
            {!me ? <h2>Supply USDC</h2> : <div className="seg" role="tablist" aria-label="Supply or withdraw">
              <button role="tab" aria-selected={!out} className={!out ? "on" : ""} disabled={busy} onClick={() => { setOut(false); setAll(false); }}>Supply</button>
              <button role="tab" aria-selected={out} className={out ? "on" : ""} disabled={busy} onClick={() => setOut(true)}>Withdraw</button>
            </div>}
            <label className="lq-field ld-field">
              <span>USDC</span>
              <input inputMode="decimal" maxLength={12} value={all ? grouped((Number(mine) / 1e7).toFixed(2)) : shown} disabled={busy}
                onChange={(e) => { setAll(false); setAmt(cleanAmount(e.target.value, amt)); }} aria-label={out ? "USDC to withdraw" : "USDC to supply"} />
            </label>
            <div className="presets">
              {out
                ? [25, 50, 100].map((p) => <button key={p} disabled={busy || mine === 0n} aria-pressed={p === 100 && all} className={p === 100 && all ? "on" : ""}
                    onClick={() => { if (p === 100) setAll(true); else { setAll(false); setAmt(((Number(mine) / 1e7) * p / 100).toFixed(2)); } }}>{p === 100 ? "All" : `${p}%`}</button>)
                : PRESETS.map((p) => <button key={p} disabled={busy} aria-pressed={amt === String(p)} className={amt === String(p) ? "on" : ""} onClick={() => setAmt(String(p))}>${p}</button>)}
            </div>
            <dl className="ld-sum">
              {out ? <div><dt>Left after</dt><dd>{usd7(mine > taking ? mine - taking : 0n)}</dd></div>
                : <div><dt>Earned in a year</dt><dd>{!lent || v === 0n ? "–" : year < 0.01 ? "under $0.01" : `$${year.toFixed(2)}`}</dd></div>}
            </dl>
            {me ? (
              <button className="cta" disabled={busy || !!error || !lent} onClick={() => void run()}>
                {busy ? <><LoaderCircle className="spin-ico" size={20} /> Signing…</> : error ?? (out ? <><Minus size={18} /> Withdraw</> : <><Plus size={18} /> Supply</>)}
              </button>
            ) : <div className="onboard pl-start">{start}</div>}
          </section>
      </aside>
      </div>
    </div>
  );
}
