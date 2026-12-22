import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { useNarrow } from "./lib";
import { explainError } from "./chain";
import { nyTime } from "./lib";
import blend from "../../deployments/blend-testnet.json";

/** Proof's recorded runs, in order: [route id, title, one plain line]. The first four ids are the
 * old Operations routes (#studio/ops/<id>), which now redirect to #studio/proof/<id>. */
export const records = [
  ["basket", "Reserves", "Issue and redeem test lots"],
  ["quorum", "Price relays", "Two of three signers"],
  ["hedge", "LP hedge", "Test hedge, open and close"],
  ["keeper", "Keeper", "A separate key settles"],
  ["launch", "Factory launch", "sAI created and funded"],
  ["receipts", "Lending and load runs", "Blend loan and scripted load test"],
] as const;

// The Blend loan demo's own steps (npm run blend -- --demo), found by what each one did.
const blendStep = (what: RegExp) => blend.demo.steps.find((s) => what.test(s.what));
const usdc = (what: RegExp, step?: { what: string }) => what.exec(step?.what ?? "")?.[1] ?? "";
export const BLEND_STEPS = { order: blendStep(/^order/), borrow: blendStep(/borrow/), repay: blendStep(/^repay/) };

/** One name per recorded transaction, used by Guard lab and Proof alike. */
export const RUN_LABELS = {
  fill: "Buy filled",
  refund: "Cap refund",
  outvoted: "Coinbase outvoted",
  apart: "Sources apart, held",
  recovered: "Filled after recovery",
  early: "13:00 New York close",
  preopen: "Pre-open price held",
  silence: "65s silence held",
  backup: "Filled on Binance + Arbitrum",
  deploy: "Pool deployed",
  order: ((paid: string) => (paid ? "Buy " + paid + " order" : "Buy order"))(usdc(/order (\$[\d.,]+)/, BLEND_STEPS.order)),
  borrow: "Borrow " + usdc(/borrow ([\d.,]+)/, BLEND_STEPS.borrow) + " USDC",
  repay: "Repay " + usdc(/repay ([\d.,]+) USDC/, BLEND_STEPS.repay) + " of " + usdc(/borrow ([\d.,]+)/, BLEND_STEPS.borrow) + " USDC",
} as const;

/** Every Studio error line, in plain words. */
export const plainError = explainError;
/** A read that ran out of time (a slow testnet), as opposed to one that failed (testnet unreachable). */
export const isSlow = (e: unknown) => /timed? ?out|timeout|taking too long/i.test(String((e as Error)?.message ?? e));

// Keep secondary records accessible without pushing the next tool off a phone screen.
export function ToolRecord({ title, children, closed }: { title: string; children: ReactNode; closed?: boolean }) {
  const compact = useNarrow("(max-width: 930px)");
  return (
    <details className="card tool-record" open={!closed && !compact}>
      <summary>
        {title}
        <ChevronDown size={18} aria-hidden />
      </summary>
      <div className="record-body">{children}</div>
    </details>
  );
}

/** The one Studio page header: the title (the same words as its Studio tab), an optional
 * one-line subtitle, an optional status pill, and on the right the page's own switch (`nav`) and actions.
 * `tabTitle`: the active Studio tab right above already shows the title, so the h1 is kept for screen
 * readers and the outline only (.st-sr, studio.css), and the page starts with its subtitle and its own switch. */
export function StudioHead({ title, sub, status, nav, children, tabTitle }: { title: string; sub?: ReactNode; status?: string; nav?: ReactNode; children?: ReactNode; tabTitle?: boolean }) {
  return (
    <header className={"st-head" + (tabTitle ? " st-head-tab" : "")}>
      <div className="st-head-text">
        <h1 className={tabTitle ? "st-sr" : undefined}>{title}</h1>
        {sub && <p>{sub}</p>}
        {status && <span className="st-pill">{status}</span>}
      </div>
      {(nav || children) && (
        <div className="st-head-act">
          {nav}
          {children}
        </div>
      )}
    </header>
  );
}

/** Simulate and Proof show one clock, New York: "Dec 19, 09:24 New York" (or "09:24:31" with seconds). */
export function nyStamp(t: number, seconds = false) {
  if (!seconds) return nyTime(t, { date: true });
  const d = new Date(t * 1000);
  const time = d.toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }).replace(/^24:/, "00:");
  return d.toLocaleDateString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric" }) + ", " + time + " New York";
}
