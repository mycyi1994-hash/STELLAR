// Getting started, and buying or selling sMAG7: the order card follows an order from placed to
// filled, and a fill raises a browser notification when the page is in the background.
import { ReactNode, useEffect, useState } from "react";
import { ArrowRight, Check, CircleDollarSign, FingerprintPattern, Fuel, Hourglass, KeyRound, LoaderCircle, Moon, Orbit as OrbitIcon, Radio, Wallet, X } from "lucide-react";
import * as acct from "./account";
import type { Account, Kind } from "./account";
import { DEPLOY, Fill, Holdings, Market, explainError, fmt, parse7, quoteBuy, quoteSell, txUrl, usd7 } from "./chain";
import { FILL_DELAY, Guard, LAUNCH, MAX_GAP, Toast, until } from "./lib";
import { Orbit } from "./Orbit";
import { Countdown, Step, Track } from "./ui";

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
/** The sign-up card. `inline` drops the card and the $1,000 gift: one Start button for Studio pages. */
export function Onboard({ m, g, onDone, toast, compact, inline, embedded }: { m: Market; g: Guard; onDone: (a: Account) => void; toast: (t: Toast) => void; compact?: boolean; inline?: boolean; embedded?: boolean }) {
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
      <div className={inline ? "setup-inline" : "card setup"} aria-live="polite">
        <Track steps={icons.map((icon, i) => ({ icon, label: labels[i], state: i < step ? "done" : i === step ? "now" : "todo" }))} />
      </div>
    );
  }
  const alt = (
    <div className="alt-accounts">
      <button className="link" onClick={() => go("wallet")} title="Freighter, LOBSTR, xBull, Albedo, Hana and more">
        <Wallet size={15} /> Wallet
      </button>
      {passkeys && (
        <button className="link" onClick={() => go("key")} title="A testnet key kept in this browser">
          <KeyRound size={15} /> Test key
        </button>
      )}
    </div>
  );
  if (inline)
    return (
      <div className="onboard-inline">
        <button className="cta" onClick={() => go(passkeys ? "passkey" : "key")} title="Get a testnet account with $1,000 of test USDC. Fees are paid for you.">
          {passkeys ? <FingerprintPattern size={20} /> : <KeyRound size={20} />}
          {passkeys ? "Start" : "Start with a test key"}
        </button>
        {alt}
      </div>
    );
  return (
    <div className={`card onboard ${compact ? "compact" : ""}`}>
      {!compact && !embedded && (
        <div className="onboard-orbit">
          <Orbit
            nav={m.nav.nav}
            launch={LAUNCH}
            components={m.components}
            maxGap={MAX_GAP}
            live={g.tone === "open"}
            center={
              <>
                <CircleDollarSign size={22} className="gift-ico" />
                <div className="core-num">$1,000</div>
                <div className="core-label">USDC</div>
              </>
            }
          />
        </div>
      )}
      <div className={`gift ${compact ? "show" : ""}`}>
        <CircleDollarSign size={28} />
        <b>$1,000</b>
        <span>USDC</span>
      </div>
      <button className="cta" onClick={() => go(passkeys ? "passkey" : "key")}>
        {passkeys ? <FingerprintPattern size={20} /> : <KeyRound size={20} />}
        {passkeys ? "Start" : "Start with a test key"}
      </button>
      <div className="perks">
        {passkeys ? (
          <span title="Sign with Face ID, Touch ID or Windows Hello. No seed phrase.">
            <FingerprintPattern size={16} /> No seed phrase
          </span>
        ) : (
          <span title="This test account is stored only in this browser.">
            <KeyRound size={16} /> Local key
          </span>
        )}
        <span title="Fees are paid for you on testnet">
          <Fuel size={16} /> No fees
        </span>
      </div>
      {alt}
    </div>
  );
}

/* ---------- trade ---------- */
const BUY_PRESETS = [25, 50, 100, 250];
const SELL_PRESETS = [25, 50, 100];
export type Act = (label: string, build: (w: acct.Writers) => Promise<unknown>, ok: string) => Promise<boolean>;

export function Trade(p: { m: Market; g: Guard; me: Account; h: Holdings | null; now: number; refresh: () => Promise<unknown>; toast: (t: Toast) => void; done: Fill | null; clearDone: () => void; initial?: string }) {
  const { m, g, me, h, now, refresh, toast, done, clearDone } = p;
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [amt, setAmt] = useState(p.initial ?? "100");
  const [pct, setPct] = useState(100);
  const [quote, setQuote] = useState<bigint | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const shares = h?.shares ?? 0n;
  const sellShares = (shares * BigInt(pct)) / 100n;
  const usdIn = parse7(amt);

  useEffect(() => {
    let live = true;
    setQuote(null);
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
      <div className="card center small-card">
        <LoaderCircle className="spin-ico" size={22} />
      </div>
    );

  if (done)
    return (
      <button className="card filled" onClick={clearDone} aria-label="Close">
        <span className="burst" />
        <span className="big-ico">
          <Check size={34} strokeWidth={3} />
        </span>
        <span className="filled-line">{done.buy ? <>+{fmt(done.shares, 7, 4)} <OrbitIcon size={20} /></> : <>+{usd7(done.usd)}</>}</span>
        <span className="muted">
          {done.buy ? <>−{usd7(done.usd)}</> : <>−{fmt(done.shares, 7, 4)} sMAG7</>} · @ ${fmt(done.nav, 8)}
        </span>
      </button>
    );

  if (h.order) return <OrderCard m={m} g={g} me={me} h={h} now={now} busy={busy} act={act} />;

  const buyErr = usdIn === 0n ? "Enter amount" : usdIn > h.usd ? "Not enough $" : usdIn > BigInt(DEPLOY.config.max_trade) ? "Max $1,000" : null;
  const sellErr = shares === 0n ? "No sMAG7" : null;
  const waitIco = g.tone === "closed" ? <Moon size={18} /> : g.tone === "wait" ? <Hourglass size={18} /> : null;
  const busyIco = me.kind === "passkey" ? <FingerprintPattern className="pulse-ico" size={22} /> : <LoaderCircle className="spin-ico" size={22} />;
  const place = (label: string, build: (w: acct.Writers) => Promise<unknown>) => {
    askToNotify();
    return act(label, build, "Order placed");
  };
  return (
    <div className="card trade panel">
      <div className="seg" role="tablist">
        <button role="tab" aria-selected={side === "buy"} className={side === "buy" ? "on" : ""} onClick={() => setSide("buy")}>
          Buy
        </button>
        <button role="tab" aria-selected={side === "sell"} className={side === "sell" ? "on" : ""} onClick={() => setSide("sell")}>
          Sell
        </button>
      </div>

      {side === "buy" ? (
        <>
          <label className="amount big">
            <span>$</span>
            <input inputMode="decimal" value={amt} onChange={(e) => setAmt(e.target.value)} aria-label="Dollars to spend" style={{ width: `${Math.max(1, amt.length) + 0.2}ch` }} />
          </label>
          <p className="quote">{quote !== null ? <>≈ {fmt(quote, 7, 4)} sMAG7</> : " "}</p>
          <div className="presets">
            {BUY_PRESETS.map((v) => (
              <button key={v} className={amt === String(v) ? "on" : ""} onClick={() => setAmt(String(v))}>
                ${v}
              </button>
            ))}
          </div>
          <dl className="panel-kv">
            <div><dt>Cash</dt><dd>{usd7(h.usd)}</dd></div>
          </dl>
          <button className="cta" disabled={!!buyErr || !!busy} onClick={() => place("buy", (w) => w.vault.place_buy({ user: me.address, usd_in: usdIn }))}>
            {busy ? busyIco : (buyErr ?? <>{waitIco}Buy ${fmt(usdIn, 7)}</>)}
          </button>
        </>
      ) : (
        <>
          <p className="amount big static">{sellShares > 0n ? (quote !== null ? usd7(quote) : "…") : "$0"}</p>
          <p className="quote">{sellShares > 0n ? <>{fmt(sellShares, 7, 4)} sMAG7</> : " "}</p>
          <div className="presets">
            {SELL_PRESETS.map((v) => (
              <button key={v} className={pct === v ? "on" : ""} onClick={() => setPct(v)}>
                {v === 100 ? "All" : `${v}%`}
              </button>
            ))}
          </div>
          <dl className="panel-kv">
            <div><dt>You hold</dt><dd>{fmt(shares, 7, 4)} sMAG7</dd></div>
          </dl>
          <button className="cta" disabled={!!sellErr || !!busy || sellShares === 0n} onClick={() => place("sell", (w) => w.vault.place_sell({ user: me.address, shares: sellShares }))}>
            {busy ? busyIco : (sellErr ?? <>{waitIco}Sell</>)}
          </button>
        </>
      )}
    </div>
  );
}

/** The trade panel before an account exists: pick an amount and see the live quote, then Start. */
export function StartPanel({ amt, setAmt, start }: { amt: string; setAmt: (a: string) => void; start: ReactNode }) {
  const [quote, setQuote] = useState<bigint | null>(null);
  const usdIn = parse7(amt);
  useEffect(() => {
    let live = true;
    setQuote(null);
    const t = setTimeout(async () => {
      const q = usdIn > 0n ? await quoteBuy(usdIn).catch(() => null) : null;
      if (live) setQuote(q);
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [usdIn]);
  return (
    <div className="card panel start">
      <div className="panel-title">Buy sMAG7</div>
      <label className="amount big">
        <span>$</span>
        <input inputMode="decimal" value={amt} onChange={(e) => setAmt(e.target.value)} aria-label="Dollars to spend" style={{ width: `${Math.max(1, amt.length) + 0.2}ch` }} />
      </label>
      <p className="quote">{quote !== null ? <>≈ {fmt(quote, 7, 4)} sMAG7</> : " "}</p>
      <div className="presets">
        {BUY_PRESETS.map((v) => (
          <button key={v} className={amt === String(v) ? "on" : ""} onClick={() => setAmt(String(v))}>
            ${v}
          </button>
        ))}
      </div>
      <dl className="panel-kv">
        <div><dt><CircleDollarSign size={15} /> Test USDC to start</dt><dd>$1,000</dd></div>
        <div><dt><Fuel size={15} /> Network fees</dt><dd>Paid for you</dd></div>
      </dl>
      <div className="onboard">{start}</div>
    </div>
  );
}

function OrderCard(p: { m: Market; g: Guard; me: Account; h: Holdings; now: number; busy: string | null; act: Act }) {
  const { m, g, me, h, now, busy, act } = p;
  const o = h.order!;
  const waited = now - Number(o.placed_at);
  const priceIn = h.ready;
  const closed = g.tone === "closed";
  const mid: ReactNode = closed ? <Moon size={20} /> : waited < FILL_DELAY ? <Countdown left={FILL_DELAY - waited} total={FILL_DELAY} /> : <Radio size={20} className="pulse-ico" />;
  const steps: Step[] = [
    { icon: <Check size={20} />, label: "Placed", state: "done" },
    { icon: mid, label: closed ? until(Number(m.nav.next_open), now) : "Price", state: priceIn ? "done" : "now" },
    { icon: <OrbitIcon size={20} />, label: "Filled", state: priceIn ? "now" : "todo" },
  ];
  return (
    <div className="card order">
      <button
        className="icon-btn cancel"
        disabled={!!busy || (priceIn && !closed)}
        onClick={() => act("cancel", (w) => w.vault.cancel({ user: me.address }), "Cancelled")}
        aria-label="Cancel order"
        title="Cancel order"
      >
        {busy === "cancel" ? <LoaderCircle className="spin-ico" size={18} /> : <X size={18} />}
      </button>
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
    </div>
  );
}
