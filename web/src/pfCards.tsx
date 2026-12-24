// The Portfolio tab's cards for what the account holds: each of our baskets as the mix of stocks it
// follows and how each of them moved, the basket of one's own with its shares against what is held,
// the single stocks, and what is supplied to earn. Every figure is read from the chain by the
// caller; these only draw them.
import { ReactNode, useState } from "react";
import { Check, ChevronRight, Landmark, Layers, LoaderCircle, Pencil, X } from "lucide-react";
import type { Account } from "./account";
import { explainError, fmt, txUrl, usd7 } from "./chain";
import { Toast, pctText } from "./lib";
import { BASKET, MY, type MyMix, noteMix } from "./mine";
import type { ProductHolding } from "./productTrade";
import type { Product } from "./products";
import { Badge, Logo, Logos, Mix, Spark } from "./viz";

/** One stock of a holding: its dollars, its share of the holding in hundredths of a percent, and
 *  its recent prices, oldest first, where the caller has them. */
export type Slice = { symbol: string; usd: bigint; bps: number; line?: number[] };

/** One of our baskets held: the tokens, their worth, the mix of stocks the worth follows as one
 *  bar, and each stock with how it moved. */
export function BasketCard({ icon, symbol, href, shares, value, slices, ret, posted }: {
  icon: ReactNode; symbol: string; href: string; shares: bigint; value: bigint; slices: Slice[];
  ret?: { pl: bigint; pct: number } | null;
  /** Of `shares`, how many are posted on Blend. */
  posted?: bigint;
}) {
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
      <div className="pfc-body">
        <Mix parts={slices.map((s) => ({ symbol: s.symbol, weight_bps: s.bps }))} />
        <ul className={"pfc-list" + (slices.length > 4 ? " two" : "")} aria-label={`What ${symbol} follows`}>
          {slices.map((s) => (
            <li key={s.symbol}>
              <Logo sym={s.symbol} size={30} />
              <b>{s.symbol}</b>
              <span>{(s.bps / 100).toFixed(2)}%</span>
              {s.line && s.line.length > 1 ? <Spark values={s.line} up={s.line[s.line.length - 1] >= s.line[0]} w={64} h={24} /> : <span />}
              <b className="pfc-usd">{usd7(s.usd)}</b>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

/** The basket of one's own: its name (renamed here), its stocks by the share one chose, and what
 * is held of each against that share. */
export function MineCard({ me, mix, rows, toast }: { me: Account; mix: MyMix; rows: ProductHolding[]; toast: (t: Toast) => void }) {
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
      <div className="pfc-body">
        {/* What is held, when there is some; before the first buy, the shares one chose. */}
        <Mix parts={held.map(({ x, value }) => ({ symbol: x.p.key, weight_bps: worth > 0n ? Number((value * 10_000n) / worth) : x.bps }))} />
        <ul className="pfc-list mine" aria-label={`What ${mix.name} holds`}>
          <li className="pfc-cols" aria-hidden><span /><span /><span>Target</span><span>Now</span><span>Held</span></li>
          {held.map(({ x, value }) => {
            const actual = worth > 0n ? Number((value * 10_000n) / worth) / 100 : null;
            return (
              <li key={x.p.key}>
                <Logo sym={x.p.key} size={30} />
                <b>{x.p.key}</b>
                <span>{(x.bps / 100).toFixed(2)}%</span>
                <span>{actual !== null ? `${actual.toFixed(2)}%` : "—"}</span>
                <b className="pfc-usd">{usd7(value)}</b>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}

/** The single stocks' and baskets' tokens that have no card of their own. */
export function StocksCard({ rows }: { rows: ProductHolding[] }) {
  return (
    <section className="card pfc pf-others" aria-label="Stocks">
      <h2 className="pfc-title">Stocks</h2>
      <ul className="pfc-rows">
        {rows.map(({ p, shares, posted, value }) => (
          <li key={p.key}>
            <a href={`#market/${p.key}`}>
              <Badge sym={p.key} size={34} />
              <b className="bar-sym">{p.symbol}</b>
              <span>{fmt(shares, 7, 4)}</span>
              {posted > 0n && <span className="pfc-tag"><Landmark size={13} /> {fmt(posted, 7, 4)}</span>}
              <b className="pfc-usd">{usd7(value)}</b>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** What the account has put to work: its part of the USDC vault, and its liquidity in the pool. */
export function EarnCard({ vault, vaults, lent = 0n, bins, nav }: { vault: bigint; vaults: { p: Product; value: bigint }[]; lent?: bigint; bins?: { x: bigint; y: bigint }; nav: bigint }) {
  const x = bins ? (bins.x * nav) / 100_000_000n : 0n;
  const pool = bins ? x + bins.y : 0n;
  return (
    <section className="card pfc pfc-earn" aria-label="Earning">
      <h2 className="pfc-title">Earning</h2>
      <ul className="pfc-rows">
        {lent >= 100_000n && (
          <li>
            <a href="#pool/lend">
              <span className="pfc-ico k-lent"><Landmark size={17} /></span>
              <b>USDC lent</b>
              <b className="pfc-usd">{usd7(lent)}</b>
            </a>
          </li>
        )}
        {vault >= 100_000n && (
          <li>
            <a href="#pool/vault/MAG7">
              <img alt="" width={34} height={34} src="./smag7.svg" />
              <b>sMAG7 vault</b>
              <b className="pfc-usd">{usd7(vault)}</b>
            </a>
          </li>
        )}
        {vaults.filter((v) => v.value >= 100_000n).map((v) => (
          <li key={v.p.key}>
            <a href={`#pool/vault/${v.p.key}`}>
              <Badge sym={v.p.key} size={34} />
              <b>{v.p.symbol} vault</b>
              <b className="pfc-usd">{usd7(v.value)}</b>
            </a>
          </li>
        ))}
        {bins && pool >= 100_000n && (
          <li>
            <a href="#pool/liquidity">
              <span className="pfc-ico k-bins"><Layers size={17} /></span>
              <b>sMAG7 / USDC pool</b>
              <span className="pfc-pair" role="img" aria-label={`${fmt(bins.x, 7, 4)} sMAG7 and ${usd7(bins.y)}`}>
                <span className="pfc-two"><i style={{ flexGrow: Number(x) }} /><i style={{ flexGrow: Number(bins.y) }} /></span>
                {fmt(bins.x, 7, 4)} sMAG7 + {usd7(bins.y)}
              </span>
              <b className="pfc-usd">{usd7(pool)}</b>
            </a>
          </li>
        )}
      </ul>
    </section>
  );
}
