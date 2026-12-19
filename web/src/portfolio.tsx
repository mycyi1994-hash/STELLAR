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
  Plus,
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
        <a href="#demo" className="text-link">Practice <ArrowUpRight size={16} /></a>
      </div>
      <div className="account-art">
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
  /** The order in flight or the fill just made (the Market tab's order card), else null. */
  order: ReactNode;
  /** Open the Market tab's order ticket. */
  onTrade: () => void;
}) {
  const { m, me, h, log, logErr, reloadLog, now, refresh, toast, order, onTrade } = p;
  const [loan, setLoan] = useState<Loan | null>(null);
  if (!h) return <Loading />;
  const nav = m.nav.nav;
  const value = (h.shares * nav) / P8;
  const pending = h.order ? (h.order.buy ? h.order.amount : (h.order.amount * nav) / P8) : 0n;
  // On Blend: the sMAG7 posted plus Blend USDC held, less what is owed.
  const onBlend = loan ? (loan.collateral * (loan.price ?? nav)) / P8 + loan.cash - loan.debt : 0n;
  const total = h.usd + value + pending + h.lpValue + onBlend;
  const r = pnl(log, h, nav, loan?.collateral ?? 0n);
  const parts: { key: string; v: bigint; icon: ReactNode; label: string }[] = [
    { key: "smag7", v: value, icon: <OrbitIcon size={16} />, label: "sMAG7" },
    { key: "usd", v: h.usd, icon: <CircleDollarSign size={16} />, label: "Cash" },
    { key: "pool", v: h.lpValue, icon: <Layers size={16} />, label: "Pool" },
    { key: "order", v: pending, icon: <Hourglass size={16} />, label: "Open order" },
    { key: "blend", v: onBlend, icon: <Landmark size={16} />, label: "On Blend, net of loan" },
  ].filter((x) => x.v > 0n);
  const share = (v: bigint) => (total > 0n ? Number((v * 1000n) / total) / 10 : 0);
  return (
    <div className="grid portfolio-grid">
      <PageHead />
      <section className="main">
        <div className="card worth">
          <div className="worth-top">
            <div className="worth-num">
              <span className="worth-label" title={m.nav.live ? undefined : "At the last confirmed sMAG7 price"}>Account value</span>
              <b>{money(usd7(total))}</b>
              {r && (
                <span className={`chg ${r.pl >= 0n ? "up" : "down"}`} title="sMAG7 profit and loss, fees included">
                  {r.pl >= 0n ? <ArrowUpRight size={15} /> : <ArrowDown size={15} />}
                  {r.pl >= 0n ? "+" : "−"}
                  {usd7(r.pl < 0n ? -r.pl : r.pl)} · {pctText(r.pct)}
                </span>
              )}
            </div>
            <Refill me={me} now={now} refresh={refresh} toast={toast} onDone={reloadLog} />
          </div>
          {parts.length > 0 && (
            <>
              {parts.length > 1 && <div className="stack" aria-label="Portfolio allocation">
                {parts.map((x) => (
                  <span key={x.key} className={`k-${x.key}`} style={{ flexGrow: Number(x.v) }} title={`${x.label} ${usd7(x.v)}`} />
                ))}
              </div>}
              <ul className="breakdown">
                {parts.map((x) => (
                  <li key={x.key} className={`k-${x.key}`}>
                    <span className="bd-ico">{x.icon}</span>
                    <span className="bd-label">{x.label}</span>
                    <span className="bd-pct">{share(x.v) < 0.1 ? "<0.1" : share(x.v).toFixed(share(x.v) < 10 ? 1 : 0)}%</span>
                    <b className="bd-val">{usd7(x.v)}</b>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>

        {h.shares > 0n ? <Underneath m={m} shares={h.shares} /> : onBlend > 0n ? null : <NoShares m={m} />}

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
        {order ?? <TradeEntry m={m} onTrade={onTrade} />}
        <Borrow me={me} h={h} nav={m.nav.nav} refresh={refresh} toast={toast} onDone={reloadLog} onLoan={setLoan} />
        <Transfer m={m} me={me} h={h} refresh={refresh} toast={toast} onSent={reloadLog} />
      </aside>
    </div>
  );
}

/** The page title, the same size as Guard's and Pool's. */
function PageHead({ children }: { children?: ReactNode }) {
  return (
    <header className="pf-head">
      <h1>Portfolio</h1>
      {children}
    </header>
  );
}

/** Reading balances: the signed-in page's own cards, at their final heights, so nothing jumps. */
function Loading() {
  return (
    <div className="grid portfolio-grid pf-loading" role="status" aria-busy="true" aria-label="Reading balances">
      <PageHead />
      <section className="main">
        <div className="card worth pf-sk-worth">
          <span className="sk sk-label" />
          <span className="sk sk-big" />
          <span className="sk sk-row" />
        </div>
        <div className="card under pf-sk-under">
          <span className="sk sk-label" />
          <span className="sk sk-row" />
        </div>
        <div className="card acts-card pf-sk-acts">
          <span className="sk sk-label" />
          <span className="sk sk-row" />
          <span className="sk sk-row" />
        </div>
      </section>
      <aside className="side">
        <div className="card pf-trade pf-sk-trade">
          <span className="sk sk-row" />
        </div>
        <div className="card xfer pf-sk-xfer">
          <span className="sk sk-row" />
          <span className="sk sk-big" />
        </div>
      </aside>
    </div>
  );
}

/** Before the first read: with an account saved on this device, the balance page's cards; without
 * one, the welcome card. `bare`: already inside the page's main element. */
export function PortfolioSkeleton({ signedIn, bare = false }: { signedIn: boolean; bare?: boolean }) {
  if (bare) return <Loading />;
  return (
    <main className="view" aria-busy="true" aria-label="Loading">
      {signedIn ? <Loading /> : (
        <section className="welcome-account pf-sk-welcome pf-loading">
          <div className="account-copy">
            <span className="eyebrow"><Wallet size={16} /> Portfolio</span>
            <h1>Your test portfolio</h1>
            <p>Track your sMAG7, borrow on Blend and review past trades.</p>
            <span className="sk sk-row" />
            <span className="sk sk-btn" />
          </div>
        </section>
      )}
    </main>
  );
}

/** Stellar testnet unreachable: the page title, the app's offline notice (`children`: demo link
 * and retry), and, with an account on this device, its address to receive on. No network needed. */
export function PortfolioOffline({ me, children }: { me: Account | null; children: ReactNode }) {
  return (
    <main className="view">
      <div className={me ? "grid portfolio-grid pf-offline" : "portfolio-grid pf-offline solo"}>
        <PageHead>{me && <p>Balances need Stellar testnet. Your account stays on this device.</p>}</PageHead>
        <section className="main">
          {children}
        </section>
        {me && (
          <aside className="side">
            <div className="card xfer"><Receive me={me} /></div>
          </aside>
        )}
      </div>
    </main>
  );
}

/** "$1,234.56" with the cents set smaller, the way balances read in a banking app. */
function money(s: string) {
  const i = s.lastIndexOf(".");
  return i < 0 ? s : <>{s.slice(0, i)}<small>{s.slice(i)}</small></>;
}

/** A compact way in to trading: the sMAG7 price and the Market tab's order ticket. */
function TradeEntry({ m, onTrade }: { m: Market; onTrade: () => void }) {
  return (
    <div className="card pf-trade">
      <img src="./smag7.svg" width={40} height={40} alt="" />
      <span className="pf-trade-id">
        <b>sMAG7</b>
        <small>${fmt(m.nav.nav, 8)}</small>
      </span>
      <button className="cta" onClick={onTrade}>
        Trade <ArrowUpRight size={18} />
      </button>
    </div>
  );
}

/** Before the first buy: the seven stocks one sMAG7 holds (Trade, beside it, buys them). */
function NoShares({ m }: { m: Market }) {
  return (
    <div className="card under under-empty">
      <div className="empty-copy">
        <b>No sMAG7 yet</b>
        <span>Equal weight across seven stocks.</span>
        <ul className="tickers" aria-label="The seven stocks">
          {m.components.map((c) => (
            <li key={c.symbol} style={{ ["--b" as string]: BRAND[c.symbol] ?? "#8a8f9c" }} title={NAMES[c.symbol]}>{c.symbol}</li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/** Your dollars in each of the seven stocks, through your sMAG7. */
function Underneath({ m, shares }: { m: Market; shares: bigint }) {
  const rows = m.components.map((c) => ({ c, v: (shares * c.value) / P8 }));
  const sum = rows.reduce((a, b) => a + b.v, 0n);
  const pct = (v: bigint) => (sum > 0n ? Number((v * 1000n) / sum) / 10 : 0);
  return (
    <div className="card under">
      <Head icon={<OrbitIcon size={18} />} title="Inside your sMAG7" right={<span className="under-total">{fmt(shares, 7, 4)} sMAG7</span>} />
      <div className="under-mix" aria-hidden>
        {rows.map(({ c, v }) => <span key={c.symbol} style={{ flexGrow: Number(v), background: BRAND[c.symbol] }} />)}
      </div>
      <ul className="bars">
        {rows.map(({ c, v }) => (
          <li className="bar-row" key={c.symbol} title={`${NAMES[c.symbol]}: ${usd7(v)} of your sMAG7`}>
            <Badge sym={c.symbol} size={36} />
            <span className="bar-id">
              <b className="bar-sym">{c.symbol}</b>
              <small>{NAMES[c.symbol]}</small>
            </span>
            <span className="bar-num">
              <b className="bar-val">{usd7(v)}</b>
              {sum > 0n && <small>{pct(v).toFixed(1)}%</small>}
            </span>
          </li>
        ))}
      </ul>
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

/** "Today", "Yesterday" or a short date, in the reader's time zone. */
function dayLabel(at: number, now: number) {
  const d = new Date(at * 1000);
  const key = (x: Date) => `${x.getFullYear()}-${x.getMonth()}-${x.getDate()}`;
  const today = new Date(now * 1000);
  const yday = new Date(today);
  yday.setDate(today.getDate() - 1);
  if (key(d) === key(today)) return "Today";
  if (key(d) === key(yday)) return "Yesterday";
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", ...(d.getFullYear() !== today.getFullYear() ? { year: "numeric" } : {}) });
}

function ActivityList({ log, err, now }: { log: ActivityLog | null; err: boolean; now: number }) {
  if (err && !log) return <p className="acts-empty muted small">Stellar RPC unreachable</p>;
  if (!log)
    return (
      <div className="center-pad">
        <LoaderCircle className="spin-ico" size={20} />
      </div>
    );
  if (log.items.length === 0)
    return (
      <div className="acts-empty">
        <span className="act-ico"><HistoryIcon size={18} /></span>
        <span className="muted small">{log.complete ? "No activity yet." : "No activity in the available ledger history. Earlier transactions may be missing."}</span>
      </div>
    );
  const days: { label: string; items: Activity[] }[] = [];
  for (const a of log.items.slice(0, 40)) {
    const label = dayLabel(a.at, now);
    const last = days[days.length - 1];
    if (last && last.label === label) last.items.push(a);
    else days.push({ label, items: [a] });
  }
  return (
    <>
      {(!log.complete || log.items.length > 40 || err) && (
        <p className="acts-note muted small" role="status">
          {err ? "Refresh failed. Showing the last available activity." : log.items.length > 40 ? "Showing the 40 most recent entries." : "Earlier transactions may be missing."}
        </p>
      )}
      {days.map((g) => (
        <div className="act-day" key={g.label}>
          <h3>{g.label}</h3>
          <ul className="acts">
            {g.items.map((a) => {
              const d = describe(a);
              return (
                <li key={a.id}>
                  <span className={`act-ico ${d.tone}`}>{d.icon}</span>
                  <span className="act-main">
                    <b>{d.title}</b>
                    <small>{d.sub ?? `${age(now - a.at)} ago`}</small>
                  </span>
                  <span className="act-amt">
                    <b className={d.amount.startsWith("+") ? "up" : ""}>{d.amount}</b>
                    {d.sub && <small>{age(now - a.at)} ago</small>}
                  </span>
                  <a href={txUrl(a.tx)} target="_blank" rel="noreferrer" aria-label="Transaction" title="Transaction" className="act-link">
                    <ExternalLink size={14} />
                  </a>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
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
        <Receive me={me} />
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

/** Your address as a QR code and text: all local, so it shows offline too. */
function Receive({ me }: { me: Account }) {
  return (
    <div className="receive">
      <Qr text={me.address} size={112} />
      <div className="receive-id">
        <small>Your Stellar address</small>
        <div className="addr-line">
          <code title={me.address}>{short(me.address)}</code>
          <CopyButton text={me.address} label="Copy address" />
        </div>
      </div>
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
  return (
    <div className="pf-refill">
      <button className="refill-btn" disabled={busy || left === 0} onClick={go} aria-describedby="refill-left"
        title="Circle's testnet USDC, bought on the Stellar DEX with test XLM from Friendbot">
        {busy ? <LoaderCircle className="spin-ico" size={16} /> : <Plus size={16} />}
        <span>Add $1,000 test USDC</span>
      </button>
      {left !== null && <small id="refill-left" className="refill-left">{left === 1 ? "1 refill left" : `${left} refills left`}</small>}
    </div>
  );
}
