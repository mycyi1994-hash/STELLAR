// The Pool tab: the liquidity pool that takes the other side of every trade. How much of it holders
// can claim against the cap, what backs it, and adding or withdrawing your own dollars.
import { isClosed, reopening } from "./marketStatus";
import { ReactNode, useState } from "react";
import { ArrowRight, CalendarClock, CircleDollarSign, FingerprintPattern, Hourglass, Info, Layers, LoaderCircle, Minus, Plus, ShieldCheck } from "lucide-react";
import type { Account } from "./account";
import { DEPLOY, Holdings, Market, explainError, fmt, parse7, txUrl, usd7 } from "./chain";
import { CAP_BPS, Toast, age, until } from "./lib";
import { exitLimit, lpFee } from "./poolLimits";
import { Gauge } from "./viz";

const FEE = `${(DEPLOY.config.fee_bps / 100).toFixed(2)}%`;

/** sMAG7 and USDC, overlapped like a pool pair. */
function Pair() {
  return (
    <span className="pl-pair" aria-hidden>
      <img src="./smag7.svg" alt="" width={34} height={34} />
      <span className="pl-usdc"><CircleDollarSign size={22} /></span>
    </span>
  );
}

export function PoolTab(p: { m: Market; me: Account | null; h: Holdings | null; now: number; refresh: () => Promise<unknown>; toast: (t: Toast) => void; onChange: () => void; start: ReactNode }) {
  const { m, me, h, now, refresh, toast, onChange, start } = p;
  const pool = m.pool;
  const exposure = Number(pool.exposure_bps) / 100;
  const cap = CAP_BPS / 100;
  const lpPrice = pool.lp_supply > 0n ? Number((pool.lp_equity * 10_000_000n) / pool.lp_supply) / 1e7 : 1;
  const nextRebalance = Number(pool.last_rebalance) + DEPLOY.config.rebalance_interval;
  const tone = exposure >= cap ? "var(--red)" : exposure >= cap * 0.75 ? "var(--yellow)" : "var(--green)";
  const stats: { k: string; v: string; tip: string }[] = [
    { k: "Pool assets", v: usd7(pool.assets, 0), tip: "All test USDC the pool holds" },
    { k: "LP equity", v: usd7(pool.lp_equity, 0), tip: "What is left for liquidity providers" },
    { k: "Owed to holders", v: usd7(pool.liability, 0), tip: "What all sMAG7 is worth now: the pool owes this to holders" },
    { k: "Per LP share", v: `$${lpPrice.toFixed(4)}`, tip: "LP equity per pool share" },
  ];
  const details: { icon: ReactNode; k: string; v: string; tip: string }[] = [
    { icon: <ShieldCheck size={17} />, k: "Exposure limit", v: `${cap}%`, tip: "Withdrawals stop when holder claims would pass this share of LP equity" },
    { icon: <CircleDollarSign size={17} />, k: "LP move fee", v: FEE, tip: "A deposit or withdrawal pays this on the holders' claims it takes over or hands back, to the other LPs" },
    { icon: <Hourglass size={17} />, k: "Open orders", v: pool.open_orders ? `${pool.open_orders} · ${usd7(pool.pending_usd, 0)}` : "0", tip: `${usd7(pool.pending_usd)} waiting in buy orders` },
    { icon: <CalendarClock size={17} />, k: "Next rebalance", v: nextRebalance > now ? until(nextRebalance, now) : "Due", tip: `Back to equal weight every ${DEPLOY.config.rebalance_interval / 86400} days · last ${age(now - Number(pool.last_rebalance))} ago` },
  ];
  const status = pool.paused ? { cls: "off", text: "Deposits paused" } : m.nav.live ? { cls: "ok", text: "Price live" } : isClosed(m.nav) ? { cls: "closed", text: "Market closed" } : { cls: "warn", text: "Price on hold" };
  return (
    <div className="grid pl">
      <section className="main pl-main">
        <header className="pl-head">
          <Pair />
          <div className="pl-title">
            <h1>Liquidity pool</h1>
            <p>Supply test USDC to back sMAG7. When the index rises, your stake can lose value.</p>
          </div>
          <a className={`pl-status ${status.cls}`} href="#guard" title="Open the price guard"><i />{status.text}</a>
        </header>

        <dl className="pl-stats">
          {stats.map((s) => (
            <div key={s.k} title={s.tip}><dt>{s.k}</dt><dd>{s.v}</dd></div>
          ))}
        </dl>

        <section className="pl-card pl-exposure" aria-label="Exposure to holders">
          <div className="pl-gauge">
            <Gauge value={Math.max(0, Math.min(exposure / cap, 1))} tone={tone} size={196}>
              <b>{pool.lp_equity > 0n ? exposure.toFixed(1) + "%" : "—"}</b>
              <span>of {cap}% limit</span>
            </Gauge>
          </div>
          <div className="pl-exp-body">
            <h2>Exposure to holders</h2>
            <p>{pool.lp_equity > 0n
              ? <><strong>${exposure.toFixed(2)}</strong> owed per $100 of LP equity.</>
              : "Unavailable without positive LP equity."}</p>
            <div className="pl-legend" aria-label="Owed to holders divided by LP equity">
              <span title={`Owed to holders ${usd7(pool.liability)}`}>Holders <b>{usd7(pool.liability, 0)}</b></span>
              <i aria-hidden>·</i>
              <span title={`LP equity ${usd7(pool.lp_equity)}`}>LPs <b>{usd7(pool.lp_equity, 0)}</b></span>
            </div>
          </div>
        </section>

        <section className="pl-card pl-details" aria-label="Pool details">
          <ul>
            {details.map((d) => (
              <li key={d.k} title={d.tip}><span className="pl-ico">{d.icon}</span><span>{d.k}</span><b>{d.v}</b></li>
            ))}
          </ul>
          <a className="pl-link" href="#studio/risk">Simulate a market shock <ArrowRight size={15} /></a>
        </section>
      </section>
      <aside className="side pl-side">{me && !h ? <div className="card pl-panel pl-loading" role="status"><LoaderCircle className="spin-ico" size={20} /> Reading balances…</div> : me && h ? <YourShare m={m} me={me} h={h} refresh={refresh} toast={toast} onChange={onChange} /> : (
        <section className="card onboard pl-panel pl-start">
          <span className="pl-start-ico"><Layers size={22} /></span>
          <h2>Provide liquidity</h2>
          <p>Start with $1,000 test USDC. Deposits and withdrawals move while the market is open.</p>
          {start}
        </section>
      )}</aside>
    </div>
  );
}

function YourShare({ m, me, h, refresh, toast, onChange }: { m: Market; me: Account; h: Holdings; refresh: () => Promise<unknown>; toast: (t: Toast) => void; onChange: () => void }) {
  const [amt, setAmt] = useState("");
  const [out, setOut] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const v = parse7(amt);
  const lpShares = h.lpValue > 0n ? (h.lp * v) / h.lpValue : 0n;
  const available = out ? exitLimit(m.pool, h, CAP_BPS) : h.usd;
  // The trade fee on the holders' claims this move takes over or hands back, paid to the other LPs.
  const moveFee = m.pool.lp_supply === 0n ? 0n : out
    ? lpFee(m.pool.liability, lpShares, m.pool.lp_supply, DEPLOY.config.fee_bps)
    : lpFee(m.pool.liability, v, m.pool.lp_equity + v, DEPLOY.config.fee_bps);
  const opens = reopening(m.nav.next_open);
  const block = !m.nav.live ? (isClosed(m.nav) ? (opens ? "Market closed · opens " + opens + "." : "Market closed.") : "Waiting for a confirmed price.") :
    !out && m.pool.paused ? "Deposits are paused." :
    out && h.lp === 0n ? "You have no LP shares to withdraw." :
    m.pool.lp_supply > 0n && m.pool.lp_equity <= 0n ? "The pool has no remaining equity." :
    out && available === 0n ? "Withdrawals would breach the exposure limit." : null;
  const error = block ?? (v === 0n ? (out ? "Enter the value in USDC to withdraw." : "Enter a test USDC deposit.") : v > available ?
    (out ? "Amount exceeds the current withdrawal limit." : "Amount exceeds available cash.") :
    out && lpShares === 0n ? "Amount is below one LP unit." : null);
  const share = m.pool.lp_supply > 0n ? Number((h.lp * 1_000_000n) / m.pool.lp_supply) / 10_000 : 0;
  const run = async (label: string, build: Parameters<Account["send"]>[0], ok: string) => {
    setBusy(label);
    try {
      const hash = await me.send(build);
      toast({ kind: "ok", text: ok, href: txUrl(hash) });
      await refresh();
      onChange();
    } catch (e) {
      toast({ kind: "err", text: explainError(e) });
    } finally {
      setBusy(null);
    }
  };
  const spin = me.kind === "passkey" ? <FingerprintPattern className="pulse-ico" size={22} /> : <LoaderCircle className="spin-ico" size={22} />;
  // A prompt to type an amount is a hint, not a problem; a block or a bad amount is.
  const hint = !block && v === 0n;
  return (
    <div className="card share pl-panel">
      <div className="pl-pos">
        <small>Your position</small>
        <b>{usd7(h.lpValue)}</b>
        <div className="pl-pos-meta">
          <span>Pool share <b>{share === 0 ? "0" : share.toFixed(share < 1 ? 3 : 1)}%</b></span>
          <span>LP shares <b>{fmt(h.lp, 7, 2)}</b></span>
        </div>
      </div>
      <div className="seg" role="group" aria-label="Pool action">
        {["Deposit", "Withdraw"].map((label, i) =>
          <button key={label} disabled={!!busy} aria-pressed={out === !!i} className={out === !!i ? "on" : ""}
            onClick={() => { if (out !== !!i) { setOut(!!i); setAmt(""); } }}>{label}</button>)}
      </div>
      <div className="pl-field">
        <div className="pl-field-top">
          <span>Amount</span>
          <span>{out ? "Limit" : "Cash"} <b>{usd7(out && block ? 0n : available)}</b></span>
        </div>
        <label className={`amount${amt.length > 8 ? " long" : ""}`}>
          <span>$</span>
          <input aria-describedby="pool-info" aria-invalid={!!amt && !!error} disabled={!!busy} inputMode="decimal" value={amt} placeholder="0" onChange={(e) => setAmt(e.target.value)} aria-label="Dollars" />
          <span className="pl-token"><CircleDollarSign size={18} /> USDC</span>
        </label>
        <div className="presets">
          {[25, 50, 100].map(pct => (
            <button key={pct} disabled={!!busy || !!block || available === 0n}
              aria-pressed={v > 0n && v === available * BigInt(pct) / 100n}
              onClick={() => setAmt(fmt(available * BigInt(pct) / 100n, 7, 7).replace(/,/g, "").replace(/0+$/, "").replace(/\.$/, ""))}>
              {pct === 100 ? "Max" : pct + "%"}
            </button>
          ))}
        </div>
      </div>
      <div id="pool-info" className={`pool-info${error && !hint ? " is-block" : ""}${!m.nav.live && isClosed(m.nav) ? " is-closed" : ""}`} role="status">
        {error ? <p className="pl-note">{!hint && <Info size={15} />}{error}</p> : <>
          <div className="pool-available">
            <span>{out ? "Remaining limit" : "Cash after deposit"}</span>
            <b>{usd7(available - v)}</b>
          </div>
          {moveFee > 0n && (
            <div className="pool-available" title={`${FEE} of the holders' claims you ${out ? "hand back" : "take over"}, paid to the other LPs`}>
              <span>Fee to other LPs</span>
              <b>{moveFee < 100_000n ? "under $0.01" : usd7(moveFee)}</b>
            </div>
          )}
        </>}
      </div>
      {out ? (
        <button className="cta" disabled={!!busy || !!error} onClick={() => run("out", (w) => w.vault.lp_withdraw({ user: me.address, lp_shares: lpShares }), "Withdrawn")} aria-label="Withdraw from pool">
          {busy ? spin : <><Minus size={20} /> Withdraw</>}
        </button>
      ) : (
        <button className="cta" disabled={!!busy || !!error} onClick={() => run("add", (w) => w.vault.lp_deposit({ user: me.address, usd_in: v }), "Added")} aria-label="Deposit into pool">
          {busy ? spin : <><Plus size={20} /> Deposit</>}
        </button>
      )}
      <p className="pl-foot">{out ? "Estimate only. The limit can change before execution." : "Your deposit can lose value when the index rises."}</p>
    </div>
  );
}
