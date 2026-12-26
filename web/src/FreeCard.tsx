// How much of what is in a pool can be taken out now: the figure, and the same as a bar of the whole.
import type { ReactNode } from "react";

export function FreeCard({ free, part, label, stale = false }: { free: ReactNode; /** 0 to 1; null while it is not known. */ part: number | null; label: string; stale?: boolean }) {
  const pct = part === null ? 0 : Math.max(0, Math.min(1, part)) * 100;
  return (
    <section className="pl-card pl-limit" aria-label="Free to withdraw">
      <h2 className="pl-title">Free to withdraw</h2>
      <b>{free}</b>
      <div className="pl-bar gauge" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={part === null ? undefined : +pct.toFixed(1)} aria-label={label}>
        {part !== null && <i style={{ width: `${pct}%`, background: stale ? "var(--muted)" : "var(--green)" }} />}
      </div>
    </section>
  );
}
