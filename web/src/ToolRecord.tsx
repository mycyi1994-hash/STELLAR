import type { ReactNode } from "react";
import { useNarrow } from "./lib";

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
export function StudioHead({ title, sub, status, children }: { title: string; sub?: ReactNode; status?: string; children?: ReactNode }) {
  return (
    <header className="st-head">
      <div className="st-head-text">
        <h1>{title}</h1>
        {sub && <p>{sub}</p>}
        {status && <span className="st-pill">{status}</span>}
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
