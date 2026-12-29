// The Portfolio tab: what the account is worth and the actions on it (buy, add cash, send, receive),
// the seven stocks underneath your sMAG7, borrowing on Blend, and every trade you made (read back
// from contract events), one row per trade.
import { Fragment, ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowDownLeft, ArrowUp, ArrowUpRight, Check, ChevronDown, CircleDollarSign, CloudOff, Copy, ExternalLink, FingerprintPattern, History as HistoryIcon, Hourglass, Landmark, Layers, LoaderCircle, Orbit as OrbitIcon, Plus, QrCode, RefreshCw, Send, Undo2, Wallet, X } from "lucide-react";
import { StrKey } from "@stellar/stellar-sdk";
import type { Account } from "./account";
import { ActivityLog, CASH_LEND, Holdings, Loan, Market, NAMES, explainError, fmt, parse7, readLoan, txUrl, usd7 } from "./chain";
import { Toast, age, nyTime, short, rangePoints, useNarrow, type History } from "./lib";
import { Avatar, Head } from "./ui";
import { Tick } from "./motion";
import { Badge, Logo, Qr, centsBy, fluid } from "./viz";
import { gapLimit } from "./lib";
import { Glass } from "./glass";
import { isClosed, marketNotice } from "./marketStatus";
import { type Backing, Borrow, onBlend } from "./borrow";
import { readAhead, useBasketMarkets, useProductHoldings } from "./productTrade";
import { useDemoMarkets, useWeekMoves } from "./demoReads";
import { useMyMix } from "./mine";
import { AutoPlans, useAutoPlans } from "./autoBuy";
import { useLent } from "./lend";
import { PfBack, PfGlass, positionsOf } from "./pfGlass";
import { type Position, moved, pack, unpack } from "./positions";
import { ofSymbol } from "./products";
import { WorthChart, useWorthLine } from "./worthChart";
import { NEW_SHAPE, Row, Shape, bundle, byDay, nyClock, parseShape, pnl, tenths, trades, worth } from "./portfolioModel";

const P8 = 100_000_000n;
/** Under a cent is not a position: a repaid loan and an emptied bin leave slivers. */
const DUST = 100_000n;

/** Where the glass has little room for its names: a phone, and two columns on a small laptop. */
const TIGHT = "(max-width: 600px), (min-width: 901px) and (max-width: 1140px)";

export function PortfolioWelcome({ m, children }: { m: Market; children: ReactNode }) {
  const narrow = useNarrow("(max-width: 600px)");
  const dark = document.documentElement.dataset.theme !== "light";
  const whole = centsBy(100n, m.components.map((c) => c.weight_bps));
  return (
    <section className="welcome-account">
      <div className="account-copy">
        <h1>Your portfolio</h1>
        <div className="onboard">
          <div className="starter-funds">
            <CircleDollarSign size={27} />
            <span><b>$1,000 test USDC</b></span>
          </div>
          {children}
        </div>
      </div>
      <div className="account-art">
        <Glass label="In Magnificent 7" alive={0.4} fit={narrow ? { x: 74, mark: 40, floor: 30, f: 20, air: 22 } : { x: 120, mark: 46, floor: 34, f: 24, air: 26 }}
          layers={m.components.map((c, i) => ({ id: c.symbol, share: c.weight_bps, color: fluid(c.symbol, dark), mark: <Logo sym={c.symbol} size={46} />, name: <b>{NAMES[c.symbol] ?? c.symbol}</b>, end: <span className="gl-end">{`${whole[i]}%`}</span>, label: `${NAMES[c.symbol] ?? c.symbol} ${whole[i]}%` }))} />
      </div>
    </section>
  );
}

/* ---------- what this device remembers about the account (the skeleton's shape, the last balance) ---------- */
type Saved = { shape: Shape; total: string; at: number; acts: [number, number] };
const LAST = "orbit7.pf.last";
const keyOf = (addr: string) => `orbit7.pf.${addr}`;
function recall(addr: string | null): Saved | null {
  try {
    const a = addr ?? localStorage.getItem(LAST);
    if (!a) return null;
    const x = JSON.parse(localStorage.getItem(keyOf(a)) ?? "null");
    if (!x || typeof x.total !== "string" || !/^-?\d+$/.test(x.total) || !Number.isFinite(x.at)) return null;
    const acts: [number, number] = Array.isArray(x.acts) && x.acts.length === 2 ? [Math.min(8, Math.max(0, x.acts[0] | 0)), Math.min(8, Math.max(0, x.acts[1] | 0))] : [0, 0];
    return { shape: parseShape(JSON.stringify(x.shape)), total: x.total, at: x.at, acts };
  } catch {
    return null;
  }
}
function remember(addr: string, s: Saved) {
  try {
    localStorage.setItem(keyOf(addr), JSON.stringify(s));
    localStorage.setItem(LAST, addr);
  } catch {
    /* private window or blocked storage: the page still works, it just forgets */
  }
}
/** What the glass held when last read here: it stands on the page while it is read again. */
const glassOf = (addr: string) => `orbit7.pf.glass.${addr}`;
function recallGlass(addr: string | null): Position[] | null {
  try { const a = addr ?? localStorage.getItem(LAST); return a ? unpack(localStorage.getItem(glassOf(a))) : null; } catch { return null; }
}
const lastAddr = () => {
  try {
    return localStorage.getItem(LAST);
  } catch {
    return null;
  }
};

/* ---------- the Blend position, read with the balances so the first total painted is the real one ---------- */
const loans = new Map<string, Loan | null>();
const reading = new Map<string, Promise<void>>();
function readLoanOnce(addr: string) {
  let p = reading.get(addr);
  if (!p) {
    p = readLoan(addr)
      .then(
        (l) => void loans.set(addr, l),
        // Unreadable: show the page without Blend rather than a skeleton forever; the next read fixes it.
        () => void (loans.has(addr) || loans.set(addr, null)),
      )
      .finally(() => reading.delete(addr));
    reading.set(addr, p);
  }
  return p;
}
function useLoan(addr: string) {
  const [, bump] = useState(0);
  const reload = useCallback(() => readLoanOnce(addr).then(() => bump((x) => x + 1)), [addr]);
  useEffect(() => {
    void reload();
    const t = setInterval(reload, 20_000);
    return () => clearInterval(t);
  }, [reload]);
  return { known: loans.has(addr), loan: loans.get(addr) ?? null, reload };
}

/** sMAG7 on the pool that lends the app's dollar, read every twenty seconds: `known` once a read
 *  has answered (or there is no such pool), `loan` null when it could not be read. */
function useCashLoan(addr: string) {
  const [got, setGot] = useState<{ addr: string; loan: Loan | null } | null>(null);
  const reload = useCallback(async () => {
    if (!CASH_LEND) return;
    const loan = await readLoan(addr, CASH_LEND).catch(() => null);
    setGot((was) => ({ addr, loan: loan ?? (was?.addr === addr ? was.loan : null) }));
  }, [addr]);
  useEffect(() => {
    void reload();
    const t = setInterval(reload, 20_000);
    return () => clearInterval(t);
  }, [reload]);
  const mine = got && got.addr === addr ? got : null;
  return { known: !CASH_LEND || !!mine, loan: mine?.loan ?? null, reload };
}

export function Portfolio(p: {
  since?: number;
  m: Market;
  me: Account;
  h: Holdings | null;
  log: ActivityLog | null;
  logErr: boolean;
  reloadLog: () => void;
  now: number;
  /** The stocks' recorded prices, for how each one of a holding moved over the week. */
  hist: History | null;
  refresh: () => Promise<unknown>;
  toast: (t: Toast) => void;
  /** The order in flight or the fill just made (the Market tab's order card), else null. */
  order: ReactNode;
  /** Open the Market tab's order ticket, with this amount in it when given. */
  onTrade: (amount?: string) => void;
}) {
  const { m, me, h, log, logErr, reloadLog, now, refresh, toast, order, onTrade, since = 0 } = p;
  const { known, loan, reload } = useLoan(me.address);
  // A phone's width: the maps of tiles stand taller than wide, and split by stacking first.
  const narrow = useNarrow(TIGHT);
  const nav = m.nav.nav;
  const guard = { code: isClosed(m.nav) ? 4 : m.nav.blocked_by, ...marketNotice(m, gapLimit()) };
  // sMAG7 is borrowed against on the pool that lends the app's dollar. An account with a loan on the
  // first pool (which lent Blend's own test USDC) keeps that card until it is repaid.
  const cash = useCashLoan(me.address);
  // What rounding left there after a repayment (under a cent owed, under a dollar posted) is no loan to show.
  const old = !!loan && (loan.debt >= DUST || (loan.collateral * (loan.price ?? nav)) / P8 >= 10_000_000n);
  // The Blend read is slow (three clients, five simulations). Only an account this device last saw
  // with a loan waits for it, because there the loan changes the total; otherwise the balances paint
  // now and the Blend rows follow.
  const waitBlend = !known && recall(me.address)?.shape.borrow === "loan";
  // The baskets' and single stocks' tokens: counted in the total once their read is in.
  const others = useProductHoldings(me.address);
  // Dollars supplied to the lending pool.
  const { lent } = useLent(me.address);
  // Our baskets held open into the stocks they follow, which their vaults say; one's own basket takes
  // its stocks' tokens into it, and the rest are the single stocks and coins.
  const { mix } = useMyMix(me.address);
  const rows = others?.rows ?? [];
  const basketRows = rows.filter((x) => x.p.components.length > 1);
  const demoBaskets = useDemoMarkets(basketRows.filter((x) => x.p.demo).map((x) => x.p.key));
  const baskets = useBasketMarkets(basketRows.length > 0);
  const postedRows = rows.filter((x) => x.posted > 0n);
  const plans = useAutoPlans(me.address);
  // The page is painted once, when everything that shapes it has been read: the loans, the tokens of
  // the other vaults, the basket of one's own, what is lent and the standing
  // orders. A card that arrived after the others pushed them down under the reader's eyes. A read
  // that has not answered in six seconds is not waited for: its cards come when it does.
  const [late, setLate] = useState(false);
  useEffect(() => {
    setLate(false);
    const t = setTimeout(() => setLate(true), 6_000);
    return () => clearTimeout(t);
  }, [me.address]);
  const settled = late || (known && cash.known && others !== null && mix !== undefined && plans !== undefined && (!CASH_LEND || lent !== undefined));
  const w = h && !waitBlend && settled ? worth(h, known ? loan : null, nav, (others?.rows ?? []).reduce((a, r) => a + r.value, 0n), cash.loan?.debt ?? others?.debt ?? 0n, (others?.vaults ?? []).reduce((a, v) => a + v.value, 0n), lent?.mine ?? 0n, cash.loan?.collateral ?? 0n, (others?.bins ?? []).reduce((a, v) => a + v.value, 0n)) : null;
  const r = h && w ? pnl(log, h, nav, w.posted) : null;
  const holds = !!w && w.shares > 0n;
  const first = !!h && !!w && !holds && !h.order && !order;
  const blend = old || (!!cash.loan && onBlend(cash.loan, nav));
  const borrowState: Shape["borrow"] = !h || !loan ? "none" : blend ? "loan" : h.shares > 0n ? "pre" : "ahead";
  const feed = log ? bundle(trades(log.items, !!h?.order)).slice(0, 8) : [];
  const rowsCount = feed.length;
  const daysCount = byDay(feed, (x) => x.a.at, now).length;
  const total = w?.total;
  const shapeKey = w && known ? JSON.stringify({ rows: w.parts.length, under: holds, first, borrow: borrowState, order: !!order }) : "";

  // Each good read: remember the page's shape and the balance, for the next skeleton and for offline.
  useEffect(() => {
    if (total === undefined || !shapeKey) return;
    const prev = recall(me.address);
    remember(me.address, {
      shape: JSON.parse(shapeKey),
      total: total.toString(),
      at: Math.floor(Date.now() / 1000),
      acts: log ? [rowsCount, daysCount] : prev?.acts ?? [0, 0],
    });
  }, [me.address, total, shapeKey, h, loan, log, rowsCount, daysCount]);

  // Everything posted on the pool that lends the app's dollar, token by token: its one debt is backed by all of it.
  const backing: Backing[] | undefined = cash.loan
    ? [
        ...(cash.loan.collateral > 0n ? [{ sym: "sMAG7", icon: <img alt="" width={24} height={24} src="./smag7.svg" />, amount: cash.loan.collateral, value: (cash.loan.collateral * (cash.loan.price ?? nav)) / P8 }] : []),
        ...postedRows.map((x) => ({ sym: x.p.symbol, icon: <Badge sym={x.p.key} size={24} />, amount: x.posted, value: (x.value * x.posted) / x.shares })),
      ]
    : undefined;
  // How each stock and coin went this week: the guard's seven from the app's own record, the rest from Binance.
  const [path, go] = useState<string[]>([]);
  const held = rows.flatMap((x) => x.p.components).filter((s) => !m.components.some((c) => c.symbol === s));
  const copied = useWeekMoves([...new Set(held)].sort());
  const recorded = m.components.flatMap((c) => {
    const at = Number(c.price) / 1e8;
    const v = p.hist && moved(rangePoints(p.hist, p.hist.prices[c.symbol], "1W", now - (now % 60), at).map((q) => q.v).filter((x) => Number.isFinite(x)));
    return typeof v === "number" ? [[c.symbol, v]] : [];
  });

  const all = !h || !w ? [] : positionsOf({
    cash: h.usd, blendUsd: (known && loan?.cash) || 0n, order: h.order ? { buy: h.order.buy, usd: h.order.buy ? h.order.amount : (h.order.amount * nav) / P8 } : null,
    seven: { usd: (w.shares * nav) / P8, m }, others, mix, markets: { ...baskets, ...demoBaskets },
    lent: lent?.mine ?? 0n, vault: h.lpValue, bins: h.bins ? (h.bins.x * nav) / P8 + h.bins.y : 0n, moves: { ...copied, ...Object.fromEntries(recorded) },
  }).filter((x) => x.usd >= DUST);
  const packed = !h || !w ? "" : pack(all);
  const [standing] = useState(() => recallGlass(me.address) !== null);
  useEffect(() => { if (packed) try { localStorage.setItem(glassOf(me.address), packed); } catch { /* storage off */ } }, [me.address, packed]);

  // The account's tokens, each with its price now: what its week is told back from.
  const heldKey = w ? JSON.stringify([["sMAG7", Number(w.shares + (h?.order && !h.order.buy ? h.order.amount : 0n)) / 1e7, Number(nav) / 1e8], ...rows.filter((x) => x.shares > 0n).map((x) => [x.p.symbol, Number(x.shares) / 1e7, Number(x.value) / Number(x.shares)])]) : "[]";
  const tokens = useMemo(() => Object.fromEntries((JSON.parse(heldKey) as [string, number, number][]).map(([s, shares, price]) => [s, { shares, price }])), [heldKey]);
  const line = useWorthLine({ total: w ? Number(w.total) / 1e7 : null, held: tokens, log, hist: p.hist, now });
  // An account this device has not shown before sees its dollars poured in.
  const [met] = useState(() => recall(me.address) !== null);

  if (!h || !w) return <Loading shape={recall(me.address)?.shape ?? NEW_SHAPE} acts={recall(me.address)?.acts} known={!!recall(me.address)} last={recall(me.address)} glass={recallGlass(me.address)} since={since} />;

  return (
    <div className="grid portfolio-grid">
      <PageHead />
      <section className="main">
        <div className="card worth">
          <div className="worth-top">
            <div className="worth-num">
              <h2 className="worth-label">Account value</h2>
              <b><Tick v={Number(w.total / 100_000n)}>{money(usd7(w.total))}</Tick></b>
            </div>
            <WorthChart line={line} />
          </div>
          <PfBack all={all} path={path} go={go} made={r?.pl} />
          <Actions me={me} h={h} trade label={holds || h.order ? "Trade" : "Buy"} onTrade={onTrade} refresh={refresh} toast={toast} onDone={reloadLog} />
          {all.length > 0 && <PfGlass all={all} narrow={narrow} path={path} go={go} standing={standing} pour={!met} />}
        </div>

        <div className="card acts-card">
          <Head
            icon={<HistoryIcon size={18} />}
            title="Activity"
            right={
              <button className="icon-btn sm" onClick={reloadLog} aria-label="Reload activity" title="Reload">
                <RefreshCw size={16} />
              </button>
            }
          />
          <ActivityList log={log} err={logErr} now={now} open={!!h.order} acts={recall(me.address)?.acts} basket={mix?.name} />
        </div>
      </section>
      <aside className="side">
        {order}
        {first && <FirstBuy onTrade={onTrade} />}
        <AutoPlans rows={plans ?? []} now={now} />
        {known && cash.known ? (CASH_LEND && cash.loan ? <>
            <Borrow me={me} h={h} loan={cash.loan} nav={nav} guard={guard} refresh={refresh} reload={cash.reload} toast={toast} onDone={reloadLog} lend={CASH_LEND} backing={backing} open />
            {old && <Borrow me={me} h={h} loan={loan} nav={nav} guard={guard} refresh={refresh} reload={reload} toast={toast} onDone={reloadLog} closing open />}
          </> : <Borrow me={me} h={h} loan={loan} nav={nav} guard={guard} refresh={refresh} reload={reload} toast={toast} onDone={reloadLog} open />)
          : <div className={`card borrow pf-sk-borrow is-${h.shares > 0n ? "pre" : "ahead"}${!log && !logErr ? " wait-acts" : ""}`} aria-hidden><span className="sk sk-word" /><span className="sk" /><span className="sk" /></div>}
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

/* ---------- actions on the account: buy or trade, add cash, send, receive ---------- */
function Actions(p: {
  me: Account;
  h: Holdings;
  /** Show the buy/trade button: the one yellow action on the page. */
  trade: boolean;
  label: "Buy" | "Trade";
  onTrade: (amount?: string) => void;
  refresh: () => Promise<unknown>;
  toast: (t: Toast) => void;
  onDone: () => void;
}) {
  const { me, h, trade, label, onTrade, refresh, toast, onDone } = p;
  const [sheet, setSheet] = useState<"send" | "receive" | null>(null);
  const [left, setLeft] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    me.refillsLeft().then((n) => live && setLeft(n)).catch(() => {});
    return () => void (live = false);
  }, [me, busy]);
  const refill = async () => {
    setBusy(true);
    try {
      const hash = await me.refill();
      toast({ kind: "ok", text: "$1,000 cash added", href: txUrl(hash) });
      await refresh();
      onDone();
    } catch (e) {
      toast({ kind: "err", text: explainError(e) });
    } finally {
      setBusy(false);
    }
  };
  const back = useRef<HTMLButtonElement | null>(null);
  return (
    <div className="pf-actions" role="group" aria-label="Account actions">
      {trade && (
        <button className="pf-act cta" onClick={() => onTrade()} aria-label={label === "Buy" ? "Buy sMAG7" : "Trade sMAG7"}>
          <span className="pf-act-ico" aria-hidden><OrbitIcon size={20} /></span>
          <span className="pf-act-label">{label}<span className="pf-wide"> sMAG7</span></span>
        </button>
      )}
      <button className="pf-act" onClick={refill} disabled={busy || left === 0}>
        <span className="pf-act-ico" aria-hidden>{busy ? <LoaderCircle className="spin-ico" size={20} /> : <Plus size={20} />}</span>
        <span className="pf-act-label">Add cash</span>
      </button>
      {h.shares > 0n && (
        <button className="pf-act" onClick={(e) => { back.current = e.currentTarget; setSheet("send"); }} aria-haspopup="dialog">
          <span className="pf-act-ico" aria-hidden><Send size={19} /></span>
          <span className="pf-act-label">Send</span>
        </button>
      )}
      <button className="pf-act" onClick={(e) => { back.current = e.currentTarget; setSheet("receive"); }} aria-haspopup="dialog">
        <span className="pf-act-ico" aria-hidden><QrCode size={19} /></span>
        <span className="pf-act-label">Receive</span>
      </button>
      {sheet && (
        <Sheet mode={sheet} setMode={setSheet} canSend={h.shares > 0n}
          onClose={() => { setSheet(null); back.current?.focus(); }}>
          {sheet === "receive" ? <Receive me={me} big /> : <SendForm me={me} h={h} refresh={refresh} toast={toast} onSent={onDone} />}
        </Sheet>
      )}
    </div>
  );
}

/** Send and Receive, in a modal sheet (a bottom sheet on phones). Escape, the close button, a tap
 * outside and the phone's Back close it; focus goes back to the button that opened it. Opening adds
 * one history entry (same URL), so Back closes the sheet instead of leaving the page; any other close
 * takes that entry back off, so none is left behind. */
function Sheet(p: { mode: "send" | "receive"; setMode: (m: "send" | "receive") => void; canSend: boolean; onClose: () => void; children: ReactNode }) {
  const { mode, setMode, canSend, onClose, children } = p;
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    let pushed = false;
    try {
      history.pushState({ ...(history.state ?? {}), pfSheet: 1 }, "");
      pushed = true;
    } catch {
      /* sandboxed frame: Back keeps its usual meaning */
    }
    const onPop = () => {
      pushed = false;
      ref.current?.close();
    };
    addEventListener("popstate", onPop);
    return () => {
      removeEventListener("popstate", onPop);
      if (pushed && history.state?.pfSheet) history.back();
    };
  }, []);
  return (
    <dialog ref={ref} className="pf-sheet" aria-labelledby="pf-sheet-title" onClose={onClose}
      onClick={(e) => { if (e.target === ref.current) ref.current.close(); }}>
      <div className="pf-sheet-body">
        <div className="pf-sheet-head">
          <h2 id="pf-sheet-title">{mode === "send" ? "Send sMAG7" : "Receive"}</h2>
          <button className="icon-btn" onClick={() => ref.current?.close()} aria-label="Close"><X size={18} /></button>
        </div>
        {canSend && (
          <div className="seg" role="tablist" aria-label="Send or receive">
            <button role="tab" aria-selected={mode === "receive"} className={mode === "receive" ? "on" : ""} onClick={() => setMode("receive")}>
              <QrCode size={16} /> Receive
            </button>
            <button role="tab" aria-selected={mode === "send"} className={mode === "send" ? "on" : ""} onClick={() => setMode("send")}>
              <Send size={16} /> Send
            </button>
          </div>
        )}
        {children}
      </div>
    </dialog>
  );
}

function SendForm(p: { me: Account; h: Holdings; refresh: () => Promise<unknown>; toast: (t: Toast) => void; onSent: () => void }) {
  const { me, h, refresh, toast, onSent } = p;
  const [to, setTo] = useState("");
  const [amt, setAmt] = useState("");
  const [busy, setBusy] = useState(false);
  const v = parse7(amt);
  const valid = StrKey.isValidEd25519PublicKey(to.trim()) || StrKey.isValidContract(to.trim());
  const err = !to ? null : !valid ? "Not a Stellar address" : to.trim() === me.address ? "That's your own address" : v === 0n ? null : v > h.shares ? "Not enough sMAG7" : null;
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
    <div className="send">
      <label className="field">
        <span className="field-ico">{valid ? <Avatar addr={to.trim()} size={22} /> : <Wallet size={18} />}</span>
        <input value={to} onChange={(e) => setTo(e.target.value)} placeholder="Stellar address" aria-label="Address to send to" spellCheck={false} />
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
  );
}

/** Your address as a QR code and text: all local, so it shows offline too. */
function Receive({ me, big = false }: { me: Account; big?: boolean }) {
  return (
    <div className={big ? "receive big" : "receive"}>
      <Qr text={me.address} size={big ? 168 : 112} />
      <div className="receive-id">
        <small>Your testnet address</small>
        <div className="addr-line">
          <code>{big ? me.address.match(/.{1,4}/g)!.join(" ") : short(me.address)}</code>
          <CopyAddress text={me.address} />
        </div>
      </div>
    </div>
  );
}

/** "Copy address", with the result said in a status line (a changed button name is not announced). */
function CopyAddress({ text }: { text: string }) {
  const [state, setState] = useState<"" | "done" | "blocked">("");
  const timer = useRef<number>();
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setState("done");
      clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setState(""), 2000);
    } catch {
      setState("blocked");
    }
  };
  return (
    <>
      <button className="pf-copy" onClick={copy}>
        {state === "done" ? <Check size={16} aria-hidden /> : <Copy size={16} aria-hidden />} {state === "done" ? "Copied" : "Copy address"}
      </button>
      <span className="pf-sr" role="status">{state === "done" ? "Copied" : state === "blocked" ? "Clipboard blocked. Select the address to copy." : ""}</span>
    </>
  );
}

/** Before the first buy: one card, one tap from the order ticket with the amount filled in. */
function FirstBuy({ onTrade }: { onTrade: (amount?: string) => void }) {
  return (
    <div className="card pf-first">
      <h2>Buy your first sMAG7</h2>
      <div className="pf-presets" role="group" aria-label="Amount to buy">
        {[25, 50, 100, 250].map((v) => (
          <button key={v} className={v === 100 ? "pf-preset on" : "pf-preset"} onClick={() => onTrade(String(v))} aria-label={`Review a $${v} buy of sMAG7`}>
            ${v}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Your dollars in each of the seven stocks, through your sMAG7. */
/** The baskets' and single stocks' tokens held: each row opens that product's page. */
/* ---------- activity: one row per trade ---------- */
/** A token's mark with which way it went on its corner. */
function TokenMark({ token, tone, children }: { token: string; tone: string; children: ReactNode }) {
  const p = ofSymbol(token);
  return <span className={`act-ico of ${tone}`}>{p ? <Badge sym={p.key} size={38} /> : <img alt="" src="./smag7.svg" />}<i>{children}</i></span>;
}
/** Rows one after another that say the same thing, told once: three buys of a token in a row are one line that opens. */
function alike(rows: Row[], basket: string): Row[][] {
  const out: Row[][] = [];
  const name = (r: Row) => (r.kind === "trade" && r.state === "filled" ? describe(r, basket).title : null);
  for (const r of rows) {
    const last = out[out.length - 1];
    if (last && name(r) !== null && name(last[0]) === name(r)) last.push(r);
    else out.push([r]);
  }
  return out.flatMap((g) => (g.length > 2 ? [g] : g.map((r) => [r])));
}
type Line = { icon: ReactNode; tone: string; title: string; amount: string; detail?: string; why?: string; quiet?: boolean };
const NB = "\u00a0";
const sm = (v?: bigint, token = "sMAG7") => `${fmt(v ?? 0n, 7, 4)}${NB}${token}`;
/** "GCWA…OEP6" that never breaks at the ellipsis. */
const addr = (a: string) => short(a).replace("…", "\u2060…\u2060");
function describe(row: Row, basket: string): Line {
  const a = row.a;
  if (row.kind === "mix") {
    // A basket of one's own: several stocks ordered together. Dollars in for a buy, dollars out for a sale.
    const buy = !!row.rows[0].order?.buy;
    const filled = row.rows.filter((r) => r.state === "filled");
    const waiting = row.rows.some((r) => r.state === "queued" || r.state === "open");
    const paid = row.rows.reduce((s, r) => s + (r.order?.usd ?? 0n), 0n);
    const got = filled.reduce((s, r) => s + (r.a.usd ?? 0n), 0n);
    if (waiting) return { icon: <Hourglass size={18} />, tone: "b", title: `${buy ? "Buying" : "Selling"}${NB}${basket}`, amount: buy ? usd7(paid) : `${filled.length} of ${row.rows.length}` };
    if (!filled.length) return { icon: <X size={18} />, tone: "n", title: `${buy ? "Buy" : "Sale"} of ${basket} not made`, amount: buy ? usd7(paid) : "", quiet: true };
    return buy
      ? { icon: <ArrowDown size={18} />, tone: "g", title: `Bought${NB}${basket}`, amount: usd7(got) }
      : { icon: <ArrowUp size={18} />, tone: "r", title: `Sold${NB}${basket}`, amount: `+${usd7(got)}` };
  }
  if (row.kind === "trade") {
    const o = row.order ?? a;
    const tk = a.token ?? "sMAG7";
    const side = (a.buy ?? o.buy) ? "Buy" : "Sell";
    const placed = a.buy ? usd7((o.usd ?? a.usd)!) : sm(o.shares ?? a.shares, tk);
    switch (row.state) {
      case "queued":
        return { icon: <Hourglass size={18} />, tone: "b", title: `${side} ${tk}`, amount: placed, detail: "Open order" };
      case "open":
        return { icon: a.buy ? <ArrowDown size={18} /> : <ArrowUp size={18} />, tone: "n", title: `${side} order`, amount: placed };
      case "filled":
        return a.buy
          ? { icon: <ArrowDown size={18} />, tone: "g", title: `Bought${NB}${tk}`, amount: `+${sm(a.shares, tk)}`, detail: `${usd7(a.usd!)} at${NB}$${fmt(a.nav!, 8)}` }
          : { icon: <ArrowUp size={18} />, tone: "r", title: `Sold${NB}${tk}`, amount: `+${usd7(a.usd!)}`, detail: `${sm(a.shares, tk)} at${NB}$${fmt(a.nav!, 8)}` };
      case "cancelled":
        return { icon: <X size={18} />, tone: "n", title: `${side} cancelled`, amount: placed, detail: a.buy ? "Cash returned" : `${tk} returned`, quiet: true };
      case "refunded":
        return { icon: <Undo2 size={18} />, tone: "o", title: `${side} refunded`, amount: placed, why: explainError(`Error(Contract, #${a.reason})`) };
    }
  }
  const fee = a.fee ? { detail: `Fee ${a.fee < 100_000n ? "under $0.01" : usd7(a.fee)}` } : {};
  switch (a.kind) {
    case "cash_in":
      return { icon: <CircleDollarSign size={18} />, tone: "y", title: "Cash added", amount: `+${usd7(a.usd!)}` };
    case "cash_out":
      return { icon: <CircleDollarSign size={18} />, tone: "n", title: "Cash sent", amount: `−${usd7(a.usd!)}`, detail: `to${NB}${addr(a.other!)}` };
    case "lend_in":
      return { icon: <Landmark size={18} />, tone: "p", title: `From the lending${NB}pool`, amount: `+${usd7(a.usd!)}` };
    case "lend_out":
      return { icon: <Landmark size={18} />, tone: "p", title: `To the lending${NB}pool`, amount: `−${usd7(a.usd!)}` };
    case "swap":
      return a.buy
        ? { icon: <ArrowDown size={18} />, tone: "g", title: `Bought${NB}${a.token ?? "sMAG7"}`, amount: `+${sm(a.shares, a.token)}`, detail: `${usd7(a.usd!)} in${NB}the${NB}pool` }
        : { icon: <ArrowUp size={18} />, tone: "r", title: `Sold${NB}${a.token ?? "sMAG7"}`, amount: `+${usd7(a.usd!)}`, detail: `${sm(a.shares, a.token)} in${NB}the${NB}pool` };
    case "bin_add":
      return { icon: <Layers size={18} />, tone: "p", title: "Liquidity added", amount: [a.shares ? sm(a.shares, a.token) : "", a.usd ? usd7(a.usd) : ""].filter(Boolean).join(" + ") };
    case "bin_remove":
      return { icon: <Layers size={18} />, tone: "p", title: "Liquidity removed", amount: [a.shares ? sm(a.shares, a.token) : "", a.usd ? usd7(a.usd) : ""].filter(Boolean).join(" + ") };
    case "lp_add":
      return { icon: <Layers size={18} />, tone: "p", title: "Pool deposit", amount: `−${usd7(a.usd!)}`, ...fee };
    case "lp_remove":
      return { icon: <Layers size={18} />, tone: "p", title: "Pool withdrawal", amount: `+${usd7(a.usd!)}`, ...fee };
    case "send":
      return { icon: <ArrowUpRight size={18} />, tone: "n", title: "Sent", amount: `−${sm(a.shares)}`, detail: `to${NB}${addr(a.other!)}` };
    case "receive":
      return { icon: <ArrowDownLeft size={18} />, tone: "g", title: "Received", amount: `+${sm(a.shares)}`, detail: `from${NB}${addr(a.other!)}` };
    case "post":
      return { icon: <Landmark size={18} />, tone: "p", title: "Locked for loan", amount: sm(a.shares) };
    case "unpost":
      return { icon: <Landmark size={18} />, tone: "p", title: "Back from Blend", amount: sm(a.shares) };
    default:
      return { icon: <HistoryIcon size={18} />, tone: "n", title: a.kind, amount: "" };
  }
}

function ActivityList({ log, err, now, open, acts, basket = "your basket" }: { log: ActivityLog | null; err: boolean; now: number; open: boolean; acts?: [number, number];
  /** The name of the account's own basket, for the rows that bought or sold it. */
  basket?: string }) {
  const [all, setAll] = useState(false);
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  if (err && !log) return <p className="acts-empty muted small">Activity unavailable · Stellar testnet unreachable</p>;
  if (!log)
    return (
      <ul className="acts acts-wait" aria-busy="true" aria-label="Reading activity" style={acts ? ({ ["--rows" as string]: acts[0], ["--days" as string]: acts[1] }) : undefined}>
        {Array.from({ length: Math.max(2, Math.min(6, acts?.[0] ?? 3)) }, (_, i) => (
          <li key={i} className="act-sk" aria-hidden><span className="sk sk-dot" /><span className="sk sk-word" /><span className="sk sk-num" /></li>
        ))}
      </ul>
    );
  if (log.items.length === 0)
    return (
      <div className="acts-empty">
        <span className="act-ico"><HistoryIcon size={18} /></span>
        <span className="muted small">{log.complete ? "No activity yet." : "No activity in the available ledger history. Earlier transactions may be missing."}</span>
      </div>
    );
  const rows = bundle(trades(log.items, open));
  // The newest few to begin with; the rest when asked for.
  const shown = all ? 40 : 6;
  const days = byDay(rows.slice(0, shown), (x) => x.a.at, now);
  const names = new Set<string>();
  const one = (row: Row, day: string, inside = false) => {
    const a = row.a;
    const d = describe(row, basket);
    // A basket's row opens the one transaction that placed all its orders.
    const tx = row.kind === "mix" ? row.rows[0].order!.tx : a.tx;
    const when = day === "Today" ? `${age(now - a.at)} ago` : nyClock(a.at);
    let name = `${d.title}, ${d.amount}${d.detail ? `, ${d.detail}` : ""}${d.why ? `, ${d.why}` : ""}, ${day === "Today" ? when : `${day} ${when}`}`;
    if (names.has(name)) name += `, ${a.tx.slice(0, 6)}`;
    names.add(name);
    return (
      <li key={a.id} className={[d.quiet && "quiet", inside && "in"].filter(Boolean).join(" ") || undefined}>
        <a className="act-row" href={txUrl(tx)} target="_blank" rel="noreferrer" aria-label={`${name}. View transaction`}>
          {row.kind === "trade" || a.kind === "swap" ? <TokenMark token={a.token ?? "sMAG7"} tone={d.tone}>{d.icon}</TokenMark> : <span className={`act-ico ${d.tone}`}>{d.icon}</span>}
          <span className="act-main">
            <b>{d.title}</b>
          </span>
          <span className="act-amt">
            <b className={d.amount.startsWith("+") ? "up" : d.quiet ? "struck" : ""}>{d.amount}</b>
          </span>
          <span className="act-go" aria-hidden><ExternalLink size={14} /></span>
          {d.why && <small className="act-why">{d.why}</small>}
        </a>
      </li>
    );
  };
  return (
    <>
      {(err || (all && (!log.complete || rows.length > 40))) && (
        <p className="acts-note muted small" role="status">
          {err ? "Refresh failed. Showing the last available activity." : rows.length > 40 ? "Showing the 40 most recent entries." : "Earlier transactions may be missing."}
        </p>
      )}
      {days.map((g) => (
        <div className="act-day" key={g.label}>
          <h3>{g.label}</h3>
          <ul className="acts">
            {alike(g.rows, basket).map((same) => {
              if (same.length === 1) return one(same[0], g.label);
              const a = same[0].a, d = describe(same[0], basket), id = a.id, on = opened.has(id);
              const usd = same.reduce((n, r) => n + (r.a.usd ?? 0n), 0n), shares = same.reduce((n, r) => n + (r.a.shares ?? 0n), 0n);
              const amount = a.buy ? `+${sm(shares, a.token)}` : `+${usd7(usd)}`;
              return (
                <Fragment key={`${id} all`}>
                  <li>
                    <button className="act-row" aria-expanded={on} aria-label={`${d.title}, ${same.length} times, ${amount}`} onClick={() => setOpened((was) => { const next = new Set(was); if (!next.delete(id)) next.add(id); return next; })}>
                      <TokenMark token={a.token ?? "sMAG7"} tone={d.tone}>{d.icon}</TokenMark>
                      <span className="act-main"><b>{d.title}<span className="act-many">× {same.length}</span></b></span>
                      <span className="act-amt"><b className="up">{amount}</b></span>
                      <span className="act-go" aria-hidden><ChevronDown size={16} /></span>
                    </button>
                  </li>
                  {on && same.map((r) => one(r, g.label, true))}
                </Fragment>
              );
            })}
          </ul>
        </div>
      ))}
      {!all && rows.length > shown && <button type="button" className="acts-more" onClick={() => setAll(true)}>All activity</button>}
    </>
  );
}

/* ---------- reading balances: the page's own cards, in the shape this account had last time ---------- */
/** Seconds since this account's read began have passed `ms` (so a skeleton that remounts keeps its place in time). */
function useAfter(ms: number, since: number) {
  const [past, setPast] = useState(() => performance.now() - since > ms);
  useEffect(() => {
    if (past) return;
    const t = setTimeout(() => setPast(true), Math.max(0, ms - (performance.now() - since)));
    return () => clearTimeout(t);
  }, [ms, since, past]);
  return past;
}
/** What the skeleton says while it waits: nothing for 2 s, then that it is connecting, then that the
 * testnet is slow (the app's own slow signal, or 8 s here). */
function useWaitNote(since: number, slow: boolean) {
  const talk = useAfter(2000, since);
  const late = useAfter(8000, since);
  return slow || late ? "Stellar testnet is slow · still trying" : talk ? "Connecting to Stellar testnet…" : null;
}

/** When a kept glass was last put on the page. */
let stood = -Infinity;
function Loading({ shape, acts, known = true, last = null, glass = null, since = 0, slow = false }: { shape: Shape; acts?: [number, number]; known?: boolean; last?: Saved | null; glass?: Position[] | null; since?: number; slow?: boolean }) {
  const sk = (c: string) => <span className={`sk ${c}`} />;
  // A slow read is never silent: after 2 s one line says what is happening.
  const note = useWaitNote(since, slow);
  const narrow = useNarrow(TIGHT);
  const [path, go] = useState<string[]>([]);
  // The app's own wait and this page's are two: the second takes over a glass that is full already.
  const [again] = useState(() => performance.now() - stood < 10_000);
  useEffect(() => { if (glass) stood = performance.now(); }, [glass]);
  return (
    <div className="grid portfolio-grid pf-loading" role="status" aria-busy="true" aria-label="Reading balances">
      <PageHead />
      <section className="main">
        <div className="card worth">
          <div className="worth-num">
            {/* the total saved on this device stands in at once, muted, its time on the label's line */}
            <span className={`worth-label${!last && note ? " sk-note" : ""}`}>{last ? <>As of {nyTime(last.at)}{NB}·{NB}reading</> : note ?? "Account value"}</span>
            {last ? <b className="pf-stale-num">{money(usd7(BigInt(last.total)))}</b> : sk("sk-big")}
          </div>
          <div className="pf-actions" aria-hidden>
            {[...Array(shape.under ? 4 : 3)].map((_, i) => (
              <span className={`pf-act sk-act ${i === 0 ? "lead" : ""}`} key={i}>
                <span className="pf-act-ico" /><span className="pf-act-label">{sk("sk-word")}</span>
              </span>
            ))}
          </div>
          {last && glass ? <PfGlass all={glass} narrow={narrow} path={path} go={go} standing={again} /> : shape.rows > 0 && <div className="pg pg-wait" data-few={shape.rows < 3 ? "" : undefined} aria-hidden>{sk("")}</div>}
        </div>
        <div className="card acts-card">
          <div className="head"><span className="head-ico" /><h2>Activity</h2></div>
          <div className="center-pad acts-wait" style={acts ? ({ ["--rows" as string]: acts[0], ["--days" as string]: acts[1] }) : undefined} />
        </div>
      </section>
      <aside className="side">
        {shape.order && <div className="card order pf-sk-order" />}
        {shape.first && (
          <div className="card pf-first">
            {/* no saved shape on this device: nothing is known yet, so the card says nothing */}
            {known ? <h2>Buy your first sMAG7</h2> : <h2>{sk("sk-word")}</h2>}
            <div className="pf-presets">{[0, 1, 2, 3].map((i) => <span key={i} className="sk sk-preset" />)}</div>
            {known ? <small>Seven stocks, equal weight. You review first.</small> : <small>{sk("sk-word")}</small>}
          </div>
        )}
        {shape.borrow !== "none" && <div className={`card borrow pf-sk-borrow is-${shape.borrow} ${shape.borrow === "loan" ? "has-debt" : "wait-acts"}`} />}
      </aside>
    </div>
  );
}

/** Before the first read: with an account saved on this device, the balance page's cards; without
 * one, the welcome card. `bare`: already inside the page's main element. */
export function PortfolioSkeleton({ signedIn, bare = false, since = 0, slow = false }: { signedIn: boolean; bare?: boolean; since?: number; slow?: boolean }) {
  const addr = signedIn ? lastAddr() : null;
  useEffect(() => {
    // The market read comes first; start the loan's and the holdings' now so they do not wait behind it.
    if (addr) { void readLoanOnce(addr); readAhead(addr); }
  }, [addr]);
  const saved = recall(addr);
  const note = useWaitNote(since, slow);
  const body = <Loading shape={saved?.shape ?? NEW_SHAPE} acts={saved?.acts} known={!!saved} last={saved} glass={recallGlass(addr)} since={since} slow={slow} />;
  if (bare) return body;
  return (
    <main className="view" aria-busy="true" aria-label="Loading">
      {signedIn ? body : (
        <section className="welcome-account pf-sk-welcome pf-loading">
          <div className="account-copy">
            <h1>Your portfolio</h1>
            {note ? <p className="sk-note sk-row" role="status">{note}</p> : <span className="sk sk-row" />}
            <span className="sk sk-btn" />
          </div>
        </section>
      )}
    </main>
  );
}

/** Stellar testnet unreachable: the page title, the last balance read on this device (marked as such,
 * with the time it was read), the app's offline notice (`children`: Practice and Retry), and the
 * address to receive on. No network needed. */
export function PortfolioOffline({ me, children }: { me: Account | null; children: ReactNode }) {
  const last = me ? recall(me.address) : null;
  return (
    <main className="view">
      <div className={me ? "grid portfolio-grid pf-offline" : "portfolio-grid pf-offline solo"}>
        <PageHead>{me && !last && <p>Balances need Stellar testnet. Your account stays on this device.</p>}</PageHead>
        <section className="main">
          {last ? (
            <div className="card worth pf-stale">
              <div className="worth-num">
                <h2 className="worth-label">Account value</h2>
                <b>{money(usd7(BigInt(last.total)))}</b>
                <span className="pf-stale-at"><CloudOff size={14} /> As of {nyTime(last.at)}</span>
              </div>
              {children}
            </div>
          ) : children}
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
