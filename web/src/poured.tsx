// A trade that is done, drawn as what happened: the dollars run into a glass for each stock (a buy),
// or the glasses empty into dollars (a sale).
import { Usd } from "./vaultArt";
import { Logo, fluid } from "./viz";
import "./poured.css";

export function Poured({ parts, buy = true }: { parts: { symbol: string; weight_bps: number }[]; buy?: boolean }) {
  const n = Math.min(parts.length, 8), shown = parts.slice(0, n), most = Math.max(1, ...shown.map((p) => p.weight_bps));
  const dark = document.documentElement.dataset.theme !== "light";
  return (
    <span className={"po" + (buy ? "" : " sale")} aria-hidden>
      <svg viewBox="0 0 320 96" preserveAspectRatio="none">
        {shown.map((p, i) => { const x = (320 * (i + 0.5)) / n; return <path key={p.symbol} pathLength={1} d={`M160,0C160,58 ${x},34 ${x},96`} style={{ stroke: fluid(p.symbol, dark), strokeWidth: Math.max(4, Math.min(12, 42 / n)), animationDelay: `${0.35 + i * 0.09}s` }} />; })}
      </svg>
      <span className="po-usd">{[0, 1, 2].map((i) => <i key={i} style={{ animationDelay: `${i * 0.16}s` }}><Usd size={46} /></i>)}</span>
      <span className="po-cups" style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}>
        {shown.map((p, i) => <span key={p.symbol} style={{ ["--c" as string]: fluid(p.symbol, dark), ["--f" as string]: 0.34 + (0.5 * p.weight_bps) / most, ["--d" as string]: `${0.75 + i * 0.09}s` }}><i /><Logo sym={p.symbol} size={n > 5 ? 24 : 32} /></span>)}
      </span>
    </span>
  );
}
