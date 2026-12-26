// Earn's first page: everything one can earn on, drawn as maps of tiles (tileMap.tsx). On a tile
// the dollars are what is in it and the percent is what it earns or has done; a tile opens its page.
// A USDC vault takes the other side of every order on its token, so there is one per token: sMAG7's,
// each basket's and each stock's. The sMAG7 / USDC pool is liquidity in price bins.
import { ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { CircleDollarSign } from "lucide-react";
import { CASH, useLent } from "./lend";
import { aprText } from "./portfolioModel";
import type { Account } from "./account";
import { BINPOOL, Holdings, Market, Pool, explainError, readHoldings, reader, usd7 } from "./chain";
import { Toast, pctText, useNarrow } from "./lib";
import { Face, TileMap, type Tile } from "./tileMap";
import { PoolTab, VaultWait } from "./pool";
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

/** What the sMAG7 / USDC pool holds: its sMAG7 in dollars at the pool's own price, and its USDC. */
function useBinPool(): { x: bigint; y: bigint } | null {
  const [tvl, setTvl] = useState<{ x: bigint; y: bigint } | null>(null);
  useEffect(() => {
    let live = true;
    const load = () => reader(BINPOOL).then((c) => c.info()).then((r: { result: { x: bigint; y: bigint; price: bigint } }) => {
      if (live) setTvl({ x: (r.result.x * r.result.price) / 10n ** 18n, y: r.result.y });
    }, () => {});
    void load();
    const t = setInterval(load, 30_000);
    return () => { live = false; clearInterval(t); };
  }, []);
  return tvl;
}

/** A section of the page: its name, then its map (or the room of one that is not read yet). */
function Sec({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="eh-sec" aria-label={title}>
      <h2>{title}</h2>
      {children}
    </section>
  );
}

/** Two amounts as one bar, the first in the tile's own colour. */
const Two = ({ a, b }: { a: bigint; b: bigint }) => (
  <span className="tm-bar" aria-hidden><i style={{ flexGrow: Number(a) }} /><i className="rest" style={{ flexGrow: Number(b) }} /></span>
);

export function EarnHub({ m, h, me }: { /** sMAG7's market; null until its first read, its tile waiting like the others. */ m: Market | null; h: Holdings | null; me: Account | null }) {
  const narrow = useNarrow("(max-width: 600px)");
  const pools = useVaults(me?.address);
  const pool = useBinPool();
  const { lent } = useLent(me?.address);
  const rows: Row[] = [
    { key: MAIN_KEY, symbol: "sMAG7", icon: <img alt="" width={28} height={28} src="./smag7.svg" />, pool: m?.pool ?? null, mine: h ? h.lpValue : null },
    ...PRODUCTS.map((p) => ({ key: p.key, symbol: p.symbol, icon: <Badge sym={p.key} size={28} />, pool: pools[p.key]?.pool ?? null, mine: pools[p.key]?.mine ?? null })),
  ];
  const binsMine = h?.bins && m ? (h.bins.x * m.nav.nav) / 100_000_000n + h.bins.y : null;
  const wait = <span className="sk" />;
  // What is one's own is said on its tile, and only there.
  const yours = (v: bigint | null | undefined) => (!!v && v >= 100_000n ? <span className="tm-mine">Yours {usd7(v)}</span> : null);
  const said = (v: bigint | null | undefined) => (!!v && v >= 100_000n ? `, yours ${usd7(v)}` : "");
  const dollar = <span className="logo" style={{ width: 28, height: 28 }}><CircleDollarSign size={17} /></span>;

  const lend: Tile = {
    key: "lend", weight: 1, href: "#pool/lend", className: "eh-row k-lent",
    label: `Lend USDC${lent ? `: ${short(lent.supplied)} supplied, earning ${aprText(lent.apr)} a year` : ""}${said(lent?.mine)}`,
    face: <Face icon={dollar} name={<>USDC{yours(lent?.mine)}</>} value={lent ? short(lent.supplied) : wait} note={lent ? `${aprText(lent.apr)} a year` : undefined}
      foot={lent ? <Two a={lent.borrowed} b={lent.supplied > lent.borrowed ? lent.supplied - lent.borrowed : 0n} /> : undefined} />,
  };
  // A vault's tile is as large as what is in it, and tinted by what a unit of it has done since it
  // started at $1. They are drawn together, once every vault has answered, so no tile moves.
  // A vault that has not answered in eight seconds is not waited for: the rest are drawn without it.
  const [late, setLate] = useState(false);
  useEffect(() => { const t = setTimeout(() => setLate(true), 8_000); return () => clearTimeout(t); }, []);
  const ready = rows.every((r) => r.pool) || (late && rows.some((r) => r.pool));
  const vaults: Tile[] = rows.flatMap((r) => {
    if (!r.pool) return [];
    const pct = ((sharePrice(r.pool) ?? 1) - 1) * 100;
    const flat = Math.abs(pct) < 0.005;
    return [{
      // On a phone the ten are even tiles, two abreast: a map of unequal ones leaves slivers too narrow to read.
      key: r.key, weight: narrow ? 1 : Number(r.pool.lp_equity > 0n ? r.pool.lp_equity : 0n), href: `#pool/vault/${r.key}`, className: `eh-row${flat ? "" : pct > 0 ? " up" : " down"}`,
      // A unit moves by hundredths of a percent. The tint grows from nothing with the move, so a
      // hundredth is not painted as a loss, and half a percent is plain to see.
      style: { ["--t" as string]: Math.round(6 + Math.min(22, Math.abs(pct) * 30)) },
      label: `${r.symbol} vault: ${short(r.pool.lp_equity)} in it, a unit ${pctText(pct)} since $1${said(r.mine)}`,
      face: <Face icon={r.icon} name={r.symbol} value={short(r.pool.lp_equity)} note={pctText(pct)} tone={flat ? undefined : pct > 0 ? "up" : "down"} foot={yours(r.mine) ?? undefined} />,
    }];
  });
  const liquidity: Tile = {
    key: "bins", weight: 1, href: "#pool/liquidity", className: "eh-row k-bins",
    label: `sMAG7 / USDC pool${pool ? `: ${short(pool.x + pool.y)} in it` : ""}, 0.10% a swap${said(binsMine)}`,
    face: <Face icon={<span className="eh-pair"><img alt="" width={28} height={28} src="./smag7.svg" />{dollar}</span>} name={<>sMAG7 / USDC{yours(binsMine)}</>}
      value={pool ? short(pool.x + pool.y) : wait} note="0.10% a swap" foot={pool ? <Two a={pool.x} b={pool.y} /> : undefined} />,
  };
  return (
    <div className="eh">
      <header className="pl-head"><h1>Earn</h1></header>
      {CASH && <Sec title="Lend"><TileMap tiles={[lend]} label="Lend" rowH={narrow ? 112 : 116} /></Sec>}
      <Sec title="USDC vaults">
        {ready ? <TileMap tiles={vaults} label="USDC vaults" narrow={narrow} fill={!narrow} min={0.06} height={324} rowH={104} />
          : <div className="tm tm-wait eh-vaults" aria-busy="true" aria-label="Reading the vaults"><span className="sk" /></div>}
      </Sec>
      <Sec title="Liquidity pools"><TileMap tiles={[liquidity]} label="Liquidity pools" rowH={narrow ? 112 : 116} /></Sec>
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
