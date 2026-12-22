// What a developer needs to stop trusting us: the stored prices next to Chainlink's own contracts, and
// every contract with its source.
import { useEffect, useRef, useState } from "react";
import { Check, Code2, ExternalLink, LoaderCircle, ScanSearch, X } from "lucide-react";
import { BLEND, C, DEPLOY, contractUrl } from "./chain";
import type { Compared } from "./compare";
import { nyTime } from "./lib";
import { Head } from "./ui";

export const REPO = "https://github.com/mycyi1994-hash/STELLAR";
const src = (path: string) => `${REPO}/tree/main/${path}`;

const CONTRACTS: [name: string, what: string, id: string, path: string][] = [
  ["PriceGuard", "The price, or the reason", C.guard, "contracts/guard"],
  ["SignedFeed", "Coinbase prices, from Base", C.primaryFeed, "contracts/signed"],
  ["SignedFeed", "Exchange prices, from Arbitrum", C.checkFeed, "contracts/signed"],
  ["Witness", "Binance prices", C.witness, "contracts/witness"],
  ["MarketClock", "US market calendar", C.clock, "contracts/clock"],
  ["Bundle", "Prices and your call together", C.bundle, "contracts/bundle"],
  ["Vault", "sMAG7 index", C.vault, "contracts/index"],
  ["NavFeed", "sMAG7 price for lenders", BLEND.navfeed, "contracts/navfeed"],
  ["Replay", "Past prices, judged again", DEPLOY.replay.replay, "contracts/replay"],
];

export function Evidence() {
  return (
    <div className="grid2 gd-evidence">
      <Compare />
      <div className="card" id="g-code">
        <Head
          icon={<Code2 size={18} />}
          title="Contracts"
          right={<a className="src" href={`${REPO}/actions/workflows/ci.yml`} target="_blank" rel="noreferrer">Rebuilt and compared by CI <ExternalLink size={14} aria-hidden /></a>}
        />
        <ul className="ev-list">
          {CONTRACTS.map(([name, what, id, path]) => (
            <li key={id}>
              <span><b>{name}</b><small>{what}</small></span>
              <a href={contractUrl(id)} target="_blank" rel="noreferrer" aria-label={`${name}, ${what}: on Stellar Expert`}><code>{id.slice(0, 4)}…{id.slice(-4)}</code></a>
              <a href={src(path)} target="_blank" rel="noreferrer" aria-label={`${name}, ${what}: source code`}>Source</a>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

const FEEDS = [
  { key: "index", name: "Base" },
  { key: "check", name: "Arbitrum" },
] as const;

function Compare() {
  const [rows, setRows] = useState<(Compared[] | null)[] | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      const { compare } = await import("./compare");
      const got = await Promise.all(FEEDS.map((f) => compare(f.key).catch((e) => (console.warn(`${f.name} could not be read:`, e), null))));
      setRows(got);
    } finally {
      setBusy(false);
    }
  };
  // It runs by itself once it is on the screen, so nothing is read for someone who never gets here.
  const card = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const seen = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return;
      seen.disconnect();
      void run();
    }, { threshold: 0.4 });
    seen.observe(card.current!);
    return () => seen.disconnect();
  }, []);
  const all = rows?.flatMap((r) => r ?? []) ?? [];
  const same = all.filter((r) => r.samePrice && r.sameNodes).length;
  const one = all[0];
  return (
    <div className="card" id="g-proof" ref={card}>
      <Head
        icon={<ScanSearch size={18} />}
        title="Compare with Chainlink"
        right={<button className="gap-switch" onClick={run} disabled={busy}>{busy ? <><LoaderCircle size={14} className="spin-ico" aria-hidden /> Reading</> : "Compare again"}</button>}
      />
      <p className="gd-sub" role="status">
        {!rows ? "Your browser reads Stellar, Base and Arbitrum." : !all.length ? "Base and Arbitrum could not be read. Try again." : `${same}/${all.length} have Chainlink's price and node list · ${one.need} of ${one.nodes} nodes must sign`}
      </p>
      <table className="ev-table">
        <thead><tr><th>Stock</th>{FEEDS.map((f) => <th key={f.key}>{f.name}</th>)}</tr></thead>
        <tbody>
          {["AAPL", "MSFT", "NVDA", "AMZN", "META", "TSLA", "GOOGL"].map((symbol, i) => (
            <tr key={symbol}>
              <th scope="row">{symbol}</th>
              {FEEDS.map((f, k) => {
                const r = rows?.[k]?.[i];
                const ok = r && r.samePrice && r.sameNodes;
                return (
                  <td key={f.key} title={r ? `Observed ${nyTime(r.time, { date: true })}` : undefined}>
                    {r ? <><small>{nyTime(r.time).replace(" New York", "")}</small> ${r.price.toFixed(2)} {ok ? <Check size={15} strokeWidth={3} className="ev-ok" aria-label="the same on Chainlink" /> : <X size={15} strokeWidth={3} className="ev-bad" aria-label={r.samePrice ? "another node list" : "another price"} />}</> : rows ? <span className="ev-none">–</span> : <span className="sk ev-sk" />}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="ev-hint">New York time. Arbitrum's prices rest outside 09:30 to 16:00.</p>
    </div>
  );
}
