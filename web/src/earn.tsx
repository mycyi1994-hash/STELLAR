// Earn's first page: everything one can earn on, each with what is in it and what is one's own.
// A USDC vault takes the other side of every order on its token, so there is one per token: sMAG7's,
// each basket's and each stock's. The sMAG7 / USDC pool is liquidity in price bins. Each opens its page.
import { ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { ChevronRight, CircleDollarSign } from "lucide-react";
import { CASH, useLent } from "./lend";
import { aprText } from "./portfolioModel";
import type { Account } from "./account";
import { BINPOOL, Holdings, Market, Pool, explainError, readHoldings, reader, usd7 } from "./chain";
import type { Toast } from "./lib";
import { PoolTab } from "./pool";
import { PRODUCTS, type Product } from "./products";
import { sharePrice } from "./poolLimits";
import { trading, useProductMarket } from "./productTrade";
import { Badge } from "./viz";

/** sMAG7's vault's page key, beside the products' own. */
export const MAIN_KEY = "MAG7";
const short = (v: bigint) => usd7(v, v >= 10_000_000_000n ? 0 : 2);

type Row = { key: string; symbol: string; icon: ReactNode; pool: Pool | null; mine: bigint | null };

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

/** One thing to earn on, as a line of its list: its mark and name, its two figures under the list's
 *  column names, and what of it is one's own. */
function Line({ href, icon, name, cols, cells, yours }: { href: string; icon: ReactNode; name: string; cols: [string, string]; cells: [string | null, string | null]; yours: bigint | null }) {
  const mine = !!yours && yours >= 100_000n;
  return (
    <a className="eh-row" href={href} aria-label={`${name}: ${cols.map((k, n) => (cells[n] ? `${k} ${cells[n]}` : "")).filter(Boolean).join(", ")}${mine ? `, yours ${usd7(yours)}` : ""}`}>
      <span className="eh-id">{icon}<b className="eh-name">{name}</b></span>
      {cells.map((v, n) => <span key={cols[n]} className="eh-cell">{v ?? <span className="sk sk-num" />}</span>)}
      <b className="eh-cell eh-yours">{mine ? usd7(yours) : ""}</b>
      <ChevronRight size={18} aria-hidden />
    </a>
  );
}

/** A list of things to earn on: its name, the names of its columns said once, then its lines. */
function List({ title, cols, children }: { title: string; cols: [string, string]; children: ReactNode }) {
  return (
    <section className="eh-sec" aria-label={title}>
      <h2>{title}</h2>
      <div className="card eh-list">
        <div className="eh-row eh-cols" aria-hidden><span />{cols.map((c) => <span key={c} className="eh-cell">{c}</span>)}<span className="eh-cell eh-yours">Yours</span><span /></div>
        {children}
      </div>
    </section>
  );
}

const VAULT_COLS: [string, string] = ["In the vault", "Unit price"];
const LEND_COLS: [string, string] = ["Earning a year", "Supplied"];
const POOL_COLS: [string, string] = ["In the pool", "Fee a swap"];

export function EarnHub({ m, h, me }: { m: Market; h: Holdings | null; me: Account | null }) {
  const pools = useVaults(me?.address);
  const tvl = useBinPool();
  const { lent } = useLent(me?.address);
  const rows: Row[] = [
    { key: MAIN_KEY, symbol: "sMAG7", icon: <img alt="" width={36} height={36} src="./smag7.svg" />, pool: m.pool, mine: h ? h.lpValue : null },
    ...PRODUCTS.map((p) => ({ key: p.key, symbol: p.symbol, icon: <Badge sym={p.key} size={36} />, pool: pools[p.key]?.pool ?? null, mine: pools[p.key]?.mine ?? null })),
  ];
  const binsMine = h?.bins ? (h.bins.x * m.nav.nav) / 100_000_000n + h.bins.y : null;
  const dollar = <span className="logo" style={{ width: 36, height: 36 }}><CircleDollarSign size={21} /></span>;
  return (
    <div className="eh">
      <header className="pl-head"><h1>Earn</h1></header>
      {CASH && (
        <List title="Lend" cols={LEND_COLS}>
          <Line href="#pool/lend" icon={dollar} name="USDC" cols={LEND_COLS} yours={lent?.mine ?? null} cells={[lent ? aprText(lent.apr) : null, lent ? short(lent.supplied) : null]} />
        </List>
      )}
      <List title="USDC vaults" cols={VAULT_COLS}>
        {rows.map((r) => (
          // What is in the vault, and what one unit of it is worth now (it started at $1).
          <Line key={r.key} href={`#pool/vault/${r.key}`} icon={r.icon} name={r.symbol} cols={VAULT_COLS} yours={r.mine}
            cells={[r.pool ? short(r.pool.lp_equity) : null, r.pool ? `$${(sharePrice(r.pool) ?? 1).toFixed(4)}` : null]} />
        ))}
      </List>
      <List title="Liquidity pools" cols={POOL_COLS}>
        <Line href="#pool/liquidity" icon={<span className="eh-pair"><img alt="" width={36} height={36} src="./smag7.svg" />{dollar}</span>} name="sMAG7 / USDC" cols={POOL_COLS} yours={binsMine}
          cells={[tvl === null ? null : short(tvl), "0.10%"]} />
      </List>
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
