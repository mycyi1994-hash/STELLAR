// Getting started, and buying or selling sMAG7: the order card follows an order from placed to
// filled, and a fill raises a browser notification when the page is in the background.
import { ReactNode, useEffect, useRef, useState } from "react";
import { ArrowRight, Check, ChevronDown, CircleDollarSign, FingerprintPattern, Fuel, Hourglass, KeyRound, LoaderCircle, Moon, Orbit as OrbitIcon, Radio, Wallet } from "lucide-react";
import * as acct from "./account";
import type { Account, Kind } from "./account";
import { DEPLOY, Fill, Holdings, Market, explainError, fmt, parse7, quoteBuy, quoteSell, txUrl, usd7 } from "./chain";
import { FILL_DELAY, Guard, Toast, until, useNarrow } from "./lib";
import { isClosed, reopening, type MarketNotice } from "./marketStatus";
import { Countdown, Step, Track } from "./ui";
import { Fan } from "./viz";

/* ---------- notifications ---------- */
export function askToNotify() {
  try {
    if ("Notification" in window && Notification.permission === "default") void Notification.requestPermission();
  } catch {
    /* not supported */
  }
}
export function notifyFill(f: Fill) {
  try {
    navigator.vibrate?.(40);
    if (!("Notification" in window) || Notification.permission !== "granted" || document.visibilityState === "visible") return;
    new Notification(f.buy ? "Bought sMAG7" : "Sold sMAG7", {
      body: f.buy ? `+${fmt(f.shares, 7, 4)} sMAG7 for ${usd7(f.usd)}` : `+${usd7(f.usd)} for ${fmt(f.shares, 7, 4)} sMAG7`,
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
    const labels = ["Fee", kind === "passkey" ? "Passkey" : kind === "wallet" ? "Wallet" : "Key", "$1,000"];
    return (
      <div className="setup-inline" aria-live="polite">
        <Track steps={icons.map((icon, i) => ({ icon, label: labels[i], state: i < step ? "done" : i === step ? "now" : "todo" }))} />
      </div>
    );
  }
  const alt = (
    <div className="alt-accounts">
      <button className="link" onClick={() => go("wallet")} title="Varial (formerly Freighter), LOBSTR, xBull, MetaMask and more">
        <Wallet size={15} /> Wallet
      </button>
      {passkeys && (
        <button className="link" onClick={() => go("key")} title="A testnet key kept in this browser">
          <KeyRound size={15} /> Test key
        </button>
      )}
    </div>
  );
  return (
      <div className="onboard-inline">
        <button className="cta" onClick={() => go(passkeys ? "passkey" : "key")} title="Get a testnet account with $1,000 of test USDC. Fees are paid for you.">
          {passkeys ? <FingerprintPattern size={20} /> : <KeyRound size={20} />}
          {passkeys ? "Create test account" : "Create local test account"}
        </button>
        {alt}
      </div>
    );
}

/* ---------- trade ---------- */
const BUY_PRESETS = [25, 50, 100, 250];
const SELL_PRESETS = [25, 50, 100];
export type Act = (label: string, build: (w: acct.Writers) => Promise<unknown>, ok: string) => Promise<boolean>;

export function Trade(p: { m: Market; g: Guard; me: Account; h: Holdings | null; now: number; refresh: () => Promise<unknown>; toast: (t: Toast) => void; done: Fill | null; clearDone: () => void; initial?: string; notice: MarketNotice | null }) {
  const { m, g, me, h, now, refresh, toast, done, clearDone } = p;
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [amt, setAmt] = useState(p.initial ?? "100");
  const [pct, setPct] = useState(100);
  const [quote, setQuote] = useState<bigint | null | undefined>();
  const [busy, setBusy] = useState<string | null>(null);

  const shares = h?.shares ?? 0n;
  const sellShares = (shares * BigInt(pct)) / 100n;
  const usdIn = parse7(amt);

  useEffect(() => {
    let live = true;
    setQuote(undefined);
    const t = setTimeout(async () => {
      const q = side === "buy" ? (usdIn > 0n ? await quoteBuy(usdIn).catch(() => null) : null) : sellShares > 0n ? await quoteSell(sellShares).catch(() => null) : null;
      if (live) setQuote(q);
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [side, usdIn, sellShares, m.nav.nav]);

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

  if (!h)
    return (
      <div className="card center small-card" role="status">
        <LoaderCircle className="spin-ico" size={22} /> Reading balances…
      </div>
    );

  if (done)
    return (
      <button className="card filled" onClick={clearDone} aria-label="Close">
        <span className="burst" />
        <span className="big-ico">
          <Check size={34} strokeWidth={3} />
        </span>
        <span className="filled-kind">{done.buy ? "Bought" : "Sold"}</span>
        <span className="filled-line">{done.buy ? <>+{fmt(done.shares, 7, 4)} <small>sMAG7</small></> : <>+{usd7(done.usd)}</>}</span>
        <span className="muted">
          {done.buy ? <>−{usd7(done.usd)}</> : <>−{fmt(done.shares, 7, 4)} sMAG7</>} · @ ${fmt(done.nav, 8)}
        </span>
      </button>
    );

  if (h.order) return <OrderCard m={m} g={g} me={me} h={h} now={now} busy={busy} act={act} />;

  const held = !m.nav.live;
  const buyErr = p.notice?.state === "paused" ? "Buys paused" : usdIn === 0n ? "Enter amount" : usdIn > h.usd ? "Not enough $" : usdIn > BigInt(DEPLOY.config.max_trade) ? "Max $1,000" : null;
  const sellErr = shares === 0n ? "No sMAG7" : null;
  const waitIco = g.tone === "closed" ? <Moon size={18} /> : g.tone === "wait" ? <Hourglass size={18} /> : null;
  const busyIco = me.kind === "passkey" ? <FingerprintPattern className="pulse-ico" size={22} /> : <LoaderCircle className="spin-ico" size={22} />;
  const place = (label: string, build: (w: acct.Writers) => Promise<unknown>) => {
    askToNotify();
    return act(label, build, "Order placed");
  };
  const fee = (usdIn * BigInt(DEPLOY.config.fee_bps)) / 10000n;
  const explainer = side === "buy" && p.notice?.state === "paused" ? "The vault has paused new buys." :
    held && isClosed(m.nav) ? "Queued until the market opens" + (reopening(m.nav.next_open) ? " " + reopening(m.nav.next_open) : "") + ". Estimates can change." :
    held ? "Queued until prices recover. Estimates can change." :
    "Fills at the next confirmed price, " + FILL_DELAY + " s or more after you order";
  return (
    <div className="card trade panel">
      <div className="trade-actions">
        <div className="trade-context">
          <div className="trade-name"><img alt="" width="23" src="./smag7.svg" /> sMAG7</div>
          <small>${fmt(m.nav.nav, 8)}{held ? " · Indicative" : ""}</small>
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
          <label className={`amount big${amt.length > 7 ? " long" : ""}`}>
            <span>$</span>
            <input inputMode="decimal" maxLength={13} value={amt} onChange={(e) => setAmt(e.target.value)} aria-label="Dollars to spend" style={{ width: `${Math.max(1, amt.length) + 0.2}ch` }} />
          </label>
          <p className="quote" role="status">
            {buyErr || (quote === undefined ? "Calculating…" : quote === null ? "Quote unavailable" : "≈ " + fmt(quote, 7, 4) + " sMAG7")}
          </p>
          <div className="presets">
            {BUY_PRESETS.map((v) => (
              <button key={v} aria-pressed={usdIn === BigInt(v) * 10000000n} className={amt === String(v) ? "on" : ""} onClick={() => setAmt(String(v))}>
                ${v}
              </button>
            ))}
          </div>
          <Fan components={m.components} usd={buyErr ? null : usdIn} fee={fee} />
          <dl className="panel-kv trade-kv">
            <div><dt>Fee included ({(DEPLOY.config.fee_bps / 100).toFixed(2)}%)</dt><dd>{buyErr ? "—" : usd7(fee)}</dd></div>
            <div><dt>Cash</dt><dd>{usd7(h.usd)}</dd></div>
          </dl>
          <button className="cta" disabled={!!buyErr || !!busy} onClick={() => place("buy", (w) => w.vault.place_buy({ user: me.address, usd_in: usdIn }))}>
            {busy ? busyIco : (buyErr ?? <>{waitIco}{held ? "Queue buy" : "Buy"} ${fmt(usdIn, 7)}</>)}
          </button>
        </>
      ) : (
        <>
          <p className="amount big static"><small>Est.</small>{sellShares > 0n ? (quote === undefined ? "…" : quote === null ? "—" : usd7(quote)) : "$0"}</p>
          <p className="quote" role="status">{sellShares > 0n ? <>{fmt(sellShares, 7, 4)} sMAG7{quote === null && " · Quote unavailable"}</> : "No shares to sell"}</p>
          <div className="presets">
            {SELL_PRESETS.map((v) => (
              <button key={v} aria-pressed={pct === v} className={pct === v ? "on" : ""} onClick={() => setPct(v)}>
                {v === 100 ? "All" : `${v}%`}
              </button>
            ))}
          </div>
          <dl className="panel-kv trade-kv">
            <div><dt>You hold</dt><dd>{fmt(shares, 7, 4)} sMAG7</dd></div>
          </dl>
          <button className="cta" disabled={!!sellErr || !!busy || sellShares === 0n} onClick={() => place("sell", (w) => w.vault.place_sell({ user: me.address, shares: sellShares }))}>
            {busy ? busyIco : (sellErr ?? <>{waitIco}{held ? "Queue sell" : "Sell"}</>)}
          </button>
        </>
      )}
      <p className="order-explainer">{explainer}</p>
    </div>
  );
}

/** The trade panel before an account exists: pick an amount and see the live quote, then create or connect a test account. */
export function StartPanel({ amt, setAmt, start, nav, components }: {
  components: { symbol: string; weight_bps: number }[];
  amt: string;
  setAmt: (a: string) => void;
  start: ReactNode;
  nav: bigint;
}) {
  const [quote, setQuote] = useState<bigint | null | undefined>();
  const compact = useNarrow();
  const usdIn = parse7(amt);
  useEffect(() => {
    let live = true;
    setQuote(undefined);
    const t = setTimeout(async () => {
      const q = usdIn > 0n ? await quoteBuy(usdIn).catch(() => null) : null;
      if (live) setQuote(q);
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [usdIn, nav]);
  const max = BigInt(DEPLOY.config.max_trade);
  const error = usdIn <= 0n ? "Enter a positive amount" : usdIn > max ? "Maximum " + usd7(max, 0) : null;
  const fee = (usdIn * BigInt(DEPLOY.config.fee_bps)) / 10000n;
  const estimate = (
    <div className="preview-body">
      <div className="preview-field">
        <label htmlFor="market-usd">You pay</label>
        <div>
          <span>$</span>
          <input id="market-usd" aria-label="You pay in USDC" value={amt} inputMode="decimal"
            maxLength={13} onChange={e => setAmt(e.target.value)} aria-invalid={!!error} />
          <b><CircleDollarSign size={21} /> USDC</b>
        </div>
      </div>
      <div className="presets">
        {BUY_PRESETS.map(v => (
          <button key={v} aria-pressed={usdIn === BigInt(v) * 10000000n}
            className={amt === String(v) ? "on" : ""} onClick={() => setAmt(String(v))}>
            ${v}
          </button>
        ))}
      </div>
      <Fan components={components} usd={error ? null : usdIn} fee={fee} />
      <dl className="panel-kv">
        <div><dt>You get about</dt><dd aria-live="polite">
          {error ?? (quote === undefined ? "Calculating…" : quote === null ? "Quote unavailable" : fmt(quote, 7, 4) + " sMAG7")}
        </dd></div>
        <div><dt>Fee included ({(DEPLOY.config.fee_bps / 100).toFixed(2)}%)</dt><dd>{error ? "—" : usd7(fee)}</dd></div>
      </dl>
    </div>
  );
  return (
    <section className="card panel preview" aria-label="Order preview">
      <details open={!compact}>
        <summary>Order preview <span>sMAG7</span><ChevronDown size={17} /></summary>
        {estimate}
      </details>
      <div className="compact-estimate" role="status">
        {error ?? (quote === undefined ? "Calculating…" : quote === null ? "Quote unavailable" : <>
          <b>{usd7(usdIn, 2)} ≈ {fmt(quote, 7, 4)} sMAG7</b>
          <span>Incl. {usd7(fee)} fee</span>
        </>)}
      </div>
      <div className="onboard">
        <p>Start with <b>$1,000 in test USDC</b></p>
        {start}
      </div>
    </section>
  );
}

function OrderCard(p: { m: Market; g: Guard; me: Account; h: Holdings; now: number; busy: string | null; act: Act }) {
  const { m, g, me, h, now, busy, act } = p;
  const [asking, setAsking] = useState(false);
  const back = useRef(false);
  const o = h.order!;
  const waited = now - Number(o.placed_at);
  const priceIn = h.ready;
  const closed = g.tone === "closed";
  const locked = !!busy || (priceIn && !closed);
  const mid: ReactNode = closed ? <Moon size={20} /> : waited < FILL_DELAY ? <Countdown left={FILL_DELAY - waited} total={FILL_DELAY} /> : <Radio size={20} className="pulse-ico" />;
  const steps: Step[] = [
    { icon: <Check size={20} />, label: "Placed", state: "done" },
    { icon: mid, label: closed ? "in " + until(Number(m.nav.next_open), now) : "Price", state: priceIn ? "done" : "now" },
    { icon: <OrbitIcon size={20} />, label: "Filled", state: priceIn ? "now" : "todo" },
  ];
  // Cancelling takes two taps: the first asks, the second signs. Keep is the default focus.
  const cancel = async () => {
    if (await act("cancel", (w) => w.vault.cancel({ user: me.address }), "Cancelled")) return;
    setAsking(false);
  };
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
      <Track steps={steps} />
      {asking && !(priceIn && !closed) ? (
        <div className="order-confirm" role="group" aria-label="Cancel this order?">
          <span>Cancel this order?</span>
          <button className="order-btn" autoFocus disabled={!!busy} onClick={() => { back.current = true; setAsking(false); }}>Keep</button>
          <button className="order-btn danger cancel-yes" disabled={!!busy} onClick={() => void cancel()}>
            {busy === "cancel" ? <LoaderCircle className="spin-ico" size={18} aria-label="Cancelling" /> : "Yes, cancel"}
          </button>
        </div>
      ) : (
        <button className="order-btn cancel" disabled={locked} onClick={() => setAsking(true)}
          ref={(el) => { if (el && back.current) { back.current = false; el.focus(); } }}>
          Cancel order
        </button>
      )}
    </div>
  );
}
