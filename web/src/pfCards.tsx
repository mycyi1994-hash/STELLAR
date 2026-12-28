// The Portfolio tab's cards for what the account holds, each drawn as a map of tiles (tileMap.tsx):
// one of our baskets by the stocks it follows, each tile tinted by how that stock moved this week;
// the basket of one's own with the mix one chose over the mix one holds; the single stocks; and what
// is supplied to earn. Every figure is read from the chain by the caller; these only draw them.
import { isCoin } from "./products";
import { ReactNode, useState } from "react";
import { Check, ChevronRight, Landmark, Layers, LoaderCircle, Pencil, X } from "lucide-react";
import { Face, TileMap, type Tile } from "./tileMap";
import { heat, moved } from "./tiles";
import type { Account } from "./account";
import { NAMES, explainError, fmt, txUrl, usd7 } from "./chain";
import { Toast, pctText } from "./lib";
import { BASKET, MY, type MyMix, noteMix } from "./mine";
import type { ProductHolding } from "./productTrade";
import type { Product } from "./products";
import { Badge, Logo, Logos, Mix, tint } from "./viz";

/** One stock of a holding: its dollars, its share of the holding in hundredths of a percent, and
 *  its recent prices, oldest first, where the caller has them. */
export type Slice = { symbol: string; usd: bigint; bps: number; line?: number[] };

/** A tile's tone for a week's move: green or red, stronger the further it went; none without prices. */
const toned = (pct: number | null) => ({
  className: pct === null ? "" : pct >= 0 ? "up" : "down",
  style: { ["--t" as string]: heat(pct) },
  note: pct === null ? undefined : pctText(pct),
  tone: pct === null ? undefined : ((pct >= 0 ? "up" : "down") as "up" | "down"),
});

/** One of our baskets held: the tokens and their worth, then the stocks the worth follows as a map,
 *  each stock a tile as large as its share, with its dollars and its week. */
export function BasketCard({ icon, symbol, href, shares, value, slices, ret, posted, narrow }: {
  icon: ReactNode; symbol: string; href: string; shares: bigint; value: bigint; slices: Slice[];
  ret?: { pl: bigint; pct: number } | null;
  /** Of `shares`, how many are posted on Blend. */
  posted?: bigint;
  narrow?: boolean;
}) {
  const tiles: Tile[] = slices.map((x) => {
    const pct = moved(x.line);
    const t = toned(pct);
    return {
      key: x.symbol, weight: x.bps, href: `#market/${x.symbol}`, className: t.className, style: t.style,
      label: `${NAMES[x.symbol] ?? x.symbol}: ${usd7(x.usd)}, ${(x.bps / 100).toFixed(2)}% of ${symbol}${pct === null ? "" : `, ${pctText(pct)} this week`}`,
      face: <Face icon={<Logo sym={x.symbol} size={28} />} name={x.symbol} value={usd7(x.usd)} note={t.note} tone={t.tone} line={x.line} />,
    };
  });
  return (
    <section className="card pfc" aria-label={symbol}>
      <a className="pfc-head" href={href}>
        {icon}
        <b className="pfc-name">{fmt(shares, 7, 4)} {symbol}</b>
        {!!posted && posted > 0n && <span className="pfc-tag"><Landmark size={13} /> {fmt(posted, 7, 4)}</span>}
        <span className="pfc-num">
          <b>{usd7(value)}</b>
          {ret && <span className={`pfc-ret ${ret.pl >= 0n ? "up" : "down"}`}>{(ret.pl < 0n ? "−" : "+") + usd7(ret.pl < 0n ? -ret.pl : ret.pl)} ({pctText(ret.pct)})</span>}
        </span>
        <ChevronRight size={18} className="pfc-go" />
      </a>
      <TileMap tiles={tiles} label={`What ${symbol} follows`} narrow={narrow} />
    </section>
  );
}

/** The basket of one's own: its name (renamed here), the mix one chose drawn over the mix one
 * holds, and each stock as a tile as large as what is held of it. */
export function MineCard({ me, mix, rows, toast, week, narrow }: { me: Account; mix: MyMix; rows: ProductHolding[]; toast: (t: Toast) => void; week: (symbol: string) => number[] | undefined; narrow?: boolean }) {
  const [name, setName] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const held = mix.parts.map((x) => ({ x, value: rows.find((r) => r.p.vault === x.p.vault)?.value ?? 0n }));
  const worth = held.reduce((a, h) => a + h.value, 0n);
  const rename = async () => {
    const next = (name ?? "").trim();
    if (!next || next === mix.name) return setName(null);
    setBusy(true);
    try {
      const hash = await me.send(async (w) => (await w.at(BASKET)).rename({ owner: me.address, name: next }));
      noteMix(me.address, { ...mix, name: next });
      toast({ kind: "ok", text: "Renamed", href: txUrl(hash) });
      setName(null);
    } catch (e) {
      toast({ kind: "err", text: explainError(e) });
    } finally {
      setBusy(false);
    }
  };
  const syms = mix.parts.map((x) => x.p.key);
  return (
    <section className="card pfc pfc-mine" aria-label={`${mix.name}, your basket`}>
      <div className="pfc-head">
        <Logos syms={syms} size={40} />
        {name !== null ? (
          <form className="mx-rename" onSubmit={(e) => { e.preventDefault(); void rename(); }}>
            <input autoFocus value={name} maxLength={32} onChange={(e) => setName(e.target.value)} aria-label="Basket name" disabled={busy} />
            <button type="submit" className="icon-btn sm" aria-label="Save name" disabled={busy || !name.trim()}>{busy ? <LoaderCircle className="spin-ico" size={16} /> : <Check size={16} />}</button>
            <button type="button" className="icon-btn sm" aria-label="Keep the name" onClick={() => setName(null)} disabled={busy}><X size={16} /></button>
          </form>
        ) : (
          <>
            <b className="pfc-name">{mix.name}</b>
            <button className="icon-btn sm" aria-label="Rename" title="Rename" onClick={() => setName(mix.name)}><Pencil size={15} /></button>
            <span className="pfc-num"><b>{usd7(worth)}</b></span>
            <a className="pfc-go" href={`#market/${MY}`} aria-label={`Open ${mix.name}`}><ChevronRight size={18} /></a>
          </>
        )}
      </div>
      {/* The mix chosen over the mix held: the same stocks in the same order, so a stock that has
          drifted is the segment that does not line up. Before the first buy there is one mix to draw. */}
      {worth > 0n && (
        <div className="pfc-bands" role="img" aria-label={`Chosen: ${held.map(({ x }) => `${x.p.key} ${(x.bps / 100).toFixed(2)}%`).join(", ")}. Held: ${held.map(({ x, value }) => `${x.p.key} ${(Number((value * 10_000n) / worth) / 100).toFixed(2)}%`).join(", ")}`}>
          <span>Target</span><Mix parts={held.map(({ x }) => ({ symbol: x.p.key, weight_bps: x.bps }))} />
          <span>Now</span><Mix parts={held.map(({ x, value }) => ({ symbol: x.p.key, weight_bps: Number((value * 10_000n) / worth) }))} />
        </div>
      )}
      <TileMap label={`What ${mix.name} holds`} narrow={narrow} height={narrow ? 232 : 168}
        tiles={held.map(({ x, value }) => {
          const share = worth > 0n ? Number((value * 10_000n) / worth) : x.bps;
          return {
            key: x.p.key, weight: share, href: `#market/${x.p.key}`, style: { ["--c" as string]: tint(x.p.key), ["--t" as string]: 16 },
            label: `${NAMES[x.p.key] ?? x.p.key}: ${usd7(value)}, ${(share / 100).toFixed(2)}% held, ${(x.bps / 100).toFixed(2)}% chosen`,
            face: <Face icon={<Logo sym={x.p.key} size={28} />} name={x.p.key} value={usd7(value)} note={`${(share / 100).toFixed(1)}%`} line={week(x.p.key)} />,
          };
        })} />
    </section>
  );
}

/** The single stocks' tokens that have no card of their own: a tile each, as large as its worth. */
export function StocksCard({ rows, week, narrow }: { rows: ProductHolding[]; week: (symbol: string) => number[] | undefined; narrow?: boolean }) {
  const coins = rows.filter((r) => isCoin(r.p.key)).length;
  const title = !coins ? "Stocks" : coins === rows.length ? "Coins" : "Stocks and coins";
  const tiles: Tile[] = rows.map(({ p, shares, posted, value }) => {
    const line = week(p.components[0]);
    const pct = moved(line);
    const t = toned(pct);
    return {
      key: p.key, weight: Number(value), href: `#market/${p.key}`, className: t.className, style: t.style,
      label: `${fmt(shares, 7, 4)} ${p.symbol}: ${usd7(value)}${posted > 0n ? `, ${fmt(posted, 7, 4)} posted for a loan` : ""}${pct === null ? "" : `, ${pctText(pct)} this week`}`,
      face: <Face icon={<Badge sym={p.key} size={28} />} name={<>{p.symbol}{posted > 0n && <Landmark size={13} className="tm-lock" />}</>} value={usd7(value)} note={t.note} tone={t.tone} line={line} />,
    };
  });
  return (
    <section className="card pfc pf-others" aria-label={title}>
      <h2 className="pfc-title">{title}</h2>
      <TileMap tiles={tiles} label="Stocks held" narrow={narrow} min={0.16} height={narrow ? 200 : 132} />
    </section>
  );
}

/** What the account has put to work, a tile each: dollars lent, its part of each USDC vault, and
 * its liquidity in the pool with the two sides it is made of. */
export function EarnCard({ vault, vaults, lent = 0n, bins, more = [], nav, narrow }: { /** Liquidity in the other tokens' pools. */ more?: { p: Product; x: bigint; y: bigint; value: bigint }[]; vault: bigint; vaults: { p: Product; value: bigint }[]; lent?: bigint; bins?: { x: bigint; y: bigint }; nav: bigint; narrow?: boolean }) {
  const x = bins ? (bins.x * nav) / 100_000_000n : 0n;
  const pool = bins ? x + bins.y : 0n;
  const tiles: Tile[] = [
    ...(lent >= 100_000n ? [{ key: "lent", weight: Number(lent), href: "#pool/lend", className: "k-lent", label: `USDC lent: ${usd7(lent)}`,
      face: <Face icon={<Landmark size={18} />} name="Lent" value={usd7(lent)} /> }] : []),
    ...(vault >= 100_000n ? [{ key: "vault", weight: Number(vault), href: "#pool/vault/MAG7", className: "k-pool", label: `sMAG7 vault: ${usd7(vault)}`,
      face: <Face icon={<img alt="" width={26} height={26} src="./smag7.svg" />} name="sMAG7" value={usd7(vault)} /> }] : []),
    ...vaults.filter((v) => v.value >= 100_000n).map((v) => ({ key: v.p.key, weight: Number(v.value), href: `#pool/vault/${v.p.key}`, className: "k-pool", label: `${v.p.symbol} vault: ${usd7(v.value)}`,
      face: <Face icon={<Badge sym={v.p.key} size={26} />} name={v.p.symbol} value={usd7(v.value)} /> })),
    ...(bins && pool >= 100_000n ? [{ key: "bins", weight: Number(pool), href: "#pool/liquidity/MAG7", className: "k-bins", label: `sMAG7 / USDC pool: ${usd7(pool)}, ${fmt(bins.x, 7, 4)} sMAG7 and ${usd7(bins.y)}`,
      face: <Face icon={<Layers size={18} />} name="sMAG7 / USDC" value={usd7(pool)}
        foot={<span className="pfc-two" aria-hidden><i style={{ flexGrow: Number(x) }} /><i style={{ flexGrow: Number(bins.y) }} /></span>} /> }] : []),
    ...more.filter((v) => v.value >= 100_000n).map((v) => ({ key: `bins:${v.p.key}`, weight: Number(v.value), href: `#pool/liquidity/${v.p.key}`, className: "k-bins", label: `${v.p.symbol} / USDC pool: ${usd7(v.value)}, ${fmt(v.x, 7, 4)} ${v.p.symbol} and ${usd7(v.y)}`,
      face: <Face icon={<Layers size={18} />} name={`${v.p.symbol} / USDC`} value={usd7(v.value)}
        foot={<span className="pfc-two" aria-hidden><i style={{ flexGrow: Number(v.value - v.y) }} /><i style={{ flexGrow: Number(v.y) }} /></span>} /> })),
  ];
  return (
    <section className="card pfc pfc-earn" aria-label="Earning">
      <h2 className="pfc-title">Earning</h2>
      <TileMap tiles={tiles} label="What is earning" narrow={narrow} min={0.2} height={narrow ? 200 : 132} />
    </section>
  );
}
