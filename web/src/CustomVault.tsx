import { useEffect, useState, useRef, type ReactNode } from "react";
import { StudioHead, plainError } from "./ToolRecord";
import { ArrowUpRight, LoaderCircle, RefreshCw } from "lucide-react";
import { checkEntry } from "./directoryTrust";
import { within } from "./directory";
import type { StudioProps } from "./Studio";
import {
  C,
  Holdings,
  Market,
  contractUrl,
  fmt,
  parse7,
  readHoldings,
  readMarket,
  reader,
  txUrl,
  usd7,
} from "./chain";
import { cancelLocked, marketNotice, nyTime } from "./marketStatus";
import { ADD_USDC, FILLING, NO_USDC, RefundCard, cancelOrder, useNoUsdc } from "./trade";
import { MAX_GAP, short } from "./lib";
import { BRAND } from "./viz";
type Snapshot = {
  m: Market;
  h: Holdings | null;
  symbol: string;
  weights: number[];
  next: number;
  fillDelay: number;
  risk: { buy_fee_bps: number; sell_fee_bps: number; issue_cap_bps: number; reserve_usd: bigint };
};
async function state(id: string, owner: string, ticker: string, address?: string): Promise<Snapshot> {
  const v = await reader(id);
  const [cfg, sym, target, risk, m, h] = await Promise.all([
    v.config(),
    v.symbol(),
    v.target_weights(),
    v.risk_info(),
    readMarket(id),
    address ? readHoldings(address, id) : null,
  ]);
  if (
    sym.result !== ticker ||
    cfg.result.admin !== owner ||
    cfg.result.guard !== C.guard ||
    cfg.result.usd !== C.usd ||
    !risk.result.enabled ||
    target.result?.length !== m.components.length
  )
    throw Error("Unexpected vault configuration.");
  return {
    m,
    h,
    symbol: sym.result,
    weights: target.result,
    risk: risk.result,
    next: Number(m.pool.last_rebalance) + Number(cfg.result.rebalance_interval),
    fillDelay: Number(cfg.result.fill_delay),
  };
}
const actions = ["Buy", "Sell", "Supply LP", "Withdraw LP"] as const;
type Action =
  | (typeof actions)[number]
  | "Settle"
  | "Cancel order"
  | "Rebalance"
  | "Pause entries"
  | "Resume entries";
type Props = Pick<StudioProps, "account" | "onboard"> & {
  id: string;
  owner: string;
  ticker: string;
  toolbar: ReactNode;
  launchTx?: string;
};
export function CustomVault({ id, owner, ticker, toolbar, launchTx, account, onboard }: Props) {
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [action, choose] = useState<(typeof actions)[number]>("Buy");
  const [qty, edit] = useState("");
  const [refresh, bump] = useState(0);
  const [busy, wait] = useState(false);
  const [review, confirm] = useState<Action | null>(null);
  const [error, fail] = useState("");
  const [readErr, warn] = useState("");
  const [tx, receipt] = useState(launchTx ?? "");
  const [noUsdc, setNoUsdc] = useNoUsdc(account, action === "Sell");
  const active = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const amount = parse7(qty);
  useEffect(() => {
    let stopped = false,
      timer = 0;
    async function update() {
      try {
        const fresh = await within(state(id, owner, ticker, account?.address));
        if (!stopped) {
          setSnap(fresh);
          warn("");
        }
      } catch (e) {
        if (!stopped) warn(plainError(e));
      }
      if (!stopped) timer = window.setTimeout(update, 12000);
    }
    void update();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [id, owner, ticker, account?.address, refresh]);
  async function submit(kind: Action) {
    if (!account || busy || readErr) return;
    wait(true);
    fail("");
    receipt("");
    const user = account.address;
    try {
      const path = location.hash;
      await checkEntry(owner, ticker, id);
      if (!active.current || location.hash !== path) return;
      const hash = await account.send(async (w) => {
        const v = await w.at(id);
        switch (kind) {
          case "Buy":
            return v.place_buy({ user, usd_in: amount });
          case "Sell":
            return v.place_sell({ user, shares: amount });
          case "Supply LP":
            return v.lp_deposit({ user, usd_in: amount });
          case "Withdraw LP":
            return v.lp_withdraw({ user, lp_shares: amount });
          case "Settle":
            return v.settle({ max: 10 });
          case "Cancel order":
            return snap?.h?.order ? cancelOrder(account, snap.h.order, () => v.cancel({ user })) : v.cancel({ user });
          case "Rebalance":
            return v.rebalance();
          case "Pause entries":
          case "Resume entries":
            return v.set_paused({ paused: kind === "Pause entries" });
        }
      });
      receipt(hash);
      edit("");
      setSnap(null);
      bump((x) => x + 1);
    } catch (e) {
      fail(plainError(e));
    } finally {
      wait(false);
      confirm(null);
    }
  }
  async function addUsdc() {
    if (!account || busy) return;
    wait(true);
    fail("");
    try {
      await account.usdcReady();
      if (active.current) setNoUsdc(false);
    } catch (e) {
      fail(plainError(e));
    } finally {
      wait(false);
    }
  }
  const details =
    snap &&
    (() => {
      const { m, h, weights, risk, symbol, next, fillDelay } = snap;
      const status = marketNotice(m, MAX_GAP);
      const unit = action === "Sell" ? symbol : action === "Withdraw LP" ? "LP units" : "USDC";
      const available = h && (action === "Sell" ? h.shares : action === "Withdraw LP" ? h.lp : h.usd);
      const allowed =
        !!h &&
        amount > 0n &&
        /^\d{1,15}(\.\d{1,7})?$/.test(qty) &&
        amount <= (available ?? 0n) &&
        (action !== "Buy" || amount <= 1000n * 10000000n) &&
        (!m.pool.paused || action === "Sell" || action === "Withdraw LP") &&
        (action.endsWith("LP") ? m.nav.live : !h.order);
      // The same rule as the sMAG7 vault: no cancel while the guard passes and the order is about to fill.
      const filling = !!h?.order && !h.ready && !h.parked && cancelLocked(m.nav, Number(h.order.placed_at), m.now, fillDelay);
      const needUsdc = action === "Sell" && noUsdc && allowed;
      return (
        <div className="o7-layout">
          <section className="card">
            <div className="o7-heading">
              <div>
                <small>Net asset value</small>
                <div className="vault-value">${fmt(m.nav.nav, 8)}</div>
              </div>
            </div>
            {toolbar}
            <div className={"tool-status " + status.state} role="status">
              <strong>{status.title}</strong>
              <span>{status.detail}</span>
            </div>
            <a className="o7-proof" href={contractUrl(id)} target="_blank" rel="noreferrer">
              Vault {short(id)} · Created by {short(owner)} <ArrowUpRight size={15} />
            </a>
            <div className="weight-bar" aria-hidden>
              {m.components.map(c => <i key={c.symbol} style={{background: BRAND[c.symbol], width: c.weight_bps/100 + "%"}}/>)}
            </div>
            <table className="vault-allocation" aria-label="Basket weights">
              <thead><tr><th>Stock</th><th>Current</th><th>Target</th><th>Drift (pts)</th></tr></thead>
              <tbody>
                {m.components.map((c, i) => {
                  const delta = (c.weight_bps - weights[i]) / 100;
                  return <tr key={c.symbol}>
                    <th scope="row"><i style={{ background: BRAND[c.symbol] }} />{c.symbol}</th>
                    <td>{(c.weight_bps / 100).toFixed(2)}%</td>
                    <td>{weights[i] / 100}%</td>
                    <td>{delta > 0 ? "+" : ""}{delta.toFixed(2)}</td>
                  </tr>;
                })}
              </tbody>
            </table>
            <dl className="o7-facts">
              <dt>Pool assets</dt>
              <dd>{usd7(m.pool.assets)}</dd>
              <dt>Pool value</dt>
              <dd>{usd7(m.pool.lp_equity)}</dd>
              <dt>Fee reserve</dt>
              <dd>{usd7(risk.reserve_usd, 4)}</dd>
              <dt>Issuance limit</dt>
              <dd>{risk.issue_cap_bps / 100}%</dd>
              <dt>Buy / sell fee</dt>
              <dd>
                {risk.buy_fee_bps} / {risk.sell_fee_bps} bps
              </dd>
              <dt>Open orders</dt>
              <dd>{m.pool.open_orders}</dd>
            </dl>
            <p>Rebalance eligible from {nyTime(next, { date: true })}.</p>
            {account && (
              <div className="o7-presets st-seg">
                <button disabled={!m.nav.live || m.now < next || !!review} onClick={() => confirm("Rebalance")}>
                  Rebalance
                </button>
                {m.pool.open_orders > 0 && (
                  <button disabled={!!review || !m.nav.live} onClick={() => confirm("Settle")}>
                    Settle queue
                  </button>
                )}
                {account.address === owner && (
                  <button
                    disabled={!!review}
                    onClick={() => confirm(m.pool.paused ? "Resume entries" : "Pause entries")}
                  >
                    {m.pool.paused ? "Resume" : "Pause"} entries
                  </button>
                )}
              </div>
            )}
          </section>
          {!h ? (
            <section className="card o7-open">
              <h2>Testnet wallet</h2>
              {onboard}
            </section>
          ) : (
            <section className="card o7-open">
              <h2>Testnet wallet</h2>
              <dl className="o7-facts">
                <dt>USDC</dt>
                <dd>{usd7(h.usd)}</dd>
                <dt>{symbol}</dt>
                <dd>{fmt(h.shares, 7, 7)}</dd>
                <dt>LP units</dt>
                <dd>{fmt(h.lp, 7, 7)}</dd>
              </dl>
              {h.order && h.parked && (
                <RefundCard amount={h.order.amount} busy={busy && !review} disabled={busy || !!review || !!readErr}
                  collect={() => void submit("Cancel order")} />
              )}
              {h.order && !h.parked && (
                <>
                  <p>
                    Open {h.order.buy ? "buy" : "sell"} · {fmt(h.order.amount, 7, 7)}{" "}
                    {h.order.buy ? "USDC" : symbol}
                  </p>
                  <button
                    className="ghost"
                    disabled={!!review || filling}
                    onClick={() => confirm(h.ready ? "Settle" : "Cancel order")}
                  >
                    {h.ready ? "Settle" : filling ? FILLING : "Cancel order"}
                  </button>
                </>
              )}
              <div className="o7-presets st-seg">
                {actions.map((a) => (
                  <button
                    key={a}
                    disabled={!!review}
                    aria-pressed={action === a}
                    onClick={() => {
                      choose(a);
                      edit("");
                    }}
                  >
                    {a}
                  </button>
                ))}
              </div>
              <label>
                Amount in {unit}
                <input
                  inputMode="decimal"
                  placeholder="0.00"
                  aria-invalid={qty && !allowed ? true : undefined}
                  aria-describedby={qty && !allowed ? "vault-amount-err" : undefined}
                  disabled={!!review}
                  value={qty}
                  onChange={(e) => edit(e.target.value)}
                />
              </label>
              {qty && !allowed && (
                <small role="alert" id="vault-amount-err" className="down">
                  {amount > (available ?? 0n)
                    ? "Insufficient balance."
                    : action === "Buy" && amount > 10000000000n
                      ? "The maximum buy is 1,000 USDC."
                      : h.order && !action.endsWith("LP")
                        ? "Resolve your open order first."
                        : m.pool.paused && (action === "Buy" || action === "Supply LP")
                          ? "Entries are paused."
                          : action.endsWith("LP") && !m.nav.live
                            ? "Wait for a live valuation."
                            : "Use a positive amount with at most seven decimals."}
                </small>
              )}
              <p>
                {action.endsWith("LP")
                  ? "LP units lose value when the index rises. Withdrawals need a live price and enough pool value left."
                  : "Orders settle against the next qualifying price after 20 seconds. Price and fee can change before settlement. Use Settle once ready."}
              </p>
              {review ? (
                <>
                  <strong>
                    {review}
                    {review === action ? " " + qty + " " + unit : ""} · {short(id)}
                  </strong>
                  <button
                    className="cta"
                    disabled={busy || !!readErr || (review === action && !allowed)}
                    onClick={() => submit(review)}
                  >
                    {busy ? "Submitting…" : "Confirm on testnet"}
                  </button>
                  <button className="ghost" disabled={busy} onClick={() => confirm(null)}>
                    Go back
                  </button>
                </>
              ) : needUsdc ? (
                <>
                  <p>{NO_USDC}</p>
                  <button className="cta" disabled={busy || !!readErr} onClick={() => void addUsdc()}>
                    {busy ? "Submitting…" : ADD_USDC}
                  </button>
                </>
              ) : (
                <button className="cta" disabled={!allowed || !!readErr} onClick={() => confirm(action)}>
                  Review {action.toLowerCase()}
                </button>
              )}
            </section>
          )}
        </div>
      );
    })();
  return (
    <div className="o7-factory">
      <StudioHead title={snap?.symbol ?? ticker} sub="Index vault on testnet">
        <button className="icon-btn sm" onClick={() => bump((x) => x + 1)} aria-label="Refresh vault">
          <RefreshCw size={16} />
        </button>
      </StudioHead>
      {tx && (
        <a href={txUrl(tx)} className="up" target="_blank" rel="noreferrer">
          Transaction confirmed · {short(tx)} <ArrowUpRight size={14}/>
        </a>
      )}
      {(readErr || error) && (
        <p role="alert" className="down">
          {readErr || error}
        </p>
      )}
      {readErr && !details && (
        <button className="chip in st-retry" onClick={() => bump((x) => x + 1)}>
          <RefreshCw size={14} /> Retry
        </button>
      )}
      {!details && toolbar}
      {details ||
        (!readErr && (
          <div className="center-pad">
            <LoaderCircle className="spin-ico" aria-label="Reading vault" />
          </div>
        ))}
    </div>
  );
}
