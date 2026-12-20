import Stress from "./Stress";
import { CSSProperties, ReactNode, useMemo, useState } from "react";
import { ArrowRight, ArrowUpRight, ChevronDown, Download, RotateCcw } from "lucide-react";
import type { Market } from "./chain";
import { money, nyTime } from "./lib";
import { Chart } from "./viz";
import { basketReplay, mark } from "./riskMath";
import history from "./riskHistory.json";
import { symbols, validate, type Plan } from "./factoryPlan";
import "./risk.css";

import { More } from "./ui";
import { StudioHead, nyStamp } from "./ToolRecord";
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
const initial = { exposure: 60, hedgePct: 75, frictionBps: 10, carryPct: 5 };
const shocks = [-50, -20, 0, 20, 50, 100, 125, 200];
// Money keeps cents below $1,000, whole dollars above.
const amount = (v: number) => money(v, Math.abs(v) < 1000 ? 2 : 0);
const method = "https://github.com/mycyi1994-hash/STELLAR/blob/2aaaefea3068742dd3fffc1830cb37ab01297523/docs/risk.md";
const sign = (v: number) => (v > 0 ? "+" : "") + amount(v);
const stamp = (t: number) => nyStamp(t);
// Four date ticks under the chart (its x axis is time), dated in New York; the fifth slot is the hovered mark.
const ticks = [0, 1, 2, 3].map((i) => nyTime(start + (i * (end - start)) / 4, { date: true }).split(",")[0]);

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
        className="st-range"
        style={{ "--p": (value / max) * 100 + "%" } as CSSProperties}
        onChange={(e) => set(e.target.valueAsNumber)}
      />
    </label>
  );
}

export default function Risk({ snap, switcher }: { snap?: Market | null; switcher?: ReactNode }) {
  const [input, setInput] = useState(initial);
  const [draft] = useState(readDraft);
  const [source, setSource] = useState<"example" | "draft" | "testnet">(draft ? "draft" : "example");
  const plan = source === "draft" ? draft : null;
  const ticker = plan?.symbol ?? "sMAG7";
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
  // Every move of the old stress table, now the last stress case.
  const moves = shocks.map((move) => {
    const m = mark(example, 1 + move / 100, end - start);
    return { move, vault: m.vaultEquity, combined: m.combinedEquity };
  });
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

  return (
    <div className="rk">
      <StudioHead title="Simulate" tabTitle sub="What a pool funder (LP) gains or loses as the index moves." nav={switcher} />
      {/* one source row: the input switch, and one line of context for the chosen source */}
      <div className="rk-plan">
        <div className="rk-source st-seg" aria-label="Simulation inputs" role="group">
          <button aria-pressed={source === "example"} onClick={() => setSource("example")}>
            Example
          </button>
          {draft ? (
            <button aria-pressed={source === "draft"} onClick={() => setSource("draft")}>
              {draft.symbol} draft
            </button>
          ) : (
            <a href="#studio/factory">Draft a basket <ArrowRight size={14} aria-hidden /></a>
          )}
          <button disabled={!snap} aria-pressed={fromPool} onClick={() => setSource("testnet")}>
            Testnet pool
          </button>
        </div>
        <p role="status">
          {plan ? (
            <>
              {plan.components.map((sym, i) => sym + " " + plan.weights_bps[i] / 100 + "%").join(" · ")}{" "}
              <span className="rk-edit">
                · <a href="#studio/factory">Edit basket <ArrowRight size={14} /></a>
              </span>
            </>
          ) : selected ? (
            <>
              Read {stamp(selected.now)} · owed {equity > 0 ? ((claims / equity) * 100).toFixed(2) + "%" : "—"} of pool value
              {selected.nav.live ? "" : " · prices held, so marks are indicative"}
            </>
          ) : fromPool ? null : (
            "Illustrative " + money(equity, 0) + " pool"
          )}
        </p>
      </div>
      {fromPool && !snap ? (
        <section className="card rk-off" role="status">
          <h2>Testnet pool unavailable</h2>
          <p>The pool read did not arrive. Retry, or use the example pool.</p>
          <div className="st-head-act">
            <button className="chip in" onClick={() => { setSource("example"); setTimeout(() => setSource("testnet")); }}>
              <RotateCcw size={14} /> Retry
            </button>
            <button className="chip in" onClick={() => setSource("example")}>
              Use example pool
            </button>
          </div>
        </section>
      ) : <>
      <div className="rk-book">
        <span>
          Pool value<b>{amount(equity)}</b>
        </span>
        <span>
          Owed to holders<b>{amount(claims)}</b>
        </span>
        <span>
          Long hedge · {input.hedgePct}%<b>{amount(snapshot.hedge)}</b>
        </span>
        <span>
          Unhedged · owed − hedge<b>{amount(claims - snapshot.hedge)}</b>
        </span>
      </div>
      <Stress key={source} moves={moves} amount={amount} equity={equity} claims={claims} nvda={plan ? (plan.weights_bps[plan.components.indexOf("NVDA")] ?? 0)/10000 : selected ? (selected.components.find(x=>x.symbol==="NVDA")?.weight_bps ?? 0)/10000 : 1/7}/>
      <details className="rk-fold">
        <summary className="chip in">History <ChevronDown size={14} aria-hidden /></summary>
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
              <span>Lowest with hedge</span>
              <b>{sign(replay.worst)}</b>
            </div>
          </div>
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
            {ticks.map((d) => <span key={d}>{d}</span>)}
            <span>{stamp(current.t)}</span>
          </div>
          <p>
            {history.marks.length} hourly {ticker} marks ·{" "}
            <a href="https://github.com/mycyi1994-hash/STELLAR/blob/80b6ebb29c390f3bb95e0561ee338a178d11a62d/tools/data/feed-history.json" target="_blank" rel="noreferrer">
              Coinbase prices <ArrowUpRight size={14} />
            </a>{" "}
            · shaded = weekend ·{" "}
            <a href={method} target="_blank" rel="noreferrer">
              Method <ArrowUpRight size={14} />
            </a>
          </p>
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
              name="Owed / pool value"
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
      </>}
    </div>
  );
}
