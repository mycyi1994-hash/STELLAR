import { useEffect, useReducer, useState } from "react";
import { ArrowLeft, ArrowRight, Check, RotateCcw, ShieldCheck, Download } from "lucide-react";
import { advance, dollars, fee, hold, initial, loan, unit, type Fault } from "./walkthrough";

const conditions: [Fault, string][] = [
  ["none", "Normal"],
  ["gap", "Price gap"],
  ["closed", "Weekend"],
  ["stale", "Stale feed"],
];
function Trial({ reset }: { reset: () => void }) {
  const [s, send] = useReducer(advance, initial);
  const [amount, setAmount] = useState(200 * unit);
  const [start] = useState(() => performance.now());
  const [fillTime, setFillTime] = useState<number | null>(null);
  const [note, setNote] = useState("");
  const [tested, setTested] = useState(false);
  const blocked = hold(s);
  useEffect(() => {
    if (s.escrow && blocked) setTested(true);
  }, [s.escrow, blocked]);
  const votes = s.online.filter(Boolean).length;
  const step = s.completed ? 5 : s.debt ? 3 : s.repaid ? 4 : s.position ? 2 : s.escrow ? 1 : 0;
  const steps = ["Buy", "Fill", "Borrow", "Repay", "Sell", "Review"];
  const ready = (label: string, onClick: () => void, disabled = false) => (
    <button className="cta" onClick={onClick} disabled={disabled}>
      {label}
      <ArrowRight size={17} />
    </button>
  );
  const receipt = {
    mode: "simulation",
    firstFillSeconds: fillTime,
    heldOrderTested: tested,
    history: s.history.slice().reverse(),
    feedback: note,
  };
  return (
    <main className="trial view">
      <div className="trial-top">
        <a href="#market">
          <ArrowLeft size={16} /> Market
        </a>
        <strong>Simulation</strong>
        <button onClick={reset}>
          <RotateCcw size={15} /> Restart
        </button>
      </div>
      <h1>Trade the seven</h1>
      <p>Practice with $1,000. No wallet, signatures or real funds. All steps run in this tab.</p>
      <ol className="journey">
        {steps.map((v, i) => (
          <li key={v} className={i <= step ? "active" : ""} aria-current={i === step ? "step" : undefined}>
            {v}
          </li>
        ))}
      </ol>
      <div className="grid2">
        <section className="card demo-action">
          <div className="demo-totals">
            <span>
              Available<b>{dollars(s.cash)}</b>
            </span>
            <span>
              {s.escrow ? "Reserved" : s.debt ? "Pledged" : "sMAG7"}
              <b>{s.escrow ? dollars(s.escrow) : (s.position / (100 * unit)).toFixed(4)}</b>
            </span>
            <span>
              Debt<b>{dollars(s.debt)}</b>
            </span>
          </div>
          <div aria-live="polite">
            {step === 0 && (
              <>
                <h2>Buy sMAG7</h2>
                <p>One token tracks seven stocks at equal target weights. Pick an order size in test USDC.</p>
                <div className="choices">
                  {[50, 100, 200, 500]
                    .map((v) => v * unit)
                    .map((c) => (
                      <button key={c} aria-pressed={amount === c} onClick={() => setAmount(c)}>
                        ${c / unit}
                      </button>
                    ))}
                </div>
                <p>
                  At $100 per token, you receive {((amount - fee(amount)) / (100 * unit)).toFixed(4)} sMAG7 after a{" "}
                  {dollars(fee(amount))} fee.
                </p>
                {ready("Place buy order", () => send({ type: "buy", amount }))}
              </>
            )}
            {step === 1 && (
              <>
                <h2>{blocked ? "Order held" : "Order queued"}</h2>
                <p>
                  {blocked ||
                    "The vault waits 20 seconds for a new price. Try a price gap below or skip ahead to a matching quote."}
                </p>
                {ready(
                  "Advance 20s & fill",
                  () => {
                    send({ type: "settle" });
                    setFillTime((performance.now() - start) / 1000);
                  },
                  !!blocked,
                )}
                <button className="text-action" onClick={() => send({ type: "cancel" })}>
                  Cancel &amp; refund {dollars(s.escrow)}
                </button>
              </>
            )}
            {step === 2 && (
              <>
                <h2>Borrow against your basket</h2>
                <p>Post {dollars(s.position)} of sMAG7. Borrow 40% of its value, below the modeled 47.5% limit.</p>
                {ready("Borrow " + dollars(loan(s)), () => send({ type: "borrow" }), !!blocked)}
              </>
            )}
            {step === 3 && (
              <>
                <h2>Repay the loan</h2>
                <p>
                  Your {dollars(s.debt)} of Blend USDC is separate from your trading balance. Return it to release
                  your collateral.
                </p>
                {ready("Repay " + dollars(s.debt), () => send({ type: "repay" }))}
              </>
            )}
            {step === 4 && (
              <>
                <h2>Sell the basket</h2>
                <p>
                  The next quote stays at $100. Your balance will increase by{" "}
                  {dollars(s.position - fee(s.position))} after fees.
                </p>
                {ready("Sell all sMAG7", () => send({ type: "sell" }), !!blocked)}
              </>
            )}
            {step === 5 && (
              <>
                <h2>Round trip complete</h2>
                <p>
                  You paid {dollars(s.fees)} in trading fees. See the corresponding transactions on Stellar
                  testnet.
                </p>
                <a className="cta" href="#studio/proof">
                  Explore proofs <ArrowRight size={17} />
                </a>
                <label className="feedback">
                  What worked or felt confusing?
                  <textarea
                    maxLength={500}
                    value={note}
                    placeholder="Optional notes for your test report"
                    onChange={(e) => setNote(e.target.value)}
                  />
                </label>
                <a
                  className="trail-download"
                  download="orbit7-trial.json"
                  href={
                    "data:application/json;charset=utf-8," + encodeURIComponent(JSON.stringify(receipt, null, 2))
                  }
                >
                  <Download size={15} /> Save test report
                </a>
                <p>Includes time to first fill, actions and notes. Nothing is sent.</p>
              </>
            )}
          </div>
        </section>
        <section className="card scenario">
          <h2>
            <ShieldCheck size={21} /> Test the guard
          </h2>
          <p>
            Change the market or turn signers off. Each online signer confirms both quotes in this 2-of-3 model.
          </p>
          <div className="choices">
            {conditions.map(([id, title]) => (
              <button
                key={id}
                aria-pressed={s.fault === id}
                onClick={() => {
                  send({ type: "fault", value: id });
                }}
              >
                {title}
              </button>
            ))}
          </div>
          <div className="choices voters">
            {s.online.map((v, i) => (
              <button
                aria-pressed={v}
                key={i}
                onClick={() => {
                  send({ type: "switch", index: i });
                }}
              >
                Signer {"ABC"[i]} · {v ? "On" : "Off"}
              </button>
            ))}
          </div>
          <p>
            NVDA · Base $100 / Arbitrum ${s.fault === "gap" ? 105 : 100} · {votes}/3 votes
          </p>
          <div className={blocked ? "verdict stop" : "verdict"} role="status">
            {blocked || (
              <>
                <Check size={16} /> Quotes accepted
              </>
            )}
          </div>
          {blocked && (
            <button
              className="text-action"
              onClick={() => {
                send({ type: "fault", value: "none" });
                s.online.forEach((v, index) => {
                  if (!v) send({ type: "switch", index });
                });
              }}
            >
              Restore normal prices &amp; signers
            </button>
          )}
          <p>
            The public vault uses one relayer. This model assumes expired prior votes, flat prices, ample liquidity
            and no interest. Balances display rounded cents.
          </p>
        </section>
      </div>
      {s.history.length > 0 && (
        <section className="journal">
          <h2>Activity</h2>
          {s.history.map((t, i) => (
            <div key={s.history.length - i}>
              <span>{s.history.length - i}</span>
              {t}
            </div>
          ))}
        </section>
      )}
    </main>
  );
}
export default function Walkthrough() {
  const [id, set] = useState(0);
  useEffect(() => {
    document.title = "Practice · Orbit7";
    window.scrollTo(0, 0);
  }, []);
  return (
    <Trial
      key={id}
      reset={() => {
        set((i) => i + 1);
        window.scrollTo(0, 0);
      }}
    />
  );
}
