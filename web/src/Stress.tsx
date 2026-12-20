import { CSSProperties, useState } from "react";
import { Activity } from "lucide-react";
import { pctText, useNarrow } from "./lib";
import { shock } from "./riskMath";
import { More } from "./ui";

const modes = ["NVDA −30%", "Weekend −20%", "LP exit", "Feed outage", "Rally +50%", "All moves"] as const;
const ALL = 5;
type Move = { move: number; vault: number; combined: number };
export default function Stress({ equity, claims, nvda, moves, amount }: {
  equity: number; claims: number; nvda: number; moves: Move[]; amount: (v: number) => string;
}) {
  const [mode, setMode] = useState<number>(1);
  const [exit, change] = useState(25);
  // Six cases never wrap at phone width: below 400 px they are one select.
  const narrow = useNarrow("(max-width: 400px)");
  const move = [-30, -20, 0, 0, 50, 0][mode];
  const halted = mode === 1 || mode === 3;
  const r = shock(equity, claims, mode === 0 ? nvda : 1, move, exit, halted);
  const pick = (i: number) => {
    setMode(i);
    change(i === 2 ? 70 : 25);
  };
  const verdict = halted ? "held" : r.after <= 0 ? "no equity left" :
    r.allowed ? amount(r.capacity - r.requested) + " under" : amount(r.requested - r.capacity) + " over";
  return (
    <section className="card stress">
      <div className="stress-head">
        <h2>
          <Activity size={19} /> Liquidity under stress
        </h2>
        <More>Uses the sMAG7 cap (owed to holders at most 80% of pool value) for every basket. Excludes hedges, fees and rounding.</More>
      </div>
      {narrow ? (
        <label className="stress-pick">
          <select aria-label="Stress case" value={mode} onChange={(e) => pick(Number(e.target.value))}>
            {modes.map((m, i) => <option key={m} value={i} disabled={!nvda && i === 0}>{m}</option>)}
          </select>
        </label>
      ) : (
        <div className="choices st-seg">
          {modes.map((m, i) => (
            <button key={m} disabled={!nvda && i === 0} aria-pressed={mode === i} onClick={() => pick(i)}>
              {m}
            </button>
          ))}
        </div>
      )}
      {mode === ALL ? (
        <table aria-label="Every index move after hedge costs">
          <thead>
            <tr>
              <th>Index</th>
              <th>Vault equity</th>
              <th>With hedge</th>
            </tr>
          </thead>
          <tbody>
            {moves.map((m) => (
              <tr key={m.move}>
                <th scope="row">{pctText(m.move, 0)}</th>
                <td className={m.vault <= 0 ? "down" : ""}>{amount(m.vault)}</td>
                <td className={m.combined <= 0 ? "down" : ""}>{amount(m.combined)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <>
      <div className={"tool-status stress-note " + (r.allowed ? "open" : "held")} role="status">
        <strong>{halted ? "Withdrawals held" : r.allowed ? "Within modeled cap" : "Outside modeled cap"}</strong>
        <span>{halted
          ? (mode === 1 ? "Market closed." : "Feed unavailable.") + " Gains and losses are estimates until prices return."
          : "Owed to holders must stay within 80% of what is left in the pool."}</span>
      </div>
      <div className="rk-book" aria-live="polite">
        <span>
          Basket move<b>{pctText((r.ratio - 1) * 100)}</b>
        </span>
        <span>
          LP P&amp;L<b className={r.pnl < 0 ? "down" : "up"}>{amount(r.pnl)}</b>
        </span>
        <span>
          Assets ÷ owed<b>{r.coverage === null ? "—" : r.coverage.toFixed(2) + "×"}</b>
        </span>
        <span>
          Withdrawable<b>{amount(r.capacity)}</b>
        </span>
      </div>
      <label className="rk-slider">
        <span>
          Withdraw {exit}% of pool value
          <b>
            {amount(r.requested)} · <em className={halted ? "held" : !r.allowed || r.after <= 0 ? "down" : "up"}>{verdict}</em>
          </b>
        </span>
        <input
          type="range"
          min="1"
          max="100"
          value={exit}
          disabled={halted}
          aria-label="Withdraw percentage of pool value"
          className="st-range"
          style={{ "--p": exit + "%" } as CSSProperties}
          aria-valuetext={exit + "% · " + amount(r.requested) + " · " + verdict}
          onChange={(e) => change(e.target.valueAsNumber)}
        />
      </label>
      </>}
    </section>
  );
}
