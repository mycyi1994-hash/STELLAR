// The app shell: five tabs (Market, Portfolio, Guard, Pool, Studio), the header, the bottom tab bar on
// phones, and the state every tab shares. Prices are Chainlink's (history from
// web/public/history.json, the live point from the vault); balances, orders, fills and your
// activity are read from the contracts and their events.
import { lazy, Suspense, ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { Boundary } from "./Boundary";
import { Play, Code2, Scale, Shapes, Check, CircleDollarSign, ExternalLink, Hourglass, Layers, LoaderCircle, Orbit as OrbitIcon, RefreshCw, Server, ShieldCheck, TrendingUp, Wallet, X } from "lucide-react";
import * as acct from "./account";
import type { Account } from "./account";
import { ActivityLog, C, Fill, Holdings, Market, contractUrl, explainError, fmt, readActivity, readHoldings, readMarket, usd7 } from "./chain";
import { GuardTab } from "./guard";
import { History, Range, Toast, guard, loadHistory } from "./lib";
import { Lights, PriceView, Stocks, Tape } from "./market";
import { Portfolio } from "./portfolio";
import { PoolTab } from "./pool";
import { Onboard, Trade, notifyFill } from "./trade";
import { AccountChip, Skeleton, StatusPill } from "./ui";
import { Donut } from "./viz";

import Planet from "./Planet";
import { Archive } from "./Archive";

const Studio = lazy(() => import("./Studio"));

type Tab = "studio" | "market" | "portfolio" | "guard" | "pool";
const TABS: { id: Tab; label: string; icon: ReactNode }[] = [
  { id: "market", label: "Market", icon: <TrendingUp size={20} /> },
  { id: "portfolio", label: "Portfolio", icon: <Wallet size={20} /> },
  { id: "guard", label: "Guard", icon: <ShieldCheck size={20} /> },
  { id: "pool", label: "Pool", icon: <Layers size={20} /> },
  { id: "studio", label: "Studio", icon: <Shapes size={20} /> },
];
const tabOf = (h: string): Tab => (h.startsWith("#studio/") ? "studio" : TABS.some((t) => `#${t.id}` === h) ? (h.slice(1) as Tab) : "market");

export function App() {
  const [tab, setTabState] = useState<Tab>(() => tabOf(location.hash));
  const [m, setM] = useState<Market | null>(null);
  const [mErr, setMErr] = useState<string | null>(null);
  const [me, setMe] = useState<Account | null>(null);
  const [h, setH] = useState<Holdings | null>(null);
  const [log, setLog] = useState<ActivityLog | null>(null);
  const [logErr, setLogErr] = useState(false);
  const [hist, setHist] = useState<History | null>(null);
  const [range, setRange] = useState<Range>("1W");
  const [focus, setFocus] = useState<string | null>(null);
  const [toast, setToast] = useState<Toast>(null);
  const [done, setDone] = useState<Fill | null>(null);
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));

  const setTab = useCallback((t: Tab) => {
    if (t === "studio" && tabOf(location.hash) === t) { location.hash = "studio"; return; }
    setTabState(t);
    history.replaceState(null, "", t === "market" ? location.pathname : `#${t}`);
    scrollTo({ top: 0 });
  }, []);
  useEffect(() => {
    const on = () => setTabState(tabOf(location.hash));
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);

  const marketRequest = useRef(0);
  const loadMarket = useCallback(async () => {
    const id = ++marketRequest.current;
    try {
      let timeout: number | undefined;
      const deadline = new Promise<never>((_,reject)=>{
        timeout=window.setTimeout(()=>reject(new Error("Market read timed out")),9000);
      });
      const x = await Promise.race([readMarket(),deadline]).finally(()=>clearTimeout(timeout));
      if (id !== marketRequest.current) return null;
      setM(x);
      setMErr(null);
      return x;
    } catch (e) {
      if (id !== marketRequest.current) return null;
      console.warn("market read failed:", explainError(e));
      setMErr(explainError(e));
      return null;
    }
  }, []);
  const loadLog = useCallback(async () => {
    if (!me) return;
    try {
      setLog(await readActivity(me.address));
      setLogErr(false);
    } catch (e) {
      console.warn("activity read failed:", explainError(e));
      setLogErr(true);
    }
  }, [me]);

  // An order that disappears filled (a new fill of ours), was refunded, or was cancelled.
  const hRef = useRef<Holdings | null>(null);
  const mRef = useRef<Market | null>(null);
  mRef.current = m;
  const lastFill = useRef<bigint>(-1n);
  const settling = useRef(false);
  const meRequest = useRef(0);
  const loadMe = useCallback(async () => {
    if (!me) return;
    const id = ++meRequest.current;
    let next: Holdings;
    try {
      next = await readHoldings(me.address);
    } catch (e) {
      console.warn("balance read failed, keeping the last one:", explainError(e));
      return;
    }
    // A slower, older read must not bring back an order that a newer read saw filled.
    if (id !== meRequest.current) return;
    const prev = hRef.current;
    hRef.current = next;
    // Anyone may settle: if this order's price has arrived, fill it now instead of waiting for the
    // relayer's next tick. The fee account pays; a race with the relayer just finds nothing to fill.
    if (next.order && next.ready && !settling.current) {
      settling.current = true;
      me.settle()
        .catch(() => "")
        .finally(() => (settling.current = false));
    }
    if (!prev?.order && next.order) lastFill.current = mRef.current?.fills.find((f) => f.user === me.address)?.at ?? -1n;
    if (prev?.order && !next.order) {
      // The fill and the order's removal land in one transaction: read the fills before showing it.
      const mk = await loadMarket();
      const mine = mk?.fills.find((f) => f.user === me.address);
      if (mine && mine.at !== lastFill.current) {
        lastFill.current = mine.at;
        setDone(mine);
        notifyFill(mine);
        void loadLog();
      } else {
        const l = await readActivity(me.address).catch(() => null);
        if (l) {
          setLog(l);
          const last = l.items.find((i) => i.kind === "fill" || i.kind === "refund" || i.kind === "cancel");
          if (last?.kind === "refund") setToast({ kind: "err", text: `Refunded · ${explainError(`Error(Contract, #${last.reason})`)}` });
        }
      }
    }
    setH(next);
  }, [me, loadMarket, loadLog]);

  useEffect(() => {
    loadMarket();
    const t = setInterval(loadMarket, 10_000);
    return () => clearInterval(t);
  }, [loadMarket]);
  useEffect(() => {
    loadHistory().then(setHist);
    const t = setInterval(() => loadHistory().then((x) => x && setHist(x)), 15 * 60_000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    acct.restore().then(setMe).catch(() => null);
  }, []);
  useEffect(() => {
    setLog(null);
    loadLog();
  }, [loadLog]);
  const hasOrder = !!h?.order;
  useEffect(() => {
    loadMe();
    const t = setInterval(loadMe, hasOrder ? 4_000 : 15_000);
    return () => clearInterval(t);
  }, [loadMe, hasOrder]);
  useEffect(() => {
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), toast.kind === "err" ? 7000 : 4000);
    return () => clearTimeout(t);
  }, [toast]);
  useEffect(() => {
    document.title = tab === "studio" ? "Studio · Orbit7" : m ? `$${fmt(m.nav.nav, 8)} · sMAG7 · Orbit7` : "Orbit7";
  }, [m, tab]);

  const refresh = useCallback(async () => {
    await Promise.all([loadMarket(), loadMe()]);
    void loadLog();
  }, [loadMarket, loadMe, loadLog]);
  // One failed poll keeps the last read on screen; the archive takes over only once the last good
  // read is more than 45 s old (four missed polls), so a brief RPC hiccup does not swap the page.
  const offline = !m || now - m.now > 45;
  const g = m && !offline ? guard(m) : null;
  const forget = () => {
    acct.forget();
    setMe(null);
    hRef.current = null;
    setH(null);
    setLog(null);
  };
  const started = (a: Account) => {
    setMe(a);
    setToast({ kind: "ok", text: "$1,000 ready" });
  };

  const trade = m && g && me ? <Trade m={m} g={g} me={me} h={h} now={now} refresh={refresh} toast={setToast} done={done} clearDone={() => setDone(null)} /> : null;
  const onboard = (compact: boolean, inline = false, embedded = false) => (m && g ? <Onboard m={m} g={g} onDone={started} toast={setToast} compact={compact} inline={inline} embedded={embedded} /> : null);

  return (
    <div className="app">
      <header className="top">
        <a className="brand" href="./" aria-label="Orbit7">
          <img src="./logo.svg" alt="" width={28} height={28} />
          <span>Orbit7</span>
        </a>
        <nav className="tabs" aria-label="Sections">
          {TABS.map((t) => (
            <button key={t.id} aria-label={t.label} className={tab === t.id ? "on" : ""} aria-current={tab === t.id ? "page" : undefined} onClick={() => setTab(t.id)}>
              {t.icon}
              <span>{t.label}</span>
            </button>
          ))}
        </nav>
        <a className="demo-link" href="#demo" title="Practice with $1,000 in a simulation. No wallet."><Play size={13} fill="currentColor"/> Demo</a>
        {g && <StatusPill g={g} now={now} onClick={() => setTab("guard")} hidden={tab === "guard"} />}
        {me && <AccountChip me={me} onForget={forget} />}
      </header>

      {tab === "studio" && <Boundary area="studio"><Suspense fallback={<Skeleton />}><Studio market={offline ? null : m} account={me} onboard={onboard(true, true)} /></Suspense></Boundary>}
      {tab === "market" && (
        <main className="view grid">
          <section className="main">
            {m && g ? <>
              <PriceView m={m} hist={hist} range={range} setRange={setRange} focus={focus} setFocus={setFocus} me={me?.address} now={now}/>
              <Lights m={m} g={g} now={now} onOpen={() => setTab("guard")}/>
              <Stocks m={m} hist={hist} range={range} focus={focus} setFocus={setFocus} now={now}/>
            </> : <Archive history={hist} range={range} setRange={setRange} retry={loadMarket} error={!!mErr || !!m}/>}
          </section>
          <aside className="side">
            {me && m && g ? <>
              <HoldingsMini m={m} h={h} onOpen={() => setTab("portfolio")}/>
              {trade}
            </> :
              <section className="card welcome">
                <Planet/>
                <h1>Seven stocks. <span>One token.</span></h1>
                <div className="welcome-gift" title="Test USDC on Stellar testnet">
                  <CircleDollarSign size={20} /> <b>$1,000</b> <span>USDC</span>
                </div>
                {g ? onboard(false, false, true) : <>
                  <a className="cta" href="#demo"><Play size={16} fill="currentColor"/> Try with $1,000</a>
                  <small>Simulation · No wallet needed</small>
                </>}
              </section>}
            <nav className="card shortcuts" aria-label="Explore Orbit7">
              <a href="#studio/proof" aria-label="Proof center" title="Proof center"><ShieldCheck/><span>Proof</span></a>
              <a href="#studio/risk" aria-label="LP risk simulator" title="LP risk simulator"><Scale/><span>LP risk</span></a>
              <a href="#studio/sdk" aria-label="Developer hub" title="Developer hub"><Code2/><span>API</span></a>
              <a href="#studio/lab" aria-label="Demo lab" title="Demo lab"><Shapes/><span>Lab</span></a>
            </nav>
            {m && g && <Tape fills={m.fills} me={me?.address} now={now}/>}
          </aside>
        </main>
      )}
      {tab !== "studio" && tab !== "market" && offline && (!mErr && !m ? <Skeleton/> :
        <div className="card center error">
          <Server size={28} />
          <p>Stellar testnet unreachable</p>
          <a href="#demo">Open the offline demo</a>
          <button className="ghost" onClick={loadMarket} aria-label="Retry"><RefreshCw size={18} /></button>
        </div>
      )}
      {tab !== "studio" && tab !== "market" && m && g && (
        <main key={tab} className="view">
          {tab === "portfolio" &&
            (me ? (
              <Portfolio m={m} me={me} h={h} log={log} logErr={logErr} reloadLog={loadLog} now={now} refresh={refresh} toast={setToast} trade={trade} />
            ) : (
              <div className="solo">{onboard(false)}</div>
            ))}
          {tab === "guard" && <GuardTab m={m} g={g} hist={hist} now={now} />}
          {tab === "pool" && <PoolTab m={m} me={me} h={h} now={now} refresh={refresh} toast={setToast} onChange={loadLog} start={onboard(true)} />}
        </main>
      )}

      <footer className="foot">
        <span>Testnet · Circle test USDC · not shares · prices by Chainlink</span>
        <a href={contractUrl(C.vault)} target="_blank" rel="noreferrer" aria-label="Vault contract" title="Vault contract">
          <ExternalLink size={14} />
        </a>
      </footer>

      <nav className="tabbar" aria-label="Sections">
        {TABS.map((t) => (
          <button key={t.id} aria-label={t.label} className={tab === t.id ? "on" : ""} aria-current={tab === t.id ? "page" : undefined} onClick={() => setTab(t.id)}>
            {t.icon}
            <span>{t.label}</span>
            {t.id === "portfolio" && h?.order && <i className="badge-dot" />}
          </button>
        ))}
      </nav>

      {toast && (
        <div className={`toast ${toast.kind}`} role="status">
          {toast.kind === "ok" ? <Check size={18} /> : <X size={18} />}
          <span>{toast.text}</span>
          {toast.href && (
            <a href={toast.href} target="_blank" rel="noreferrer" aria-label="View transaction" title="View transaction">
              <ExternalLink size={16} />
            </a>
          )}
        </div>
      )}
    </div>
  );
}

/** Your total and the seven stocks inside it, on the Market tab. Opens the Portfolio tab. */
function HoldingsMini({ m, h, onOpen }: { m: Market; h: Holdings | null; onOpen: () => void }) {
  if (!h)
    return (
      <div className="card center small-card">
        <LoaderCircle className="spin-ico" size={22} />
      </div>
    );
  const value = (h.shares * m.nav.nav) / 100_000_000n;
  const pending = h.order ? (h.order.buy ? h.order.amount : (h.order.amount * m.nav.nav) / 100_000_000n) : 0n;
  const total = h.usd + value + pending + h.lpValue;
  return (
    <button className="card hold" onClick={onOpen} aria-label="Open portfolio">
      <Donut parts={m.components.map((c) => ({ sym: c.symbol, w: c.weight_bps }))} dim={h.shares === 0n} size={64} />
      <div className="hold-split">
        <span className="muted small">
          <Wallet size={14} /> Total
        </span>
        <b className="hold-total">{usd7(total)}</b>
        <span className="hold-line">
          <span title="sMAG7">
            <OrbitIcon size={14} /> {usd7(value)}
          </span>
          <span title="USDC">
            <CircleDollarSign size={14} /> {usd7(h.usd)}
          </span>
          {pending > 0n && (
            <span title="In your open order">
              <Hourglass size={14} /> {usd7(pending)}
            </span>
          )}
        </span>
      </div>
    </button>
  );
}
