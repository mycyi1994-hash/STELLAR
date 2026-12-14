import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as acct from "./account";
import type { Account, Kind } from "./account";
import {
  C,
  D7,
  DEPLOY,
  Fill,
  Holdings,
  Market,
  NAMES,
  contractUrl,
  explainError,
  fmt,
  parse7,
  quoteBuy,
  quoteSell,
  readHoldings,
  readMarket,
  txUrl,
  usd7,
} from "./chain";
import { Orbit, WeightBar } from "./Orbit";

type Tab = "trade" | "pool" | "how";
type Toast = { kind: "ok" | "err"; text: string; href?: string } | null;

const LAUNCH = BigInt(DEPLOY.config.launch_nav);
const FILL_DELAY = DEPLOY.config.fill_delay;
const FEE = DEPLOY.config.fee_bps / 100;
const MAX_GAP = DEPLOY.config.max_gap_bps;

/* ---------- time ---------- */
function until(t: number, now: number) {
  let s = Math.max(0, t - now);
  const d = Math.floor(s / 86400);
  s -= d * 86400;
  const h = Math.floor(s / 3600);
  const m = Math.ceil((s - h * 3600) / 60);
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${m}m`;
  return `${m}m`;
}
const nyTime = (t: number) =>
  new Date(t * 1000).toLocaleString("en-US", { timeZone: "America/New_York", weekday: "short", hour: "numeric", minute: "2-digit" }) + " New York";
const ago = (t: number, now: number) => {
  const s = Math.max(0, now - t);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
};
const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

/* ---------- market status in one line ---------- */
type Status = { tone: "open" | "wait" | "closed"; text: string; why: string };
function status(m: Market): Status {
  const n = m.nav;
  const STATE = ["Open", "Weekend", "Holiday", "Early close", "Closed"];
  if (n.state !== 0 || n.blocked_by === 4) {
    const next = Number(n.next_open);
    return {
      tone: "closed",
      text: `${STATE[n.state] ?? "Closed"} · opens in ${until(next, m.now)}`,
      why: `The US market is closed. Orders fill after it opens (${nyTime(next)}). You can cancel until then.`,
    };
  }
  if (n.blocked_by === 9)
    return { tone: "wait", text: "Prices disagree · orders wait", why: `A stock's two price sources differ by more than ${MAX_GAP / 100}%. Orders wait until they agree.` };
  if (n.blocked_by === 5) return { tone: "wait", text: "Waiting for prices", why: "The latest prices are not confirmed yet. Orders wait for the next confirmed price." };
  if (!n.tradable) return { tone: "wait", text: "Buys paused", why: "New buys are paused and refunded. Selling still works." };
  return {
    tone: "open",
    text: "Market open",
    why: "Fills at the next confirmed price, usually within a minute.",
  };
}

/* ---------- app ---------- */
export function App() {
  const [m, setM] = useState<Market | null>(null);
  const [mErr, setMErr] = useState<string | null>(null);
  const [me, setMe] = useState<Account | null>(null);
  const [h, setH] = useState<Holdings | null>(null);
  const [tab, setTab] = useState<Tab>("trade");
  const [toast, setToast] = useState<Toast>(null);
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));

  const loadMarket = useCallback(async () => {
    try {
      setM(await readMarket());
      setMErr(null);
    } catch (e) {
      console.warn("market read failed:", explainError(e));
      setMErr(explainError(e));
    }
  }, []);
  const hRef = useRef<Holdings | null>(null);
  const loadMe = useCallback(async () => {
    if (!me) return;
    let next: Holdings;
    try {
      next = await readHoldings(me.address);
    } catch (e) {
      console.warn("balance read failed, keeping the last one:", explainError(e));
      return;
    }
    // The fill and the order's removal land in one transaction: read the fills before showing it.
    if (hRef.current?.order && !next.order) await loadMarket();
    hRef.current = next;
    setH(next);
  }, [me, loadMarket]);

  useEffect(() => {
    loadMarket();
    const t = setInterval(loadMarket, 10_000);
    return () => clearInterval(t);
  }, [loadMarket]);
  useEffect(() => {
    acct.restore().then(setMe).catch(() => null);
  }, []);
  useEffect(() => {
    loadMe();
    const t = setInterval(loadMe, h?.order ? 4_000 : 15_000);
    return () => clearInterval(t);
  }, [loadMe, h?.order]);
  useEffect(() => {
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), toast.kind === "err" ? 7000 : 5000);
    return () => clearTimeout(t);
  }, [toast]);

  const refresh = useCallback(() => Promise.all([loadMarket(), loadMe()]), [loadMarket, loadMe]);
  const st = m ? status({ ...m, now }) : null;

  return (
    <div className="app">
      <header className="top">
        <a className="brand" href="./">
          <img src="./logo.svg" alt="" width={30} height={30} />
          Orbit7
        </a>
        {st && (
          <span className={`pill ${st.tone}`} title={st.why}>
            {st.tone === "open" ? <span className="pulse" /> : <span className={`dot ${st.tone}`} />}
            {st.text}
          </span>
        )}
        {me && (
          <AccountChip
            me={me}
            onForget={() => {
              acct.forget();
              setMe(null);
              hRef.current = null;
              setH(null);
            }}
          />
        )}
      </header>

      <nav className="tabs" role="tablist">
        {(
          [
            ["trade", "Trade"],
            ["pool", "Pool"],
            ["how", "How it works"],
          ] as [Tab, string][]
        ).map(([k, label]) => (
          <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>
            {label}
          </button>
        ))}
      </nav>

      {!m && !mErr && <div className="loading">Reading the vault on Stellar testnet…</div>}
      {mErr && !m && <div className="card error">Could not reach Stellar testnet: {mErr}</div>}

      {m && st && tab === "trade" && (
        <main className="grid">
          <section className="hero">
            <h1>
              The Magnificent Seven{" "}
              <br />
              <span>in one token.</span>
            </h1>
            <p className="lede">Apple, Microsoft, NVIDIA, Amazon, Meta, Tesla and Alphabet in equal parts. Priced by two Chainlink sources. Testnet.</p>
            <Orbit nav={m.nav.nav} launch={LAUNCH} components={m.components} maxGap={MAX_GAP} spinning={st.tone === "open"} />
            <PriceCheck m={m} />
          </section>
          <section className="side">
            {me ? (
              <Trade m={m} st={st} me={me} h={h} now={now} refresh={refresh} toast={setToast} />
            ) : (
              <Onboard
                onDone={(a) => {
                  setMe(a);
                  setToast({ kind: "ok", text: "Your account is ready with $1,000 test dollars." });
                }}
                toast={setToast}
              />
            )}
            <Trades fills={m.fills} me={me?.address} now={now} />
          </section>
        </main>
      )}
      {m && tab === "pool" && <PoolView m={m} me={me} h={h} refresh={refresh} toast={setToast} goTrade={() => setTab("trade")} />}
      {m && tab === "how" && <How m={m} now={now} />}

      <footer className="foot">
        Testnet demo. sMAG7 is a synthetic price exposure, not shares, and the test dollars have no value.{" "}
        <a href={contractUrl(C.vault)} target="_blank" rel="noreferrer">
          Vault contract
        </a>
      </footer>

      {toast && (
        <div className={`toast ${toast.kind}`} role="status">
          {toast.text}
          {toast.href && (
            <a href={toast.href} target="_blank" rel="noreferrer">
              View
            </a>
          )}
        </div>
      )}
    </div>
  );
}

/* ---------- header account chip ---------- */
function AccountChip({ me, onForget }: { me: Account; onForget: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="acct">
      <button className="addr" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className="key-ico">{me.kind === "passkey" ? "🔑" : "🗝"}</span>
        {short(me.address)}
      </button>
      {open && (
        <div className="menu">
          <div className="menu-row">{me.kind === "passkey" ? "Passkey account" : "Test key in this browser"}</div>
          <a className="menu-row" href={contractUrl(me.address).replace("/contract/", me.address.startsWith("G") ? "/account/" : "/contract/")} target="_blank" rel="noreferrer">
            View on explorer
          </a>
          <button
            className="menu-row danger"
            onClick={() => {
              if (confirm("Forget this account on this device? Its test balance stays on-chain but you will not be able to use it here.")) onForget();
            }}
          >
            Forget this account
          </button>
        </div>
      )}
    </div>
  );
}

/* ---------- price check ---------- */
function PriceCheck({ m }: { m: Market }) {
  const [open, setOpen] = useState(false);
  const ok = m.nav.max_gap_bps <= MAX_GAP;
  return (
    <div className={`check ${ok ? "ok" : "bad"}`}>
      <button className="check-head" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className="check-ico">{ok ? "✓" : "!"}</span>
        <span>
          <b>Price check</b> · {ok ? "two sources agree" : "sources disagree"}, largest gap {(m.nav.max_gap_bps / 100).toFixed(2)}%
        </span>
        <span className="chev">{open ? "▴" : "▾"}</span>
      </button>
      {open && (
        <div className="check-body">
          <table>
            <thead>
              <tr>
                <th>Stock</th>
                <th>Index price</th>
                <th>Check price</th>
                <th>Gap</th>
              </tr>
            </thead>
            <tbody>
              {m.components.map((c) => (
                <tr key={c.symbol} className={c.gap_bps > MAX_GAP ? "bad" : ""}>
                  <td>
                    <b>{c.symbol}</b> <span className="muted">{NAMES[c.symbol]}</span>
                  </td>
                  <td>${fmt(c.price, 8)}</td>
                  <td>${fmt(c.check_price, 8)}</td>
                  <td>{(c.gap_bps / 100).toFixed(2)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted small">
            Index price: Chainlink tokenized-stock NAV on Base. Check price: Chainlink US stock price on Arbitrum. Orders fill only while every gap is under {MAX_GAP / 100}%.
          </p>
        </div>
      )}
    </div>
  );
}

/* ---------- onboarding ---------- */
function Onboard({ onDone, toast }: { onDone: (a: Account) => void; toast: (t: Toast) => void }) {
  const [step, setStep] = useState(-1);
  const [kind, setKind] = useState<Kind>("passkey");
  const passkeys = acct.passkeysSupported();
  const go = async (k: Kind) => {
    setKind(k);
    try {
      onDone(await acct.create(k, setStep));
    } catch (e) {
      toast({ kind: "err", text: explainError(e) });
      setStep(-1);
    }
  };
  if (step >= 0)
    return (
      <div className="card">
        <h2>Setting up</h2>
        <ol className="steps">
          {acct.STEPS.map((s, i) => (
            <li key={s} className={i < step ? "done" : i === step ? "now" : ""}>
              <span className="bullet">{i < step ? "✓" : i + 1}</span>
              {i === 1 && kind === "passkey" ? "Your passkey account" : s}
            </li>
          ))}
        </ol>
        {step === 1 && kind === "passkey" && <p className="muted small">Approve the passkey prompt from your device.</p>}
      </div>
    );
  return (
    <div className="card onboard">
      <h2>Try it with test money</h2>
      <p className="muted">One tap gives you an account and $1,000 test dollars. No seed phrase, no fees to pay.</p>
      {passkeys ? (
        <>
          <button className="cta" onClick={() => go("passkey")}>
            Create account with passkey
          </button>
          <button className="link" onClick={() => go("key")}>
            No passkey? Use a test key in this browser
          </button>
        </>
      ) : (
        <button className="cta" onClick={() => go("key")}>
          Create test account
        </button>
      )}
    </div>
  );
}

/* ---------- trade ---------- */
const BUY_PRESETS = [25, 50, 100, 250];
const SELL_PRESETS = [25, 50, 100];

function Trade(p: { m: Market; st: Status; me: Account; h: Holdings | null; now: number; refresh: () => Promise<unknown>; toast: (t: Toast) => void }) {
  const { m, st, me, h, now, refresh, toast } = p;
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [amt, setAmt] = useState("100");
  const [pct, setPct] = useState(100);
  const [quote, setQuote] = useState<bigint | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [done, setDone] = useState<Fill | null>(null);
  const lastOrder = useRef<boolean>(false);
  const before = useRef<bigint>(-1n);

  const shares = h?.shares ?? 0n;
  const sellShares = (shares * BigInt(pct)) / 100n;
  const usdIn = parse7(amt);
  const value = h ? (shares * m.nav.nav) / 100_000_000n : 0n;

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

  // An order that disappears either filled (a new fill of ours) or was refunded.
  useEffect(() => {
    const has = !!h?.order;
    if (lastOrder.current && !has) {
      const mine = m.fills.find((f) => f.user === me.address);
      if (mine && mine.at !== before.current) {
        setDone(mine);
        before.current = mine.at;
      } else toast({ kind: "err", text: "Your order was refunded: a pool limit stopped it." });
    }
    if (!lastOrder.current && has) before.current = m.fills.find((f) => f.user === me.address)?.at ?? -1n;
    lastOrder.current = has;
  }, [h?.order, m.fills, me.address, toast]);

  const act = async (label: string, build: (w: acct.Writers) => Promise<unknown>, ok: string) => {
    setBusy(label);
    try {
      const hash = await me.send(build as never);
      toast({ kind: "ok", text: ok, href: txUrl(hash) });
      await refresh();
    } catch (e) {
      toast({ kind: "err", text: explainError(e) });
    } finally {
      setBusy(null);
    }
  };

  if (!h) return <div className="card loading">Reading your balance…</div>;

  if (done)
    return (
      <div className="card filled">
        <div className="big-ico">✓</div>
        <h2>{done.buy ? "Bought" : "Sold"}</h2>
        <p className="filled-line">
          {fmt(done.shares, 7, 4)} sMAG7 {done.buy ? "for" : "→"} {usd7(done.usd)}
        </p>
        <p className="muted">at ${fmt(done.nav, 8)} per sMAG7, a price confirmed after you ordered.</p>
        <button className="cta" onClick={() => setDone(null)}>
          Done
        </button>
      </div>
    );

  if (h.order) return <OrderCard m={m} st={st} me={me} h={h} now={now} busy={busy} act={act} />;

  const buyErr = usdIn === 0n ? "Enter an amount" : usdIn > h.usd ? "Not enough test dollars" : usdIn > BigInt(DEPLOY.config.max_trade) ? "Max $1,000 per order" : null;
  const sellErr = shares === 0n ? "You have no sMAG7 yet" : null;
  return (
    <div className="card trade">
      <div className="bal">
        <div>
          <span className="muted small">Test dollars</span>
          <b>{usd7(h.usd)}</b>
        </div>
        <div>
          <span className="muted small">sMAG7</span>
          <b>{fmt(shares, 7, 4)}</b>
          {shares > 0n && <span className="muted small">≈ {usd7(value)}</span>}
        </div>
      </div>

      <div className="seg" role="tablist">
        <button className={side === "buy" ? "on" : ""} onClick={() => setSide("buy")}>
          Buy
        </button>
        <button className={side === "sell" ? "on" : ""} onClick={() => setSide("sell")}>
          Sell
        </button>
      </div>

      {side === "buy" ? (
        <>
          <div className="presets">
            {BUY_PRESETS.map((v) => (
              <button key={v} className={amt === String(v) ? "on" : ""} onClick={() => setAmt(String(v))}>
                ${v}
              </button>
            ))}
          </div>
          <label className="amount">
            <span>$</span>
            <input inputMode="decimal" value={amt} onChange={(e) => setAmt(e.target.value)} aria-label="Dollars to spend" />
          </label>
          <p className="quote">{quote !== null ? <>≈ {fmt(quote, 7, 4)} sMAG7 · fee {FEE}%</> : <>&nbsp;</>}</p>
          <button
            className="cta"
            disabled={!!buyErr || !!busy}
            onClick={() => act("buy", (w) => w.vault.place_buy({ user: me.address, usd_in: usdIn }), "Order placed. It fills at the next confirmed price.")}
          >
            {busy ? "Confirm on your device…" : (buyErr ?? `Buy for $${fmt(usdIn, 7)}`)}
          </button>
        </>
      ) : (
        <>
          <div className="presets">
            {SELL_PRESETS.map((v) => (
              <button key={v} className={pct === v ? "on" : ""} onClick={() => setPct(v)}>
                {v === 100 ? "All" : `${v}%`}
              </button>
            ))}
          </div>
          <p className="quote big">{sellShares > 0n ? <>{fmt(sellShares, 7, 4)} sMAG7 ≈ {quote !== null ? usd7(quote) : "…"}</> : <>&nbsp;</>}</p>
          <button
            className="cta"
            disabled={!!sellErr || !!busy || sellShares === 0n}
            onClick={() => act("sell", (w) => w.vault.place_sell({ user: me.address, shares: sellShares }), "Order placed. It fills at the next confirmed price.")}
          >
            {busy ? "Confirm on your device…" : (sellErr ?? "Sell")}
          </button>
        </>
      )}
      <p className={`hint ${st.tone}`}>{st.why}</p>
    </div>
  );
}

function OrderCard(p: {
  m: Market;
  st: Status;
  me: Account;
  h: Holdings;
  now: number;
  busy: string | null;
  act: (label: string, build: (w: acct.Writers) => Promise<unknown>, ok: string) => Promise<void>;
}) {
  const { m, st, me, h, now, busy, act } = p;
  const o = h.order!;
  const placed = Number(o.placed_at);
  const waited = now - placed;
  const delayPct = Math.min(100, (waited / FILL_DELAY) * 100);
  const priceIn = h.ready;
  const steps = [
    { label: "Order placed", done: true },
    {
      label:
        st.tone === "closed"
          ? `Market opens in ${until(Number(m.nav.next_open), now)}`
          : priceIn || waited < FILL_DELAY
            ? "Price confirmed after your order"
            : "Waiting for the next confirmed price",
      done: priceIn,
    },
    { label: "Filled", done: false },
  ];
  return (
    <div className="card order">
      <div className="order-head">
        <div className="spinner" aria-hidden />
        <div>
          <h2>{o.buy ? `Buying for ${usd7(o.amount)}` : `Selling ${fmt(o.amount, 7, 4)} sMAG7`}</h2>
          <p className="muted small">placed {ago(placed, now)}</p>
        </div>
      </div>
      <ol className="steps">
        {steps.map((s, i) => (
          <li key={i} className={s.done ? "done" : i === steps.findIndex((x) => !x.done) ? "now" : ""}>
            <span className="bullet">{s.done ? "✓" : i + 1}</span>
            {s.label}
          </li>
        ))}
      </ol>
      {st.tone === "open" && !priceIn && (
        <div className={`bar ${waited >= FILL_DELAY ? "wait" : ""}`}>
          <span style={{ width: `${delayPct}%` }} />
        </div>
      )}
      <p className={`hint ${st.tone}`}>
        {st.tone === "open" ? (priceIn ? "Your price is in. The fill lands in a few seconds." : "Your order fills at the first price confirmed at least 20 seconds after you ordered, so nobody can trade on a price they saw first.") : st.why}
      </p>
      <button
        className="ghost"
        disabled={!!busy || (priceIn && st.tone === "open")}
        onClick={() => act("cancel", (w) => w.vault.cancel({ user: me.address }), o.buy ? "Cancelled. Your dollars are back." : "Cancelled. Your sMAG7 is back.")}
      >
        {busy === "cancel" ? "Confirm on your device…" : "Cancel order"}
      </button>
    </div>
  );
}

/* ---------- latest trades ---------- */
function Trades({ fills, me, now }: { fills: Fill[]; me?: string; now: number }) {
  if (fills.length === 0) return null;
  return (
    <div className="card trades">
      <h3>Latest fills</h3>
      <ul>
        {fills.slice(0, 6).map((f, i) => (
          <li key={i}>
            <span className={`tag ${f.buy ? "b" : "s"}`}>{f.buy ? "Buy" : "Sell"}</span>
            <span>{usd7(f.usd)}</span>
            <span className="muted">@ ${fmt(f.nav, 8)}</span>
            <span className="muted right">
              {f.user === me ? "you · " : ""}
              {ago(Number(f.at), now)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ---------- pool ---------- */
function PoolView(p: { m: Market; me: Account | null; h: Holdings | null; refresh: () => Promise<unknown>; toast: (t: Toast) => void; goTrade: () => void }) {
  const { m, me, h, refresh, toast, goTrade } = p;
  const [amt, setAmt] = useState("500");
  const [busy, setBusy] = useState(false);
  const pool = m.pool;
  const exposure = Number(pool.exposure_bps) / 100;
  const v = parse7(amt);
  const run = async (build: (w: acct.Writers) => Promise<unknown>, ok: string) => {
    if (!me) return;
    setBusy(true);
    try {
      const hash = await me.send(build as never);
      toast({ kind: "ok", text: ok, href: txUrl(hash) });
      await refresh();
    } catch (e) {
      toast({ kind: "err", text: explainError(e) });
    } finally {
      setBusy(false);
    }
  };
  const lpShares = h && h.lpValue > 0n ? (h.lp * v) / h.lpValue : 0n;
  return (
    <main className="narrow">
      <div className="card">
        <h2>The pool</h2>
        <p className="muted">Liquidity providers take the other side of every trade. When the index falls they gain, when it rises they pay. Buys stop when holders' claims reach 80% of the pool.</p>
        <div className="stats">
          <div>
            <span className="muted small">Pool</span>
            <b>{usd7(pool.assets, 0)}</b>
          </div>
          <div>
            <span className="muted small">Holders' claims</span>
            <b>{usd7(pool.liability, 0)}</b>
          </div>
          <div>
            <span className="muted small">sMAG7 out</span>
            <b>{fmt(pool.supply, 7, 2)}</b>
          </div>
        </div>
        <div className="gauge" aria-label={`Exposure ${exposure.toFixed(1)}% of 80% limit`}>
          <span style={{ width: `${Math.min(100, (exposure / 80) * 100)}%` }} />
        </div>
        <p className="muted small">Exposure {exposure.toFixed(1)}% of the 80% limit</p>
        <WeightBar components={m.components} />
      </div>
      <div className="card">
        <h3>Your share</h3>
        {!me || !h ? (
          <button className="ghost" onClick={goTrade}>
            Create an account first
          </button>
        ) : (
          <>
            <p className="filled-line">{usd7(h.lpValue)}</p>
            <label className="amount">
              <span>$</span>
              <input inputMode="decimal" value={amt} onChange={(e) => setAmt(e.target.value)} aria-label="Dollars" />
            </label>
            <div className="row2">
              <button className="cta" disabled={busy || v === 0n || v > h.usd} onClick={() => run((w) => w.vault.lp_deposit({ user: me.address, usd_in: v }), "Added to the pool.")}>
                Add
              </button>
              <button
                className="ghost"
                disabled={busy || lpShares === 0n || lpShares > h.lp}
                onClick={() => run((w) => w.vault.lp_withdraw({ user: me.address, lp_shares: lpShares }), "Withdrawn from the pool.")}
              >
                Withdraw
              </button>
            </div>
          </>
        )}
      </div>
    </main>
  );
}

/* ---------- how it works ---------- */
function How({ m, now }: { m: Market; now: number }) {
  const rows = useMemo(
    () => [
      ["Market clock", "NYSE calendar as a contract: 24/5 sessions, holidays and early closes, 2026–2035.", C.clock],
      ["Index price relay", "Chainlink tokenized-stock NAV (Base), copied round by round.", C.indexRelay],
      ["Check price relay", "Chainlink US stock price (Arbitrum), copied round by round.", C.checkRelay],
      ["Vault and sMAG7 token", "Takes orders, checks both prices and the clock, fills.", C.vault],
      ["Test dollar", "Faucet: $1,000 a day per account. No value.", C.usd],
    ],
    [],
  );
  const age = now - Number(m.nav.oldest_check);
  return (
    <main className="narrow">
      <div className="card">
        <h2>How a buy fills</h2>
        <div className="flow">
          <div className="node src">
            <b>Base</b>
            <span>Chainlink NAV</span>
          </div>
          <div className="node src">
            <b>Arbitrum</b>
            <span>Chainlink price</span>
          </div>
          <div className="arrow">
            <i />
          </div>
          <div className="node">
            <b>Relayer</b>
            <span>copies each round every 30s</span>
          </div>
          <div className="arrow">
            <i />
          </div>
          <div className="node guard">
            <b>Price guard</b>
            <span>market open · both fresh · gap &lt; {MAX_GAP / 100}%</span>
          </div>
          <div className="arrow">
            <i />
          </div>
          <div className="node fill">
            <b>Fill</b>
            <span>at a price confirmed after your order</span>
          </div>
        </div>
        <ul className="rules">
          <li>
            <b>Two sources must agree.</b> Every stock is priced twice, by independent Chainlink feeds on two chains. If any pair is more than {MAX_GAP / 100}% apart, nothing fills.
          </li>
          <li>
            <b>Only while the US market trades.</b> The clock contract knows the NYSE calendar. Orders placed on a weekend or holiday wait for the open, and you can cancel until then.
          </li>
          <li>
            <b>No trading on a price you saw first.</b> An order fills at the first price confirmed {FILL_DELAY}s or more after it was placed.
          </li>
        </ul>
        <p className="muted small">Prices last confirmed {age < 120 ? `${age}s` : until(now + age, now)} ago. Anyone can check every stored price against its Chainlink round with <code>npm run verify</code>.</p>
      </div>
      <div className="card">
        <h3>Contracts on testnet</h3>
        <ul className="contracts">
          {rows.map(([name, what, id]) => (
            <li key={id}>
              <div>
                <b>{name}</b>
                <span className="muted small">{what}</span>
              </div>
              <a href={contractUrl(id)} target="_blank" rel="noreferrer">
                {short(id)}
              </a>
            </li>
          ))}
        </ul>
        <p className="muted small">
          What you trust: our relayer, to copy prices faithfully and stay online. The contracts limit it: source times only move forward, one post moves a price at most 30%, and the two sources must still agree.
        </p>
      </div>
    </main>
  );
}
