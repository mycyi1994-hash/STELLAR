// Blend v2 on testnet with this guard behind its price, as anybody can read it: no account. Blend asks
// NavFeed for sMAG7's price; NavFeed has none while the guard refuses, and then Blend lends nothing.
import { useEffect, useState } from "react";
import { ArrowRight, ExternalLink, Landmark } from "lucide-react";
import { BLEND, C, DEPLOY, contractUrl, fmt, reader, usd7 } from "./chain";
import { Head } from "./ui";
import { BlendReserve, aprText, borrowApr } from "./portfolioModel";

type Read = { price: bigint | null; supplied: bigint; borrowed: bigint; posted: bigint; stock: bigint; apr: number };
const R12 = 1_000_000_000_000n;

async function readPool(): Promise<Read> {
  const [pool, feed] = await Promise.all([reader(BLEND.pool), reader(BLEND.navfeed)]);
  const [usdc, vault, stock, price]: [BlendReserve, BlendReserve, BlendReserve, bigint | null] = await Promise.all([
    pool.get_reserve({ asset: BLEND.usdc }).then((x: { result: BlendReserve }) => x.result),
    pool.get_reserve({ asset: C.vault }).then((x: { result: BlendReserve }) => x.result),
    pool.get_reserve({ asset: BLEND.stock.token }).then((x: { result: BlendReserve }) => x.result),
    feed.lastprice({ asset: { tag: "Stellar", values: [C.vault] } }).then((x: { result?: { price: bigint } }) => x.result?.price ?? null),
  ]);
  return {
    price,
    supplied: (usdc.data.b_supply * usdc.data.b_rate) / R12,
    borrowed: (usdc.data.d_supply * usdc.data.d_rate) / R12,
    posted: (vault.data.b_supply * vault.data.b_rate) / R12,
    stock: (stock.data.b_supply * stock.data.b_rate) / R12,
    apr: borrowApr(usdc),
  };
}

export function BlendPool() {
  const [r, setR] = useState<Read | null>(null);
  const [down, setDown] = useState(false);
  useEffect(() => {
    let on = true;
    const read = () => readPool().then((x) => { if (on) { setR(x); setDown(false); } }, () => { if (on) setDown(true); });
    void read();
    const t = setInterval(read, 60_000);
    return () => { on = false; clearInterval(t); };
  }, []);
  const v = (x: string) => (r ? x : down ? "–" : <span className="sk sk-val" />);
  const facts: [string, string, string?][] = [
    ["Price it reads", r?.price ? `$${fmt(r.price, 8)}` : "None", `index price less the ${(DEPLOY.config.fee_bps / 100).toFixed(2)}% exit fee`],
    ["USDC supplied", r ? usd7(r.supplied, 0) : ""],
    ["USDC lent out", r ? usd7(r.borrowed) : ""],
    ["Collateral", r ? `${fmt(r.posted, 7)} sMAG7 · ${fmt(r.stock, 7)} test ${BLEND.stock.ticker}` : ""],
    ["Interest", r ? aprText(r.apr) : ""],
  ];
  return (
    <section className="card gd-blend" id="g-blend" aria-busy={!r && !down}>
      <Head
        icon={<Landmark size={18} />}
        title="A Blend pool on this guard"
        right={<a className="src" href={contractUrl(BLEND.pool)} target="_blank" rel="noreferrer">Pool contract <ExternalLink size={14} aria-hidden /></a>}
      />
      <p className="gd-sub" role="status">
        {!r ? (down ? "The pool could not be read." : "\u00a0") : r.price ? `Lends test USDC against sMAG7, our demo index, and a test ${BLEND.stock.ticker} token.` : "No price now, so Blend lends nothing against sMAG7."}
      </p>
      <dl>{facts.map(([k, x, cap]) => <div key={k}><dt>{k}</dt><dd>{v(x)}{cap && <small>{cap}</small>}</dd></div>)}</dl>
      <a className="text-link" href="#portfolio">Borrow with a test account <ArrowRight size={15} aria-hidden /></a>
    </section>
  );
}
