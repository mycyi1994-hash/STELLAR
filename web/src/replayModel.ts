// Real past moments for the replay on the front page and in Guard: what they are, what the loan in the
// example would have looked like, and how to say what the contract answered. No network, no React.
import type moments from "../../replays/moments.json";

export type Data = typeof moments;
export type Incident = Data["events"][number];
export type Moment = Incident["moments"][number];
export type SignedReport = { asset: string; context: string; report: string; signatures: string[]; price: string; time: number; tx: string };

/** The loan of the example: taken at the first moment, sold over `liquidate`. As in examples/lender. */
export const LOAN = { shares: 10, borrow: 78, liquidate: 80 } as const;

/** The loan in percent of what its shares are worth at `price`, if it was taken at `start`. */
export const ltv = (start: number, price: number) => (LOAN.borrow * start) / price;

const dollars = (p: string) => Number(p) / 1e8;
/** What the report of a moment says, from the record. The contract reads it from the signed bytes. */
export const signedPrice = (data: Data, m: Moment) => dollars((data.reports as unknown as Record<string, SignedReport>)[m.primary].price);
export const seenPrice = (m: Moment) => dollars(m.witness.price);

/** The moment an incident is about: the one its card opens on. */
const KEY = ["wrong", "dropped", "closed"];
export const keyMoment = (e: Incident) => Math.max(0, e.moments.findIndex((m) => KEY.includes(m.name)));

/** One line on what happened, with the size of the move taken from the record. */
export function story(data: Data, e: Incident): { tab: string; line: string } {
  const at = (n: number) => signedPrice(data, e.moments[n]);
  const move = (n: number) => `${Math.abs((at(n) / at(0) - 1) * 100).toFixed(1)}%`;
  switch (e.id) {
    case "tsla-false-drop":
      return { tab: "False drop", line: `The signed price fell ${move(1)}. The market did not.` };
    case "amzn-false-jump":
      return { tab: "False jump", line: `The signed price jumped ${move(1)}. The market did not.` };
    case "amzn-real-drop":
      return { tab: "Real drop", line: `${e.symbol} fell ${move(1)} after hours, on every source.` };
    default:
      return { tab: "Weekend", line: "Friday's price, asked for on a Saturday." };
  }
}

/** What the guard made of a moment. `by`: the source the signed price was measured against, the nearest
 *  one that voted. In regular hours that is often Chainlink's feed on Arbitrum, not Binance. */
export type Shown = { reason: number; price: number; gapBps: number; by: string; signatures: number };

/** The contract's answer in a few words. */
export function verdictText(s: Shown, limitBps: number): { word: string; why: string } {
  if (s.reason === 0) return { word: `Priced at $${s.price.toFixed(2)}`, why: `${(s.gapBps / 100).toFixed(2)}% from ${s.by}` };
  if (s.reason === 9) return { word: "Refused", why: `${(s.gapBps / 100).toFixed(1)}% from ${s.by}, limit ${limitBps / 100}%` };
  if (s.reason === 4) return { word: "Refused", why: "The US market is closed" };
  return { word: "Refused", why: `Reason #${s.reason}` };
}

/** What a lender does at moment `n` of an incident: one that takes the signed price as it is, and one
 *  that asks the guard, whose answers so far are `reasons`. */
export type Outcome = { title: string; alone: string; guarded: string; harm: boolean };
export function outcome(data: Data, e: Incident, n: number, reasons: (number | null)[]): Outcome {
  const start = signedPrice(data, e.moments[0]);
  const at = (i: number) => signedPrice(data, e.moments[i]);
  const refused = (reasons[n] ?? 0) !== 0;
  if (e.id === "amzn-false-jump" || e.moments[0].name === "closed") {
    // Somebody borrows now, against shares worth what the other source says.
    const m = e.moments[n];
    const extra = ((at(n) - seenPrice(m)) * LOAN.shares * LOAN.borrow) / 100;
    const wrong = m.name === "wrong";
    return {
      title: `A new loan on ${LOAN.shares} ${e.symbol}`,
      alone: wrong ? `$${extra.toFixed(0)} too much` : m.name === "closed" ? "On Friday's price" : "Given",
      guarded: refused ? "Not given" : "Given",
      harm: wrong || m.name === "closed",
    };
  }
  const over = (i: number) => ltv(start, at(i)) > LOAN.liquidate;
  const before = Array.from({ length: n + 1 }, (_, i) => i);
  const alone = before.some(over);
  const guarded = before.some((i) => over(i) && reasons[i] === 0);
  return { title: `A ${LOAN.borrow}% loan on ${LOAN.shares} ${e.symbol}`, alone: alone ? "Sold off" : "Kept", guarded: guarded ? "Sold off" : "Kept", harm: alone && !guarded };
}

/** The report of a price nobody signed: the nodes' own report with another median in it. */
export function altered<R extends { report: string }>(r: R, price: number): R {
  const n = parseInt(r.report.slice(4 * 64, 5 * 64), 16);
  const at = (5 + (n >> 1)) * 64;
  const word = BigInt(Math.round(price * 1e8)).toString(16).padStart(64, "0");
  return { ...r, report: r.report.slice(0, at) + word + r.report.slice(at + 64) };
}

export const bits = (n: number) => n.toString(2).replace(/0/g, "").length;
