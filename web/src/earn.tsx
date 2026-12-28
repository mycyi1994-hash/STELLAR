// Earn's first page: the lending pool as one card, for both of its sides, and under it every
// liquidity pool, the largest first. The vaults that pay each token's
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

/** Tokens put down, dollars picked up. */
function BorrowArt() {
  return (
    <span className="ev-swap" aria-hidden>
      <span className="ev-pile"><img alt="" src="./smag7.svg" width={64} height={64} /><Logo sym="NVDA" size={64} /><Logo sym="AAPL" size={64} /></span>
      <ArrowRight size={34} />
      <span className="logo ev-usd"><CircleDollarSign size={48} /></span>
    </span>
  );
}

/** The lending pool, as one card: cash out of it against one's tokens, or into it for the interest. */
function Loans({ me }: { me: Account | null }) {
  const { lent } = useLent(me?.address);
  // "under 0.01%" is said in words, and no larger than they are.
  const rate = (v: number | undefined) => { const t = v === undefined ? null : aprText(v); return <b className={t && !/^\d/.test(t) ? "low" : undefined}>{t ?? <span className="sk" />}</b>; };
  const some = (v: bigint | null | undefined) => (v && v >= DUST ? usd7(v) : null);
  const owed = some(lent?.owed), mine = some(lent?.mine);
  return (
    <section className="ev-card ev-one" aria-label="Borrow and lend">
      <span className="ev-art"><BorrowArt /></span>
      <div className="ev-text">
        <h2>Borrow or lend</h2>
        <p>Borrow against your tokens, or earn on your USDC.</p>
        <div className="ev-ways">
          <a href="#pool/borrow" className="ev-go" aria-label={`Borrow USDC${owed ? `. You owe: ${owed}` : ""}`}>Borrow</a>
          <span>{rate(lent?.cost)} paid a year{owed && <em>You owe {owed}</em>}</span>
          <a href="#pool/lend" className="ev-go plain" aria-label={`Lend USDC${mine ? `. Yours: ${mine}` : ""}`}>Lend</a>
          <span>{rate(lent?.apr)} earned a year{mine && <em>Yours {mine}</em>}</span>
        </div>
      </div>
    </section>
  );
}

/** Every pool as a row, the largest first: what is in it, the last day's swaps and fees, one's own. */
function Pools({ me }: { me: Account | null }) {
  const all = usePools(me?.address);
  const swaps = useSwaps();
  // Drawn once every pool has answered, so no row changes place while it is looked at; after eight
  // seconds without the ones that have not.
  const [every, setEvery] = useState(false);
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
        {(every ? rows : rows.slice(0, 8)).map(({ p, at, volume, fees }, i) => (
          <li key={p.key} style={{ ["--row" as string]: i }}>
            <a href={`#pool/liquidity/${p.key}`} aria-label={`${p.product?.title ?? "Magnificent 7"}${ready && at ? `, ${usd7(at.size, 0)} of liquidity` : ""}`}>
              <span className="pls-name"><span className="pls-ico">{p.product ? <Badge sym={p.key} size={36} /> : <img alt="" width={36} height={36} src="./smag7.svg" />}</span><b>{p.product?.title ?? "Magnificent 7"}</b></span>
              <span className="pls-size"><b>{ready && at ? <Tick v={Math.round(Number(at.size) / 1e7)}>{usd7(at.size, 0)}</Tick> : wait}</b><i aria-hidden><i style={{ width: ready && at ? `${Math.max(1, (Number(at.size) / Number(top)) * 100)}%` : 0 }} /></i></span>
              <span className="pls-vol">{volume === null ? wait : usd7(volume, 0)}</span>
              <span className="pls-fee">{fees === null ? wait : usd7(fees)}</span>
              {own && <span className="pls-own">{(at?.mine ?? 0n) >= DUST ? usd7(at!.mine!) : "–"}</span>}
              <ChevronRight size={19} aria-hidden />
            </a>
          </li>
        ))}
      </ul>
      {!every && rows.length > 8 && <button className="mk-tool pls-more" onClick={() => setEvery(true)}>All {POOLS.length} pools</button>}
    </section>
  );
}

export function EarnHub({ me }: { me: Account | null }) {
  return (
    <div className="eh">
      <header className="pl-head"><h1>Earn</h1></header>
      {CASH && <Loans me={me} />}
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
