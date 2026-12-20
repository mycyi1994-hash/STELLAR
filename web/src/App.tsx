// The app shell: five tabs (Market, Portfolio, Guard, Pool, Studio), the header, the bottom tab bar on
// phones, and the state every tab shares. Prices come from Coinbase, Binance and Arbitrum, checked
// by the guard (history from web/public/history.json, the live point from the vault); balances,
// orders, fills and your activity are read from the contracts and their events.
import { lazy, Suspense, ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Boundary } from "./Boundary";
import { CircleAlert, Play, Shapes, Check, ExternalLink, KeyRound, Layers, LoaderCircle, RefreshCw, Server, ShieldCheck, TrendingUp, Wallet, X } from "lucide-react";
import * as acct from "./account";
import type { Account } from "./account";
import { ActivityLog, C, Fill, Holdings, Market, NAMES, contractUrl, explainError, fmt, readActivity, readHoldings, readMarket } from "./chain";
import { GuardOffline, GuardSkeleton, GuardTab } from "./guard";
import { History, gapLimit, Range, Toast, guard, loadHistory } from "./lib";
import { marketNotice } from "./marketStatus";
import { GuardNotice, ProofLink } from "./MarketIntro";
import { intentAmount, peekIntent, practiced } from "./handover";
import { readBuyPreset } from "./buyPreset";
import { Position, PriceView, Stats, Stocks } from "./market";
import { Portfolio, PortfolioOffline, PortfolioSkeleton, PortfolioWelcome } from "./portfolio";
import { PoolOffline, PoolSkeleton, PoolTab } from "./pool";
import { Onboard, OnboardWait, StartPanel, Trade, WaitPanel, notifyFill } from "./trade";
import { AccountChip, Skeleton } from "./ui";
import { ThemeToggle } from "./theme";

import { Archive } from "./Archive";
// App styles load with the app chunk, not on Home or Practice.
import "./app.css";
import "./market.css";
import "./tabs/market.css";
import "./tabs/portfolio.css";
import "./tabs/guard.css";
import "./tabs/pool.css";

const Studio = lazy(() => import("./Studio"));

type Tab = "studio" | "market" | "portfolio" | "guard" | "pool";
/** The seven stocks from the stored history, for the waiting ticket's split (no weights: it shows dashes). */
const archived = (h: History | null) => Object.keys(h?.prices ?? NAMES).map((symbol) => ({ symbol, weight_bps: 0 })) as unknown as Market["components"];
const TABS: { id: Tab; label: string; icon: ReactNode }[] = [
  { id: "market", label: "Market", icon: <TrendingUp size={20} /> },
  { id: "portfolio", label: "Portfolio", icon: <Wallet size={20} /> },
  { id: "guard", label: "Guard", icon: <ShieldCheck size={20} /> },
  { id: "pool", label: "Pool", icon: <Layers size={20} /> },
  { id: "studio", label: "Studio", icon: <Shapes size={20} /> },
];
/** The tab a route names, read by its first part and in any case: "#guard/", "#Guard" and "#guard/x"
 * open Guard. Anything unknown opens Market. */
const tabOf = (h: string): Tab => {
  const first = h.slice(1).toLowerCase().split("/")[0];
  return TABS.some((t) => t.id === first) ? (first as Tab) : "market";
};
/** A route that only reached its tab by that loose reading is rewritten to the tab's own, so the
 * address bar, the highlighted tab and the page agree. Studio and Market's sub-routes are left to them. */
function canonRoute() {
  const h = location.hash, t = tabOf(h);
  if (t === "studio" ? /^#studio(\/|$)/.test(h) : h === `#${t}` || h.startsWith("#market/")) return;
  // Studio: the page name is lowercased, anything after it (a contract id) is kept as typed.
  const studio = () => { const [page = "", ...rest] = h.slice(8).split("/"); return ["#studio", page.toLowerCase(), ...rest].filter((x, i) => i < 2 || x !== "").join("/").replace(/\/$/, ""); };
  history.replaceState(history.state, "", t === "studio" ? studio() : `#${t}`);
}

export function App() {
  const [tab, setTabState] = useState<Tab>(() => tabOf(location.hash));
  // The route itself, for what depends on a Studio sub-page (the footer's Proof center link).
  const [route, setRoute] = useState(location.hash);
  useLayoutEffect(() => { canonRoute(); setRoute(location.hash); }, []);
  const [m, setM] = useState<Market | null>(null);
  const [mErr, setMErr] = useState<string | null>(null);
  // The 20 s notice while a read is still running: the testnet is slow, not gone.
  const [mSlow, setMSlow] = useState(false);
  // The account saved on this device, read from storage before the first paint (no network):
  // undefined while a passkey account is still being connected, null when there is none.
  const [me, setMe] = useState<Account | null | undefined>(acct.restoreNow);
  const [h, setH] = useState<Holdings | null>(null);
  // For the first seconds a signed-in account's holdings decide which card heads the side column
  // (ticket or open order): what sits under it stays invisible until then, so it never jumps.
  const [sideGate, setSideGate] = useState(true);
  const sideRef = useRef<HTMLElement>(null);
  const [sideLock, setSideLock] = useState<number | null>(null);
  const lockPending = useRef(false);
  useEffect(() => {
    const t = setTimeout(() => {
      lockPending.current = true;
      setSideGate(false);
    }, 8_000);
    return () => clearTimeout(t);
  }, []);
  useEffect(() => {
    if (sideLock === null) return;
    const free = () => setSideLock(null);
    // click, not pointerdown: a touch that starts a scroll must not collapse the card under the finger
    addEventListener("click", free, { once: true });
    addEventListener("keydown", free, { once: true });
    return () => { removeEventListener("click", free); removeEventListener("keydown", free); };
  }, [sideLock]);
  // The gate opens with the holdings still unknown: hold the side head's height from here on.
  useLayoutEffect(() => {
    if (sideGate || !lockPending.current) return;
    lockPending.current = false;
    if (!me || (h && m)) return;
    const head = sideRef.current?.firstElementChild as HTMLElement | null;
    if (head) setSideLock(head.offsetHeight);
  }, [sideGate, me, h, m]);
  const [log, setLog] = useState<ActivityLog | null>(null);
  const [logErr, setLogErr] = useState(false);
  const [hist, setHist] = useState<History | null>(null);
  const [histFailed, setHistFailed] = useState(false);
  const [range, setRange] = useState<Range>("1W");
  const [focus, setFocus] = useState<string | null>(null);
  const [toast, setToast] = useState<Toast>(null);
  // A pointer or focus on the toast holds it until it leaves (WCAG 2.2.1), then the full time runs again.
  const [toastHold, setToastHold] = useState(false);
  const [done, setDone] = useState<Fill | null>(null);
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  // Practice's amount first, then the preset picked on Home, else $100.
  const [draft, setDraft] = useState(() => (peekIntent() ? intentAmount() : readBuyPreset() ?? "100"));

  const setTab = useCallback((t: Tab) => {
    if (t === "studio" && tabOf(location.hash) === t) { location.hash = "studio"; return; }
    setTabState(t);
    if (t === "market") setFocus(null); // tapping Market again returns to the index
    setSideLock(null);
    // A new history entry per tab, so the browser's and Android's Back step through the tabs
    // instead of leaving the app (Back fires hashchange, which sets the tab below).
    if (location.hash !== `#${t}`) history.pushState(null, "", `#${t}`);
    setRoute(location.hash);
    scrollTo({ top: 0 });
  }, []);
  useEffect(() => {
    const on = () => {
      canonRoute();
      setTabState(tabOf(location.hash));
      setRoute(location.hash);
      window.scrollTo(0, 0);
    };
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);

  // A passkey account is checked on chain once (its session may have ended). A failed check keeps
  // the stored account and tries again: every 5 s and after each good market read. Only repeated
  // failures while the network answers give up on an account that never connected.
  const checkMe = useRef(me === undefined || me?.kind === "passkey");
  const checking = useRef(false);
  const misses = useRef(0);
  const restoreMe = useCallback(async (online = false) => {
    if (!checkMe.current || checking.current) return;
    checking.current = true;
    try {
      const a = await acct.restore();
      checkMe.current = false;
      setMe((prev) => (a && prev && prev.kind === a.kind && prev.address === a.address ? prev : a));
    } catch (e) {
      console.warn("account restore failed, retrying:", explainError(e));
      if (online && ++misses.current >= 6) {
        checkMe.current = false;
        setMe((prev) => prev ?? null);
      }
    } finally {
      checking.current = false;
    }
  }, []);
  useEffect(() => {
    void restoreMe();
    const t = setInterval(() => void restoreMe(), 5_000);
    return () => clearInterval(t);
  }, [restoreMe]);

  const marketRequest = useRef(0);
  // A slow testnet read can outlast the 10 s poll: the poll skips while one runs. After 20 s the
  // offline notice shows, but the read keeps going and its late answer still lands.
  const marketBusy = useRef(0);
  // The newest read that landed (a slow older read still lands if nothing newer has), and when.
  const marketApplied = useRef(0);
  const marketAt = useRef(0);
  // When the first read of this visit first failed: quiet retries stop 6 s after it.
  const marketFirstFail = useRef(0);
  const loadMarket = useCallback(async () => {
    const id = ++marketRequest.current;
    const started = Date.now();
    marketBusy.current = started;
    const slow = window.setTimeout(() => {
      if (marketAt.current < started) { setMErr(explainError(new Error("Market read timed out"))); setMSlow(true); }
    }, 20_000);
    try {
      const x = await readMarket().finally(() => clearTimeout(slow));
      if (id < marketApplied.current) return null;
      marketApplied.current = id;
      marketAt.current = Date.now();
      setM(x);
      setMErr(null);
      setMSlow(false);
      void restoreMe(true);
      return x;
    } catch (e) {
      if (id !== marketRequest.current || marketAt.current > started) return null;
      if (!marketAt.current) {
        marketFirstFail.current ||= started;
        if (Date.now() - marketFirstFail.current < 6_000) { window.setTimeout(() => void loadMarketRef.current(), 1500); return null; }
      }
      console.warn("market read failed:", explainError(e));
      setMErr(explainError(e));
      setMSlow(false);
      return null;
    } finally {
      if (id === marketRequest.current) marketBusy.current = 0;
    }
  }, [restoreMe]);
  const loadMarketRef = useRef(loadMarket);
  loadMarketRef.current = loadMarket;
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
  // A slow balance read can outlast the poll: the poll skips while one runs. It holds the read's start
  // time; a read that never answers frees the poll after 45 s, and the newest read to land is applied.
  const meBusy = useRef(0);
  const meApplied = useRef(0);
  // The account the page shows now, and when its first balance read began (page load for a restored one).
  const meAddr = useRef<string | undefined>(me?.address);
  const meSince = useRef(0);
  if (meAddr.current !== me?.address) { meAddr.current = me?.address; meSince.current = performance.now(); }
  const loadMe = useCallback(async () => {
    if (!me) return;
    const id = ++meRequest.current;
    let next: Holdings;
    meBusy.current = Date.now();
    try {
      next = await readHoldings(me.address);
      if (meAddr.current !== me.address) return;
    } catch (e) {
      console.warn("balance read failed, keeping the last one:", explainError(e));
      return;
    } finally {
      if (id === meRequest.current) meBusy.current = 0;
    }
    // A slower, older read must not bring back an order that a newer read saw filled.
    if (id < meApplied.current) return;
    meApplied.current = id;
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
    const t = setInterval(() => { if (Date.now() - marketBusy.current >= 25_000) loadMarket(); }, 10_000);
    return () => clearInterval(t);
  }, [loadMarket]);
  useEffect(() => {
    loadHistory().then((x) => { setHist(x); setHistFailed(!x); });
    const t = setInterval(() => loadHistory().then((x) => x && setHist(x)), 15 * 60_000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    setLog(null);
    loadLog();
  }, [loadLog]);
  // A failed activity read tries again on each good market read (every 10 s while the RPC answers).
  useEffect(() => {
    if (logErr && m) void loadLog();
  }, [m, logErr, loadLog]);
  const hasOrder = !!h?.order;
  useEffect(() => {
    loadMe();
    const t = setInterval(() => { if (Date.now() - meBusy.current > (hasOrder ? 30_000 : 45_000)) loadMe(); }, hasOrder ? 4_000 : 15_000);
    return () => clearInterval(t);
  }, [loadMe, hasOrder]);
  useEffect(() => {
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (!toast || toastHold) return;
    // An error, or a toast that carries its transaction link, stays 10 s; a plain success 4 s.
    const t = setTimeout(() => setToast(null), toast.kind === "err" || toast.href ? 10_000 : 4000);
    return () => clearTimeout(t);
  }, [toast, toastHold]);
  useEffect(() => {
    if (tab === "studio") return;
    const name = TABS.find(t => t.id === tab)?.label;
    const market = focus || (m ? `$${fmt(m.nav.nav, 8)} · sMAG7` : "Market");
    document.title = `${tab === "market" ? market : name} · Orbit7`;
  }, [m, tab, focus]);

  const refresh = useCallback(async () => {
    await Promise.all([loadMarket(), loadMe()]);
    void loadLog();
  }, [loadMarket, loadMe, loadLog]);
  // One failed poll keeps the last read on screen; the archive takes over only once the last good
  // read is more than 45 s old (four missed polls), so a brief RPC hiccup does not swap the page.
  const offline = !m || now - m.now > 45;
  const g = m && !offline ? guard(m) : null;
  const forget = () => {
    meApplied.current = ++meRequest.current;
    meBusy.current = 0;
    acct.forget();
    checkMe.current = false;
    setMe(null);
    hRef.current = null;
    setH(null);
    setLog(null);
  };
  const started = (a: Account) => {
    meApplied.current = ++meRequest.current;
    meBusy.current = 0;
    checkMe.current = false;
    setMe(a);
    setToast({ kind: "ok", text: "$1,000 ready" });
  };

  const notice = m && g ? marketNotice(m, gapLimit()) : null;
  const trade = m && g && me ? <Trade m={m} g={g} me={me} h={h} now={now} refresh={refresh} toast={setToast} done={done} clearDone={() => setDone(null)} initial={draft} notice={notice} /> : null;
  // No sign-up card while a saved account is still connecting.
  const onboard = m && g && me === null ? <Onboard onDone={started} toast={setToast} /> : null;

  return (
    <div className="app" data-tab={tab}>
      <header className="top">
        <a className="brand" href="./" aria-label="Orbit7 home">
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
        <div className="top-end">
          {/* Signed out, an invisible copy of the account button keeps this cluster as wide as when
              signed in, so the tabs do not move when the account appears (theme.css, header block). */}
          {me === null && <span className="acct-ghost" aria-hidden="true"><span className="addr"><span className="avatar" style={{ width: 30, height: 30 }} /><KeyRound size={15} /></span></span>}
          <span className="market-network"><span />Testnet<em>· no real money</em></span>
          <ThemeToggle />
          <a className={"demo-link" + (practiced() ? " done" : "")} href="#demo" aria-label="Practice"><Play size={13} fill="currentColor" /><span>Practice</span></a>
          {me ? <AccountChip me={me} onForget={forget} /> : me === undefined && <span className="acct acct-wait" aria-hidden="true"><span className="addr"><span className="avatar" style={{ width: 30, height: 30 }} /></span></span>}
        </div>
      </header>

      {tab === "studio" && <Boundary area="studio"><Suspense fallback={<Skeleton page />}><Studio market={offline ? null : m} account={me ?? null} onboard={onboard} down={!!mErr && !mSlow} /></Suspense></Boundary>}
      {tab === "market" && (
        <main className="view mk" data-gate={sideGate && me && !(h && m && g) && !(mErr && !mSlow) ? "" : undefined}>
          <div className="mk-main">
            {m && g ? <>
              <PriceView key={focus ?? "index"} m={m} hist={hist} histFailed={histFailed} range={range} setRange={setRange} focus={focus} setFocus={setFocus} me={me?.address} now={now}/>
              {notice && <GuardNotice notice={notice} practice={me === null} onOpen={() => setTab("guard")} />}
              {me && <Position m={m} h={h} log={log} logDone={log !== null || logErr} onOpen={() => setTab("portfolio")}/>}
              <Stocks m={m} hist={hist} range={range} focus={focus} setFocus={setFocus} now={now}/>
            </> : <>
              <Archive history={hist} histFailed={histFailed} range={range} setRange={setRange} retry={loadMarket} error={!!mErr || !!m} slow={mSlow}>
                {me !== null && <Position m={null} h={null} log={null} onOpen={() => setTab("portfolio")}/>}
              </Archive>
            </>}
          </div>
          <aside className={"mk-side" + (sideLock ? " locked" : "")} ref={sideRef} style={sideLock ? { ["--side-lock" as string]: `${sideLock}px` } : undefined}>
            {m && g ? (me ? trade : me === undefined ? <WaitPanel nav={m.nav.nav} components={m.components} amt={draft} setAmt={setDraft} wait="Connecting…" /> : <StartPanel m={m} notice={notice} amt={draft} setAmt={setDraft} start={onboard} />) :
              me !== null ? (
                // signed in (or a saved account still connecting): the ticket keeps its place on the
                // stored price, so nothing jumps when the market arrives and no second yellow button shows
                <WaitPanel nav={m ? m.nav.nav : BigInt(Math.round((hist?.nav.at(-1) ?? 0) * 1e8))} components={m?.components ?? archived(hist)}
                  amt={draft} setAmt={setDraft} wait={mSlow ? "Testnet slow · still trying" : mErr ? "Testnet unreachable" : "Connecting…"} />
              ) :
              <StartPanel nav={m ? m.nav.nav : BigInt(Math.round((hist?.nav.at(-1) ?? 0) * 1e8))} components={m?.components ?? archived(hist)} amt={draft} setAmt={setDraft}
                wait={mSlow ? "Testnet slow · still trying" : mErr ? "Testnet unreachable" : "Connecting…"}
                lead={mErr && !mSlow ? "Testnet unreachable · practice meanwhile" : undefined}
                start={<OnboardWait offline={!!mErr && !mSlow} wait={mSlow ? "Testnet slow · still trying" : mErr ? "Testnet unreachable" : "Connecting…"} />} />}
            <div className="mk-side-rest" style={{ visibility: sideGate && me && !(h && m && g) && !(mErr && !mSlow) ? "hidden" : undefined }}>
              <Stats m={m && g ? m : null} focus={focus} now={now}/>
              <ProofLink />
            </div>
          </aside>
        </main>
      )}
      {tab !== "studio" && tab !== "market" && offline && (() => {
        // Loading, or a first read that is slow but still running: each page's own skeleton, so a slow
        // read never swaps layouts twice. Offline: what needs no network, with the notice in it.
        // (Tab skeletons take slow={mSlow}, and GuardSkeleton hist/now, once their pages accept them.)
        if (!m && (!mErr || mSlow)) return tab === "guard" ? <GuardSkeleton hist={hist} now={now} /> : tab === "pool" ? <PoolSkeleton slow={mSlow} /> : <PortfolioSkeleton signedIn={me !== null} since={meSince.current} slow={mSlow} />;
        const card = (
          <div className={"card center error" + (mSlow ? " slow" : "")} role="status">
            {mSlow ? <LoaderCircle size={28} className="spin-ico" /> : <Server size={28} />}
            <p>{mSlow ? "Testnet slow · still trying" : "Testnet unreachable"}</p>
            <a href="#demo">Practice</a>
            {!mSlow && <button className="ghost" onClick={loadMarket} aria-label="Retry"><RefreshCw size={18} /></button>}
          </div>
        );
        return tab === "guard" ? <GuardOffline hist={hist} now={now}>{card}</GuardOffline> : tab === "pool" ? <PoolOffline slow={mSlow}>{card}</PoolOffline> : <PortfolioOffline me={me ?? null}>{card}</PortfolioOffline>;
      })()}
      {tab !== "studio" && tab !== "market" && m && g && (
        <main key={tab} className="view">
          {tab === "portfolio" &&
            (me ? (
              <Portfolio since={meSince.current} m={m} me={me} h={h} log={log} logErr={logErr} reloadLog={loadLog} now={now} refresh={refresh} toast={setToast}
                order={h?.order || done ? trade : null} onTrade={(v?: string) => { if (v) setDraft(v); setTab("market"); }} />
            ) : me === undefined ? (
              <PortfolioSkeleton signedIn bare since={meSince.current} />
            ) : (
              <PortfolioWelcome m={m}>{onboard}</PortfolioWelcome>
            ))}
          {tab === "guard" && <GuardTab m={m} g={g} hist={hist} now={now} />}
          {tab === "pool" && <PoolTab m={m} me={me ?? null} h={h} now={now} refresh={refresh} toast={setToast} onChange={loadLog} start={onboard} />}
        </main>
      )}

      <footer className="foot">
        <span>Testnet · no real money · not shares · unaudited · Coinbase, Binance and Arbitrum prices; two must agree within {gapLimit() / 100}% (Coinbase and Binance outside regular hours).</span>
        {/* not where the page already links to it (Market's side card, the Guard hero) or is it */}
        {tab !== "market" && tab !== "guard" && !route.startsWith("#studio/proof") && <a href="#studio/proof">Proof center</a>}
        <a href={contractUrl(C.vault)} target="_blank" rel="noreferrer" aria-label="Vault contract" title="Vault contract">
          Vault <ExternalLink size={14} />
        </a>
      </footer>

      <nav className="tabbar" aria-label="Sections">
        {TABS.map((t) => (
          <button key={t.id} aria-label={t.id === "portfolio" && h?.order ? "Portfolio, open order" : t.label} className={tab === t.id ? "on" : ""} aria-current={tab === t.id ? "page" : undefined} onClick={() => setTab(t.id)}>
            {t.icon}
            <span>{t.label}</span>
            {t.id === "portfolio" && h?.order && <i className="badge-dot" />}
          </button>
        ))}
      </nav>

      {/* Always-mounted live regions read the toast out (a region mounted with its text is often
          skipped): success politely, errors at once. The visible toast below carries no role. */}
      <div className="sr-only" role="status" aria-atomic="true">{toast?.kind === "ok" ? toast.text : ""}</div>
      {/* assertive live region, not role="alert": a page's own inline alert stays the only alert */}
      <div className="sr-only" aria-live="assertive" aria-atomic="true">{toast?.kind === "err" ? toast.text : ""}</div>
      {toast && (
        <div className={`toast ${toast.kind}`}
          onMouseEnter={() => setToastHold(true)} onMouseLeave={() => setToastHold(false)}
          onFocus={() => setToastHold(true)} onBlur={() => setToastHold(false)}>
          {/* an alert sign, not an X: the toast has no close button to mistake it for */}
          {toast.kind === "ok" ? <Check size={18} /> : <CircleAlert size={18} />}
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
