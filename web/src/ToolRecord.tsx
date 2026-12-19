import type { ReactNode } from "react";
import { useNarrow } from "./lib";
import { explainError } from "./chain";

/** Proof's recorded runs, in order: [route id, title, one plain line]. The first four ids are the
 * old Operations routes (#studio/ops/<id>), which now redirect to #studio/proof/<id>. */
export const records = [
  ["basket", "Reserves", "Issue and redeem test lots"],
  ["quorum", "Price relays", "Two of three signers"],
  ["hedge", "LP hedge", "Test hedge, open and close"],
  ["keeper", "Keeper", "A separate key settles"],
  ["launch", "Factory launch", "sAI created and funded"],
  ["close", "Early close", "Half-day close refused"],
  ["receipts", "Lending and load runs", "Blend loan and stress test"],
] as const;

/** Every Studio error line, in plain words. */
export const plainError = explainError;

// Keep secondary records accessible without pushing the next tool off a phone screen.
export function ToolRecord({ title, children }: { title: string; children: ReactNode }) {
  const compact = useNarrow("(max-width: 930px)");
  return (
    <details className="card tool-record" open={!compact}>
      <summary>{title}</summary>
      <div className="record-body">{children}</div>
    </details>
  );
}

/** The one Studio page header: the title (the same words as its Studio tab), an optional
 * one-line subtitle, an optional status pill, and the page's own actions on the right. */
export function StudioHead({ title, sub, status, nav, children }: { title: string; sub?: ReactNode; status?: string; nav?: ReactNode; children?: ReactNode }) {
  return (
    <header className="st-head">
      <div className="st-head-text">
        <h1>{title}</h1>
        {sub && <p>{sub}</p>}
        {status && <span className="st-pill">{status}</span>}
        {nav}
      </div>
      {children && <div className="st-head-act">{children}</div>}
    </header>
  );
}

/** Raw Studio and Proof records keep UTC, in one format: "Dec 19, 14:24 UTC" (or "14:24:31" with seconds). */
export function utcTime(t: number, seconds = false) {
  const d = new Date(t * 1000);
  const day = d.toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric" });
  const time = d.toLocaleTimeString("en-US", { timeZone: "UTC", hour: "2-digit", minute: "2-digit", second: seconds ? "2-digit" : undefined, hour12: false }).replace(/^24:/, "00:");
  return day + ", " + time + " UTC";
}
