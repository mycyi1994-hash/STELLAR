// Earn's first page: everything one can earn on, each with what is in it and what is one's own.
// A USDC vault takes the other side of every order on its token, so there is one per token: sMAG7's,
// each basket's and each stock's. The sMAG7 / USDC pool is liquidity in price bins. Each opens its page.
import { ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { ChevronRight, CircleDollarSign } from "lucide-react";
import { CASH, useLent } from "./lend";
import { aprText } from "./portfolioModel";
import type { Account } from "./account";
import { BINPOOL, DEPLOY, Holdings, Market, Pool, explainError, readHoldings, reader, usd7 } from "./chain";
import type { Toast } from "./lib";
import { PoolTab } from "./pool";
import { PRODUCTS, type Product } from "./products";
import { trading, useProductMarket } from "./productTrade";
import { Badge } from "./viz";

const CAP_BPS = DEPLOY.config.cap_bps;
/** sMAG7's vault's page key, beside the products' own. */
export const MAIN_KEY = "MAG7";
const short = (v: bigint) => usd7(v, v >= 10_000_000_000n ? 0 : 2);

type Row = { key: string; symbol: string; icon: ReactNode; pool: Pool | null; mine: bigint | null };
type Bins = { tvl: bigint; mine: bigint | null };

/** Every product vault's pool, and the account's part of each, read every thirty seconds. */
function useVaults(address: string | undefined) {
  const [got, setGot] = useState<{ address: string | undefined; pools: Record<string, { pool: Pool; mine: bigint | null }> } | null>(null);
  useEffect(() => {
    let live = true;
    const load = async () => {
      const all = await Promise.all(PRODUCTS.map(async (p) => {
        try {
          const v = await reader(p.vault);
          const [pool, mine] = await Promise.all([v.pool(), address ? v.lp_value({ who: address }) : null]);
          return [p.key, { pool: pool.result as Pool, mine: mine ? (mine.result as bigint) : null }] as const;
        } catch (e) {
          console.warn(`${p.symbol} vault read failed:`, explainError(e));
          return null;
        }
      }));
      if (live) setGot((was) => ({ address, pools: { ...(was && was.address === address ? was.pools : {}), ...Object.fromEntries(all.filter((x) => !!x)) } }));
    };
    void load();
    const t = setInterval(load, 30_000);
    return () => { live = false; clearInterval(t); };
  }, [address]);
  return got && got.address === address ? got.pools : {};
}

/** What the sMAG7 / USDC pool holds, in dollars at its own price. */
function useBinPool(): bigint | null {
  const [tvl, setTvl] = useState<bigint | null>(null);
  useEffect(() => {
    let live = true;
    const load = () => reader(BINPOOL).then((c) => c.info()).then((r: { result: { x: bigint; y: bigint; price: bigint } }) => {
      if (live) setTvl((r.result.x * r.result.price) / 10n ** 18n + r.result.y);
    }, () => {});
    void load();
    const t = setInterval(load, 30_000);
    return () => { live = false; clearInterval(t); };
  }, []);
  return tvl;
}

function Tile({ href, icon, name, pool, mine, bins }: { href: string; icon: ReactNode; name: string; pool: Pool | null; mine: bigint | null; bins?: Bins }) {
  const value = bins ? bins.tvl : pool ? pool.lp_equity : null;
  const used = pool && pool.lp_equity > 0n ? Math.min(100, Number(pool.exposure_bps) / 100) : 0;
  const yours = bins ? bins.mine : mine;
  return (
    <a className="eh-tile" href={href} aria-label={`${name}${value !== null ? `, ${short(value)} in it` : ""}${yours ? `, ${usd7(yours)} yours` : ""}`}>
      <span className="eh-top">{icon}<b>{name}</b><ChevronRight size={18} /></span>
      <b className="eh-num">{value === null ? <span className="sk sk-num" /> : short(value)}</b>
      {pool && (
        <span className="eh-bar" aria-hidden>
          <i style={{ width: `${used}%` }} className={used >= CAP_BPS / 100 ? "full" : undefined} />
          <em style={{ left: `${CAP_BPS / 100}%` }} />
        </span>
      )}
      {!!yours && yours >= 100_000n && <span className="eh-mine">{usd7(yours)}</span>}
    </a>
  );
}

export function EarnHub({ m, h, me }: { m: Market; h: Holdings | null; me: Account | null }) {
  const pools = useVaults(me?.address);
  const tvl = useBinPool();
  const { lent } = useLent(me?.address);
  const rows: Row[] = [
    { key: MAIN_KEY, symbol: "sMAG7", icon: <img alt="" width={36} height={36} src="./smag7.svg" />, pool: m.pool, mine: h ? h.lpValue : null },
    ...PRODUCTS.map((p) => ({ key: p.key, symbol: p.symbol, icon: <Badge sym={p.key} size={36} />, pool: pools[p.key]?.pool ?? null, mine: pools[p.key]?.mine ?? null })),
  ];
  const binsMine = h?.bins ? (h.bins.x * m.nav.nav) / 100_000_000n + h.bins.y : null;
  return (
    <div className="eh">
      <header className="pl-head"><h1>Earn</h1></header>
      {CASH && (
        <section className="eh-sec" aria-label="Lend">
          <h2>Lend</h2>
          <div className="eh-grid">
            <a className="eh-tile" href="#pool/lend" aria-label={`Lend USDC${lent ? `, earning ${aprText(lent.apr)} a year now` : ""}`}>
              <span className="eh-top"><span className="logo" style={{ width: 36, height: 36 }}><CircleDollarSign size={21} /></span><b>USDC</b><ChevronRight size={18} /></span>
              <b className="eh-num">{lent ? aprText(lent.apr) : <span className="sk sk-num" />}</b>
              <span className="eh-bar" aria-hidden>
                <i style={{ width: `${lent && lent.supplied > 0n ? Math.min(100, Number((lent.borrowed * 10_000n) / lent.supplied) / 100) : 0}%` }} />
              </span>
              {!!lent?.mine && lent.mine >= 100_000n && <span className="eh-mine">{usd7(lent.mine)}</span>}
            </a>
          </div>
        </section>
      )}
      <section className="eh-sec" aria-label="USDC vaults">
        <h2>USDC vaults</h2>
        <div className="eh-grid">
          {rows.map((r) => <Tile key={r.key} href={`#pool/vault/${r.key}`} icon={r.icon} name={r.symbol} pool={r.pool} mine={r.mine} />)}
        </div>
      </section>
      <section className="eh-sec" aria-label="Liquidity pools">
        <h2>Liquidity pools</h2>
        <div className="eh-grid">
          <Tile href="#pool/liquidity" icon={<span className="eh-pair"><img alt="" width={36} height={36} src="./smag7.svg" /><span className="logo" style={{ width: 36, height: 36 }}><CircleDollarSign size={21} /></span></span>} name="sMAG7 / USDC" pool={null} mine={null}
            bins={tvl === null ? undefined : { tvl, mine: binsMine }} />
        </div>
      </section>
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
  if (!pm) return <div className="grid pl" aria-busy="true"><section className="main pl-main"><header className="pl-head"><h1>{product.symbol} vault</h1></header></section></div>;
  return <PoolTab m={pm} me={mine} h={got && got.key === key ? got.h : null} now={now} refresh={refresh} toast={toast} onChange={onChange} start={start} symbol={product.symbol} />;
}
