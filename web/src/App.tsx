import { useCallback, useEffect, useRef, useState } from "react";
import type React from "react";
import {
  BASE_FEEDS,
  Component,
  D7,
  DEPLOY,
  NAMES,
  NavInfo,
  P8,
  Pool,
  STATE_LABEL,
  accountExists,
  actions,
  connect,
  explainError,
  fmt,
  fundWithFriendbot,
  parse7,
  quoteBuy,
  quoteSell,
  readIndex,
  readUser,
} from "./chain";

type User = Awaited<ReturnType<typeof readUser>>;
type Toast = { kind: "ok" | "err" | "busy"; text: string; hash?: string } | null;

const COLORS = ["#fdda24", "#ffffff", "#7cf2c1", "#ff8a65", "#8ab4ff", "#ff5fa2", "#b18cff"];
const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;
const ago = (t: bigint) => {
  const s = Math.max(0, Math.floor(Date.now() / 1000) - Number(t));
  return s < 90 ? `${s}s ago` : s < 5400 ? `${Math.round(s / 60)}m ago` : `${Math.round(s / 3600)}h ago`;
};
const until = (t: bigint) => {
  const s = Math.max(0, Number(t) - Math.floor(Date.now() / 1000));
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  return d > 0 ? `${d}d ${h}h` : h > 0 ? `${h}h ${m}m` : `${m}m`;
};

function useTick(ms: number) {
  const [, set] = useState(0);
  useEffect(() => {
    const id = setInterval(() => set((x) => x + 1), ms);
    return () => clearInterval(id);
  }, [ms]);
}

export default function App() {
  const [nav, setNav] = useState<NavInfo | null>(null);
  const [components, setComponents] = useState<Component[]>([]);
  const [pool, setPool] = useState<Pool | null>(null);
  const [readErr, setReadErr] = useState<string | null>(null);
  const [readAt, setReadAt] = useState<number>(0);
  const [addr, setAddr] = useState<string | null>(null);
  const [funded, setFunded] = useState<boolean | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [toast, setToast] = useState<Toast>(null);
  useTick(1000);

  const refresh = useCallback(async () => {
    try {
      const r = await readIndex();
      setNav(r.nav);
      setComponents(r.components);
      setPool(r.pool);
      setReadErr(null);
      setReadAt(Date.now());
    } catch (e) {
      setReadErr(explainError(e));
    }
    if (addr) {
      try {
        const ok = await accountExists(addr);
        setFunded(ok);
        if (ok) setUser(await readUser(addr));
      } catch {
        /* keep last values */
      }
    }
  }, [addr]);

  useEffect(() => {
    refresh();
    const id = setInterval(refresh, 15000);
    return () => clearInterval(id);
  }, [refresh]);

  const run = async (label: string, f: () => Promise<{ hash: string }>) => {
    setToast({ kind: "busy", text: `${label}: confirm in Freighter…` });
    try {
      const r = await f();
      setToast({ kind: "ok", text: `${label}: done`, hash: r.hash });
      await refresh();
      return true;
    } catch (e) {
      setToast({ kind: "err", text: explainError(e) });
      return false;
    }
  };

  const onConnect = async () => {
    try {
      const a = await connect();
      setAddr(a);
    } catch (e) {
      setToast({ kind: "err", text: explainError(e) });
    }
  };

  const onFund = async () => {
    if (!addr) return;
    setToast({ kind: "busy", text: "Asking Friendbot for test XLM…" });
    try {
      await fundWithFriendbot(addr);
      setToast({ kind: "ok", text: "Account funded with test XLM" });
      await refresh();
    } catch (e) {
      setToast({ kind: "err", text: explainError(e) });
    }
  };

  return (
    <div className="app">
      <Header nav={nav} addr={addr} onConnect={onConnect} />
      <main>
        <section className="hero">
          <div className="hero-copy">
            <span className="eyebrow">On Stellar · priced by Chainlink</span>
            <h1>
              Seven giants.
              <br />
              <em>One token.</em>
            </h1>
            <p className="lede">
              sMAG7 follows Apple, Microsoft, NVIDIA, Amazon, Meta, Tesla and Alphabet in equal parts. Stellar has no
              stocks yet. You do not have to wait.
            </p>
            <div className="hero-stats">
              <Stat label="sMAG7 price" value={nav ? `$${fmt(nav.nav, 8, 2)}` : "…"} live={!!nav?.fresh} />
              <Stat label="Pool backing" value={pool ? `$${fmt(pool.assets, 7, 0)}` : "…"} />
              <Stat label="Held by users" value={pool ? `${fmt(pool.supply, 7, 3)} sMAG7` : "…"} />
            </div>
            {readErr && <p className="warn">Live data unavailable: {readErr}</p>}
          </div>
          <Orbit components={components} nav={nav} />
        </section>

        <section className="grid">
          <Trade
            nav={nav}
            addr={addr}
            funded={funded}
            user={user}
            onConnect={onConnect}
            onFund={onFund}
            run={run}
          />
          <Basket components={components} nav={nav} readAt={readAt} />
        </section>

        <Honest />

        <section className="grid">
          <LpCard pool={pool} nav={nav} addr={addr} user={user} run={run} />
          <Rules />
        </section>
      </main>
      <Footer />
      {toast && <ToastView toast={toast} onClose={() => setToast(null)} />}
    </div>
  );
}

function Header({ nav, addr, onConnect }: { nav: NavInfo | null; addr: string | null; onConnect: () => void }) {
  return (
    <header className="top">
      <a className="brand" href="#">
        <img src="./logo.svg" alt="" width={34} height={34} />
        <span>Orbit7</span>
      </a>
      <SessionPill nav={nav} />
      {addr ? (
        <span className="addr" title={addr}>
          <span className="dot" /> {short(addr)}
        </span>
      ) : (
        <button className="btn ghost" onClick={onConnect}>
          Connect Freighter
        </button>
      )}
    </header>
  );
}

function SessionPill({ nav }: { nav: NavInfo | null }) {
  if (!nav) return <span className="pill">Reading market…</span>;
  if (nav.state === 0 && nav.fresh)
    return (
      <span className="pill open">
        <span className="pulse" /> Market live · closes in {until(nav.closes_at)}
      </span>
    );
  if (nav.state === 0)
    return <span className="pill warn">Market open · waiting for this session's prices</span>;
  return (
    <span className="pill closed">
      {STATE_LABEL[nav.state]} · opens in {nav.next_open > 0n ? until(nav.next_open) : "—"}
    </span>
  );
}

function Stat({ label, value, live }: { label: string; value: string; live?: boolean }) {
  return (
    <div className="stat">
      <span>{label}</span>
      <b>
        {value}
        {live && <i className="livedot" title="Live" />}
      </b>
    </div>
  );
}

function Orbit({ components, nav }: { components: Component[]; nav: NavInfo | null }) {
  const n = components.length || 7;
  return (
    <div className="orbit" aria-label="The seven stocks in sMAG7">
      <div className="ring r1" />
      <div className="ring r2" />
      <div className="spin">
        {(components.length ? components : Array.from({ length: 7 }, () => null)).map((c, i) => {
          const angle = (360 / n) * i;
          const size = c ? 54 + (c.weight_bps - 1428) / 12 : 54;
          return (
            <div key={i} className="planet-arm" style={{ transform: `rotate(${angle}deg)` }}>
              <div
                className="planet"
                style={{ width: size, height: size, background: COLORS[i], transform: `rotate(${-angle}deg)` }}
              >
                <div className="counter">
                  <b>{c ? c.symbol : "…"}</b>
                  <small>{c ? `$${fmt(c.price, 8, 0)}` : ""}</small>
                </div>
              </div>
            </div>
          );
        })}
      </div>
      <div className="core">
        <small>sMAG7</small>
        <b>{nav ? `$${fmt(nav.nav, 8, 2)}` : "…"}</b>
        <small>{nav ? (nav.fresh ? "live NAV" : "last NAV") : ""}</small>
      </div>
    </div>
  );
}

function Trade(props: {
  nav: NavInfo | null;
  addr: string | null;
  funded: boolean | null;
  user: User | null;
  onConnect: () => void;
  onFund: () => void;
  run: (label: string, f: () => Promise<{ hash: string }>) => Promise<boolean>;
}) {
  const { nav, addr, funded, user, onConnect, onFund, run } = props;
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [amount, setAmount] = useState("100");
  const [quote, setQuote] = useState<bigint | null>(null);
  const amt = parse7(amount);

  useEffect(() => {
    let live = true;
    setQuote(null);
    if (amt <= 0n || !nav) return;
    const t = setTimeout(async () => {
      try {
        const q = side === "buy" ? await quoteBuy(amt) : await quoteSell(amt);
        if (live) setQuote(q);
      } catch {
        if (live) setQuote(null);
      }
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [amt, side, nav?.nav]);

  const hasUsd = (user?.usd ?? 0n) > 0n;
  const step = !addr ? 1 : funded === false ? 2 : !hasUsd && (user?.smag ?? 0n) === 0n ? 3 : 4;
  const canFaucet = user ? user.faucetWait === 0n : false;

  const submit = async () => {
    if (!addr || !quote) return;
    // Accept up to 1% worse than the quote.
    const min = (quote * 99n) / 100n;
    const ok = await run(side === "buy" ? "Buy sMAG7" : "Sell sMAG7", () =>
      side === "buy" ? actions.buy(addr, amt, min) : actions.sell(addr, amt, min),
    );
    if (ok) setAmount(side === "buy" ? "100" : "");
  };

  const max = side === "buy" ? user?.usd : user?.smag;
  const over = max !== undefined && amt > max;
  const tooBig = side === "buy" && amt > 1000n * D7;
  const blocked = !nav?.tradable;

  return (
    <div className="card trade">
      <ol className="steps">
        <Step n={1} at={step} label="Connect Freighter">
          <button className="btn" onClick={onConnect}>
            Connect
          </button>
        </Step>
        <Step n={2} at={step} label="Get test XLM for fees">
          <button className="btn" onClick={onFund}>
            Fund with Friendbot
          </button>
        </Step>
        <Step n={3} at={step} label="Get 1,000 test dollars">
          <button
            className="btn"
            disabled={!canFaucet}
            onClick={() => addr && run("Faucet", () => actions.faucet(addr))}
          >
            {canFaucet ? "Get 1,000 tUSD" : user ? `Next drip in ${Math.ceil(Number(user.faucetWait) / 3600)}h` : "Get 1,000 tUSD"}
          </button>
        </Step>
        <Step n={4} at={step} label="Buy the Magnificent Seven" />
      </ol>

      <div className={`ticket ${step < 4 ? "dim" : ""}`}>
        <div className="tabs" role="tablist">
          <button role="tab" aria-selected={side === "buy"} className={side === "buy" ? "on" : ""} onClick={() => setSide("buy")}>
            Buy
          </button>
          <button role="tab" aria-selected={side === "sell"} className={side === "sell" ? "on" : ""} onClick={() => setSide("sell")}>
            Sell
          </button>
        </div>
        <label className="field">
          <span>{side === "buy" ? "You pay" : "You sell"}</span>
          <div className="input">
            <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0" aria-label="Amount" />
            <b>{side === "buy" ? "tUSD" : "sMAG7"}</b>
          </div>
          {user && (
            <button className="link" onClick={() => max !== undefined && setAmount(fmt(max, 7, 7).replace(/,/g, ""))}>
              Balance {fmt(max ?? 0n, 7, side === "buy" ? 2 : 4)}
            </button>
          )}
        </label>
        {side === "buy" && (
          <div className="chips">
            {["25", "100", "250", "1000"].map((v) => (
              <button key={v} className="chip" onClick={() => setAmount(v)}>
                ${v}
              </button>
            ))}
          </div>
        )}
        <div className="receive">
          <span>You get</span>
          <b>
            {quote !== null ? (side === "buy" ? `${fmt(quote, 7, 4)} sMAG7` : `$${fmt(quote, 7, 2)}`) : "—"}
          </b>
          <small>0.30% fee · at NAV ${nav ? fmt(nav.nav, 8, 2) : "…"}</small>
        </div>
        <button
          className="btn big"
          disabled={!addr || step < 4 || !quote || over || tooBig || blocked}
          onClick={submit}
        >
          {!addr
            ? "Connect to trade"
            : blocked
              ? "Market closed"
              : over
                ? "Not enough balance"
                : tooBig
                  ? "1,000 max per trade"
                  : side === "buy"
                    ? "Buy sMAG7"
                    : "Sell sMAG7"}
        </button>
        {user && (user.smag > 0n || user.usd > 0n) && (
          <div className="holding">
            <span>
              You hold <b>{fmt(user.smag, 7, 4)} sMAG7</b>
              {nav && <> ≈ ${fmt((user.smag * nav.nav) / P8, 7, 2)}</>}
            </span>
            <span>
              <b>{fmt(user.usd, 7, 2)}</b> tUSD
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

function Step({ n, at, label, children }: { n: number; at: number; label: string; children?: React.ReactNode }) {
  const state = at > n ? "done" : at === n ? "now" : "next";
  return (
    <li className={`step ${state}`}>
      <span className="num">{state === "done" ? "✓" : n}</span>
      <span className="lbl">{label}</span>
      {state === "now" && children}
    </li>
  );
}

function Basket({ components, nav, readAt }: { components: Component[]; nav: NavInfo | null; readAt: number }) {
  const total = components.reduce((a, c) => a + c.weight_bps, 0) || 1;
  let acc = 0;
  const stops = components
    .map((c, i) => {
      const from = (acc / total) * 100;
      acc += c.weight_bps;
      return `${COLORS[i]} ${from}% ${(acc / total) * 100}%`;
    })
    .join(", ");
  return (
    <div className="card basket">
      <div className="card-head">
        <h2>Inside one sMAG7</h2>
        <span className="muted">{readAt ? `read ${ago(BigInt(Math.floor(readAt / 1000)))}` : ""}</span>
      </div>
      <div className="basket-body">
        <div className="donut" style={{ background: components.length ? `conic-gradient(${stops})` : undefined }}>
          <div>
            <b>{nav ? `$${fmt(nav.nav, 8, 2)}` : "…"}</b>
            <small>per sMAG7</small>
          </div>
        </div>
        <ul className="legs">
          {components.map((c, i) => (
            <li key={c.symbol}>
              <i style={{ background: COLORS[i] }} />
              <span className="sym">{c.symbol}</span>
              <span className="nm">{NAMES[c.symbol] ?? c.symbol}</span>
              <span className="w">{(c.weight_bps / 100).toFixed(1)}%</span>
              <a
                className="src"
                href={`https://basescan.org/address/${BASE_FEEDS[c.symbol]}#readContract`}
                target="_blank"
                rel="noreferrer"
                title="Chainlink feed on Base"
              >
                ${fmt(c.price, 8, 2)} · {ago(c.source_time)}
              </a>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function Honest() {
  const steps = [
    { icon: "⛓", title: "Chainlink on Base", text: "Coinbase NAV feeds for the seven stocks" },
    { icon: "↗", title: "Relay to Stellar", text: "Source time must move forward. No jump over 20%" },
    { icon: "⏱", title: "Market-hours gate", text: "Trades only while US feeds are live, on prices set this session" },
    { icon: "🛡", title: "Pool with limits", text: "1,000 per trade. Claims capped at 80% of the pool" },
  ];
  return (
    <section className="honest">
      <h2>How a price gets here</h2>
      <ol className="flow">
        {steps.map((s, i) => (
          <li key={s.title} style={{ animationDelay: `${i * 0.6}s` }}>
            <span className="ico" aria-hidden>
              {s.icon}
            </span>
            <b>{s.title}</b>
            <small>{s.text}</small>
          </li>
        ))}
      </ol>
    </section>
  );
}

function LpCard(props: {
  pool: Pool | null;
  nav: NavInfo | null;
  addr: string | null;
  user: User | null;
  run: (label: string, f: () => Promise<{ hash: string }>) => Promise<boolean>;
}) {
  const { pool, nav, addr, user, run } = props;
  const [amount, setAmount] = useState("");
  const amt = parse7(amount);
  const exposure = pool && pool.exposure_bps >= 0n ? Number(pool.exposure_bps) / 100 : null;
  return (
    <div className="card lp">
      <div className="card-head">
        <h2>Back the pool</h2>
        <span className="muted">LPs take the other side and keep the fees</span>
      </div>
      <div className="gauge" aria-label="Holder claims as a share of the pool's cap">
        <div className="bar">
          <div className="fill" style={{ width: `${Math.min(100, ((exposure ?? 0) / 80) * 100)}%` }} />
          <span className="cap">80% cap</span>
        </div>
        <div className="gauge-row">
          <span>
            Holders' claims <b>${pool ? fmt(pool.liability, 7, 0) : "…"}</b>
          </span>
          <span>
            LP equity <b>${pool ? fmt(pool.lp_equity, 7, 0) : "…"}</b>
          </span>
          <span>
            Used <b>{exposure !== null ? `${exposure.toFixed(2)}%` : "…"}</b>
          </span>
        </div>
      </div>
      {user && user.lp > 0n && (
        <p className="holding">
          Your LP position: <b>${fmt(user.lpValue, 7, 2)}</b>
        </p>
      )}
      <div className="input">
        <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="Amount in tUSD" aria-label="LP amount" />
        <b>tUSD</b>
      </div>
      <div className="row">
        <button
          className="btn"
          disabled={!addr || amt <= 0n || !nav?.tradable}
          onClick={() => addr && run("Add liquidity", () => actions.lpDeposit(addr, amt)).then((ok) => ok && setAmount(""))}
        >
          Add
        </button>
        <button
          className="btn ghost"
          disabled={!addr || !user || user.lp === 0n || !nav?.tradable || !pool}
          onClick={() => {
            if (!addr || !user || !pool || pool.lp_equity <= 0n) return;
            // Convert the dollar amount to LP shares; empty means everything.
            const shares = amt > 0n ? (amt * pool.lp_supply) / pool.lp_equity : user.lp;
            run("Remove liquidity", () => actions.lpWithdraw(addr, shares > user.lp ? user.lp : shares)).then(
              (ok) => ok && setAmount(""),
            );
          }}
        >
          Remove
        </button>
      </div>
    </div>
  );
}

function Rules() {
  return (
    <div className="card rules">
      <div className="card-head">
        <h2>Plain rules</h2>
      </div>
      <ul>
        <li>
          <b>What you own.</b> A claim on the pool worth the basket's price, not the shares themselves.
        </li>
        <li>
          <b>When you can trade.</b> Sunday 8 pm to Friday 8 pm New York, when the US stock feeds are live. NYSE holidays
          observed. Weekends are closed so nobody trades on a frozen price.
        </li>
        <li>
          <b>Equal weight.</b> Each stock is 1/7. Anyone can rebalance once every 30 days; the price does not change.
        </li>
        <li>
          <b>If the pool runs short.</b> Buys stop and sellers split the pool fairly. Sells can never be paused.
        </li>
        <li>
          <b>Testnet.</b> tUSD has no value. Nothing here is an offer of securities or investment advice.
        </li>
      </ul>
    </div>
  );
}

function Footer() {
  const link = (id: string) => `${DEPLOY.explorer}/contract/${id}`;
  return (
    <footer className="foot">
      <span>Orbit7 · Stellar Testnet · open source</span>
      <a href={link(DEPLOY.vault)} target="_blank" rel="noreferrer">
        Index vault
      </a>
      <a href={link(DEPLOY.relay)} target="_blank" rel="noreferrer">
        NAV relay
      </a>
      <a href={link(DEPLOY.usd)} target="_blank" rel="noreferrer">
        Test dollar
      </a>
    </footer>
  );
}

function ToastView({ toast, onClose }: { toast: NonNullable<Toast>; onClose: () => void }) {
  const ref = useRef(onClose);
  ref.current = onClose;
  useEffect(() => {
    if (toast.kind === "busy") return;
    const id = setTimeout(() => ref.current(), 9000);
    return () => clearTimeout(id);
  }, [toast]);
  return (
    <div className={`toast ${toast.kind}`} role="status">
      <span>{toast.text}</span>
      {toast.hash && (
        <a href={`${DEPLOY.explorer}/tx/${toast.hash}`} target="_blank" rel="noreferrer">
          View on Stellar.Expert
        </a>
      )}
      <button aria-label="Close" onClick={onClose}>
        ×
      </button>
    </div>
  );
}
