// The Pool tab: the liquidity pool that takes the other side of every trade. What a provider earns
// and risks, the pool's balance sheet, how much can leave before the limit, and the deposit panel.
// The loading and offline pages are the same page: shimmer in place of numbers while reading, the
// last reading (marked with its time) or "—" while the network is down.
import { isClosed, nyTime, reopening } from "./marketStatus";
import { ReactNode, useEffect, useState } from "react";
import { FingerprintPattern, LoaderCircle, Minus, TrendingDown, TrendingUp } from "lucide-react";
import { saved, type Account } from "./account";
import { DEPLOY, Holdings, Market, Pool, explainError, fmt, parse7, txUrl, usd7 } from "./chain";
import { EarnHead } from "./EarnNav";
import { FreeCard } from "./FreeCard";
import { CAP_BPS, Toast, pctText } from "./lib";
import { exitLimit, lpWithdraw, sharePrice, tradeFees } from "./poolLimits";

const FEE_BPS = DEPLOY.config.fee_bps;
const cents = (v: bigint) => (v > 0n && v < 100_000n ? "<$0.01" : usd7(v));

type Status = { cls: string; text: string };
/** The page title, shared by the live, loading and offline pages. The pill is a status, not a link. */
function PoolHead({ status, symbol = "sMAG7" }: { status: Status | null; symbol?: string }) {
  return (
    <EarnHead title={`${symbol} vault`} back="Portfolio">
      {status && status.cls !== "ok" && <span className={`pl-status ${status.cls}`} role="status"><i aria-hidden />{status.text}</span>}
    </EarnHead>
  );
}

/** Thousands separators on the amount as typed: "5000.5" shows as "5,000.5" (as on Market). */
const grouped = (raw: string) => { const [i, ...r] = raw.split("."); const g = i.replace(/\B(?=(\d{3})+(?!\d))/g, ","); return r.length ? g + "." + r.join("") : g; };

/** The app's one stale stamp: "As of Sat 21:18 New York"; with the date once it is a week old. */
const asOf = (t: number, now: number) => "As of " + nyTime(t, { date: now - t >= 6 * 86400 });
/** Down to whole cents (USDC has 7 decimals). */
const toCents = (x: bigint) => (x / 100_000n) * 100_000n;
const HAS_LP = "orbit7.lp.has";
const hasLp = (symbol = "sMAG7") => { try { return localStorage.getItem(`${HAS_LP}:${symbol}`) === "1"; } catch { return false; } };

/** What the page shows about the pool: the chain's reading, or the last one saved. */
type Snap = {
  pool: Pick<Pool, "assets" | "liability" | "lp_equity" | "lp_supply" | "exposure_bps" | "pending_usd" | "open_orders" | "last_rebalance">;
  fees: bigint | null;
  trades: number;
  since: number;
};
const snap = (m: Market): Snap => ({ pool: m.pool, fees: tradeFees(m.fills, FEE_BPS), trades: m.fills.length, since: m.fills.length ? Number(m.fills[m.fills.length - 1].at) : 0 });

// The last reading, kept in this browser so the offline page can show it as stale rather than nothing.
const CACHE = "orbit7.pool";
function saveSnap(s: Snap, t: number) {
  try {
    const p = s.pool;
    localStorage.setItem(CACHE, JSON.stringify({ t, trades: s.trades, since: s.since, fees: s.fees === null ? null : String(s.fees), open_orders: p.open_orders,
      ...Object.fromEntries((["assets", "liability", "lp_equity", "lp_supply", "exposure_bps", "pending_usd", "last_rebalance"] as const).map((k) => [k, String(p[k])])) }));
  } catch { /* storage blocked: the offline page shows "—" */ }
}
function loadSnap(): { t: number; s: Snap } | null {
  try {
    const j = JSON.parse(localStorage.getItem(CACHE) ?? "null");
    if (!j || typeof j.t !== "number") return null;
    const b = (k: string) => BigInt(j[k]);
    return { t: j.t, s: { trades: j.trades, since: j.since, fees: j.fees === null ? null : BigInt(j.fees),
      pool: { assets: b("assets"), liability: b("liability"), lp_equity: b("lp_equity"), lp_supply: b("lp_supply"), exposure_bps: b("exposure_bps"), pending_usd: b("pending_usd"), open_orders: j.open_orders, last_rebalance: b("last_rebalance") } } };
  } catch {
    return null;
  }
}

/** The main column: how a deposit has done, which way it loses, and how much of the vault can be
 * taken out now. `s` null: loading (a placeholder) when `loading`, otherwise "—". */
function PoolBody({ s, loading = false, stale = false, symbol = "sMAG7" }: { s: Snap | null; loading?: boolean; stale?: boolean; symbol?: string }) {
  const v = (x: string | null) => (loading ? <span className="sk sk-num" /> : x ?? "—");
  const pool = s?.pool;
  const price = pool ? sharePrice(pool) ?? 1 : null;
  const chg = price === null ? null : (price - 1) * 100;
  const tone = chg === null || Math.abs(chg) < 0.005 ? "" : chg > 0 ? "up" : "down";
  const free = pool && pool.lp_equity > 0n ? exitLimit(pool, { lpValue: pool.lp_equity }, CAP_BPS) : null;
  const dp = pool && pool.lp_equity >= 10_000_000_000n ? 0 : 2;
  return (
    <>
      <section className="pl-card pl-deal" aria-label="What a deposit does">
        <div className="pl-price">
          <h2 className="pl-title">Return so far</h2>
          <b className={tone}>{v(chg === null ? null : pctText(chg))}</b>
        </div>
        <ul className="pl-why">
          <li className="down"><TrendingDown size={16} aria-hidden />Loses when {symbol} rises</li>
          <li className="up"><TrendingUp size={16} aria-hidden />Gains when {symbol} falls</li>
        </ul>
      </section>
      <FreeCard free={v(free === null ? null : usd7(free, dp))} part={free === null ? null : Number(free) / Number(pool!.lp_equity)} stale={stale}
        label={free === null ? "Not known yet" : `${usd7(free, dp)} of the ${usd7(pool!.lp_equity, dp)} in the vault can be withdrawn now`} />
    </>
  );
}

export function PoolTab(p: { m: Market; me: Account | null; h: Holdings | null; now: number; refresh: () => Promise<unknown>; toast: (t: Toast) => void; onChange: () => void; start: ReactNode;
  /** Another vault than sMAG7's: its token, for the page's words. `m`, `h` and `me` are then that vault's. */
  symbol?: string }) {
  const { m, me, h, now, refresh, toast, onChange, start, symbol } = p;
  const s = snap(m);
  // The reading kept for the offline page is sMAG7's vault's.
  useEffect(() => { if (!symbol) saveSnap(s, m.now); }, [m.now]);
  const status = m.pool.paused ? { cls: "warn", text: "Deposits paused" } : m.nav.live ? { cls: "ok", text: "Price live" } : isClosed(m.nav) ? { cls: "closed", text: "Market closed" } :
    { cls: "warn", text: m.nav.blocked_by === 9 ? "Sources disagree" : "Price on hold" };
  return (
    <div className="grid pl">
      <section className="main pl-main">
        <PoolHead status={status} symbol={symbol} />
        <PoolBody s={s} symbol={symbol} />
      </section>
      <aside className="side pl-side">{me && !h ? <div className={`card pl-panel pl-loading${hasLp(symbol) ? " has" : ""}`} role="status" aria-label="Reading balances"><span className="sk sk-big" /><span className="sk" /><span className="sk" /></div> : me && h ? <YourShare m={m} me={me} h={h} now={now} refresh={refresh} toast={toast} onChange={onChange} symbol={symbol ?? "sMAG7"} /> : (
        <section className="card onboard pl-panel pl-start" aria-label="Withdraw">
          <h2>Withdraw USDC</h2>
          {start}
        </section>
      )}</aside>
    </div>
  );
}

/** Stellar testnet unreachable: the same page with the last reading greyed and its time in the
 * pill ("—" if this browser never read the pool), and the app's offline notice (Practice and
 * retry) in the panel's place. The fee, the limit and the schedule need no network. */
export function PoolOffline({ children, slow = false }: { children: ReactNode; slow?: boolean }) {
  const last = loadSnap();
  const now = Math.floor(Date.now() / 1000);
  return (
    <main className="view">
      <div className="grid pl pl-offline pl-stale">
        <section className="main pl-main">
          {/* the stamp of the last reading; with none, no label (the notice says the testnet is unreachable) */}
          <PoolHead status={last ? { cls: "off", text: asOf(last.t, now) } : slow ? { cls: "warn", text: "Connecting…" } : null} />
          <PoolBody s={last?.s ?? null} stale />
        </section>
        <aside className="side pl-side">{children}</aside>
      </div>
    </main>
  );
}

/** A product's vault before its first read: the page itself, a placeholder in place of every number. */
export function VaultWait({ symbol }: { symbol: string }) {
  return (
    <div className="grid pl pl-sk" aria-busy="true">
      <section className="main pl-main">
        <PoolHead status={null} symbol={symbol} />
        <PoolBody s={null} loading symbol={symbol} />
      </section>
      <aside className="side pl-side"><div className={`card pl-panel pl-sk-panel${saved() ? " in" : ""}${saved() && hasLp(symbol) ? " has" : ""}`}><span className="sk sk-big" /><span className="sk" /><span className="sk sk-btn" /></div></aside>
    </div>
  );
}

/** Before the first read: the page itself with shimmer in place of every number, so nothing moves
 * when the numbers land. */
export function PoolSkeleton({ slow = false }: { slow?: boolean }) {
  // A reading saved earlier stands in, greyed with its time, while the first read is on its way.
  const last = loadSnap();
  const now = Math.floor(Date.now() / 1000);
  // Silent for 2 s (most reads land by then), then what it waits for; "slow" from 10 s or when the app says so.
  const [waited, setWaited] = useState(0);
  useEffect(() => { const a = setTimeout(() => setWaited(1), 2000), b = setTimeout(() => setWaited(2), 10_000); return () => { clearTimeout(a); clearTimeout(b); }; }, []);
  const note = slow || waited === 2 ? "Stellar testnet is slow · still trying" : waited ? "Connecting to Stellar testnet…" : "";
  return (
    <main className="view" aria-busy="true" aria-label="Loading">
      <div className={`grid pl pl-sk${last ? " pl-stale" : ""}`}>
        <section className="main pl-main">
          <PoolHead status={last ? { cls: "off", text: asOf(last.t, now) } : null} />
          <PoolBody s={last?.s ?? null} loading={!last} stale={!!last} />
        </section>
        <aside className="side pl-side"><div className={`card pl-panel pl-sk-panel${saved() ? " in" : ""}${saved() && hasLp() ? " has" : ""}`}><span className="sk sk-big" /><span className="sk" /><span className="sk sk-btn" /><p className="sk-note" role="status">{note}</p></div></aside>
      </div>
    </main>
  );
}

/** Taking one's dollars out of the vault. The app takes no new deposits (the contract still does). */
function YourShare({ m, me, h, now, refresh, toast, onChange, symbol }: { m: Market; me: Account; h: Holdings; now: number; refresh: () => Promise<unknown>; toast: (t: Toast) => void; onChange: () => void; symbol: string }) {
  const [amt, setAmt] = useState("");
  useEffect(() => { try { if (h.lp > 0n) localStorage.setItem(`${HAS_LP}:${symbol}`, "1"); else localStorage.removeItem(`${HAS_LP}:${symbol}`); } catch { /* storage blocked */ } }, [h.lp, symbol]);
  const [busy, setBusy] = useState<string | null>(null);
  const pool = m.pool;
  const v = parse7(amt);
  const shown = grouped(amt);
  const lpShares = h.lpValue > 0n ? (h.lp * v) / h.lpValue : 0n;
  const limit = exitLimit(pool, h, CAP_BPS);
  const wd = lpWithdraw(pool, h.lp, lpShares, FEE_BPS);
  // Why the button cannot run now, said on the button; the amount and its preview still work.
  // "Opens Sun 20:00 New York (in 22h 44m)": the app's one reopening format, all of it visible
  const opens = reopening(m.nav.next_open, now);
  const block = h.lp === 0n ? "Nothing to withdraw" : !m.nav.live ? (isClosed(m.nav) ? (opens ? `Opens ${opens}` : "Market closed") : "Waiting for a price") :
    pool.lp_supply > 0n && pool.lp_equity <= 0n ? "The pool has no value left" :
    limit === 0n ? "Withdrawals would pass the limit" : null;
  const none = h.lp === 0n;
  // The same words and the same plain line as Market's ticket ("Not enough cash"); the button repeats it.
  const error = none || v === 0n ? null : v > limit ?
    (limit < h.lpValue ? "Over the withdrawal limit" : "More than you hold") :
    lpShares === 0n ? "Too little" : null;
  const run = async (label: string, build: Parameters<Account["send"]>[0], ok: string) => {
    setBusy(label);
    try {
      const hash = await me.send(build);
      toast({ kind: "ok", text: ok, href: txUrl(hash) });
      setAmt("");
      await refresh();
      onChange();
    } catch (e) {
      toast({ kind: "err", text: explainError(e) });
    } finally {
      setBusy(null);
    }
  };
  const spin = me.kind === "passkey" ? <FingerprintPattern className="pulse-ico" size={22} /> : <LoaderCircle className="spin-ico" size={22} />;
  const rows = v === 0n || error ? [] : [{ k: "You get", v: usd7(wd.usd) }, { k: "Yours after", v: usd7(wd.after) }, { k: "Fee", v: cents(wd.fee) }];
  const disabled = !!busy || !!block || !!error || v === 0n;
  return (
    <section className="card share pl-panel" aria-labelledby="pl-h-panel">
      <h2 className="pl-vh" id="pl-h-panel">Withdraw</h2>
      {/* what is one's own in the vault, in dollars (none yet: no line) */}
      {h.lp > 0n && <section className="pl-pos" aria-label="In pool">
        <b>{usd7(h.lpValue)}</b>
      </section>}
      <div className="pl-field">
        <div className="pl-field-top">
          {h.lp > 0n && limit < h.lpValue && <span>Locked <b>{usd7(h.lpValue - toCents(limit))}</b></span>}
        </div>
        <label className={`amount${shown.length > 8 ? " long" : ""}`}>
          <span>$</span>
          {/* digits and one point, up to 7 decimals (USDC's precision): anything else is not typed */}
          <input aria-describedby="pool-info" aria-invalid={!!error} disabled={!!busy || none} inputMode="decimal" value={shown} placeholder="0" aria-label="Amount in dollars"
            onChange={(e) => { const s = e.target.value.replace(/[,\s$]/g, ""); if (/^\d{0,12}(\.\d{0,7})?$/.test(s)) setAmt(s); }} />
        </label>
        <div className="presets">
          {[25, 50, 100].map(pct => (
            <button key={pct} disabled={!!busy || limit === 0n}
              aria-pressed={v > 0n && v === toCents(limit * BigInt(pct) / 100n)}
              onClick={() => setAmt(fmt(toCents(limit * BigInt(pct) / 100n), 7, 2).replace(/,/g, ""))}>
              {pct === 100 ? "Max" : pct + "%"}
            </button>
          ))}
        </div>
      </div>
      <div id="pool-info" className={`pool-info${error ? " is-block" : ""}`} role="status">
        {error ? <p className="pl-err">{error}</p> : rows.map((r) => (
          <div key={r.k} className="pool-limit"><span>{r.k}</span><b>{r.v}</b></div>
        ))}
      </div>
      <button className="cta" disabled={disabled} onClick={() => run("out", (w) => w.vault.lp_withdraw({ user: me.address, lp_shares: lpShares }), "Withdrawn")} aria-label={block ?? error ?? "Withdraw"}>
        {busy ? spin : block ?? error ?? <><Minus size={20} /> Withdraw</>}
      </button>
    </section>
  );
}
