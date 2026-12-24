// The Pool tab: the liquidity pool that takes the other side of every trade. What a provider earns
// and risks, the pool's balance sheet, how much can leave before the limit, and the deposit panel.
// The loading and offline pages are the same page: shimmer in place of numbers while reading, the
// last reading (marked with its time) or "—" while the network is down.
import { isClosed, nyTime, reopening, until } from "./marketStatus";
import { ReactNode, useEffect, useState } from "react";
import { CalendarClock, Coins, FingerprintPattern, Hourglass, LoaderCircle, Minus, Plus, TrendingDown } from "lucide-react";
import { saved, type Account } from "./account";
import { BUY_DEFAULT, BUY_PRESETS } from "./buyPreset";
import { DEPLOY, Holdings, Market, Pool, explainError, fmt, parse7, txUrl, usd7 } from "./chain";
import { EarnHead } from "./EarnNav";
import { CAP_BPS, Toast, money, pctText } from "./lib";
import { equation, exitLimit, lpDeposit, lpWithdraw, sharePrice, tradeFees } from "./poolLimits";

const FEE_BPS = DEPLOY.config.fee_bps;
const FEE = `${(FEE_BPS / 100).toFixed(2)}%`;
const CAP = CAP_BPS / 100;
const INTERVAL = DEPLOY.config.rebalance_interval;
/** Headline dollars: whole dollars from $1,000, cents below. */
const head = (v: bigint) => usd7(v, v >= 10_000_000_000n ? 0 : 2);
const cents = (v: bigint) => (v > 0n && v < 100_000n ? "<$0.01" : usd7(v));

type Status = { cls: string; text: string };
/** The page title, shared by the live, loading and offline pages. The pill is a status, not a link. */
function PoolHead({ status, symbol = "sMAG7" }: { status: Status | null; symbol?: string }) {
  return (
    <EarnHead title={`${symbol} vault`}>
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

/** The main column: reward and risk, the balance sheet, the limit, the facts. `s` null: loading
 * (shimmer) when `loading`, otherwise unavailable ("—"). */
function PoolBody({ s, now, loading = false, stale = false, symbol = "sMAG7" }: { s: Snap | null; now: number; loading?: boolean; stale?: boolean; symbol?: string }) {
  const v = (x: string | null, cls = "") => (loading ? <span className={`sk ${cls}`} /> : x ?? "—");
  const pool = s?.pool;
  const price = pool ? sharePrice(pool) : null;
  const chg = price === null ? null : (price - 1) * 100;
  const up = chg === null || Math.abs(chg) < 0.005 ? "" : chg > 0 ? " up" : " down";
  const eq = pool ? equation(pool.assets, pool.liability, pool.lp_equity) : null;
  const ok = !!pool && pool.lp_equity > 0n;
  const exposure = ok ? Number(pool.exposure_bps) / 100 : 0;
  const tone = stale ? "var(--muted)" : exposure >= CAP ? "var(--red)" : exposure >= CAP * 0.75 ? "var(--yellow)" : "var(--green)";
  const next = pool ? Number(pool.last_rebalance) + INTERVAL : 0;
  const details = [
    ...(s?.fees === null ? [] : [{ icon: <Coins size={17} />, k: "Fees", v: s?.fees != null ? cents(s.fees) : null }]),
    { icon: <Hourglass size={17} />, k: "Queued buys", v: pool ? (pool.open_orders ? head(pool.pending_usd) : "None") : null },
    { icon: <CalendarClock size={17} />, k: `${INTERVAL / 86400}-day rebalance`, v: pool ? (next > now ? `in ${until(next, now)}` : "Due") : null },
  ];
  const rows = [
    { k: "Pool assets", v: eq ? usd7(eq.assets, eq.dp) : null },
    { k: "Owed to holders", v: eq ? usd7(eq.liability, eq.dp) : null },
    { k: "Pool value", v: eq ? usd7(eq.value, eq.dp) : null },
  ];
  return (
    <>
      <section className="pl-card pl-earn" aria-labelledby="pl-h-price">
        <div className="pl-price">
          <h2 className="pl-title" id="pl-h-price">Unit price</h2>
          <b>{v(pool ? money(price ?? 1, 4) : null, "sk-num")}</b>
          <span className={`pl-chg${up}`}>{v(pool ? (chg === null ? "\u00a0" : pctText(chg)) : "\u00a0", "sk-line")}</span>
        </div>
        <ul className="pl-why">
          <li className="down"><TrendingDown size={16} aria-hidden />Loses when {symbol} rises</li>
        </ul>
      </section>

      <dl className="pl-stats" aria-label="Pool assets minus owed to holders equals pool value">
        {rows.map((r) => <div key={r.k}><dt>{r.k}</dt><dd>{v(r.v, "sk-num")}</dd></div>)}
      </dl>

      <section className="pl-card pl-limit" aria-labelledby="pl-h-limit">
        <div className="pl-limit-top">
          <h2 className="pl-title" id="pl-h-limit">Withdrawable now</h2>
          <b>{v(ok ? usd7(exitLimit(pool, { lpValue: pool.lp_equity }, CAP_BPS), eq?.dp ?? 0) : null, "sk-num")}</b>
        </div>
        {/* `gauge`: the e2e smoke test's handle on this meter */}
        <div className="pl-bar gauge" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={+exposure.toFixed(1)}
          aria-label={`Owed to holders ${ok ? exposure.toFixed(1) + "%" : "unknown"} of pool value. Withdrawals stop at ${CAP}%`}>
          {ok && <i style={{ width: `${Math.min(exposure, 100)}%`, background: tone }} />}
          <b className="pl-bar-cap" style={{ left: `${CAP}%` }} />
        </div>
      </section>

      <section className="pl-card pl-details" aria-labelledby="pl-h-details">
        <h2 className="pl-vh" id="pl-h-details">Details</h2>
        <ul>
          {details.map((d) => (
            <li key={d.k}><span className="pl-ico">{d.icon}</span><span>{d.k}</span><b>{v(d.v, "sk-line")}</b></li>
          ))}
        </ul>
      </section>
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
        <PoolBody s={s} now={now} symbol={symbol} />
      </section>
      <aside className="side pl-side">{me && !h ? <div className={`card pl-panel pl-loading${hasLp(symbol) ? " has" : ""}`} role="status" aria-label="Reading balances"><span className="sk sk-big" /><span className="sk" /><span className="sk" /></div> : me && h ? <YourShare m={m} me={me} h={h} now={now} refresh={refresh} toast={toast} onChange={onChange} symbol={symbol ?? "sMAG7"} /> : (
        <section className="card onboard pl-panel pl-start" aria-label="Provide liquidity">
          <h2>Deposit USDC</h2>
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
          <PoolBody s={last?.s ?? null} now={now} stale />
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
        <PoolBody s={null} now={Math.floor(Date.now() / 1000)} loading symbol={symbol} />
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
          <PoolBody s={last?.s ?? null} now={now} loading={!last} stale={!!last} />
        </section>
        <aside className="side pl-side"><div className={`card pl-panel pl-sk-panel${saved() ? " in" : ""}${saved() && hasLp() ? " has" : ""}`}><span className="sk sk-big" /><span className="sk" /><span className="sk sk-btn" /><p className="sk-note" role="status">{note}</p></div></aside>
      </div>
    </main>
  );
}

function YourShare({ m, me, h, now, refresh, toast, onChange, symbol }: { m: Market; me: Account; h: Holdings; now: number; refresh: () => Promise<unknown>; toast: (t: Toast) => void; onChange: () => void; symbol: string }) {
  const [amt, setAmt] = useState(String(BUY_DEFAULT));
  const [out, setOut] = useState(false);
  useEffect(() => { try { if (h.lp > 0n) localStorage.setItem(`${HAS_LP}:${symbol}`, "1"); else localStorage.removeItem(`${HAS_LP}:${symbol}`); } catch { /* storage blocked */ } }, [h.lp, symbol]);
  const [busy, setBusy] = useState<string | null>(null);
  const pool = m.pool;
  const v = parse7(amt);
  const shown = grouped(amt);
  const lpShares = h.lpValue > 0n ? (h.lp * v) / h.lpValue : 0n;
  const limit = exitLimit(pool, h, CAP_BPS);
  const available = out ? limit : h.usd;
  const dep = lpDeposit(pool, h.lp, v, FEE_BPS);
  const wd = lpWithdraw(pool, h.lp, lpShares, FEE_BPS);
  // Why the button cannot run now, said on the button; the amount and its preview still work.
  // "Opens Sun 20:00 New York (in 22h 44m)": the app's one reopening format, all of it visible
  const opens = reopening(m.nav.next_open, now);
  const block = out && h.lp === 0n ? "No units to withdraw" : !m.nav.live ? (isClosed(m.nav) ? (opens ? `Opens ${opens}` : "Market closed") : "Waiting for a price") :
    !out && pool.paused ? "Deposits paused" :
    pool.lp_supply > 0n && pool.lp_equity <= 0n ? "The pool has no value left" :
    out && limit === 0n ? "Withdrawals would pass the limit" : null;
  const none = out && h.lp === 0n;
  // The same words and the same plain line as Market's ticket ("Not enough cash"); the button repeats it.
  const error = none || v === 0n ? null : v > available ?
    (!out ? "Not enough cash" : limit < h.lpValue ? "Over the withdrawal limit" : "More than you hold") :
    out && lpShares === 0n ? "Below one pool unit" : null;
  const share = pool.lp_supply > 0n ? Number((h.lp * 1_000_000n) / pool.lp_supply) / 10_000 : 0;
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
  // "New position" only beside a position: for a first deposit it is the amount less the fee
  const rows = v === 0n || error ? [] : out
    ? [{ k: "You get", v: usd7(wd.usd) }, { k: "Position after", v: usd7(wd.after) }, { k: "Fee", v: cents(wd.fee) }]
    : [{ k: "You get", v: `${fmt(dep.shares, 7, 4)} units` }, ...(h.lp > 0n ? [{ k: "New position", v: usd7(dep.after) }] : []), { k: "Fee", v: cents(dep.fee) }];
  const disabled = !!busy || !!block || !!error || v === 0n;
  return (
    <section className="card share pl-panel" aria-labelledby="pl-h-panel">
      <h2 className="pl-vh" id="pl-h-panel">Your units</h2>
      {/* what you have in the pool: its value, the units and your part of the pool (none yet: no line) */}
      {h.lp > 0n && <section className="pl-pos" aria-label="In pool">
        <b>{usd7(h.lpValue)}</b>
        <span className="pl-pos-meta">{fmt(h.lp, 7, 4)} units · {share < 0.001 ? "under 0.001" : share.toFixed(share < 1 ? 3 : 1)}% of pool</span>
      </section>}
      <div className="seg" role="group" aria-label="Pool action">
        {["Deposit", "Withdraw"].map((label, i) =>
          <button key={label} disabled={!!busy} aria-pressed={out === !!i} className={out === !!i ? "on" : ""}
            onClick={() => { if (out !== !!i) { setOut(!!i); setAmt(i ? "" : String(BUY_DEFAULT)); } }}>{label}</button>)}
      </div>
      <div className="pl-field">
        <div className="pl-field-top">
          {!out ? <span>Cash <b>{usd7(available)}</b></span> : h.lp > 0n && limit < h.lpValue && <span>Locked <b>{usd7(h.lpValue - toCents(limit))}</b></span>}
        </div>
        <label className={`amount${shown.length > 8 ? " long" : ""}`}>
          <span>$</span>
          {/* digits and one point, up to 7 decimals (USDC's precision): anything else is not typed */}
          <input aria-describedby="pool-info" aria-invalid={!!error} disabled={!!busy || none} inputMode="decimal" value={shown} placeholder="0" aria-label="Amount in dollars"
            onChange={(e) => { const s = e.target.value.replace(/[,\s$]/g, ""); if (/^\d{0,12}(\.\d{0,7})?$/.test(s)) setAmt(s); }} />
        </label>
        <div className="presets">
          {!out ? BUY_PRESETS.map((d) => (
            <button key={d} disabled={!!busy || BigInt(d) * 10_000_000n > h.usd} aria-pressed={amt === String(d)} onClick={() => setAmt(String(d))}>${d}</button>
          )) : [25, 50, 100].map(pct => (
            <button key={pct} disabled={!!busy || available === 0n}
              aria-pressed={v > 0n && v === toCents(available * BigInt(pct) / 100n)}
              onClick={() => setAmt(fmt(toCents(available * BigInt(pct) / 100n), 7, 2).replace(/,/g, ""))}>
              {pct === 100 ? "Max" : pct + "%"}
            </button>
          ))}
        </div>
      </div>
      <div id="pool-info" className={`pool-info${error ? " is-block" : ""}`} role="status">
        {error ? <p className="pl-err">{error}</p> : rows.map((r) => (
          <div key={r.k} className="pool-available"><span>{r.k}</span><b>{r.v}</b></div>
        ))}
      </div>
      {out ? (
        <button className="cta" disabled={disabled} onClick={() => run("out", (w) => w.vault.lp_withdraw({ user: me.address, lp_shares: lpShares }), "Withdrawn")} aria-label={block ?? error ?? "Withdraw from pool"}>
          {busy ? spin : block ?? error ?? <><Minus size={20} /> Withdraw</>}
        </button>
      ) : (
        <button className="cta" disabled={disabled} onClick={() => run("add", (w) => w.vault.lp_deposit({ user: me.address, usd_in: v }), "Added")} aria-label={block ?? error ?? "Deposit into pool"}>
          {busy ? spin : block ?? error ?? <><Plus size={20} /> Deposit</>}
        </button>
      )}
    </section>
  );
}
