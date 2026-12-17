import Stress from "./Stress";
import { useMemo, useState } from "react";
import { ArrowUpRight, Download, RotateCcw, ShieldCheck } from "lucide-react";
import type { Market } from "./chain";
import { money, pctText } from "./lib";
import { Chart } from "./viz";
import { basketReplay, mark, policy } from "./riskMath";
import history from "./riskHistory.json";
import { symbols, validate, type Plan } from "./factoryPlan";
import "./risk.css";

import { More, Titled } from "./ui";
function readDraft(): Plan | null {
  try {
    const raw = sessionStorage.getItem("orbit7.studio.basket.v1");
    if (!raw) return null;
    const { weights, symbol, days, fee, seed } = JSON.parse(raw);
    if (typeof symbol !== "string" || typeof fee !== "string" || !fee.trim()) return null;
    const components = symbols.filter((k) => Object.hasOwn(weights, k));
    const plan = {
      components,
      symbol,
      weights_bps: components.map((k) => weights[k]),
      fee_bps: Number(fee),
      rebalance_interval: Number(days) * 86400,
      seed_usdc: Number(seed),
    };
    return validate(plan) ? null : plan;
  } catch {
    return null;
  }
}

const start = history.marks[0].t;
const end = history.marks.at(-1)!.t;
const initial = { exposure: 60, hedgePct: 75, frictionBps: 10, carryPct: 5, gap: 50 };
const shocks = [-50, -20, 0, 20, 50, 100, 125, 200];
const amount = (v: number) => money(v, Math.abs(v) < 100 ? 2 : 0);
const sign = (v: number) => (v > 0 ? "+" : "") + amount(v);
const stamp = (t: number) => new Date(t * 1000).toISOString().slice(0, 16).replace("T", " ") + " UTC";

function Slider({
  name,
  value,
  max,
  step,
  label,
  set,
}: {
  name: string;
  value: number;
  max: number;
  step: number;
  label: string;
  set: (x: number) => void;
}) {
  return (
    <label className="rk-slider">
      <span>
        {name}
        <b>{label}</b>
      </span>
      <input
        type="range"
        min="0"
        max={max}
        step={step}
        value={value}
        aria-label={name}
        aria-valuetext={label}
        style={{ backgroundImage: `linear-gradient(to right, var(--yellow) ${(value / max) * 100}%, #373746 0)` }}
        onChange={(e) => set(e.target.valueAsNumber)}
      />
    </label>
  );
}

export default function Risk({ snap }: { snap?: Market | null }) {
  const [input, setInput] = useState(initial);
  const [draft] = useState(readDraft);
  const [source, setSource] = useState<"example" | "draft" | "testnet">(draft ? "draft" : "example");
  const plan = source === "draft" ? draft : null;
  const ticker = plan?.symbol ?? "sMAG7";
  const baseFee = plan?.fee_bps ?? 30;
  const order = plan ? Math.min(1000, Math.floor(plan.seed_usdc / 10)) : 1000;
  const [hover, setHover] = useState<number | null>(null);
  const pick = (key: keyof typeof initial) => (value: number) =>
    setInput((old) => ({ ...old, [key]: value }));
  const fromPool = source === "testnet";
  const selected = fromPool ? snap : null;
  // Avoid silently switching the source of a running simulation on RPC errors.
  const rawEquity = selected ? selected.pool.lp_equity : BigInt(plan?.seed_usdc ?? 100_000) * 10_000_000n;
  const rawClaims = selected ? selected.pool.liability : (rawEquity * BigInt(input.exposure)) / 100n;
  const equity = Number(rawEquity) / 1e7;
  const claims = Number(rawClaims) / 1e7;
  const example = { ...input, equity, claims };
  const replay = useMemo(() => {
    const rows = basketReplay(history, plan).map(({ t, r, turnover }) => ({
      t,
      r,
      ...mark({ ...input, equity, claims }, r, t - start, turnover),
    }));
    return {
      rows,
      pts: rows.map((row) => ({ t: row.t, v: row.net })),
      overlay: rows.map((row) => ({ t: row.t, v: row.naked })),
      worst: Math.min(...rows.map((row) => row.net)),
      worstNaked: Math.min(...rows.map((row) => row.naked)),
    };
  }, [input, equity, claims, plan]);
  const current = replay.rows.find((v) => v.t === hover) ?? replay.rows.at(-1)!;
  const snapshot = replay.rows.at(-1)!;
  const candidate = policy(rawEquity, rawClaims, input.gap, baseFee, order);
  const save = () => {
    const targets = plan
      ? plan.components.map((sym, i) => sym + "=" + plan.weights_bps[i]).join("|")
      : "equal";
    const csv = [
      "UTC,basket,target_bps,interval_sec,basket_ratio,equity_usd,claims_usd,hedge_pct,each_side_bps,carry_pct,unhedged_pnl_usd,combined_pnl_usd,cost_usd",
      ...replay.rows.map((x) =>
        [
          new Date(x.t * 1000).toISOString(),
          ticker,
          targets,
          plan?.rebalance_interval ?? 0,
          x.r,
          equity,
          claims,
          input.hedgePct,
          input.frictionBps,
          input.carryPct,
          x.naked.toFixed(4),
          x.net.toFixed(4),
          x.cost.toFixed(4),
        ].join(","),
      ),
    ];
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv.join("\n")], { type: "text/csv" }));
    a.download = "orbit7-hedge-replay.csv";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  if (fromPool && !snap)
    return (
      <section className="card rk-off">
        <h2>Testnet data unavailable</h2>
        <p>Waiting for the pool to reconnect.</p>
        <button className="chip in" onClick={() => setSource("example")}>
          Use example pool
        </button>
      </section>
    );

  return (
    <div className="rk">
      <div className="rk-title">
        <div>
          <Titled as="h1" inline title="LP risk simulator">
            When the index rises, the pool owes holders more. Explore how a separate long hedge changes that
            exposure.
          </Titled>
        </div>
        <div className="rk-source" aria-label="Simulation inputs" role="group">
          <button aria-pressed={source === "example"} onClick={() => setSource("example")}>
            Example
          </button>
          {draft && (
            <button aria-pressed={source === "draft"} onClick={() => setSource("draft")}>
              {draft.symbol} draft
            </button>
          )}
          <button disabled={!snap} aria-pressed={fromPool} onClick={() => setSource("testnet")}>
            Testnet pool
          </button>
        </div>
      </div>
      {plan && (
        <div className="rk-plan">
          <p>
            <b>{ticker} draft</b> ·{" "}
            {plan.components.map((sym, i) => sym + " " + plan.weights_bps[i] / 100 + "%").join(" · ")}
          </p>
          <p>
            Planned seed · hypothetical claims · rebalance every {plan.rebalance_interval / 86400}{" "}
            {plan.rebalance_interval === 86400 ? "day" : "days"} · <a href="#studio/factory">Edit basket <ArrowUpRight size={14}/></a>
          </p>
        </div>
      )}
      <div className="rk-book">
        <span>
          LP equity<b>{amount(equity)}</b>
        </span>
        <span>
          Holder claims<b>{amount(claims)}</b>
        </span>
        <span>
          Long hedge<b>{amount(snapshot.hedge)}</b>
        </span>
        <span>
          Net short<b>{amount(claims - snapshot.hedge)}</b>
        </span>
      </div>
      {selected && (
        <p className="rk-warning" role="status">
          Pool read {stamp(selected.now)} ·{" "}
          {selected.nav.live ? "Guard passed" : "Guard on hold, indicative marks"} · Exposure{" "}
          {equity > 0 ? ((claims / equity) * 100).toFixed(2) + "%" : "undefined"}.
          {claims === 0 &&
            " With no claims there is no directional risk. Switch to Example for a populated pool."}
        </p>
      )}
      <Stress key={source} equity={equity} claims={claims} nvda={plan ? (plan.weights_bps[plan.components.indexOf("NVDA")] ?? 0)/10000 : selected ? (selected.components.find(x=>x.symbol==="NVDA")?.weight_bps ?? 0)/10000 : 1/7}/>
      <details className="tool-extra">
        <summary>Historical P&amp;L and hedge assumptions</summary>
      <div className="rk-grid">
        <section className="card rk-chart">
          <div className="rk-line">
            <h2>Historical P&amp;L</h2>
            <button className="chip in" onClick={save}>
              <Download size={14} /> CSV
            </button>
          </div>
          <div className="rk-gains">
            <div>
              <span>
                <i />
                With hedge
              </span>
              <b>{sign(current.net)}</b>
            </div>
            <div>
              <span>
                <i />
                Unhedged
              </span>
              <b>{sign(current.naked)}</b>
            </div>
            <div>
              <span>Index</span>
              <b>{pctText((current.r - 1) * 100)}</b>
            </div>
          </div>
          <div className="rk-clock">{stamp(current.t)}</div>
          <Chart
            pts={replay.pts}
            overlay={replay.overlay}
            height={208}
            color="var(--yellow)"
            up={true}
            long={true}
            shade={history.closures as [number, number][]}
            onHover={(p) => setHover(p?.t ?? null)}
            animKey="hedge"
            label="Combined and unhedged dollar P&L at historical index marks"
          />
          <div className="rk-dates">
            <span>Nov 30</span>
            <span>Dec 3</span>
            <span>Dec 6</span>
            <span>Dec 9</span>
            <span>Dec 12</span>
          </div>
          <p>
            {history.marks.length} hourly {ticker} marks · Chainlink NAV feeds on Base · shaded = weekend
          </p>
          <div className="rk-worst">
            Lowest P&amp;L{" "}
            <span>
              With hedge <b>{sign(replay.worst)}</b>
            </span>
            <span>
              Unhedged <b>{sign(replay.worstNaked)}</b>
            </span>
          </div>
          <details>
            <summary>Method and assumptions</summary>
            <p>
              {plan
                ? "Target weights apply at launch and each modeled rebalance. Live rebalances require an on-chain call and approved prices."
                : "Equal amounts in each stock at the first mark, then constant units."}{" "}
              The hedge exactly tracks that basket. Each point includes entry and exit costs, any earlier
              rebalances and simple financing through that hour. P&amp;L excludes vault fees, deposits, exits,
              margin calls and tracking error.
            </p>
            <p>
              This short sample measures price sensitivity. It cannot establish future returns. A hedge runs
              outside the vault and would require separate capital. No trades are sent.
            </p>
            <a
              href="https://github.com/mycyi1994-hash/STELLAR/blob/80b6ebb29c390f3bb95e0561ee338a178d11a62d/tools/data/feed-history.json"
              target="_blank"
              rel="noreferrer"
            >
              Source rounds on GitHub <ArrowUpRight size={14}/>
            </a>
          </details>
        </section>
        <section className="card rk-controls">
          <div className="rk-line">
            <h2>Assumptions</h2>
            <button
              className="chip in"
              onClick={() => {
                setInput(initial);
                setSource(draft ? "draft" : "example");
              }}
            >
              <RotateCcw size={14} /> Reset
            </button>
          </div>
          {!fromPool && (
            <Slider
              name="Claims / LP equity"
              label={input.exposure + "%"}
              value={input.exposure}
              max={80}
              step={1}
              set={pick("exposure")}
            />
          )}
          <Slider
            name="Hedge coverage"
            label={input.hedgePct + "%"}
            value={input.hedgePct}
            max={100}
            step={5}
            set={pick("hedgePct")}
          />
          <Slider
            name="Cost per side"
            label={input.frictionBps + " bps"}
            value={input.frictionBps}
            max={50}
            step={1}
            set={pick("frictionBps")}
          />
          <Slider
            name="Annual financing"
            label={input.carryPct + "%"}
            value={input.carryPct}
            max={20}
            step={0.5}
            set={pick("carryPct")}
          />
          <dl>
            <div>
              <dt>Entry + exit</dt>
              <dd>{money(snapshot.openClose)}</dd>
            </div>
            {plan && (
              <div>
                <dt>Rebalance trades</dt>
                <dd>{money(snapshot.rebalanceCost)}</dd>
              </div>
            )}
            <div>
              <dt>Financing</dt>
              <dd>{money(snapshot.financing)}</dd>
            </div>
            <div>
              <dt>
                Total hedge cost
                <More>Costs span the full replay and are rounded separately. Each basis point (bp) is 0.01%.</More>
              </dt>
              <dd>{money(snapshot.cost)}</dd>
            </div>
          </dl>
        </section>
      </div>
      </details>
      <details className="tool-extra">
        <summary>Stress scenarios and issuance policy</summary>
      <div className="rk-grid">
        <section className="card rk-stress">
          <Titled title="Stress test">
            One price shock over the same period, with entry, exit and financing costs. Negative vault equity
            means claims exceed assets. “With hedge” adds outside P&amp;L to vault equity. Holders can claim only
            the assets inside the vault.
          </Titled>
          <table>
            <thead>
              <tr>
                <th>Index</th>
                <th>Vault equity</th>
                <th>With hedge</th>
              </tr>
            </thead>
            <tbody>
              {shocks.map((shock) => {
                const m = mark(example, 1 + shock / 100, end - start);
                return (
                  <tr key={shock}>
                    <th scope="row">{pctText(shock, 0)}</th>
                    <td className={m.vaultEquity <= 0 ? "down" : ""}>{amount(m.vaultEquity)}</td>
                    <td className={m.combinedEquity <= 0 ? "down" : ""}>{amount(m.combinedEquity)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
        <section className="card rk-policy">
          <Titled
            title={
              <>
                <ShieldCheck size={18} /> Factory policy preview
              </>
            }
          >
            Model a {money(order, 0)} buy in a weighted vault with these balances, $100 NAV and a {baseFee} bp
            base fee. Wider gaps lower the limit. Buyers pay up to 100 extra bps as the pool fills. The vault sets
            aside 20% of fees while claims remain. PriceGuard must still approve the fill. The original sMAG7 pool
            uses a flat fee.
          </Titled>
          <Slider
            name="Price feed gap"
            label={(input.gap / 100).toFixed(2) + "%"}
            value={input.gap}
            max={300}
            step={5}
            set={pick("gap")}
          />
          <dl>
            <div>
              <dt>Issuance cap</dt>
              <dd>{(candidate.cap / 100).toFixed(2)}%</dd>
            </div>
            <div>
              <dt>Room before fees</dt>
              <dd>{amount(candidate.room)}</dd>
            </div>
            <div>
              <dt>Buy rate</dt>
              <dd>{candidate.buy} bps</dd>
            </div>
            <div>
              <dt>Fee if filled</dt>
              <dd>{money(candidate.fee)}</dd>
            </div>
            <div>
              <dt>Reserve if filled</dt>
              <dd>{money(candidate.reserve)}</dd>
            </div>
          </dl>
          <strong className={candidate.passes ? "up" : "down"} role="status">
            {candidate.passes ? "Within issuance limit" : "Refund in full · no fee"}
          </strong>
        </section>
      </div>
      </details>
    </div>
  );
}
