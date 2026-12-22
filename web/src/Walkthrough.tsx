import { type ReactNode, useEffect, useReducer, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  Clock,
  Lock,
  Minus,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  X,
} from "lucide-react";
import { gapLimit } from "./lib";
import { advance, dollars, FALL, fee, hold, initial, LIMIT, loan, LTV, nvda, SOURCE_NAMES, sourceGap, unit, type Fault } from "./walkthrough";
import { createLabel, markPracticed, passkeys, saveIntent } from "./handover";
import { ThemeToggle } from "./theme";
import { RELAYER_KEYS } from "./units";
import "./tabs/demo.css";

// [id, full name (the button's accessible name), short visible label for narrow phones]
const conditions: [Fault, string, string][] = [
  ["none", "Normal", "Normal"],
  ["gap", "Sources disagree", "Disagree"],
  ["closed", "Weekend", "Weekend"],
  ["stale", "Old price", "Old"],
];
const steps = ["Buy", "Fill", "Borrow", "Repay", "Sell", "Done"];
// Practice prices are fixed at $100, so its quotes differ a little from Market's live ones.
const PRICE_LINE = "Fixed practice price $100";
const pct = (n: number) => (n === 0 ? "0%" : n.toFixed(1) + "%");
const shares = (n: number) => (n / (100 * unit)).toFixed(4);

function useNarrow(q: string) {
  const [narrow, setNarrow] = useState(() => matchMedia(q).matches);
  useEffect(() => {
    const mq = matchMedia(q);
    const on = () => setNarrow(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [q]);
  return narrow;
}

/** A number that briefly highlights when its value changes. A lock marks sMAG7 held by an order or a loan. */
function Figure({ value, lock }: { value: string; lock?: string }) {
  return (
    <b key={value} className="tr-fig">
      {value}
      {lock && (
        <span className="tr-lock" title={lock}>
          <Lock size={13} strokeWidth={2.5} aria-hidden />
          <span className="tr-sr">{lock}</span>
        </span>
      )}
    </b>
  );
}

function Trial({ reset, restarted }: { reset: () => void; restarted: boolean }) {
  const [s, send] = useReducer(advance, initial);
  const [amount, setAmount] = useState(100 * unit);
  const blocked = hold(s);
  const queued = !!(s.escrow || s.escrowShares);
  const step = s.completed ? 5 : s.debt ? 3 : s.repaid ? 4 : s.position ? 2 : s.escrow ? 1 : 0;
  // Every action is recorded and scenario or source changes are not, so the history length names the
  // current beat of the lesson: a new beat re-keys the lesson body and takes the focus.
  const beat = s.history.length;
  const started = beat > 0;
  const narrow = useNarrow("(max-width: 720px)");
  const [labOpen, setLabOpen] = useState(false);
  // The "What if a price is wrong?" fold: the beat in which the person opened it. It also stays open while
  // a scenario other than Normal is picked, so choosing Normal never shuts it under the finger.
  const [tryAt, setTryAt] = useState(-1);
  // Queued orders the guard held, by beat.
  const [held, setHeld] = useState<number[]>([]);
  useEffect(() => {
    if (queued && blocked) setHeld((h) => (h.includes(beat) ? h : [...h, beat]));
  }, [queued, blocked, beat]);
  useEffect(() => {
    if (s.completed) markPracticed();
  }, [s.completed]);

  // Focus follows the lesson: after each action (and after Restart) the new step's heading.
  const heading = useRef<HTMLHeadingElement>(null);
  const shown = useRef(restarted ? -1 : beat);
  useEffect(() => {
    if (shown.current === beat) return;
    shown.current = beat;
    heading.current?.focus({ preventScroll: true });
  }, [beat]);

  const votes = s.online.filter(Boolean).length;
  const ready = (label: string, onClick: () => void, disabled = false) => (
    <button className="cta" onClick={onClick} disabled={disabled}>
      {label}
      <ArrowRight size={16} aria-hidden />
    </button>
  );
  const h2 = (text: ReactNode, className?: string) => (
    <h2 ref={heading} tabIndex={-1} aria-describedby="tr-kicker" className={className}>
      {text}
    </h2>
  );
  // The guard's answer, where the lesson's one line would be.
  const why = (line: string, icon = false) =>
    blocked ? (
      <p className="tr-why">
        {icon && <ShieldAlert size={16} aria-hidden />}
        {blocked}
      </p>
    ) : (
      <p>{line}</p>
    );
  const quotes = nvda(s.fault === "gap");
  // Each row: what is checked, the rule in plain words, and what it reads now.
  const checks: { name: string; value: string; sub?: string; ok: boolean }[] = [
    { name: "Market", value: s.fault === "closed" ? "Closed" : "Open", ok: s.fault !== "closed" },
    { name: "Price age", value: s.fault === "stale" ? "6 min" : "Fresh", sub: "Max 5 min", ok: s.fault !== "stale" },
    { name: "Sources", value: votes + " of 3", sub: "2 must agree", ok: votes >= 2 },
    {
      name: `Source gap · max ${gapLimit() / 100}%`,
      value: pct(sourceGap(quotes)),
      sub: (([c, b, a]) => `Coinbase $${c} · Binance $${b} · Arbitrum $${a}`)(quotes),
      ok: s.fault !== "gap",
    },
  ];
  const live = step > 0 && step < 5;
  // A stored account (address and kind, no network needed) changes the last step's action.
  const [signedIn] = useState(() => {
    try {
      return !!localStorage.getItem("orbit7.kind");
    } catch {
      return false;
    }
  });
  // Restoring removes its own button: the focus goes back to the lesson, whose button now works.
  const restore = () => {
    send({ type: "fault", value: "none" });
    s.online.forEach((v, index) => {
      if (!v) send({ type: "switch", index });
    });
    heading.current?.focus();
  };
  const pill = live ? (
    <span className={blocked ? "tr-pill stop" : "tr-pill ok"}>
      <i /> {blocked ? "Held" : "Accepted"}
    </span>
  ) : (
    <span className="tr-pill">
      <Lock size={12} aria-hidden /> After you buy
    </span>
  );
  const labTitle = (
    <span className="tr-lab-title">
      <ShieldCheck size={20} aria-hidden /> Price checks
    </span>
  );
  const sellQueued = !!s.escrowShares;
  const holds = held.length;
  // A queued buy has no sMAG7 yet: the figure is what the order will bring.
  const locked = s.debt ? "Pledged for the loan" : s.escrow ? "Arrives when your order fills" : queued ? "Reserved by your order" : undefined;
  const skippedStep = (i: number) => s.skipped && (i === 2 || i === 3);
  // The last step counts as done once the round trip is complete.
  const isDone = (i: number) => i < step || (s.completed && i === 5);

  return (
    <main className="trial view">
      <div className="tr-bg" aria-hidden />
      <header className="trial-top">
        <a className="tr-back" href="#market">
          <ArrowLeft size={16} aria-hidden /> Market
        </a>
        <span className="tr-brand">
          <a className="tr-home" href="./" aria-label="Orbit7 home">
            <img src="./logo.svg" alt="" width={24} height={24} />
          </a>
          <strong>Practice</strong>
        </span>
        <div className="tr-tools">
          <ThemeToggle />
          {/* Nothing to restart before the first buy: the slot is kept, so the bar never moves. */}
          <button className={started ? "tr-restart" : "tr-restart idle"} onClick={reset} aria-label="Restart" disabled={!started} aria-hidden={!started || undefined}>
            <RotateCcw size={16} aria-hidden /> <span className="tr-restart-label">Restart</span>
          </button>
        </div>
      </header>

      <section className={started ? "tr-hero tr-sr" : "tr-hero"}>
        <h1>Practice with $1,000</h1>
        {!started && <p>Seven US tech stocks in one token · fixed $100 price · nothing leaves this tab</p>}
      </section>

      <ol className="tr-steps" aria-label="Progress">
        {steps.map((v, i) => (
          <li
            key={v}
            className={isDone(i) ? (skippedStep(i) ? "done skipped" : "done") : i === step ? "now" : ""}
            aria-current={i === step ? "step" : undefined}
          >
            <i>
              {isDone(i) ? (
                skippedStep(i) ? <Minus size={16} strokeWidth={3} aria-hidden /> : <Check size={16} strokeWidth={3} aria-hidden />
              ) : (
                i + 1
              )}
            </i>
            <span>{v}</span>
            {isDone(i) && <span className="tr-sr">{skippedStep(i) ? ", skipped" : ", done"}</span>}
          </li>
        ))}
      </ol>

      <div className={step === 5 ? "tr-stage end" : "tr-stage"}>
        <section className="tr-lesson">
          <div className="demo-totals" role="group" aria-label="Balances">
            <span>
              Cash
              <Figure value={dollars(s.cash)} />
            </span>
            <span>
              sMAG7
              <Figure
                value={s.escrow ? shares(s.escrow - fee(s.escrow)) : shares(s.position + s.escrowShares)}
                lock={locked}
              />
            </span>
            <span>
              Loan
              <Figure value={dollars(s.debt)} />
            </span>
          </div>
          {/* A new step moves the focus to its heading, which reads "Step N of 6" as its description.
              Guard changes keep the focus on the scenario button, so this one stable line speaks them. */}
          <p className="tr-sr" role="status">
            {queued || step === 2 ? (blocked ? "Held. " + blocked : "Guard accepts the price.") : ""}
          </p>
          <div className="tr-body" key={beat}>
            <small className="tr-kicker" id="tr-kicker">
              Step {step + 1} of 6
            </small>
            {step === 0 && (
              <>
                {h2("Buy sMAG7")}
                <div className="tr-amounts" role="group" aria-label="Amount">
                  {[25, 50, 100, 250]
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
                    {shares(amount - fee(amount))} <em>sMAG7</em>
                  </b>
                  <span>
                    {PRICE_LINE} · fee {dollars(fee(amount))}
                  </span>
                </div>
                {ready("Place buy order", () => send({ type: "buy", amount }))}
              </>
            )}
            {queued && (
              <>
                {h2(
                  <>
                    {blocked ? <ShieldAlert size={24} aria-hidden /> : <Clock size={24} aria-hidden />}
                    {blocked ? "Order held" : sellQueued ? "Sell order queued" : "Buy order queued"}
                  </>,
                  blocked ? "tr-state stop" : "tr-state",
                )}
                {why("Fills at the next price.")}
                <details
                  className="tr-field tr-try"
                  open={tryAt === beat || s.fault !== "none"}
                  onToggle={(e) => {
                    const open = e.currentTarget.open;
                    setTryAt((t) => (open ? beat : t === beat ? -1 : t));
                  }}
                >
                  <summary id="tr-break">What if a price is wrong?</summary>
                  <div className="tr-seg" role="group" aria-labelledby="tr-break">
                    {conditions.map(([id, title, short]) => (
                      <button
                        key={id}
                        aria-label={title}
                        aria-pressed={s.fault === id}
                        onClick={() => send({ type: "fault", value: id })}
                      >
                        <span className="tr-long">{title}</span><span className="tr-short" aria-hidden>{short}</span>
                      </button>
                    ))}
                  </div>
                </details>
                {ready("Fill order", () => send({ type: "settle" }), !!blocked)}
                <button className="tr-link" onClick={() => send({ type: "cancel" })}>
                  {sellQueued ? "Cancel & keep sMAG7" : "Cancel & refund " + dollars(s.escrow)}
                </button>
              </>
            )}
            {step === 2 && (
              <>
                {h2("Borrow against your sMAG7")}
                {why("Cash now. Your sMAG7 is locked until you repay.", true)}
                <div className="tr-ltv">
                  <span className="tr-ltv-limit">Max {LIMIT}%</span>
                  <div
                    className="tr-ltv-bar"
                    role="img"
                    aria-label={`You borrow ${LTV}% of ${dollars(s.position)}. Most allowed ${LIMIT}%.`}
                  >
                    <i />
                  </div>
                  <span className="tr-ltv-now">
                    You borrow {LTV}% of {dollars(s.position)}
                  </span>
                </div>
                <p className="tr-risk">
                  If sMAG7 falls about {FALL}%, part of it can be sold below its value to repay. On real loans, interest
                  makes that sooner and a weekend fall lands all at once.
                </p>
                {ready("Borrow " + dollars(loan(s)), () => send({ type: "borrow" }), !!blocked)}
                <button className="tr-link" onClick={() => send({ type: "skip" })}>
                  Skip the loan
                </button>
              </>
            )}
            {step === 3 && (
              <>
                {h2("Repay the loan")}
                <p>Pay back {dollars(s.debt)} to unlock.</p>
                {ready("Repay " + dollars(s.debt), () => send({ type: "repay" }))}
              </>
            )}
            {step === 4 && !queued && (
              <>
                {h2("Sell your sMAG7")}
                <div className="tr-quote">
                  <small>You get</small>
                  <b>{dollars(s.position - fee(s.position))}</b>
                  <span>
                    {PRICE_LINE} · fee {dollars(fee(s.position))}
                  </span>
                </div>
                {ready("Sell all sMAG7", () => send({ type: "sell" }))}
              </>
            )}
            {step === 5 && (
              <>
                <div className="tr-done-mark" aria-hidden>
                  <Check size={32} strokeWidth={3} />
                </div>
                {h2("Round trip complete")}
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
                {holds > 0 && (
                  <p className="tr-held">
                    <ShieldCheck size={16} aria-hidden /> Guard held {holds} {holds > 1 ? "orders" : "order"}
                  </p>
                )}
                <a className="cta" href="#market" onClick={() => saveIntent(!signedIn, amount / unit)}>
                  {signedIn ? "Trade sMAG7" : "Set up a test account"}
                  <ArrowRight size={16} aria-hidden />
                </a>
                <p className="tr-next">
                  {!signedIn && <span>{passkeys() ? "On Market, tap Create and confirm with your fingerprint or face." : "On Market, tap " + createLabel() + "."} Starts with $1,000 test USDC.</span>}
                  <a href="#studio/proof">See recorded trades</a>
                </p>
              </>
            )}
          </div>
        </section>

        {step < 5 && (
          <section className={narrow && !labOpen ? "tr-lab shut" : "tr-lab"} aria-label="Price checks">
            <header className="tr-lab-head">
              {narrow ? (
                <h2>
                  <button
                    className="tr-lab-sum"
                    aria-expanded={labOpen}
                    aria-controls="tr-lab-body"
                    onClick={() => setLabOpen((o) => !o)}
                  >
                    {labTitle}
                    {pill}
                    <ChevronDown size={20} aria-hidden className="tr-chev" />
                  </button>
                </h2>
              ) : (
                <>
                  <h2>{labTitle}</h2>
                  {pill}
                </>
              )}
            </header>

            {(!narrow || labOpen) && (
              <div className="tr-lab-body" id="tr-lab-body">
                {live ? (
                  <>
                    <div className="tr-field">
                      <small>Practice sources</small>
                      <div className="tr-signers">
                        {s.online.map((v, i) => (
                          <button
                            aria-pressed={v}
                            key={i}
                            className={v ? "on" : "off"}
                            onClick={() => send({ type: "switch", index: i })}
                          >
                            <i />
                            {SOURCE_NAMES[i]}
                          </button>
                        ))}
                      </div>
                      <small className="tr-src-note">
                        {RELAYER_KEYS === 1 ? "Live, one relayer posts all three." : "Live, each source has its own relayer key."}
                      </small>
                    </div>
                    <ul className="tr-checks" aria-label="Guard checks">
                      {checks.map((c) => (
                        <li key={c.name} className={c.ok ? "ok" : "bad"}>
                          <i>{c.ok ? <Check size={12} strokeWidth={3} /> : <X size={12} strokeWidth={3} />}</i>
                          <span>
                            {c.name}
                            {c.sub && <small>{c.sub}</small>}
                          </span>
                          <b>{c.value}</b>
                        </li>
                      ))}
                    </ul>
                    {/* desktop: the lesson beside it already says the verdict, so it shows on phones only */}
                    {narrow && (
                      <div className={blocked ? "tr-verdict stop" : "tr-verdict"}>
                        {blocked ? <ShieldAlert size={16} aria-hidden /> : <ShieldCheck size={16} aria-hidden />}
                        <span>{blocked || "Price accepted"}</span>
                      </div>
                    )}
                    {blocked && (
                      <button className="tr-link" onClick={restore}>
                        Restore normal
                      </button>
                    )}
                  </>
                ) : (
                  <>
                    <ul className="tr-checks ghost" aria-hidden>
                      {checks.map((c) => (
                        <li key={c.name}>
                          <i />
                          <span>{c.name.split(" · ")[0]}</span>
                        </li>
                      ))}
                    </ul>
                    <p>After you buy, break a price or a source and watch your order wait.</p>
                  </>
                )}
              </div>
            )}
          </section>
        )}
      </div>

      {s.history.length > 0 && (
        <section className="tr-log" aria-labelledby="tr-log-h">
          <h2 id="tr-log-h">Activity</h2>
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
        <summary>How practice differs</summary>
        <p>
          Prices stay at a fixed $100, so amounts differ a little from Market&apos;s live prices. No interest, and the market is open
          unless you pick Weekend. Real loans charge interest, and part of your sMAG7 can be sold below its value if prices fall. The
          live vault gets its prices from {RELAYER_KEYS === 1 ? "one relayer" : "three relayer keys, one per source"}. Balances show rounded cents.
        </p>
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
      restarted={id > 0}
      reset={() => {
        set((i) => i + 1);
        window.scrollTo(0, 0);
      }}
    />
  );
}
