// Earn → Lend USDC (#pool/lend): supply the dollar the app trades in to the Blend pool that lends it
// against sMAG7 and every other token, and earn what borrowers pay. One asset in, the same asset
// out with interest; withdrawals are open while the pool has dollars that are not lent out.
import { ReactNode, useCallback, useEffect, useState } from "react";
import { Landmark, LoaderCircle, Minus, Plus } from "lucide-react";
import blend from "../../deployments/blend-testnet.json";
import type { Account } from "./account";
import { DEPLOY, Holdings, contractUrl, explainError, parse7, reader, txUrl, usd7 } from "./chain";
import { EarnHead } from "./EarnNav";
import type { Toast } from "./lib";
import { type BlendReserve, aprText, borrowApr } from "./portfolioModel";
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
  return { supplied, borrowed, apr: borrowApr(r) * util * (1 - take), mine: held === null ? null : (held * r.data.b_rate) / R12 };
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

export function LendTab({ me, h, refresh, toast, start }: { me: Account | null; h: Holdings | null; refresh: () => Promise<unknown>; toast: (t: Toast) => void; start: ReactNode }) {
  const { lent, reload } = useLent(me?.address);
  const [out, setOut] = useState(false);
  const [amt, setAmt] = useState("100");
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!CASH) return null;
  const v = parse7(amt || "0");
  const mine = lent?.mine ?? 0n;
  const free = lent ? lent.supplied - lent.borrowed : 0n;
  const cash = h?.usd ?? 0n;
  const used = lent && lent.supplied > 0n ? Math.min(100, Number((lent.borrowed * 10_000n) / lent.supplied) / 100) : 0;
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
  return (
    <div className="grid pl ld">
      <section className="main pl-main">
        <EarnHead title="Lend USDC" />
        <section className="pl-card pl-earn" aria-busy={lent === undefined}>
          <div className="pl-price">
            <h2 className="pl-title">Earning now</h2>
            <b>{lent ? aprText(lent.apr) : <span className="sk sk-big" />}</b>
          </div>
          <ul className="pl-why">
            <li className="up"><Plus size={16} aria-hidden />Borrowers pay the interest</li>
            <li className="up"><Landmark size={16} aria-hidden /><a href={contractUrl(CASH.pool)} target="_blank" rel="noreferrer">A Blend pool holds it</a></li>
          </ul>
        </section>
        <dl className="pl-stats" aria-label="The pool's dollars">
          <div><dt>Supplied</dt><dd>{lent ? usd7(lent.supplied) : "–"}</dd></div>
          <div><dt>Lent out</dt><dd>{lent ? usd7(lent.borrowed) : "–"}</dd></div>
          <div><dt>Free to withdraw</dt><dd>{lent ? usd7(free) : "–"}</dd></div>
        </dl>
        <section className="pl-card pl-limit" aria-label="How much is lent out">
          <div className="pl-limit-top">
            <h2 className="pl-title">Lent out</h2>
            <b>{lent ? `${used.toFixed(1)}%` : "–"}</b>
          </div>
          <div className="pl-bar" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={+used.toFixed(1)} aria-label={`${used.toFixed(1)}% of the dollars supplied are lent out`}>
            {lent && <i style={{ width: `${used}%`, background: used >= 95 ? "var(--red)" : "var(--green)" }} />}
          </div>
        </section>
      </section>
      <aside className="side pl-side">
        {me ? (
          <section className="card pl-panel ld-panel" aria-label="Supply or withdraw">
            {mine >= 100_000n && <section className="pl-pos" aria-label="Supplied by you"><b>{usd7(mine)}</b></section>}
            <div className="seg" role="tablist" aria-label="Supply or withdraw">
              <button role="tab" aria-selected={!out} className={!out ? "on" : ""} disabled={busy} onClick={() => { setOut(false); setAll(false); }}>Supply</button>
              <button role="tab" aria-selected={out} className={out ? "on" : ""} disabled={busy} onClick={() => setOut(true)}>Withdraw</button>
            </div>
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
            <button className="cta" disabled={busy || !!error || !lent} onClick={() => void run()}>
              {busy ? <><LoaderCircle className="spin-ico" size={20} /> Signing…</> : error ?? (out ? <><Minus size={18} /> Withdraw</> : <><Plus size={18} /> Supply</>)}
            </button>
          </section>
        ) : (
          <section className="card onboard pl-panel pl-start" aria-label="Supply USDC">
            <h2>Supply USDC</h2>
            {start}
          </section>
        )}
      </aside>
    </div>
  );
}
