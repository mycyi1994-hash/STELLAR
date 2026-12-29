// The app shell: the menu (Trade, Portfolio, Earn, Prices), the header with the way in, the bottom bar
// on phones, and the state every page shares. Developers is a page of its own, reached from the foot. Prices come from Coinbase, Binance and Arbitrum, checked
// by the guard (history from web/public/history.json, the live point from the vault); balances,
// orders, fills and your activity are read from the contracts and their events.
import { lazy, Suspense, ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Boundary } from "./Boundary";
import { CircleAlert, Check, ExternalLink, Layers, RefreshCw, ShieldCheck, TrendingUp, Wallet } from "lucide-react";
import * as acct from "./account";
import type { Account } from "./account";
import { ActivityLog, DEPLOY, Fill, Holdings, Market, NAMES, explainError, fmt, readActivity, readHoldings, readMarket } from "./chain";
import { GuardOffline, GuardSkeleton, GuardTab } from "./guard";
import { History, gapLimit, Range, Toast, guard, loadHistory } from "./lib";
import { isClosed, marketNotice } from "./marketStatus";
import { REPO } from "./Evidence";
import { GuardNotice } from "./MarketIntro";
import { intentAmount, peekIntent } from "./handover";
import { readBuyPreset } from "./buyPreset";
import { ALL, PICK, PriceView, Stocks, stockInHash } from "./market";
import { AllTokens, DemoMain } from "./demo";
import { Builder } from "./builder";
import { same, setDraft as setBasketDraft, useDraft } from "./draft";
import { Portfolio, PortfolioOffline, PortfolioSkeleton, PortfolioWelcome } from "./portfolio";
import { PoolOffline, PoolSkeleton, PoolTab } from "./pool";
import { LiquidityTab } from "./liquidity";
import { EarnHub, ProductVault } from "./earn";
import { MAIN_KEY, POOLS } from "./pools";
import { AutoBuy, AutoBuyWait } from "./autoBuy";
import { LoansTab } from "./loans";
import { PRODUCTS, demoFor } from "./products";
import { basketFor, productFor } from "./products";
import { ProductTrade, useBasketMarkets, useProductMarket } from "./productTrade";
import { BasketStrip } from "./basketStrip";
import { MY, useMyMix } from "./mine";
import { MyBasket } from "./myBasket";
import { Onboard, OnboardWait, StartPanel, Trade, WaitPanel, notifyFill } from "./trade";
import { AccountChip, Skeleton } from "./ui";
import { Drawing } from "./drawings";
import { MotionToggle, OrbitField, useSlidingMarks } from "./motion";
import { ThemeToggle } from "./theme";

import { Archive } from "./Archive";
// App styles load with the app chunk, not on Home or Practice.
import "./app.css";
import "./market.css";
import "./tabs/market.css";
import "./tabs/portfolio.css";
import "./tabs/guard.css";
import "./tabs/pool.css";
import "./skin.css";
import "./builder.css";
import "./motion.css";
import "./shared.css";

const Build = lazy(() => import("./Build").then((m) => ({ default: m.Build })));

type Tab = "guard" | "build" | "market" | "portfolio" | "pool";
/** The seven stocks from the stored history, for the waiting ticket's split (no weights: it shows dashes). */
const archived = (h: History | null) => Object.keys(h?.prices ?? NAMES).map((symbol) => ({ symbol, weight_bps: 0 })) as unknown as Market["components"];
/** The menu: what a holder does, and the prices behind it. */
const MENU: { id: Tab; label: string; icon: ReactNode }[] = [
  { id: "market", label: "Trade", icon: <TrendingUp size={20} /> },
  { id: "portfolio", label: "Portfolio", icon: <Wallet size={20} /> },
  { id: "pool", label: "Earn", icon: <Layers size={20} /> },
  { id: "guard", label: "Prices", icon: <ShieldCheck size={20} /> },
];
/** Every page: the menu's four, and Developers. */
const TABS: Tab[] = [...MENU.map((t) => t.id), "build"];
/** The page a route names, read by its first part and in any case. Anything unknown opens Trade. */
const tabOf = (h: string): Tab => {
  const first = h.slice(1).toLowerCase().split("/")[0];
  return TABS.includes(first as Tab) ? (first as Tab) : "market";
};
/** A route that only reached its tab by that loose reading is rewritten to the tab's own, so the
 * address bar, the highlighted tab and the page agree. Guard's, Build's and Index's sub-routes are left to them. */
function canonRoute() {
  const h = location.hash, t = tabOf(h);
  if (h !== `#${t}` && !/^#(market|guard)\//.test(h) && h !== "#build/loan" && earnOf(h) === "hub") history.replaceState(history.state, "", `#${t}`);
}

/** Earn's page for an address: the hub, lending, borrowing, one token's pool ("liquidity:CLOUD3") or one token's vault ("vault:CLOUD3"). */
function earnOf(hash: string): string {
  if (hash === "#pool/lend" || hash === "#pool/borrow") return hash.slice(6);
  if (hash === "#pool/liquidity") return `liquidity:${MAIN_KEY}`;
  const l = /^#pool\/liquidity\/([a-z0-9]{1,8})$/i.exec(hash)?.[1].toUpperCase();
  if (l && POOLS.some((p) => p.key === l)) return `liquidity:${l}`;
  const v = /^#pool\/vault\/([a-z0-9]{1,8})$/i.exec(hash)?.[1].toUpperCase();
  return v && (v === MAIN_KEY || PRODUCTS.some((p) => p.key === v)) ? `vault:${v}` : "hub";
}

export function App() {
  const [tab, setTabState] = useState<Tab>(() => tabOf(location.hash));
  // Earn's pages have routes of their own under the tab.
  const [earn, setEarn] = useState(() => earnOf(location.hash));
  useLayoutEffect(canonRoute, []);
  useSlidingMarks();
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
  // The stock or basket the address opens, from the first paint: its own ticket and its own name
  // wait for the market, not the index's.
  const [focus, setFocus] = useState<string | null>(stockInHash);
  const [toast, setToast] = useState<Toast>(null);
  // A pointer or focus on the toast holds it until it leaves (WCAG 2.2.1), then the full time runs again.
  const [toastHold, setToastHold] = useState(false);
  const [done, setDone] = useState<Fill | null>(null);
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  // Practice's amount first, then the preset picked on Home, else $100.
  const [draft, setDraft] = useState(() => (peekIntent() ? intentAmount() : readBuyPreset() ?? "100"));

  const setTab = useCallback((t: Tab) => {
    setTabState(t);
    setEarn("hub"); // a tab opens on its own first page
    if (t === "market") setFocus(null); // tapping Market again returns to the index
    setSideLock(null);
    // A new history entry per tab, so the browser's and Android's Back step through the tabs
    // instead of leaving the app (Back fires hashchange, which sets the tab below).
    if (location.hash !== `#${t}`) history.pushState(null, "", `#${t}`);
    scrollTo({ top: 0 });
  }, []);
  useEffect(() => {
    const on = () => {
      canonRoute();
      setTabState(tabOf(location.hash));
      setEarn(earnOf(location.hash));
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
    const name = MENU.find((t) => t.id === tab)?.label ?? "Developers";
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
  // Earn's pages other than sMAG7's own vault read what they show themselves. They do not wait for
  // sMAG7's market, so the page asked for is the page drawn, from the first paint.
  // One's own basket opens as its own page while the market is first read; only a market that
  // cannot be reached sends it to the stored page.
  const myOpen = !!(m && g) || !mErr || mSlow;
  const earnOwn = tab === "pool" && earn !== `vault:${MAIN_KEY}`;
  const earnFirst = earnOwn && !m && (!mErr || mSlow);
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
  // A stock's or a basket's page trades that product's own token, from its own vault.
  const product = tab === "market" ? productFor(focus) : null;
  // One of the other shelves: a demo stock, a coin, or a basket of them. It has a page of its own kind.
  const demo = product && demoFor(product.key);
  const basket = tab === "market" ? basketFor(focus) : null;
  const { pm, reload: reloadProduct } = useProductMarket(product);
  const basketMarkets = useBasketMarkets(tab === "market");
  const { mix: myMix } = useMyMix(me?.address);
  // Looking into the saved basket's editor and leaving it as it was makes nothing to finish.
  const making = useDraft();
  useEffect(() => {
    if (tab === "market" && focus === PICK) return;
    if (making?.base === "edit" && myMix && same(making, myMix)) setBasketDraft(null);
  }, [tab, focus, making, myMix]);
  const strip = <BasketStrip m={m} baskets={basket && pm ? { ...basketMarkets, [basket.key]: pm } : basketMarkets} mine={me ? myMix : null} hist={hist} range={range} now={now} focus={focus} setFocus={setFocus} />;
  const trade = m && g && me ? <Trade m={m} g={g} me={me} h={h} now={now} refresh={refresh} toast={setToast} done={done} clearDone={() => setDone(null)} initial={draft} notice={notice} /> : null;
  // No sign-up card while a saved account is still connecting.
  const onboard = m && g && me === null ? <Onboard onDone={started} toast={setToast} /> : null;

  const menu = MENU.map((t) => (
    <button key={t.id} aria-label={t.id === "portfolio" && h?.order ? "Portfolio, open order" : t.label} className={tab === t.id ? "on" : ""} aria-current={tab === t.id ? "page" : undefined} onClick={() => setTab(t.id)}>
      {t.icon}
      <span>{t.label}</span>
      {t.id === "portfolio" && h?.order && <i className="badge-dot" />}
    </button>
  ));

  return (
    <div className="app" data-tab={tab}>
      <OrbitField shut={m ? isClosed(m.nav) : undefined} />
      <header className="top">
        <a className="brand" href="./" aria-label="Orbit7 home">
          <img src="./logo.svg" alt="" width={28} height={28} />
          <span>Orbit7</span>
        </a>
        <nav className="tabs" aria-label="Sections">{menu}</nav>
        <div className="top-end">
          {/* The way in: signed out, Sign in opens Portfolio, where an account is made or a wallet connected. */}
          {me ? <AccountChip me={me} onForget={forget} /> : me === undefined ? <span className="acct acct-wait" aria-hidden="true"><span className="addr"><span className="avatar" style={{ width: 30, height: 30 }} /></span></span>
            : tab !== "portfolio" && <button className="connect" onClick={() => setTab("portfolio")}>Sign in</button>}
        </div>
      </header>

      {tab === "build" && <Boundary area="build"><Suspense fallback={<Skeleton page />}><Build /></Suspense></Boundary>}
      {tab === "market" && focus === MY && myOpen && (
        <main className="view mk">
          {strip}
          <MyBasket m={m && g ? m : null} hist={hist} range={range} setRange={setRange} now={now} me={me} cash={h?.usd} toast={setToast} setFocus={setFocus} onChange={refresh} />
        </main>
      )}
      {tab === "market" && focus === PICK && myOpen && (
        <main className="view mk">
          <Builder m={m && g ? m : null} hist={hist} now={now} me={me} cash={h?.usd} toast={setToast} start={onboard} setFocus={setFocus} onChange={refresh} />
        </main>
      )}
      {tab === "market" && focus === ALL && myOpen && (
        <main className="view mk">
          <AllTokens mix={me ? myMix : me} m={m && g ? m : null} baskets={basketMarkets} hist={hist} now={now} setFocus={setFocus} />
        </main>
      )}
      {tab === "market" && !((focus === MY || focus === ALL || focus === PICK) && myOpen) && (
        <main className="view mk" data-gate={sideGate && me && !(h && m && g) && !(mErr && !mSlow) ? "" : undefined}>
          {strip}
          <div className="mk-main">
            {m && g && demo ? <DemoMain key={demo.key} product={demo} pm={pm} m={m} range={range} setRange={setRange} setFocus={setFocus} me={me?.address} now={now} /> : m && g ? <>
              <PriceView key={focus ?? "index"} m={m} hist={hist} histFailed={histFailed} range={range} setRange={setRange} focus={focus} setFocus={setFocus} me={me?.address} now={now} basket={basket} pm={pm}/>
              {notice && <GuardNotice notice={notice} onOpen={() => setTab("guard")} />}
              <Stocks m={m} hist={hist} range={range} focus={focus} setFocus={setFocus} now={now} baskets={basket && pm ? { [basket.key]: pm } : basketMarkets}/>
            </> : <>
              <Archive history={hist} histFailed={histFailed} range={range} setRange={setRange} retry={loadMarket} error={!!mErr || !!m} slow={mSlow} />
            </>}
          </div>
          <aside className={"mk-side" + (sideLock ? " locked" : "")} ref={sideRef} style={sideLock ? { ["--side-lock" as string]: `${sideLock}px` } : undefined}>
            {product ? <ProductTrade key={product.key} product={product} pm={m && g ? pm : null} reload={reloadProduct} g={g} me={me} now={now} toast={setToast} draft={draft} setDraft={setDraft} start={onboard} onChange={refresh}
                wait={mSlow ? "Testnet slow · still trying" : mErr ? "Testnet unreachable" : "Connecting…"} /> :
              m && g ? (me ? <>{trade}<AutoBuy me={me} vault={DEPLOY.contracts.vault} symbol="sMAG7" now={now} toast={setToast} onChange={refresh} /></> : me === undefined ? <><WaitPanel nav={m.nav.nav} components={m.components} amt={draft} setAmt={setDraft} wait="Connecting…" /><AutoBuyWait /></> : <StartPanel m={m} notice={notice} amt={draft} setAmt={setDraft} start={onboard} />) :
              me !== null ? (
                // signed in (or a saved account still connecting): the ticket keeps its place on the
                // stored price, so nothing jumps when the market arrives and no second yellow button shows
                <>
                  <WaitPanel nav={m ? m.nav.nav : BigInt(Math.round((hist?.nav.at(-1) ?? 0) * 1e8))} components={m?.components ?? archived(hist)}
                    amt={draft} setAmt={setDraft} wait={mSlow ? "Testnet slow · still trying" : mErr ? "Testnet unreachable" : "Connecting…"} />
                  <AutoBuyWait />
                </>
              ) :
              <StartPanel nav={m ? m.nav.nav : BigInt(Math.round((hist?.nav.at(-1) ?? 0) * 1e8))} components={m?.components ?? archived(hist)} amt={draft} setAmt={setDraft}
                wait={mSlow ? "Testnet slow · still trying" : mErr ? "Testnet unreachable" : "Connecting…"}
                lead={mErr && !mSlow ? "Testnet unreachable · practice meanwhile" : undefined}
                start={<OnboardWait offline={!!mErr && !mSlow} wait={mSlow ? "Testnet slow · still trying" : mErr ? "Testnet unreachable" : "Connecting…"} />} />}
          </aside>
        </main>
      )}
      {earnOwn && ((m && g) || earnFirst) && (
        <main key="pool" className="view">
          {earn.startsWith("liquidity:")
            ? <LiquidityTab key={earn} at={POOLS.find((x) => x.key === earn.slice(10))!} m={m} hist={hist} now={now} log={log} me={me ?? null} h={h} refresh={refresh} toast={setToast} start={onboard} />
            : earn === "borrow" || earn === "lend" ? <LoansTab key={earn} side={earn} m={m} me={me ?? null} connecting={me === undefined} h={h} now={now} refresh={refresh} toast={setToast} start={onboard} />
            : earn.startsWith("vault:") ? <ProductVault key={earn} product={PRODUCTS.find((x) => x.key === earn.slice(6))!} me={me ?? null} now={now} toast={setToast} start={onboard} onChange={refresh} />
            : <EarnHub me={me ?? null} />}
        </main>
      )}
      {tab !== "build" && tab !== "market" && offline && !earnFirst && (() => {
        // Loading, or a first read that is slow but still running: each page's own skeleton, so a slow
        // read never swaps layouts twice. Offline: what needs no network, with the notice in it.
        // (Tab skeletons take slow={mSlow}, and GuardSkeleton hist/now, once their pages accept them.)
        if (!m && (!mErr || mSlow)) return tab === "guard" ? <GuardSkeleton hist={hist} now={now} /> : tab === "pool" ? <PoolSkeleton slow={mSlow} /> : <PortfolioSkeleton signedIn={me !== null} since={meSince.current} slow={mSlow} />;
        const card = (
          <div className={"card center error" + (mSlow ? " slow" : "")} role="status">
            <Drawing kind={mSlow ? "drip" : "cut"} />
            <p>{mSlow ? "Testnet slow · still trying" : "Testnet unreachable"}</p>
            <a href="#demo">Practice</a>
            {!mSlow && <button className="ghost" onClick={loadMarket} aria-label="Retry"><RefreshCw size={18} /></button>}
          </div>
        );
        return tab === "guard" ? <GuardOffline hist={hist} now={now}>{card}</GuardOffline> : tab === "pool" ? <PoolOffline slow={mSlow}>{card}</PoolOffline> : <PortfolioOffline me={me ?? null}>{card}</PortfolioOffline>;
      })()}
      {tab !== "build" && tab !== "market" && !earnOwn && m && g && (
        <main key={tab} className="view">
          {tab === "portfolio" &&
            (me ? (
              <Portfolio since={meSince.current} m={m} me={me} h={h} log={log} logErr={logErr} reloadLog={loadLog} now={now} hist={hist} refresh={refresh} toast={setToast}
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
        <ThemeToggle />
        <MotionToggle />
        <span>Stellar testnet demo · unaudited</span>
        <a href="#build">Developers</a>
        <a href={REPO} target="_blank" rel="noreferrer">
          GitHub <ExternalLink size={14} />
        </a>
      </footer>

      <nav className="tabbar" aria-label="Sections">{menu}</nav>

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
