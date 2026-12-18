// The Portfolio tab: what you have and what you made, the seven stocks underneath your sMAG7, every
// action you took (read back from contract events), sending and receiving sMAG7, and testnet USDC
// bought on the Stellar DEX.
import { ReactNode, useEffect, useState } from "react";
import {
  ArrowDown,
  ArrowDownLeft,
  ArrowUp,
  ArrowUpRight,
  CircleDollarSign,
  ExternalLink,
  FingerprintPattern,
  History as HistoryIcon,
  Hourglass,
  Landmark,
  Layers,
  LoaderCircle,
  Orbit as OrbitIcon,
  QrCode,
  RefreshCw,
  Send,
  Undo2,
  Wallet,
  X,
} from "lucide-react";
import { StrKey } from "@stellar/stellar-sdk";
import type { Account } from "./account";
import { Activity, ActivityLog, Holdings, Loan, Market, NAMES, explainError, fmt, parse7, txUrl, usd7 } from "./chain";
import { Toast, age, pctText, short } from "./lib";
import { Avatar, CopyButton, Head } from "./ui";
import { BRAND, Badge, Qr } from "./viz";
import { Orbit } from "./Orbit";
import { LAUNCH, gapLimit } from "./lib";
import { Borrow } from "./borrow";

const P8 = 100_000_000n;

/** Profit and loss on sMAG7 from your fills, when every fill since launch is still on the RPC. */
export function pnl(log: ActivityLog | null, h: Holdings, nav: bigint, posted = 0n) {
  if (!log || !log.complete) return null;
  let spent = 0n;
  let got = 0n;
  let moved = false;
  for (const a of log.items) {
    if (a.kind === "fill") {
      if (a.buy) spent += a.usd!;
      else got += a.usd!;
    }
    if (a.kind === "send" || a.kind === "receive") moved = true;
  }
  // sMAG7 that came or went without a price has no cost to measure against.
  if (moved || spent === 0n) return null;
  const pendingSell = h.order && !h.order.buy ? h.order.amount : 0n;
  // sMAG7 posted on Blend is still yours.
  const value = ((h.shares + pendingSell + posted) * nav) / P8;
  const pl = value + got - spent;
  return { pl, pct: Number((pl * 1_000_000n) / spent) / 10_000, spent };
}

export function PortfolioWelcome({ m, children }: { m: Market; children: ReactNode }) {
  return (
    <section className="welcome-account">
      <div className="account-copy">
        <span className="eyebrow"><Wallet size={16} /> Portfolio</span>
        <h1>Your test portfolio</h1>
        <p>Track your sMAG7, borrow on Blend and review past trades.</p>
        <div className="onboard">
          <div className="starter-funds">
            <CircleDollarSign size={27} />
            <span>Test account funding<b>$1,000 test USDC</b></span>
          </div>
          {children}
        </div>
        <a href="#demo" className="text-link">Try a trade without a wallet <ArrowUpRight size={16} /></a>
      </div>
      <div className="account-art">
        <small>Select a stock to see its price and source gap</small>
        <Orbit nav={m.nav.nav} launch={LAUNCH} components={m.components} maxGap={gapLimit()} live={m.nav.live}
          center={<><img src="./smag7.svg" width="48" alt="" /><b>sMAG7</b></>} />
      </div>
    </section>
  );
}

export function Portfolio(p: {
  m: Market;
  me: Account;
  h: Holdings | null;
  log: ActivityLog | null;
  logErr: boolean;
  reloadLog: () => void;
  now: number;
  refresh: () => Promise<unknown>;
  toast: (t: Toast) => void;
  trade: ReactNode;
}) {
  const { m, me, h, log, logErr, reloadLog, now, refresh, toast, trade } = p;
  const [loan, setLoan] = useState<Loan | null>(null);
  if (!h)
    return (
      <div className="card center">
        <LoaderCircle className="spin-ico" size={24} />
      </div>
    );
  const nav = m.nav.nav;
  const value = (h.shares * nav) / P8;
  const pending = h.order ? (h.order.buy ? h.order.amount : (h.order.amount * nav) / P8) : 0n;
  // On Blend: the sMAG7 posted plus Blend USDC held, less what is owed.
  const onBlend = loan ? (loan.collateral * (loan.price ?? nav)) / P8 + loan.cash - loan.debt : 0n;
  const total = h.usd + value + pending + h.lpValue + onBlend;
  const r = pnl(log, h, nav, loan?.collateral ?? 0n);
  const parts: { key: string; v: bigint; color: string; icon: ReactNode; label: string }[] = [
    { key: "smag7", v: value, color: "var(--yellow)", icon: <OrbitIcon size={15} />, label: "sMAG7" },
    { key: "usd", v: h.usd, color: "#5d5d73", icon: <CircleDollarSign size={15} />, label: "Cash" },
    { key: "pool", v: h.lpValue, color: "var(--lp)", icon: <Layers size={15} />, label: "Pool" },
    { key: "order", v: pending, color: "#22b5f2", icon: <Hourglass size={15} />, label: "Order" },
    { key: "blend", v: onBlend, color: "#4fe3a5", icon: <Landmark size={15} />, label: "On Blend, net of the loan" },
  ].filter((x) => x.v > 0n);
  return (
    <div className="grid portfolio-grid">
      <section className="main">
        <div className="card worth">
          <div className="worth-top">
            <Avatar addr={me.address} size={44} />
            <div className="worth-num">
              <span className="muted small">
                <Wallet size={14} /> {m.nav.live ? "Portfolio value" : "Estimated portfolio value"}
              </span>
              <b>{usd7(total)}</b>
              {r ? (
                <span className={`chg ${r.pl >= 0n ? "up" : "down"}`} title="sMAG7 profit and loss, fees included">
                  {r.pl >= 0n ? <ArrowUpRight size={16} /> : <ArrowDown size={16} />}
                  {r.pl >= 0n ? "+" : "−"}
                  {usd7(r.pl < 0n ? -r.pl : r.pl)} ({pctText(r.pct)})
                </span>
              ) : (
                <span className="muted small">{h.shares > 0n || onBlend > 0n ? "" : "No sMAG7 yet"}</span>
              )}
            </div>

          </div>
          <div className="stack" aria-label="Portfolio allocation">
            {parts.map((x) => (
              <span key={x.key} style={{ flexGrow: Number(x.v), background: x.color }} title={`${x.label} ${usd7(x.v)}`} />
            ))}
          </div>
          <div className="stack-legend">
            {parts.map((x) => (
              <span key={x.key}>
                <i style={{ background: x.color }} />
                {x.label}
                <b>{usd7(x.v)}</b>
              </span>
            ))}
          </div>
        </div>

        {h.shares > 0n && <Underneath m={m} shares={h.shares} />}

        <div className="card acts-card">
          <Head
            icon={<HistoryIcon size={18} />}
            title="Activity"
            right={
              <button className="icon-btn sm" onClick={reloadLog} aria-label="Reload" title="Reload">
                <RefreshCw size={15} />
              </button>
            }
          />
          <ActivityList log={log} err={logErr} now={now} />
        </div>
      </section>
      <aside className="side">
        <Borrow me={me} h={h} nav={m.nav.nav} refresh={refresh} toast={toast} onDone={reloadLog} onLoan={setLoan} />
        {trade}
        <Transfer m={m} me={me} h={h} refresh={refresh} toast={toast} onSent={reloadLog} />
        <Refill me={me} now={now} refresh={refresh} toast={toast} onDone={reloadLog} />
      </aside>
    </div>
  );
}

/** Your dollars in each of the seven stocks, through your sMAG7. */
function Underneath({ m, shares }: { m: Market; shares: bigint }) {
  const rows = m.components.map((c) => ({ c, v: (shares * c.value) / P8 }));
  const max = rows.reduce((a, b) => (b.v > a ? b.v : a), 1n);
  return (
    <div className="card under">
      <Head icon={<OrbitIcon size={18} />} title="Your sMAG7 holdings" />
      <div className="bars">
        {rows.map(({ c, v }) => (
          <div className="bar-row" key={c.symbol} title={`${NAMES[c.symbol]}: ${usd7(v)} of your sMAG7`}>
            <Badge sym={c.symbol} size={28} />
            <b className="bar-sym">{c.symbol}</b>
            <span className="bar">
              <span style={{ width: `${(Number(v) / Number(max)) * 100}%`, background: BRAND[c.symbol] }} />
            </span>
            <b className="bar-val">{usd7(v)}</b>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ---------- activity ---------- */
function describe(a: Activity): { icon: ReactNode; tone: string; title: string; amount: string; sub?: string } {
  const sm = (v?: bigint) => `${fmt(v ?? 0n, 7, 4)} sMAG7`;
  switch (a.kind) {
    case "cash_in":
      return { icon: <CircleDollarSign size={18} />, tone: "y", title: "USDC in", amount: `+${usd7(a.usd!)}` };
    case "cash_out":
      return { icon: <CircleDollarSign size={18} />, tone: "n", title: `USDC to ${short(a.other!)}`, amount: `−${usd7(a.usd!)}` };
    case "order":
      return { icon: <Hourglass size={18} />, tone: "n", title: a.buy ? "Buy order" : "Sell order", amount: a.buy ? usd7(a.usd!) : sm(a.shares) };
    case "fill":
      return a.buy
        ? { icon: <ArrowDown size={18} />, tone: "g", title: "Bought", amount: `+${sm(a.shares)}`, sub: `−${usd7(a.usd!)} · @ $${fmt(a.nav!, 8)}` }
        : { icon: <ArrowUp size={18} />, tone: "r", title: "Sold", amount: `+${usd7(a.usd!)}`, sub: `−${sm(a.shares)} · @ $${fmt(a.nav!, 8)}` };
    case "cancel":
      return { icon: <X size={18} />, tone: "n", title: "Cancelled", amount: a.buy ? usd7(a.usd!) : sm(a.shares) };
    case "refund":
      return { icon: <Undo2 size={18} />, tone: "o", title: "Refunded", amount: a.buy ? usd7(a.usd!) : sm(a.shares), sub: explainError(`Error(Contract, #${a.reason})`) };
    case "lp_add":
      return { icon: <Layers size={18} />, tone: "p", title: "Pool deposit", amount: `−${usd7(a.usd!)}`, ...(a.fee ? { sub: `Fee ${a.fee < 100_000n ? "under $0.01" : usd7(a.fee)}` } : {}) };
    case "lp_remove":
      return { icon: <Layers size={18} />, tone: "p", title: "Pool withdrawal", amount: `+${usd7(a.usd!)}`, ...(a.fee ? { sub: `Fee ${a.fee < 100_000n ? "under $0.01" : usd7(a.fee)}` } : {}) };
    case "send":
      return { icon: <ArrowUpRight size={18} />, tone: "n", title: `To ${short(a.other!)}`, amount: `−${sm(a.shares)}` };
    case "receive":
      return { icon: <ArrowDownLeft size={18} />, tone: "g", title: `From ${short(a.other!)}`, amount: `+${sm(a.shares)}` };
    case "post":
      return { icon: <Landmark size={18} />, tone: "p", title: "Posted on Blend", amount: sm(a.shares) };
    case "unpost":
      return { icon: <Landmark size={18} />, tone: "p", title: "Back from Blend", amount: sm(a.shares) };
  }
}

function ActivityList({ log, err, now }: { log: ActivityLog | null; err: boolean; now: number }) {
  if (err && !log) return <p className="muted small">Stellar RPC unreachable</p>;
  if (!log)
    return (
      <div className="center-pad">
        <LoaderCircle className="spin-ico" size={20} />
      </div>
    );
  if (log.items.length === 0) return <p className="muted small">
    {log.complete ? "No account activity yet." : "No activity in the available ledger history. Earlier transactions may be missing."}
  </p>;
  return (
    <>
    {(!log.complete || log.items.length > 40 || err) && <p className="muted small" role="status">
      {err ? "Refresh failed. Showing the last available activity." :
        log.items.length > 40 ? "Showing the 40 most recent entries." : "Earlier transactions may be missing."}
    </p>}
    <ul className="acts">
      {log.items.slice(0, 40).map((a) => {
        const d = describe(a);
        return (
          <li key={a.id}>
            <span className={`act-ico ${d.tone}`}>{d.icon}</span>
            <span className="act-main">
              <b>{d.title}</b>
              <small>{d.sub ?? `${age(now - a.at)} ago`}</small>
            </span>
            <span className="act-amt">
              <b className={d.tone === "g" ? "up" : ""}>{d.amount}</b>
              {d.sub && <small>{age(now - a.at)} ago</small>}
            </span>
            <a href={txUrl(a.tx)} target="_blank" rel="noreferrer" aria-label="Transaction" title="Transaction" className="act-link">
              <ExternalLink size={14} />
            </a>
          </li>
        );
      })}
    </ul>
    </>
  );
}

/* ---------- send and receive ---------- */
function Transfer(p: { m: Market; me: Account; h: Holdings; refresh: () => Promise<unknown>; toast: (t: Toast) => void; onSent: () => void }) {
  const { me, h, refresh, toast, onSent } = p;
  const [mode, setMode] = useState<"send" | "receive">("receive");
  const [to, setTo] = useState("");
  const [amt, setAmt] = useState("");
  const [busy, setBusy] = useState(false);
  const v = parse7(amt);
  const valid = StrKey.isValidEd25519PublicKey(to.trim()) || StrKey.isValidContract(to.trim());
  const err = !to ? null : !valid ? "Address?" : to.trim() === me.address ? "That is you" : v === 0n ? null : v > h.shares ? "Not enough sMAG7" : null;
  const send = async () => {
    setBusy(true);
    try {
      const hash = await me.send((w) => w.vault.transfer({ from: me.address, to: to.trim(), amount: v }));
      toast({ kind: "ok", text: "Sent", href: txUrl(hash) });
      setAmt("");
      setTo("");
      await refresh();
      onSent();
    } catch (e) {
      toast({ kind: "err", text: explainError(e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="card xfer">
      <div className="seg" role="tablist">
        <button role="tab" aria-selected={mode === "receive"} className={mode === "receive" ? "on" : ""} onClick={() => setMode("receive")}>
          <QrCode size={16} /> Receive
        </button>
        <button role="tab" aria-selected={mode === "send"} className={mode === "send" ? "on" : ""} onClick={() => setMode("send")}>
          <Send size={16} /> Send
        </button>
      </div>
      {mode === "receive" ? (
        <div className="receive">
          <Qr text={me.address} />
          <div className="addr-line">
            <code title={me.address}>{short(me.address)}</code>
            <CopyButton text={me.address} label="Copy address" />
          </div>
        </div>
      ) : (
        <div className="send">
          <label className="field">
            <span className="field-ico">{valid ? <Avatar addr={to.trim()} size={22} /> : <Wallet size={18} />}</span>
            <input value={to} onChange={(e) => setTo(e.target.value)} placeholder="G… or C…" aria-label="Address to send to" spellCheck={false} />
          </label>
          <label className="amount sm">
            <OrbitIcon size={20} />
            <input inputMode="decimal" value={amt} onChange={(e) => setAmt(e.target.value)} placeholder="0.00" aria-label="sMAG7 to send" />
            <button className="chip in" onClick={() => setAmt(fmt(h.shares, 7, 7).replace(/,/g, ""))} disabled={h.shares === 0n}>
              Max
            </button>
          </label>
          <button className="cta" disabled={busy || !valid || v === 0n || !!err} onClick={send}>
            {busy ? me.kind === "passkey" ? <FingerprintPattern className="pulse-ico" size={22} /> : <LoaderCircle className="spin-ico" size={22} /> : (err ?? <><Send size={18} /> Send</>)}
          </button>
        </div>
      )}
    </div>
  );
}

/* ---------- testnet USDC, bought on the Stellar DEX by the fee account ---------- */
function Refill({ me, refresh, toast, onDone }: { me: Account; now: number; refresh: () => Promise<unknown>; toast: (t: Toast) => void; onDone: () => void }) {
  const [left, setLeft] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    me.refillsLeft().then(setLeft);
  }, [me, busy]);
  const go = async () => {
    setBusy(true);
    try {
      const hash = await me.refill();
      toast({ kind: "ok", text: "$1,000 USDC added", href: txUrl(hash) });
      await refresh();
      onDone();
    } catch (e) {
      toast({ kind: "err", text: explainError(e) });
    } finally {
      setBusy(false);
    }
  };
  // The ring: how much of the fee account's test XLM is left for refills (Friendbot gives ~20).
  const f = left === null ? 0 : Math.min(1, left / 20);
  const r = 20;
  const c = 2 * Math.PI * r;
  return (
    <div className="card refill">
      <span className="refill-ring" aria-hidden>
        <svg viewBox="0 0 48 48">
          <circle cx="24" cy="24" r={r} className="t" />
          <circle cx="24" cy="24" r={r} className="f" strokeDasharray={`${Math.max(0.02, f) * c} ${c}`} transform="rotate(-90 24 24)" />
        </svg>
        <CircleDollarSign size={20} />
      </span>
      <div className="refill-txt" title="Circle's testnet USDC, bought on the Stellar DEX with test XLM from Friendbot">
        <b>$1,000</b>
        <small className="muted">{left === null ? "USDC" : `USDC · ×${left}`}</small>
      </div>
      <button className="ghost sm" disabled={busy || left === 0} onClick={go} aria-label="Get $1,000 of testnet USDC">
        {busy ? <LoaderCircle className="spin-ico" size={18} /> : <RefreshCw size={18} />}
      </button>
    </div>
  );
}
