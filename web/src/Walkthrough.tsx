import { useEffect, useReducer, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Clock,
  Download,
  Lock,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  X,
} from "lucide-react";
import { advance, dollars, fee, hold, initial, loan, unit, type Fault } from "./walkthrough";
import { ThemeToggle } from "./theme";

const conditions: [Fault, string][] = [
  ["none", "Normal"],
  ["gap", "Price gap"],
  ["closed", "Weekend"],
  ["stale", "Stale feed"],
];
const steps = ["Buy", "Fill", "Borrow", "Repay", "Sell", "Review"];
// The simulated NVDA quotes: Base stays at $100, Arbitrum moves to $105 in the "Price gap" scenario.
const gapPct = (((105 - 100) / 105) * 100).toFixed(2);

/** A number that briefly highlights when its value changes. */
function Figure({ value }: { value: string }) {
  return (
    <b key={value} className="tr-fig">
      {value}
    </b>
  );
}

function Trial({ reset }: { reset: () => void }) {
  const [s, send] = useReducer(advance, initial);
  const [amount, setAmount] = useState(200 * unit);
  const [start] = useState(() => performance.now());
  const [fillTime, setFillTime] = useState<number | null>(null);
  const [note, setNote] = useState("");
  const [tested, setTested] = useState(false);
  const lab = useRef<HTMLElement>(null);
  const blocked = hold(s);
  useEffect(() => {
    if (s.escrow && blocked) setTested(true);
  }, [s.escrow, blocked]);
  const votes = s.online.filter(Boolean).length;
  const step = s.completed ? 5 : s.debt ? 3 : s.repaid ? 4 : s.position ? 2 : s.escrow ? 1 : 0;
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
  const checks: { name: string; value: string; sub?: string; ok: boolean }[] = [
    { name: "Market", value: s.fault === "closed" ? "Closed" : "Open", ok: s.fault !== "closed" },
    { name: "Feed", value: s.fault === "stale" ? "360 s old" : "Fresh", sub: "Limit 300 s", ok: s.fault !== "stale" },
    { name: "Signers", value: votes + " of 3", sub: "Need 2", ok: votes >= 2 },
    {
      name: "NVDA gap",
      value: s.fault === "gap" ? gapPct + "%" : "0.00%",
      sub: "Base $100 · Arbitrum $" + (s.fault === "gap" ? 105 : 100),
      ok: s.fault !== "gap",
    },
  ];
  const live = step > 0 && step < 5;
  return (
    <main className="trial view">
      <div className="tr-bg" aria-hidden />
      <header className="trial-top">
        <a className="tr-back" href="#market">
          <ArrowLeft size={16} /> Market
        </a>
        <span className="tr-brand">
          <img src="./logo.svg" alt="" width={24} height={24} />
          <strong>Practice</strong>
        </span>
        <div className="tr-tools">
          <ThemeToggle />
          <button className="tr-restart" onClick={reset}>
            <RotateCcw size={15} /> Restart
          </button>
        </div>
      </header>

      <section className="tr-hero">
        <h1>Trade the seven</h1>
        <p>$1,000 practice · no wallet · nothing leaves this tab</p>
      </section>

      <ol className="tr-steps" aria-label="Progress">
        {steps.map((v, i) => (
          <li
            key={v}
            className={i < step ? "done" : i === step ? "now" : ""}
            aria-current={i === step ? "step" : undefined}
          >
            <i>{i < step ? <Check size={15} strokeWidth={3} /> : i + 1}</i>
            <span>{v}</span>
          </li>
        ))}
      </ol>

      <div className="tr-stage">
        <section className="tr-lesson">
          <div className="demo-totals">
            <span>
              Available
              <Figure value={dollars(s.cash)} />
            </span>
            <span>
              {s.escrow ? "Reserved" : s.debt ? "Pledged" : "sMAG7"}
              <Figure value={s.escrow ? dollars(s.escrow) : (s.position / (100 * unit)).toFixed(4)} />
            </span>
            <span>
              Debt
              <Figure value={dollars(s.debt)} />
            </span>
          </div>
          <div className="tr-body" aria-live="polite" key={step}>
            <small className="tr-kicker">
              Step {step + 1} of 6 · {steps[step]}
            </small>
            {step === 0 && (
              <>
                <h2>Buy sMAG7</h2>
                <div className="tr-amounts" role="group" aria-label="Amount">
                  {[50, 100, 200, 500]
                    .map((v) => v * unit)
                    .map((c) => (
                      <button key={c} aria-pressed={amount === c} onClick={() => setAmount(c)}>
                        ${c / unit}
                      </button>
                    ))}
                </div>
                <div className="tr-quote">
                  <small>You get</small>
                  <b>
                    {((amount - fee(amount)) / (100 * unit)).toFixed(4)} <em>sMAG7</em>
                  </b>
                  <span>at $100 · fee {dollars(fee(amount))}</span>
                </div>
                {ready("Place buy order", () => send({ type: "buy", amount }))}
              </>
            )}
            {step === 1 && (
              <>
                <h2 className={blocked ? "tr-state stop" : "tr-state"}>
                  {blocked ? <ShieldAlert size={22} /> : <Clock size={22} />}
                  {blocked ? "Order held" : "Order queued"}
                </h2>
                <p>{blocked ? "The guard is holding your fill." : "Fills at the next price, 20 s later."}</p>
                {!tested && !blocked && (
                  <button
                    className="tr-hint"
                    onClick={() => lab.current?.scrollIntoView({
                        behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
                        block: "center",
                      })}
                  >
                    <ShieldCheck size={15} /> First, try to break the guard
                  </button>
                )}
                {ready(
                  "Advance 20s & fill",
                  () => {
                    send({ type: "settle" });
                    setFillTime((performance.now() - start) / 1000);
                  },
                  !!blocked,
                )}
                <button className="tr-link" onClick={() => send({ type: "cancel" })}>
                  Cancel &amp; refund {dollars(s.escrow)}
                </button>
              </>
            )}
            {step === 2 && (
              <>
                <h2>Borrow against your basket</h2>
                <div className="tr-ltv" aria-hidden>
                  <i style={{ width: (40 / 47.5) * 100 + "%" }} />
                </div>
                <p className="tr-ltv-legend">
                  <span>40% of {dollars(s.position)}</span>
                  <span>Limit 47.5%</span>
                </p>
                {ready("Borrow " + dollars(loan(s)), () => send({ type: "borrow" }), !!blocked)}
              </>
            )}
            {step === 3 && (
              <>
                <h2>Repay the loan</h2>
                <p>Releases your sMAG7</p>
                {ready("Repay " + dollars(s.debt), () => send({ type: "repay" }))}
              </>
            )}
            {step === 4 && (
              <>
                <h2>Sell the basket</h2>
                <div className="tr-quote">
                  <small>You get</small>
                  <b>{dollars(s.position - fee(s.position))}</b>
                  <span>Next quote $100 · fee {dollars(fee(s.position))}</span>
                </div>
                {ready("Sell all sMAG7", () => send({ type: "sell" }), !!blocked)}
              </>
            )}
            {step === 5 && (
              <>
                <div className="tr-done-mark" aria-hidden>
                  <Check size={30} strokeWidth={3} />
                </div>
                <h2>Round trip complete</h2>
                <div className="tr-sum">
                  <span>
                    <small>Start</small>
                    <b>$1,000.00</b>
                  </span>
                  <ArrowRight size={16} aria-hidden />
                  <span>
                    <small>End</small>
                    <b>{dollars(s.cash)}</b>
                  </span>
                  <span>
                    <small>Fees</small>
                    <b>{dollars(s.fees)}</b>
                  </span>
                </div>
                <a className="cta" href="#studio/proof">
                  Explore recorded testnet trades <ArrowRight size={17} />
                </a>
                <label className="tr-feedback">
                  What worked or felt confusing?
                  <textarea
                    maxLength={500}
                    value={note}
                    placeholder="Optional notes for your test report"
                    onChange={(e) => setNote(e.target.value)}
                  />
                </label>
                <div className="tr-save">
                  <a
                    download="orbit7-trial.json"
                    href={
                      "data:application/json;charset=utf-8," + encodeURIComponent(JSON.stringify(receipt, null, 2))
                    }
                  >
                    <Download size={15} /> Save test report
                  </a>
                  <span>Stays on this device</span>
                </div>
              </>
            )}
          </div>
        </section>

        <section className={"tr-lab" + (step === 1 && !tested ? " invite" : "")} ref={lab}>
          <header className="tr-lab-head">
            <h2>
              <ShieldCheck size={20} /> Test the guard
            </h2>
            {live ? (
              <span className={blocked ? "tr-pill stop" : "tr-pill ok"}>
                <i /> {blocked ? "Held" : "Accepted"}
              </span>
            ) : step === 0 ? (
              <span className="tr-pill">
                <Lock size={12} /> After you buy
              </span>
            ) : (
              <span className={tested ? "tr-pill ok" : "tr-pill"}>{tested ? "Hold tested" : "No hold tested"}</span>
            )}
          </header>

          {live ? (
            <>
              <div className="tr-field">
                <small>Scenario</small>
                <div className="tr-seg">
                  {conditions.map(([id, title]) => (
                    <button key={id} aria-pressed={s.fault === id} onClick={() => send({ type: "fault", value: id })}>
                      {title}
                    </button>
                  ))}
                </div>
              </div>
              <div className="tr-field">
                <small>Price signers · 2 of 3 must confirm</small>
                <div className="tr-signers">
                  {s.online.map((v, i) => (
                    <button
                      aria-pressed={v}
                      key={i}
                      className={v ? "on" : "off"}
                      onClick={() => send({ type: "switch", index: i })}
                    >
                      <i />
                      Signer {"ABC"[i]} · {v ? "On" : "Off"}
                    </button>
                  ))}
                </div>
              </div>
              <ul className="tr-checks" aria-label="Guard checks">
                {checks.map((c) => (
                  <li key={c.name} className={c.ok ? "ok" : "bad"}>
                    <i>{c.ok ? <Check size={13} strokeWidth={3} /> : <X size={13} strokeWidth={3} />}</i>
                    <span>
                      {c.name}
                      {c.sub && <small>{c.sub}</small>}
                    </span>
                    <b>{c.value}</b>
                  </li>
                ))}
              </ul>
              <div className={blocked ? "tr-verdict stop" : "tr-verdict"} role="status">
                {blocked ? <ShieldAlert size={18} /> : <ShieldCheck size={18} />}
                <span>{blocked || "Quotes accepted"}</span>
              </div>
              {blocked && (
                <button
                  className="tr-link"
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
            </>
          ) : (
            <div className="tr-lab-idle">
              {step === 0 && (
                <ul className="tr-checks ghost" aria-hidden>
                  {checks.map((c) => (
                    <li key={c.name}>
                      <i />
                      <span>{c.name}</span>
                    </li>
                  ))}
                </ul>
              )}
              <p>
                {step === 0
                  ? "Orders wait for the next quote. Break a price or a signer and watch the guard hold the fill."
                  : tested
                    ? "You saw the guard hold an order. Restart to try another scenario."
                    : "Restart and try a price gap before the fill."}
              </p>
            </div>
          )}
          <p className="tr-foot">Simulation · the public vault uses one relayer.</p>
        </section>
      </div>

      {s.history.length > 0 && (
        <section className="tr-log">
          <h2>Activity</h2>
          <ol>
            {s.history.map((t, i) => (
              <li key={s.history.length - i}>
                <span>{s.history.length - i}</span>
                {t}
              </li>
            ))}
          </ol>
        </section>
      )}
      <details className="tr-assume">
        <summary>Model assumptions</summary>
        <p>Expired prior votes, flat prices, ample liquidity and no interest. Balances show rounded cents.</p>
      </details>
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
