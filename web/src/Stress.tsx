import { useState } from "react";
import { Activity } from "lucide-react";
import { money, pctText } from "./lib";
import { shock } from "./riskMath";

const modes = ["NVDA −30%", "Weekend −20%", "LP exit", "Feed outage", "Rally +50%"] as const;
export default function Stress({ equity, claims, nvda }: { equity: number; claims: number; nvda: number }) {
  const [mode, pick] = useState<number>(1);
  const [exit, change] = useState(25);
  const move = [-30, -20, 0, 0, 50][mode];
  const halted = mode === 1 || mode === 3;
  const r = shock(equity, claims, mode === 0 ? nvda : 1, move, exit, halted);
  return (
    <section className="card stress">
      <h2>
        <Activity size={19} /> Liquidity under stress
      </h2>
      <div className="choices">
        {modes.map((m, i) => (
          <button
            key={m}
            disabled={!nvda && i === 0}
            aria-pressed={mode === i}
            onClick={() => {
              pick(i);
              change(i === 2 ? 70 : 25);
            }}
          >
            {m}
          </button>
        ))}
      </div>
      <div className="rk-book" aria-live="polite">
        <span>
          Basket move<b>{pctText((r.ratio - 1) * 100)}</b>
        </span>
        <span>
          LP gain / loss<b className={r.pnl < 0 ? "down" : "up"}>{money(r.pnl, 0)}</b>
        </span>
        <span>
          Assets / claims<b>{r.coverage === null ? "—" : r.coverage.toFixed(2) + "×"}</b>
        </span>
        <span>
          Exit capacity<b>{money(r.capacity, 0)}</b>
        </span>
      </div>
      <label className="rk-slider">
        <span>
          Withdraw {exit}% of LP equity<b>{money(r.requested, 0)}</b>
        </span>
        <input
          type="range"
          min="1"
          max="100"
          value={exit}
          aria-label="Exit percentage"
          onChange={(e) => change(e.target.valueAsNumber)}
        />
      </label>
      <p>
        <strong className={r.allowed ? "up" : "down"}>
          {halted ? "Withdrawals held" : r.allowed ? "Within modeled cap" : "Outside modeled cap"}
        </strong>
        {" · "}
        {halted
          ? "No live price. The mark is hypothetical until fresh quotes return."
          : "Claims must stay within 80% of remaining LP equity."}{" "}
        Uses the sMAG7 cap for comparison across baskets. Excludes hedges, fees and execution rounding.
      </p>
    </section>
  );
}
