// The Pool tab: the liquidity pool that takes the other side of every trade. How much of it holders
// can claim against the cap, what backs it, and adding or withdrawing your own dollars.
import { ReactNode, useState } from "react";
import { ArrowLeftRight, CalendarClock, CircleDollarSign, FingerprintPattern, Hourglass, Layers, LoaderCircle, Minus, Orbit as OrbitIcon, Plus } from "lucide-react";
import type { Account } from "./account";
import { DEPLOY, Holdings, Market, explainError, fmt, parse7, txUrl, usd7 } from "./chain";
import { CAP_BPS, Toast, age, until } from "./lib";
import { Head } from "./ui";
import { exitLimit, lpFee } from "./poolLimits";
import { Gauge } from "./viz";

export function PoolTab(p: { m: Market; me: Account | null; h: Holdings | null; now: number; refresh: () => Promise<unknown>; toast: (t: Toast) => void; onChange: () => void; start: ReactNode }) {
  const { m, me, h, now, refresh, toast, onChange, start } = p;
  const pool = m.pool;
  const exposure = Number(pool.exposure_bps) / 100;
  const cap = CAP_BPS / 100;
  const lpPrice = pool.lp_supply > 0n ? Number((pool.lp_equity * 10_000_000n) / pool.lp_supply) / 1e7 : 1;
  const nextRebalance = Number(pool.last_rebalance) + DEPLOY.config.rebalance_interval;
  const tone = exposure >= cap ? "var(--red)" : exposure >= cap * 0.75 ? "var(--yellow)" : "var(--green)";
  const stats: { icon: ReactNode; v: string; k: string; tip: string }[] = [
    { icon: <CircleDollarSign size={18} />, v: `${(DEPLOY.config.fee_bps / 100).toFixed(2)}%`, k: "LP move fee", tip: "A deposit or withdrawal pays this on the holders' claims it takes over or hands back, to the other LPs" },
    { icon: <ArrowLeftRight size={18} />, v: `$${lpPrice.toFixed(4)}`, k: "Per LP share", tip: "LP equity per pool share" },
    { icon: <Hourglass size={18} />, v: `${pool.open_orders}`, k: "Open orders", tip: `${usd7(pool.pending_usd)} waiting in buy orders` },
    { icon: <CalendarClock size={18} />, v: nextRebalance > now ? until(nextRebalance, now) : "Due", k: "Rebalance", tip: `Back to equal weight every ${DEPLOY.config.rebalance_interval / 86400} days · last ${age(now - Number(pool.last_rebalance))} ago` },
  ];
  return (
    <div className="grid pool-grid">
      <section className="main">
        <div className="card poolcard">
          <div className="pool-intro">
            <h1>Liquidity pool</h1>
            <p>Supply test USDC to back sMAG7. When the index rises, your stake can lose value.</p>
          </div>
          <div className="exposure-panel">
            <Gauge value={Math.max(0, Math.min(exposure / cap, 1))} tone={tone}>
              <b>{pool.lp_equity > 0n ? exposure.toFixed(1) + "%" : "—"}</b>
              <span>{cap}% limit</span>
            </Gauge>
            <div><h2>Exposure to holders</h2>
              <p>{pool.lp_equity > 0n
                ? <><strong>${exposure.toFixed(2)}</strong> owed per $100 of liquidity provider (LP) equity.</>
                : "Exposure is unavailable without positive LP equity."}</p>
            </div>
          </div>
          <div className="backing" aria-label="What backs the pool">
            <h2>Pool assets <b>{usd7(pool.assets, 0)}</b></h2>
            <div className="stack tall">
              <span style={{ flexGrow: Number(pool.liability), background: "var(--yellow)" }} title={`Holders ${usd7(pool.liability)}`} />
              <span style={{ flexGrow: Number(pool.lp_equity > 0n ? pool.lp_equity : 0n), background: "var(--lp)" }} title={`LP equity ${usd7(pool.lp_equity)}`} />
            </div>
            <div className="stack-legend">
              <span title="What all sMAG7 is worth now: the pool owes this to holders">
                <i style={{ background: "var(--yellow)" }} />
                <OrbitIcon size={15} /> Holder claims <b>{usd7(pool.liability, 0)}</b>
              </span>
              <span title="What is left for liquidity providers">
                <i style={{ background: "var(--lp)" }} />
                <Layers size={15} /> LP equity <b>{usd7(pool.lp_equity, 0)}</b>
              </span>
            </div>
          </div>
        </div>
        <div className="tiles pool-tiles">
          {stats.map((s) => (
            <div className="tile" key={s.k} title={s.tip}>
              <span className="tile-ico">{s.icon}</span>
              <b>{s.v}</b>
              <small>{s.k}</small>
            </div>
          ))}
        </div>
        <a className="text-link pool-risk" href="#studio/risk">Simulate a market shock →</a>
      </section>
      <aside className="side">{me && !h ? <p role="status">Reading balances…</p> : me && h ? <YourShare m={m} me={me} h={h} refresh={refresh} toast={toast} onChange={onChange} /> : (
        <section className="card onboard pool-account">
          <Layers size={28} className="pool-ico" />
          <h2>Provide liquidity</h2>
          <p>Start with $1,000 test USDC. A live price is required to move funds.</p>
          {!m.nav.live && <a href="#guard">Price on hold · View guard →</a>}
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
  const block = !m.nav.live ? "Waiting for a confirmed price." :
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
  return (
    <div className="card share">
      <Head icon={<Layers size={18} />} title="Your share" />
      <div className="share-num">
        <b>{usd7(h.lpValue)}</b>
        <span className="muted small">{share === 0 ? "0" : share.toFixed(share < 1 ? 3 : 1)}% · {fmt(h.lp, 7, 2)} LP</span>
      </div>
      <div className="seg" role="group" aria-label="Pool action">
        {["Deposit", "Withdraw"].map((label, i) =>
          <button key={label} disabled={!!busy} aria-pressed={out === !!i} className={out === !!i ? "on" : ""}
            onClick={() => { if (out !== !!i) { setOut(!!i); setAmt(""); } }}>{label}</button>)}
      </div>
      <div className="pool-available">
        <span>{out ? "Withdrawal limit" : "Cash balance"}</span>
        <b>{usd7(out && block ? 0n : available)}</b>
      </div>
      <label className="amount">
        <span>$</span>
        <input aria-describedby="pool-info" aria-invalid={!!amt && !!error} disabled={!!busy} inputMode="decimal" value={amt} placeholder="0" onChange={(e) => setAmt(e.target.value)} aria-label="Dollars" />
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
      <div id="pool-info" className="pool-info" role="status">
        {error ?? <>
          <div className="pool-available">
            <span>{out ? "Remaining limit" : "Cash after deposit"}</span>
            <b>{usd7(available - v)}</b>
          </div>
          {moveFee > 0n && (
            <div className="pool-available" title={`${(DEPLOY.config.fee_bps / 100).toFixed(2)}% of the holders' claims you ${out ? "hand back" : "take over"}, paid to the other LPs`}>
              <span>Fee to other LPs</span>
              <b>{moveFee < 100_000n ? "under $0.01" : usd7(moveFee)}</b>
            </div>
          )}
          {out ? "Estimate only. The limit can change before execution." : "Your deposit can lose value when the index rises."}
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
    </div>
  );
}
