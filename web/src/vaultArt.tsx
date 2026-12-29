// Tokens go into a vault, dollars come out of it: what borrowing is, drawn. On the front page and on
// Earn's first card. Decoration: it says nothing a reader of the page does not have in words.
import { DollarSign } from "lucide-react";
import { Logo } from "./viz";
import "./vaultArt.css";

const BOLTS = Array.from({ length: 12 }, (_, i) => { const a = (i * Math.PI) / 6; return [100 + 58 * Math.cos(a), 92 + 58 * Math.sin(a)] as const; });

export function Usd({ size = 56 }: { size?: number }) {
  return <span className="usdc-coin" style={{ width: size, height: size }} aria-hidden><DollarSign size={size * 0.56} strokeWidth={2.6} /></span>;
}

export function VaultArt() {
  return (
    <span className="va" aria-hidden>
      <i className="va-floor" />
      <span className="va-tok"><img alt="" src="./smag7.svg" width={64} height={64} /></span>
      <span className="va-tok"><Logo sym="NVDA" size={64} /></span>
      <span className="va-tok"><Logo sym="AAPL" size={64} /></span>
      <span className="va-usd"><Usd size={60} /></span><span className="va-usd"><Usd size={60} /></span><span className="va-usd"><Usd size={60} /></span>
      <svg className="va-box" viewBox="0 0 200 196">
        <defs>
          <linearGradient id="va-body" x1="0" y1="0" x2="1" y2="1"><stop stopColor="#4d525e" /><stop offset=".5" stopColor="#2b2e36" /><stop offset="1" stopColor="#17191e" /></linearGradient>
          <linearGradient id="va-door" x1="0" y1="0" x2="1" y2="1"><stop stopColor="#ffffff" /><stop offset=".45" stopColor="#d9dbe0" /><stop offset="1" stopColor="#a5a9b3" /></linearGradient>
          <radialGradient id="va-in" cx=".4" cy=".35"><stop stopColor="#f6f7f9" /><stop offset="1" stopColor="#c0c4cc" /></radialGradient>
        </defs>
        <rect x="30" y="170" width="30" height="18" rx="5" fill="#17191e" /><rect x="140" y="170" width="30" height="18" rx="5" fill="#17191e" />
        <rect x="8" y="6" width="184" height="172" rx="30" fill="url(#va-body)" />
        <rect x="9.5" y="7.5" width="181" height="169" rx="28.5" fill="none" stroke="#fff" strokeOpacity=".16" strokeWidth="1.5" />
        <circle cx="100" cy="92" r="72" fill="#0f1013" /><circle cx="100" cy="92" r="68" fill="url(#va-door)" />
        <circle cx="100" cy="92" r="47" fill="url(#va-in)" stroke="#8f949f" strokeOpacity=".5" />
        {BOLTS.map(([x, y], i) => <circle key={i} cx={x} cy={y} r="3.4" fill="#8d929d" />)}
        <g className="va-wheel">
          {[0, 120, 240].map((a) => <g key={a} transform={`rotate(${a} 100 92)`}><path d="M100 92V58" stroke="#2b2e36" strokeWidth="7" strokeLinecap="round" /><circle cx="100" cy="57" r="7.5" fill="#2b2e36" /></g>)}
          <circle cx="100" cy="92" r="25" fill="none" stroke="#2b2e36" strokeWidth="6" />
          <circle cx="100" cy="92" r="11" className="va-hub" />
        </g>
      </svg>
    </span>
  );
}
