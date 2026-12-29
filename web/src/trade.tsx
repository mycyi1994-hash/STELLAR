// Getting started, and buying or selling sMAG7: the order card follows an order from placed to
// filled, and a fill raises a browser notification when the page is in the background.
import { ReactNode, RefObject, useEffect, useRef, useState } from "react";
import { ArrowRight, Check, CircleDollarSign, CloudOff, FingerprintPattern, Fuel, Hourglass, Info, KeyRound, LoaderCircle, Moon, Orbit as OrbitIcon, Play, Radio, Wallet } from "lucide-react";
import * as acct from "./account";
import type { Account, Kind } from "./account";
import { DEPLOY, Fill, Holdings, Market, type Order, type PoolQuote, explainError, fmt, parse7, quoteBuy, quotePool, quoteSell, txUrl, usd7 } from "./chain";
import { Route, bestRoute, minOut } from "./route";
import { useToken } from "./token";
import { FILL_DELAY, Guard, Toast, until, useNarrow } from "./lib";
import { cancelLocked, isClosed, nyTime, type MarketNotice } from "./marketStatus";
import { Countdown, Step, Track } from "./ui";
import { Poured } from "./poured";
import { Split } from "./viz";
import { createLabel, devTools, useHandover } from "./handover";

/* ---------- notifications ---------- */
export function askToNotify() {
  try {
    if ("Notification" in window && Notification.permission === "default") void Notification.requestPermission();
  } catch {
    /* not supported */
  }
}
export function notifyFill(f: Fill, symbol = "sMAG7") {
  try {
    navigator.vibrate?.(40);
    if (!("Notification" in window) || Notification.permission !== "granted" || document.visibilityState === "visible") return;
    new Notification(f.buy ? `Bought ${symbol}` : `Sold ${symbol}`, {
      body: f.buy ? `+${fmt(f.shares, 7, 4)} ${symbol} for ${usd7(f.usd)}` : `+${usd7(f.usd)} for ${fmt(f.shares, 7, 4)} ${symbol}`,
      icon: "./logo.svg",
      tag: "orbit7-fill",
    });
  } catch {
    /* not supported */
  }
}

/* ---------- onboarding ---------- */
/** Account creation is a separate action from placing an order. */
export function Onboard({ onDone, toast }: { onDone: (a: Account) => void; toast: (t: Toast) => void }) {
  const [step, setStep] = useState(-1);
  const [kind, setKind] = useState<Kind>("passkey");
  // "Test key" asks first: one tap would create and fund an account whose only key is in this browser.
  const [asking, setAsking] = useState(false);
  const keyLink = useRef<HTMLButtonElement>(null);
  const back = useRef(false);
  useEffect(() => { if (!asking && back.current) { back.current = false; keyLink.current?.focus(); } }, [asking]);
  const no = () => { back.current = true; setAsking(false); };
  const passkeys = acct.passkeysSupported();
  useEffect(() => {
    if (passkeys) void acct.preloadKit();
  }, [passkeys]);
  const go = async (k: Kind) => {
    setKind(k);
    try {
      onDone(await acct.create(k, setStep));
    } catch (e) {
      toast({ kind: "err", text: explainError(e) });
      setStep(-1);
    }
  };
  if (step >= 0) {
    const icons = [
      <Fuel size={20} />,
      kind === "passkey" ? <FingerprintPattern size={20} /> : kind === "wallet" ? <Wallet size={20} /> : <KeyRound size={20} />,
      <CircleDollarSign size={20} />,
    ];
    const labels = ["Free setup", kind === "passkey" ? "Passkey" : kind === "wallet" ? "Wallet" : "Key", "$1,000"];
    return (
      <div className="setup-inline" aria-live="polite">
        <Track steps={icons.map((icon, i) => ({ icon, label: labels[i], state: i < step ? "done" : i === step ? "now" : "todo" }))} />
      </div>
    );
  }
  const alt = asking ? (
    <div className="order-confirm key-confirm" role="group" aria-label="Create a test key?"
      onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); no(); } }}>
      <span>Create a testnet account? Its key stays in this browser only.</span>
      <button className="order-btn" onClick={() => { setAsking(false); void go("key"); }}>Create test key</button>
      <button className="order-btn" autoFocus onClick={no}>Not now</button>
    </div>
  ) : (
    <div className="alt-accounts">
      <button className="link" onClick={() => go("wallet")}>
        <Wallet size={15} /> Connect wallet
      </button>
      {passkeys && devTools() && (
        <button className="link" ref={keyLink} onClick={() => setAsking(true)} title="A testnet key kept in this browser">
          <KeyRound size={15} /> Test key
        </button>
      )}
    </div>
  );
  return (
      <div className="onboard-inline">
        <button className="cta" onClick={() => go(passkeys ? "passkey" : "key")}>
          {passkeys ? <FingerprintPattern size={20} /> : <KeyRound size={20} />}
          {createLabel()}
        </button>
        {alt}
      </div>
    );
}

/* ---------- trade ---------- */
const BUY_PRESETS = [25, 50, 100, 250];
const SELL_PRESETS = [25, 50, 100];
export type Act = (label: string, build: (w: acct.Writers) => Promise<unknown>, ok: string) => Promise<boolean>;

type TicketProps = {
  m: Pick<Market, "nav" | "components">;
  notice: MarketNotice | null;
  amt: string;
  setAmt: (a: string) => void;
  /** Signed in: the holdings and the order button. Signed out: `start` replaces the button. */
  h?: Holdings;
  me?: Account;
  busy?: string | null;
  /** `ok`: what the toast says once it is done (default: an order was placed). */
  place?: (label: string, build: (w: acct.Writers) => Promise<unknown>, ok?: string) => void;
  /** Add the USDC trustline this account lacks; resolves to whether it is there now. */
  addUsdc?: () => Promise<boolean>;
  start?: ReactNode;
  /** The line above `start` (default: the $1,000 test-USDC offer). */
  lead?: ReactNode;
  /** False when only the price is known (no market state): the state line is left out, not guessed. */
  known?: boolean;
  /** An account is there but not handed over yet (still connecting): the rows of a signed-in ticket keep their places. */
  signed?: boolean;
  /** Signed in but not ready (no market read, or balances still loading): the ticket keeps its shape
   * and its button says why it waits ("Connecting…"). */
  wait?: string;
};

/** The smallest buy the ticket takes ($1, 7 decimals): smaller orders only block the account. */
// The vault refuses an order worth under $1 (`TooSmall`): a buy below it, or a sell below it at NAV.
const MIN_BUY = 10_000_000n;
/** What the amount field keeps of a keystroke or paste: digits and one point, at most 7 whole digits
 * and 2 decimals (cents). Letters and exponents are refused; signs, commas, spaces and "$" are dropped. */
export function cleanAmount(raw: string, prev: string) {
  const s = raw.replace(/[,\s$+\-\u2212]/g, "");
  if (!/^\d*\.?\d*$/.test(s)) return prev;
  const [int, dec] = s.split(".");
  return int.replace(/^0+(?=\d)/, "").slice(0, 7) + (dec === undefined ? "" : "." + dec.slice(0, 2));
}

/** The amount as typed, with thousands separators: "123456.78" shows as "123,456.78". */
export const grouped = (raw: string) => {
  const [int, ...rest] = raw.split(".");
  const g = int.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return rest.length ? g + "." + rest.join("") : g;
};

/* What a sell or a cancel needs to say about being paid. */
export const ADD_USDC = "Add USDC to this account";
export const NO_USDC = "This account cannot receive USDC yet. Add it first, then sell.";
export const FILLING = "About to fill, so it cannot be cancelled";

/** A classic account without a USDC trustline cannot be paid: the vault would keep the dollars
 * until it collects them. Found out before a sell is signed; an unreadable account is let through. */
export function useNoUsdc(me: Account | null | undefined, selling: boolean) {
  const [noUsdc, setNoUsdc] = useState(false);
  useEffect(() => {
    if (!selling || !me) return;
    let live = true;
    me.lacksUsdc().then((x) => live && setNoUsdc(x)).catch(() => {});
    return () => { live = false; };
  }, [selling, me]);
  return [noUsdc, setNoUsdc] as const;
}

/** Cancel an open order, or collect parked dollars. The dollars of a buy need a USDC trustline to
 * come back to, so that is added first when it is missing. */
export async function cancelOrder<T>(me: Account, order: Order, cancel: () => T) {
  if (order.buy) await me.usdcReady();
  return cancel();
}

/** Dollars of a sale or a refund that could not be delivered: they wait in the vault. */
export function RefundCard({ amount, busy, disabled, collect }: { amount: bigint; busy: boolean; disabled: boolean; collect: () => void }) {
  return (
    <div className="card order">
      <span className="order-kind">USDC waiting</span>
      <div className="order-amt">{usd7(amount)}</div>
      <p className="order-est">This account could not receive it.</p>
      <button className="order-btn cancel" disabled={disabled} onClick={collect}>
        {busy ? <LoaderCircle className="spin-ico" size={18} aria-label="Collecting" /> : "Collect USDC"}
      </button>
    </div>
  );
}

/** One trade panel for everyone: the same head, amount, presets, quote and split. Signed out, only the
 * button changes (account creation instead of Buy). */
function Ticket({ m, notice, amt, setAmt, h, me, busy = null, place, addUsdc, start, lead, known = true, wait, signed = false }: TicketProps) {
  const tk = useToken();
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [pct, setPct] = useState(100);
  const [quote, setQuote] = useState<bigint | null | undefined>();
  // The pool's answer for the same order, and the route the trader chose (none: the better one).
  const [pq, setPq] = useState<PoolQuote | null>(null);
  const [pick, setPick] = useState<Route | null>(null);
  const shares = h?.shares ?? 0n;
  const sellShares = (shares * BigInt(pct)) / 100n;
  const usdIn = parse7(amt);
  const nav = m.nav.nav;

  // Asked again once an order has ended: a fill moves the pool, and a refusal says the prices have changed.
  const amount = side === "buy" ? usdIn : sellShares, signing = !!busy;
  useEffect(() => {
    if (signing) return;
    let live = true;
    setQuote(undefined);
    const t = setTimeout(async () => {
      const [q, p] = amount > 0n
        ? await Promise.all([(side === "buy" ? quoteBuy(usdIn, tk.vault) : quoteSell(sellShares, tk.vault)).catch(() => null), tk.pool ? quotePool(tk.pool, side === "buy", amount) : null])
        : [null, null];
      if (!live) return;
      setPq(p);
      setQuote(q);
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [side, usdIn, sellShares, nav, m.nav.live, signing, tk.vault, tk.pool]);

  // A pool with no answer is refusing the prices for now: "Now" comes back as soon as it takes them again.
  useEffect(() => {
    if (pq || !tk.pool || signing || quote === undefined || amount <= 0n) return;
    const pool = tk.pool;
    let live = true;
    const t = setInterval(async () => {
      const p = await quotePool(pool, side === "buy", amount);
      if (live && p) setPq(p);
    }, 10_000);
    return () => { live = false; clearInterval(t); };
  }, [pq, quote, signing, side, amount, tk.pool]);

  const [noUsdc, setNoUsdc] = useNoUsdc(me, side === "sell" && !!addUsdc);

  // The pool fills at once; the vault at the index's price, once the guard has one.
  const route: Route = !pq ? "vault" : pick ?? bestRoute(!known || m.nav.live, quote, pq.out);
  const instant = route === "pool" && !!pq;
  const out = instant ? pq.out : quote;
  const held = known && !m.nav.live && !instant;
  const max = BigInt(DEPLOY.config.max_trade);
  const buyErr = notice?.state === "paused" && !instant ? "Buys paused" : amt === "" || amt === "." ? "Enter amount" : usdIn < MIN_BUY ? "Minimum $1" : h && usdIn > h.usd ? "Not enough cash" : usdIn > max && !instant ? "Max " + usd7(max, 0) : null;
  // A mistake (not just an empty field) is said in the error colour, with what would fix it.
  const buyWhy = buyErr === "Not enough cash" && h ? "Not enough cash · you have " + usd7(h.usd) : buyErr === "Minimum $1" ? "Minimum order $1" : buyErr;
  const buyBad = !!buyErr && buyErr !== "Enter amount";
  const sellErr = shares === 0n ? "No " + tk.symbol : sellShares > 0n && nav > 0n && (sellShares * nav) / 100_000_000n < MIN_BUY ? "Minimum $1" : null;
  const waitIco = held ? (isClosed(m.nav) ? <Moon size={18} /> : <Hourglass size={18} />) : null;
  const busyIco = me?.kind === "passkey" ? <FingerprintPattern className="pulse-ico" size={22} /> : <LoaderCircle className="spin-ico" size={22} />;
  // Dollars: the vault's 0.30%, or what the pool's bins kept of this trade.
  const vaultFee = side === "buy" ? (usdIn * BigInt(DEPLOY.config.fee_bps)) / 10000n : quote ? (quote * BigInt(DEPLOY.config.fee_bps)) / (10000n - BigInt(DEPLOY.config.fee_bps)) : null;
  const poolFee = !pq ? null : side === "buy" ? pq.fee : sellShares > pq.fee ? (pq.out * pq.fee) / (sellShares - pq.fee) : 0n;
  const feeNow = instant ? poolFee : vaultFee;
  const feePct = instant && pq ? (Number((pq.fee * 100_000n) / (side === "buy" ? usdIn || 1n : sellShares || 1n)) / 1000).toFixed(2) : (DEPLOY.config.fee_bps / 100).toFixed(2);
  // Where the token has a pool the row is there from the first paint, so the button under it never
  // moves. Instant cannot be chosen while the pool has no answer for this order.
  const routeRow = !!tk.pool && (
    <div className="route-row">
      <dt>When</dt>
      <dd>
        <span className="route" role="group" aria-label="Where the order fills">
          <button type="button" aria-pressed={instant} className={instant ? "on" : ""} disabled={!pq} onClick={() => setPick("pool")}>Now</button>
          <button type="button" aria-pressed={!instant} className={!instant ? "on" : ""} onClick={() => setPick("vault")}>At the next price</button>
        </span>
      </dd>
    </div>
  );
  // A stock's order placed while its market is shut waits for the opening; a coin has none to wait for.
  const later = held ? (m.nav.state !== 0 ? " at the open" : " when priced") : "";
  const needUsdc = !!addUsdc && side === "sell" && noUsdc && !sellErr;
  const label = needUsdc ? ADD_USDC : side === "buy" ? (buyErr ?? "Buy " + usd7(usdIn) + later) : (sellErr ?? "Sell" + later);
  const invalid = side === "buy" ? !!buyErr : !!sellErr || sellShares === 0n;
  const action = useRef<HTMLDivElement>(null);
  // Arriving from Practice: the practised amount is already set (App's draft); bring this card into view.
  const card = useRef<HTMLElement>(null);
  useHandover(card);
  const shown = grouped(amt);
  // Signed out with the testnet unreachable: the ticket's button is Practice, and so is the bar.
  const practiceOnly = !!(wait && start && lead);
  const cta = wait && !start ? (
    <button className="cta" disabled>{wait.endsWith("…") ? <LoaderCircle className="spin-ico" size={20} /> : <CloudOff size={20} />} {wait}</button>
  ) : me && addUsdc && needUsdc ? (
    <button className="cta" disabled={!!busy} onClick={() => void addUsdc().then((ok) => ok && setNoUsdc(false))}>
      {busy ? <>{busyIco} Signing…</> : label}
    </button>
  ) : me && place ? (
    <button className="cta" disabled={!!busy || invalid}
      onClick={() => instant
        ? place(side, async (w) => (await w.at(tk.pool!)).swap({ user: me.address, buy: side === "buy", amount_in: side === "buy" ? usdIn : sellShares, min_out: minOut(pq.out) }), side === "buy" ? "Bought" : "Sold")
        : side === "buy" ? place("buy", (w) => w.vault.place_buy({ user: me.address, usd_in: usdIn })) : place("sell", (w) => w.vault.place_sell({ user: me.address, shares: sellShares }))}>
      {busy ? <>{busyIco} Signing…</> : side === "buy" && buyErr ? buyErr : side === "sell" && sellErr ? sellErr : <>{waitIco}{label}</>}
    </button>
  ) : (
    <div className="onboard">
      {lead && <p>{lead}</p>}
      {start}
    </div>
  );
  return (
    <>
      <section ref={card} className={me || (wait && !start) ? "card trade panel ticket" : "card panel ticket start-ticket"} aria-label={"Trade " + tk.symbol}>
        <div className="trade-actions">
          <div className="trade-context">
            <div className="trade-name">{tk.icon(23)} {tk.symbol}</div>
            <small>{nav > 0n ? "$" + fmt(nav, 8) : "—"}</small>
          </div>
          <div className="seg" role="tablist" aria-label="Order side">
            <button role="tab" aria-selected={side === "buy"} className={side === "buy" ? "on" : ""} onClick={() => setSide("buy")}>
              Buy
            </button>
            <button role="tab" aria-selected={side === "sell"} className={side === "sell" ? "on" : ""} onClick={() => setSide("sell")}>
              Sell
            </button>
          </div>
        </div>

        {side === "buy" ? (
          <>
            <label className={`amount big${shown.length > 7 ? " long" : ""}`}>
              <span>$</span>
              <input inputMode="decimal" maxLength={12} value={shown} onChange={(e) => setAmt(cleanAmount(e.target.value, amt))} aria-label="Dollars to spend" aria-invalid={buyBad} aria-describedby="ticket-quote" style={{ width: `${Math.max(1, shown.length) + 0.2}ch` }} />
            </label>
            <p className={"quote" + (buyBad ? " is-err" : "")} id="ticket-quote" role="status">
              {buyBad && <Info size={15} aria-hidden="true" />}
              {buyWhy || (out === undefined ? "Calculating…" : out === null ? "Quote unavailable" : "≈ " + fmt(out, 7, 4) + " " + tk.symbol)}
            </p>
            <div className="presets">
              {BUY_PRESETS.map((v) => (
                <button key={v} aria-pressed={usdIn === BigInt(v) * 10000000n} className={amt === String(v) ? "on" : ""} onClick={() => setAmt(String(v))}>
                  ${v}
                </button>
              ))}
            </div>
            {/* With the shares read, the dollars each stock gets; before that, the stocks and a place for each figure. */}
            {m.components.length > 1 && m.components.some((c) => c.weight_bps > 0) ? <Split components={m.components} usd={buyBad || usdIn <= 0n ? null : usdIn - (feeNow ?? 0n)} />
              : tk.parts.length > 1 ? <Split components={tk.parts.map((symbol) => ({ symbol, weight_bps: 1 }))} usd={null} wait /> : null}
            <dl className="panel-kv trade-kv">
              {routeRow}
              <div><dt>Fee ({feePct}%)</dt><dd>{buyErr || feeNow == null ? "—" : usd7(feeNow)}</dd></div>
              {/* The cash there is to buy with, as the sell side says what is held. */}
              {(me || signed) && <div><dt>Cash</dt><dd className="hold-total">{h ? usd7(h.usd) : <span className="sk" />}</dd></div>}
            </dl>
          </>
        ) : (
          <>
            <p className="amount big static"><small>Est.</small>{sellShares > 0n ? (out === undefined ? "…" : out === null ? "—" : usd7(out)) : "$0.00"}</p>
            <p className="quote" role="status">{sellShares > 0n ? <>{fmt(sellShares, 7, 4)} {tk.symbol}{out === null && " · Quote unavailable"}</> : "No shares to sell"}</p>
            <div className="presets">
              {SELL_PRESETS.map((v) => (
                <button key={v} aria-pressed={pct === v} className={pct === v ? "on" : ""} onClick={() => setPct(v)}>
                  {v === 100 ? "All" : `${v}%`}
                </button>
              ))}
            </div>
            <dl className="panel-kv trade-kv">
              <div><dt>You hold</dt><dd>{fmt(shares, 7, 4)} {tk.symbol}</dd></div>
              {routeRow}
              <div><dt>Fee ({feePct}%)</dt><dd>{sellShares > 0n && feeNow != null ? usd7(feeNow) : "—"}</dd></div>
            </dl>
          </>
        )}
        <div ref={action} className="ticket-action">{cta}</div>
        {known && needUsdc && <p className="order-explainer">{NO_USDC}</p>}
      </section>
      <BuyBar target={action} direct={practiceOnly || (!me && !wait)}
        label={practiceOnly ? "Try with $1,000" : wait ?? (me ? (busy ? "Signing…" : label) : createLabel())}
        invalid={!practiceOnly && (!!wait || (!!me && !busy && invalid))}
        icon={practiceOnly ? <Play size={17} fill="currentColor" /> : wait ? null : me ? (busy ? busyIco : invalid ? null : waitIco) : acct.passkeysSupported() ? <FingerprintPattern size={19} /> : <KeyRound size={19} />} />
    </>
  );
}

/** Phones and small tablets: the ticket sits below the chart, so a bar above the tab bar carries its
 * action and takes the reader to it. It hides while the ticket's own button is on screen. It says
 * exactly what the ticket's button says. Creating an account takes one tap; an order tap brings the
 * ticket into view and focuses its button, so the amount and fee are seen before signing. While that
 * button cannot be pressed (no amount, not enough cash), the bar is grey like it, and a tap takes you
 * to the field. */
function BuyBar({ target, label, icon, invalid, direct }: { target: RefObject<HTMLElement>; label: string; icon: ReactNode; invalid?: boolean;
  /** One tap presses the ticket's button: only where no money moves (create an account, practice). */
  direct?: boolean }) {
  const phone = useNarrow("(max-width: 719px), (max-height: 820px)");
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = target.current;
    if (!phone || !el || typeof IntersectionObserver !== "function") return;
    // The tab bar and this bar cover the bottom ~140 px, so the button counts as seen only above them.
    // On a short laptop screen there is no tab bar, and the bar is for a button that is off the screen:
    // over one that shows, even in part, it would be a second one.
    const desk = matchMedia("(min-width: 720px)").matches;
    const io = new IntersectionObserver(([e]) => setSeen(e.isIntersecting), desk ? undefined : { rootMargin: "0px 0px -140px 0px" });
    // The action slot itself is watched: it stays mounted while its button turns into the setup track
    // or a busy state, so the bar can never wait on a node that is gone.
    io.observe(el);
    return () => io.disconnect();
  }, [phone, target]);
  if (!phone) return null;
  const go = () => {
    const el = target.current;
    if (!el) return;
    // Creating an account or opening Practice moves no money, so one tap does it. An order is never
    // placed from the bar: it brings the ticket into view so the amount and fee are seen first.
    const cta = el.querySelector<HTMLElement>(".cta:not(:disabled)");
    const act = !!direct && !!cta && !invalid;
    const input = el.closest(".ticket")?.querySelector<HTMLElement>("input") ?? null;
    // The ticket sits in a sticky column taller than a short screen, where scrollIntoView stops
    // early: step the page until `off()` is 0 (or the page can scroll no further).
    const settle = (off: () => number) => {
      for (let i = 0; i < 6; i++) {
        const d = Math.round(off());
        const y = scrollY;
        if (Math.abs(d) < 4) break;
        scrollBy({ top: d, behavior: "instant" as ScrollBehavior });
        if (scrollY === y) break;
      }
    };
    if (act || !input) {
      // An action jumps (a smooth scroll can be cut short when the button turns into the setup
      // track), so the ticket and its progress are centred at once and the bar steps aside.
      settle(() => { const r = el.getBoundingClientRect(); return r.top - (innerHeight - r.height) / 2; });
    } else {
      // The amount and the button together, the amount just under the sticky header. When both do
      // not fit (short phones): the field first if it needs typing, else the button and what is above it.
      const head = document.querySelector("header.top")?.getBoundingClientRect().bottom ?? 0;
      const floor = innerHeight - 140;
      const span = el.getBoundingClientRect().bottom - input.getBoundingClientRect().top;
      if (invalid || span <= floor - head - 8) settle(() => input.getBoundingClientRect().top - head - 8);
      else settle(() => el.getBoundingClientRect().bottom - floor);
    }
    if (cta && act) {
      cta.focus({ preventScroll: true });
      cta.click();
      return;
    }
    if (cta && !invalid) return cta.focus({ preventScroll: true });
    input?.focus({ preventScroll: true });
  };
  return (
    <div className={"buy-bar" + (seen ? " off" : "") + (invalid ? " invalid" : "")} aria-hidden={seen || undefined}>
      <button onClick={go} tabIndex={seen ? -1 : undefined}>{icon}{label}</button>
    </div>
  );
}

export function Trade(p: { m: Market; g: Guard; me: Account; h: Holdings | null; now: number; refresh: () => Promise<unknown>; toast: (t: Toast) => void; done: Fill | null; clearDone: () => void; initial?: string; notice: MarketNotice | null }) {
  const { m, g, me, h, now, refresh, toast, done, clearDone } = p;
  const tk = useToken();
  const [amt, setAmt] = useState(p.initial ?? "100");
  const [busy, setBusy] = useState<string | null>(null);

  const act: Act = async (label, build, ok) => {
    setBusy(label);
    try {
      const hash = await me.send(build as never);
      toast({ kind: "ok", text: ok, href: txUrl(hash) });
      await refresh();
      return true;
    } catch (e) {
      toast({ kind: "err", text: explainError(e) });
      return false;
    } finally {
      setBusy(null);
    }
  };

  // The stored hint is about sMAG7's order: it shapes the first paint of the index's own page.
  useEffect(() => { if (h && tk.main) noteOrder(!!h.order); }, [h, tk.main]);

  if (!h) return tk.main && hadOrder() ? <OrderWait wait="Reading balances…" /> : <Ticket m={m} notice={p.notice} amt={amt} setAmt={setAmt} me={me} known={false} wait="Reading balances…" />;

  if (done)
    return (
      <button className="card filled" onClick={clearDone} aria-label="Close">
        <Poured parts={m.components} buy={done.buy} />
        <span className="filled-kind">{done.buy ? "Bought" : "Sold"}</span>
        <span className="filled-line">{done.buy ? <>+{fmt(done.shares, 7, 4)} <small>{tk.symbol}</small></> : <>+{usd7(done.usd)}</>}</span>
        <span className="muted">
          {done.buy ? <>−{usd7(done.usd)}</> : <>−{fmt(done.shares, 7, 4)} {tk.symbol}</>} · @ ${fmt(done.nav, 8)}
        </span>
      </button>
    );

  if (h.order) return <OrderCard m={m} g={g} me={me} h={h} now={now} busy={busy} act={act} />;

  const place = (label: string, build: (w: acct.Writers) => Promise<unknown>, ok = "Order placed") => {
    if (ok === "Order placed") askToNotify(); // a swap in the pool is done when it is signed
    void act(label, build, ok);
  };
  const addUsdc = async () => {
    setBusy("usdc");
    try {
      await me.usdcReady();
      toast({ kind: "ok", text: "USDC added" });
      return true;
    } catch (e) {
      toast({ kind: "err", text: explainError(e) });
      return false;
    } finally {
      setBusy(null);
    }
  };
  return <Ticket m={m} notice={p.notice} amt={amt} setAmt={setAmt} h={h} me={me} busy={busy} place={place} addUsdc={addUsdc} />;
}

/** The trade panel before an account exists: the same ticket, with account creation as its button.
 * Pass `m` and `notice` for the market-state line under it (App.tsx); `nav` and `components` alone
 * still draw the ticket. */
/** The signed-in ticket before the market can be read (loading, or the testnet unreachable): the
 * same panel on the stored price, its button saying why it waits. */
export function WaitPanel(p: { nav: bigint; components: Market["components"]; amt: string; setAmt: (a: string) => void; wait: string }) {
  const tk = useToken();
  if (tk.main && hadOrder()) return <OrderWait wait={p.wait} />;
  const m = { nav: { nav: p.nav, live: true } as Market["nav"], components: p.components };
  return <Ticket m={m} notice={null} amt={p.amt} setAmt={p.setAmt} known={false} wait={p.wait} signed />;
}

export function StartPanel(p: {
  m?: Pick<Market, "nav" | "components">;
  notice?: MarketNotice | null;
  nav?: bigint;
  components?: Market["components"];
  amt: string;
  setAmt: (a: string) => void;
  start: ReactNode;
  wait?: string;
  lead?: ReactNode;
}) {
  const m = p.m ?? { nav: { nav: p.nav ?? 0n, live: true } as Market["nav"], components: p.components ?? [] };
  return <Ticket m={m} notice={p.notice ?? null} amt={p.amt} setAmt={p.setAmt} start={p.start} lead={p.lead} known={!!p.m} wait={p.wait} />;
}

/** The sign-up button and links row while the testnet connects: same shape, nothing to press. */
export function OnboardWait({ wait, offline = false }: { wait: string; offline?: boolean }) {
  // Testnet unreachable: the same button slot offers Practice, which needs no testnet.
  if (offline)
    return (
      <div className="onboard-inline">
        <a className="cta" href="#demo"><Play size={16} fill="currentColor" /> Try with $1,000</a>
        <div className="alt-accounts" aria-hidden="true" style={{ visibility: "hidden" }}>
          <button className="link" tabIndex={-1} disabled><Wallet size={15} /> Wallet</button>
        </div>
      </div>
    );
  return (
    <div className="onboard-inline">
      <button className="cta" disabled>{wait.endsWith("…") ? <LoaderCircle className="spin-ico" size={20} /> : <CloudOff size={20} />} {wait}</button>
      <div className="alt-accounts" aria-hidden="true" style={{ visibility: "hidden" }}>
        <button className="link" tabIndex={-1} disabled><Wallet size={15} /> Wallet</button>
      </div>
    </div>
  );
}

// Whether this browser's account had an open order last time, so the loading shell is the order
// card's shape rather than the ticket's (no jump when the order lands). Per-viewer hint only.
const ORDER_HINT = "orbit7.order-hint";
function hadOrder() {
  try { return localStorage.getItem(ORDER_HINT) === "1"; } catch { return false; }
}
function noteOrder(open: boolean) {
  try { if (open) localStorage.setItem(ORDER_HINT, "1"); else localStorage.removeItem(ORDER_HINT); } catch { /* storage off */ }
}

/** The order card's shell while balances load: same rows, nothing claimed. */
function OrderWait({ wait }: { wait: string }) {
  const steps: Step[] = [
    { icon: <Check size={20} />, label: "Placed", state: "todo" },
    { icon: <Moon size={20} />, label: "Price", state: "todo" },
    { icon: <OrbitIcon size={20} />, label: "Filled", state: "todo" },
  ];
  return (
    <div className="card order" aria-busy="true">
      <span className="order-kind">Your order</span>
      <div className="order-amt">—</div>
      <p className="order-est" aria-hidden="true">&nbsp;</p>
      <Track steps={steps} />
      <button className="order-btn cancel" disabled>{wait.endsWith("…") ? <LoaderCircle className="spin-ico" size={18} /> : <CloudOff size={18} />} {wait}</button>
    </div>
  );
}

function OrderCard(p: { m: Market; g: Guard; me: Account; h: Holdings; now: number; busy: string | null; act: Act }) {
  const { m, g, me, h, now, busy, act } = p;
  const tk = useToken();
  const [asking, setAsking] = useState(false);
  const back = useRef(false);
  // When the confirm appeared: a second tap that lands within 400 ms is the first tap repeated, not a yes.
  const shownAt = useRef(0);
  const keep = () => { back.current = true; setAsking(false); };
  const o = h.order!;
  const waited = now - Number(o.placed_at);
  // What the order roughly gets at today's price, and when a closed market opens (one clock).
  const [est, setEst] = useState<bigint | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    (o.buy ? quoteBuy(o.amount, tk.vault) : quoteSell(o.amount, tk.vault)).then((q) => live && setEst(q)).catch(() => live && setEst(null));
    return () => { live = false; };
  }, [o.buy, o.amount, m.nav.nav, tk.vault]);
  const priceIn = h.ready;
  const closed = g.tone === "closed";
  const opens = closed && Number(m.nav.next_open) > now;
  // The vault refuses a cancel while the order is about to fill (marketStatus.ts cancelLocked).
  const filling = !h.parked && cancelLocked(m.nav, Number(o.placed_at), now, FILL_DELAY);
  const mid: ReactNode = closed ? <Moon size={20} /> : waited < FILL_DELAY ? <Countdown left={FILL_DELAY - waited} total={FILL_DELAY} /> : <Radio size={20} className="pulse-ico" />;
  const steps: Step[] = [
    { icon: <Check size={20} />, label: "Placed", state: "done" },
    { icon: mid, label: closed ? "Opens in " + until(Number(m.nav.next_open), now) : "Price", state: priceIn ? "done" : "now" },
    { icon: <OrbitIcon size={20} />, label: "Filled", state: priceIn ? "now" : "todo" },
  ];
  const cancel = async () => {
    if (await act("cancel", (w) => cancelOrder(me, o, () => w.vault.cancel({ user: me.address })), h.parked ? "Refunded" : "Cancelled")) return;
    setAsking(false);
  };
  if (h.parked) return <RefundCard amount={o.amount} busy={busy === "cancel"} disabled={!!busy} collect={() => void cancel()} />;
  return (
    <div className="card order">
      <span className="order-kind">{o.buy ? "Buy order" : "Sell order"}</span>
      <div className="order-amt">
        {o.buy ? (
          <>
            {usd7(o.amount)} <ArrowRight size={20} /> <OrbitIcon size={22} />
          </>
        ) : (
          <>
            {fmt(o.amount, 7, 4)} <OrbitIcon size={22} /> <ArrowRight size={20} /> $
          </>
        )}
      </div>
      {(est !== null || opens) && (
        <p className="order-est" style={{ visibility: est === undefined ? "hidden" : undefined }}>
          {/* Until the quote lands, a same-length stand-in keeps the line's wrap (and the card's height). */}
          {[est === undefined ? (o.buy ? "≈ 0.0000 " + tk.symbol : "≈ $00.00") : est != null && (o.buy ? "≈ " + fmt(est, 7, 4) + " " + tk.symbol : "≈ " + usd7(est)), opens && "priced\u00a0" + nyTime(Number(m.nav.next_open)).replace(/ /g, "\u00a0")].filter(Boolean).join(" · ")}
        </p>
      )}
      <Track steps={steps} />
      {asking && !filling ? (
        <div className="order-confirm" role="group" aria-label="Cancel this order?"
          onKeyDown={(e) => { if (e.key === "Escape" && !busy) { e.stopPropagation(); keep(); } }}>
          <span>Cancel this order?</span>
          {/* Yes on the left, Keep on the right: a quick second tap on the right of "Cancel order" lands on Keep */}
          <button className="order-btn danger cancel-yes" disabled={!!busy} onClick={() => { if (performance.now() - shownAt.current >= 400) void cancel(); }}>
            {busy === "cancel" ? <LoaderCircle className="spin-ico" size={18} aria-label="Cancelling" /> : "Yes, cancel"}
          </button>
          <button className="order-btn" autoFocus disabled={!!busy} onClick={keep}>Keep</button>
        </div>
      ) : (
        <button className="order-btn cancel" disabled={!!busy || filling} onClick={() => { shownAt.current = performance.now(); setAsking(true); }}
          ref={(el) => { if (el && back.current) { back.current = false; el.focus(); } }}>
          {filling ? FILLING : "Cancel order"}
        </button>
      )}
    </div>
  );
}
