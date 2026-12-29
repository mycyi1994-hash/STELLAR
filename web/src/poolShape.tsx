// A pool's own blocks, small: what every bin near the price holds, dollars below it and the token
// above, each against the pool's fullest one. The big one is the pool's page (BlockGrid.tsx).
import { inkAt } from "./viz";
import "./earnArt.css";

export function PoolShape({ sym, bins }: { sym: string; bins: readonly number[] | undefined }) {
  if (!bins) return <span className="ps" aria-hidden />;
  const n = bins.length, half = n / 2, top = Math.max(1, ...bins);
  return (
    <span className="ps" aria-hidden>
      {bins.map((v, i) => (
        <i key={i} style={{ height: `${v > 0 ? Math.max(9, (v / top) * 100) : 4}%`, ["--k" as string]: Math.abs(i - half + 0.5),
          background: v <= 0 ? undefined : i < half ? "var(--usdc)" : inkAt(sym, (i - half) / (half - 1)) }} />
      ))}
    </span>
  );
}
