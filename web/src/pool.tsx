// The Pool tab: the liquidity pool that takes the other side of every trade. How much of it holders
// can claim against the cap, what backs it, and adding or withdrawing your own dollars.
import { ReactNode, useState } from "react";
import { ArrowLeftRight, CalendarClock, CircleDollarSign, FingerprintPattern, Hourglass, Layers, LoaderCircle, Minus, Orbit as OrbitIcon, Plus, Users } from "lucide-react";
import type { Account } from "./account";
import { DEPLOY, Holdings, Market, explainError, fmt, parse7, txUrl, usd7 } from "./chain";
import { CAP_BPS, Toast, age, until } from "./lib";
import { Head } from "./ui";
import { Gauge } from "./viz";

export function PoolTab(p: { m: Market; me: Account | null; h: Holdings | null; now: number; refresh: () => Promise<unknown>; toast: (t: Toast) => void; onChange: () => void; start: ReactNode }) {
  const { m, me, h, now, refresh, toast, onChange, start } = p;
  const pool = m.pool;
  const exposure = Number(pool.exposure_bps) / 100;
  const cap = CAP_BPS / 100;
  const total = pool.liability + pool.lp_equity;
  const lpPrice = pool.lp_supply > 0n ? Number((pool.lp_equity * 10_000_000n) / pool.lp_supply) / 1e7 : 1;
  const nextRebalance = Number(pool.last_rebalance) + DEPLOY.config.rebalance_interval;
  const tone = exposure >= cap ? "var(--red)" : exposure >= cap * 0.75 ? "var(--yellow)" : "var(--green)";
  const stats: { icon: ReactNode; v: string; k: string; tip: string }[] = [
    { icon: <CircleDollarSign size={18} />, v: usd7(pool.assets, 0), k: "Assets", tip: "Dollars in the pool, not counting open buy orders" },
    { icon: <Users size={18} />, v: usd7(pool.liability, 0), k: "Holders", tip: "What all sMAG7 is worth now: the pool owes this to holders" },
    { icon: <Layers size={18} />, v: usd7(pool.lp_equity, 0), k: "LP equity", tip: "What is left for liquidity providers" },
    { icon: <ArrowLeftRight size={18} />, v: `$${lpPrice.toFixed(4)}`, k: "Per LP share", tip: "LP equity per pool share" },
    { icon: <Hourglass size={18} />, v: `${pool.open_orders}`, k: "Open orders", tip: `${usd7(pool.pending_usd)} waiting in buy orders` },
    { icon: <CalendarClock size={18} />, v: nextRebalance > now ? until(nextRebalance, now) : "Due", k: "Rebalance", tip: `Back to equal weight every ${DEPLOY.config.rebalance_interval / 86400} days · last ${age(now - Number(pool.last_rebalance))} ago` },
  ];
  return (
    <div className="grid">
      <section className="main">
        <div className="card poolcard">
          <Gauge value={exposure / cap} tone={tone}>
            <b>{exposure.toFixed(1)}%</b>
            <span>of {cap}% cap</span>
          </Gauge>
          <p className="muted small center-text">
            <Layers size={14} /> The pool takes the other side of every trade.
          </p>
          <div className="backing" aria-label="What backs the pool">
            <div className="stack tall">
              <span style={{ flexGrow: Number(pool.liability), background: "var(--yellow)" }} title={`Holders ${usd7(pool.liability)}`} />
              <span style={{ flexGrow: Number(pool.lp_equity > 0n ? pool.lp_equity : 0n), background: "#8b6bff" }} title={`LP equity ${usd7(pool.lp_equity)}`} />
            </div>
            <div className="stack-legend">
              <span>
                <i style={{ background: "var(--yellow)" }} />
                <OrbitIcon size={15} /> <b>{total > 0n ? ((Number(pool.liability) / Number(total)) * 100).toFixed(1) : "0"}%</b>
              </span>
              <span>
                <i style={{ background: "#8b6bff" }} />
                <Layers size={15} /> <b>{total > 0n ? ((Number(pool.lp_equity) / Number(total)) * 100).toFixed(1) : "0"}%</b>
              </span>
            </div>
          </div>
        </div>
        <div className="tiles six">
          {stats.map((s) => (
            <div className="tile" key={s.k} title={s.tip}>
              <span className="tile-ico">{s.icon}</span>
              <b>{s.v}</b>
              <small>{s.k}</small>
            </div>
          ))}
        </div>
      </section>
      <aside className="side">{me && h ? <YourShare m={m} me={me} h={h} refresh={refresh} toast={toast} onChange={onChange} /> : start}</aside>
    </div>
  );
}

function YourShare({ m, me, h, refresh, toast, onChange }: { m: Market; me: Account; h: Holdings; refresh: () => Promise<unknown>; toast: (t: Toast) => void; onChange: () => void }) {
  const [amt, setAmt] = useState("500");
  const [busy, setBusy] = useState<string | null>(null);
  const v = parse7(amt);
  const lpShares = h.lpValue > 0n ? (h.lp * v) / h.lpValue : 0n;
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
      <div className="presets">
        {[100, 500, 1000].map((x) => (
          <button key={x} className={amt === String(x) ? "on" : ""} onClick={() => setAmt(String(x))}>
            ${x}
          </button>
        ))}
      </div>
      <label className="amount">
        <span>$</span>
        <input inputMode="decimal" value={amt} onChange={(e) => setAmt(e.target.value)} aria-label="Dollars" />
      </label>
      <div className="row2">
        <button className="cta" disabled={!!busy || v === 0n || v > h.usd} onClick={() => run("add", (w) => w.vault.lp_deposit({ user: me.address, usd_in: v }), "Added")} aria-label="Add to pool">
          {busy === "add" ? spin : <><Plus size={20} /> Add</>}
        </button>
        <button className="ghost" disabled={!!busy || lpShares === 0n || lpShares > h.lp} onClick={() => run("out", (w) => w.vault.lp_withdraw({ user: me.address, lp_shares: lpShares }), "Withdrawn")} aria-label="Withdraw from pool">
          {busy === "out" ? spin : <><Minus size={20} /> Out</>}
        </button>
      </div>
      <p className="muted small">
        <CircleDollarSign size={13} /> {usd7(h.usd)}
      </p>
    </div>
  );
}
