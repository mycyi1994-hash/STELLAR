// Earn's first page: what the lending pool does for each side of it, Lend and Borrow, as two equal
// cards, and under them every liquidity pool, the largest first. The vaults that pay each token's
// holders are not here: a deposit there loses when the token rises, which nobody who came to buy it
// wants. One made earlier is withdrawn from the Portfolio, on that vault's page (ProductVault, pool.tsx).
import { ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { ArrowRight, ChevronRight, CircleDollarSign } from "lucide-react";
import { CASH, useLent } from "./lend";
import { aprText } from "./portfolioModel";
import type { Account } from "./account";
import { Holdings, explainError, readHoldings, usd7 } from "./chain";
import type { Toast } from "./lib";
import { PoolTab, VaultWait } from "./pool";
import type { Product } from "./products";
import { usePools, useSwaps } from "./poolReads";
import { POOLS } from "./pools";
import { Tick } from "./motion";
import { Badge, Logo } from "./viz";
import { trading, useProductMarket } from "./productTrade";

/** Under a cent is not a deposit: an emptied one leaves slivers. */
const DUST = 100_000n;

/* ---------- the drawings ---------- */
/** Dollars that grow: three stacks of coins, each taller than the last. */
function LendArt() {
  return (
    <svg viewBox="0 0 240 110" aria-hidden>
      {[2, 4, 6].map((n, s) => Array.from({ length: n }, (_, i) => {
        const x = 52 + s * 68, y = 92 - i * 12;
        return <g key={`${s}-${i}`} className={s === 2 && i === n - 1 ? "hot" : ""} style={{ ["--k" as string]: s * 2 + i + s * (s - 1) }}><path d={`M${x - 26},${y}v8a26,8 0 0 0 52,0v-8`} /><ellipse cx={x} cy={y} rx={26} ry={8} /></g>;
      }))}
    </svg>
  );
}
/** Tokens put down, dollars picked up. */
function BorrowArt() {
  return (
    <span className="ev-swap" aria-hidden>
      <span className="ev-pile"><img alt="" src="./smag7.svg" width={56} height={56} /><Logo sym="NVDA" size={56} /><Logo sym="AAPL" size={56} /></span>
      <ArrowRight size={30} />
      <span className="logo ev-usd"><CircleDollarSign size={44} /></span>
    </span>
  );
}
const Usdc = () => <span className="logo" style={{ width: 26, height: 26 }}><CircleDollarSign size={16} /></span>;

/** One side of the lending pool. All of the card is the way in; the button is where the eye looks for it. */
function Way({ href, art, name, goes, coin, earns, per, mine, own, go }: { href: string; art: ReactNode; name: string; goes: string; coin: ReactNode; earns: ReactNode; per: string; mine: bigint | null | undefined; /** What one's own is called. */ own: string; go: string }) {
  const has = !!mine && mine >= DUST;
  return (
    <a className="ev-card" href={href} aria-label={`${name}: ${goes}${has ? `. ${own}: ${usd7(mine)}` : ""}`}>
      <span className="ev-art">{art}</span>
      <span className="ev-name"><h2>{name}</h2>{has && <span className="ev-mine">{own} <b>{usd7(mine)}</b></span>}</span>
      <span className="ev-goes">{coin}<b>{goes}</b></span>
      <span className="ev-earns"><b>{earns}</b> {per}</span>
      <span className="ev-go">{go}</span>
    </a>
  );
}

/** Every pool as a row, the largest first: what is in it, the last day's swaps and fees, one's own. */
function Pools({ me }: { me: Account | null }) {
  const all = usePools(me?.address);
  const swaps = useSwaps();
  // Drawn once every pool has answered, so no row changes place while it is looked at; after eight
  // seconds without the ones that have not.
  const [late, setLate] = useState(false);
  useEffect(() => { const t = setTimeout(() => setLate(true), 8_000); return () => clearTimeout(t); }, []);
  const ready = POOLS.every((p) => all[p.key]) || (late && POOLS.some((p) => all[p.key]));
  const rows = POOLS.map((p) => {
    const mine = swaps?.filter((x) => x.pool === p.pool) ?? null;
    return { p, at: all[p.key], volume: mine?.reduce((a, x) => a + x.usd, 0n) ?? null, fees: mine?.reduce((a, x) => a + x.fee, 0n) ?? null };
  }).filter((x) => !ready || x.at).sort((a, b) => (ready ? Number((b.at?.size ?? 0n) - (a.at?.size ?? 0n)) : 0));
  const top = rows[0]?.at?.size || 1n;
  const own = !!me && rows.some((x) => (x.at?.mine ?? 0n) >= DUST);
  const wait = <span className="sk" />;
  return (
    <section className={"pls" + (own ? " own" : "")} aria-label="Liquidity pools" aria-busy={!ready}>
      <h2>Liquidity pools</h2>
      <div className="pls-head" aria-hidden><span>Pool</span><span>Liquidity</span><span>Volume, 24h</span><span>Fees, 24h</span>{own && <span>Yours</span>}</div>
      <ul>
        {rows.map(({ p, at, volume, fees }, i) => (
          <li key={p.key} style={{ ["--row" as string]: i }}>
            <a href={`#pool/liquidity/${p.key}`} aria-label={`${p.symbol} / USDC${ready && at ? `, ${usd7(at.size, 0)} of liquidity` : ""}`}>
              <span className="pls-name"><span className="pls-ico">{p.product ? <Badge sym={p.key} size={p.product.components.length > 1 ? 27 : 36} /> : <img alt="" width={36} height={36} src="./smag7.svg" />}</span><b>{p.symbol} / USDC</b></span>
              <span className="pls-size"><b>{ready && at ? <Tick v={Math.round(Number(at.size) / 1e7)}>{usd7(at.size, 0)}</Tick> : wait}</b><i aria-hidden><i style={{ width: ready && at ? `${Math.max(1, (Number(at.size) / Number(top)) * 100)}%` : 0 }} /></i></span>
              <span className="pls-vol">{volume === null ? wait : usd7(volume, 0)}</span>
              <span className="pls-fee">{fees === null ? wait : usd7(fees)}</span>
              {own && <span className="pls-own">{(at?.mine ?? 0n) >= DUST ? usd7(at!.mine!) : "–"}</span>}
              <ChevronRight size={19} aria-hidden />
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function EarnHub({ me }: { me: Account | null }) {
  const { lent } = useLent(me?.address);
  const wait = <span className="sk" />;
  return (
    <div className="eh">
      <header className="pl-head"><h1>Earn</h1></header>
      {CASH && <div className="ev">
        <Way href="#pool/lend" art={<LendArt />} name="Lend" goes="USDC" coin={<Usdc />} earns={lent ? aprText(lent.apr) : wait} per="earned a year" mine={lent?.mine} own="Yours" go="Lend" />
        <Way href="#pool/borrow" art={<BorrowArt />} name="Borrow" goes="USDC, against your tokens" coin={<Usdc />} earns={lent ? aprText(lent.cost) : wait} per="paid a year" mine={lent?.owed} own="You owe" go="Borrow" />
      </div>}
      <Pools me={me} />
    </div>
  );
}

/** A product's own USDC vault: the same page as sMAG7's, on that product's vault. */
export function ProductVault(p: { product: Product; me: Account | null; now: number; toast: (t: Toast) => void; start: ReactNode; onChange: () => void }) {
  const { product, me, now, toast, start, onChange } = p;
  const { pm, reload } = useProductMarket(product);
  const mine = useMemo(() => (me ? trading(me, product.vault) : null), [me, product.vault]);
  const [got, setGot] = useState<{ key: string; h: Holdings } | null>(null);
  const key = `${me?.address}:${product.vault}`;
  const load = useCallback(async () => {
    if (!me) return;
    try {
      setGot({ key: `${me.address}:${product.vault}`, h: await readHoldings(me.address, product.vault) });
    } catch (e) {
      console.warn("balance read failed, keeping the last one:", explainError(e));
    }
  }, [me, product.vault]);
  useEffect(() => {
    void load();
    const t = setInterval(load, 15_000);
    return () => clearInterval(t);
  }, [load]);
  const refresh = useCallback(async () => { await Promise.all([load(), reload()]); onChange(); }, [load, reload, onChange]);
  if (!pm) return <VaultWait symbol={product.symbol} />;
  return <PoolTab m={pm} me={mine} h={got && got.key === key ? got.h : null} now={now} refresh={refresh} toast={toast} onChange={onChange} start={start} symbol={product.symbol} />;
}
