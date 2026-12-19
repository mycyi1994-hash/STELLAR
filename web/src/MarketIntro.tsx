import { ArrowUpRight, ChevronRight, Moon, ShieldAlert, ShieldCheck } from "lucide-react";
import type { MarketNotice } from "./marketStatus";

export function IndexName() {
  return (
    <div className="index-name">
      <img src="./smag7.svg" width="44" height="44" alt="" />
      <div>
        <h1>Magnificent 7 <span>sMAG7</span></h1>
        <p>Seven US tech stocks in one token</p>
      </div>
    </div>
  );
}

export function GuardNotice({ notice, onOpen }: { notice: MarketNotice; onOpen: () => void }) {
  const Icon = notice.state === "open" ? ShieldCheck : notice.state === "closed" ? Moon : ShieldAlert;
  return (
    <div className={"mk-status " + notice.state}>
      <button className={"market-check " + notice.state} onClick={onOpen}>
        <i className="mk-status-ico"><Icon size={19} /></i>
        <span aria-live="polite"><b>{notice.title}</b><span>{notice.detail}</span></span>
        <strong>View guard</strong><ChevronRight size={17} />
      </button>
      {notice.state === "closed" && <a className="text-link market-practice" href="#demo">Practice a trade now, no wallet <ArrowUpRight size={16} /></a>}
    </div>
  );
}

export function ProofLink() {
  return (
    <a href="#studio/proof" className="market-proof">
      <span><b>Proof center <ArrowUpRight size={16} /></b>
        <span>Verify all 21 stored prices against Chainlink and Binance.</span>
      </span>
      <svg aria-hidden="true" viewBox="0 0 180 126" fill="none">
        <defs>
          <radialGradient id="globe" cx=".28" cy=".25" r=".77">
            <stop stopColor="#f9d75c" stopOpacity=".23" /><stop offset="1" stopColor="#382e11" stopOpacity=".04" />
          </radialGradient>
        </defs>
        <g stroke="currentColor" transform="translate(105 69) rotate(-29)">
          <ellipse rx="96" ry="18" strokeDasharray="1 5" opacity=".7" />
          <circle r="48" fill="url(#globe)" opacity=".8" />
          <g opacity=".48" strokeWidth=".8">
            {Array.from({ length: 7 }, (_, i) => <ellipse key={i} ry="48" rx={6 + 6 * i} />)}
            {[-40,-32,-24,-16,-8,0,8,16,24,32,40].map(y => (
              <ellipse key={y} cy={y} rx={Math.sqrt(48 ** 2 - y ** 2)} ry={6 - Math.abs(y) / 12} />
            ))}
          </g>
          <path d="M-48-12C-111-3-94 15 0 15S111-3 48-12" strokeWidth="1.5" />
          {[[62,11],[-72,-6],[-53,13]].map(([x,y]) => <circle key={x} cx={x} cy={y} r="3" fill="currentColor" />)}
        </g>
      </svg>
    </a>
  );
}
