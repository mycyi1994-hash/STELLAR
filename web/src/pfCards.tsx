// The Portfolio tab's cards for what the account holds: each of our baskets as a ring of the stocks
// it follows, the basket of one's own with its shares against what is held, the single stocks, what
// is supplied to earn, and what is borrowed against which tokens. Every figure is read from the
// chain by the caller; these only draw them.
import { ReactNode, useEffect, useState } from "react";
import { Check, ChevronRight, Landmark, Layers, LoaderCircle, Pencil, X } from "lucide-react";
import type { Account } from "./account";
import { Loan, explainError, fmt, readLoan, txUrl, usd7 } from "./chain";
import { Toast, pctText } from "./lib";
import { BASKET, MY, type MyMix, noteMix } from "./mine";
import type { ProductHolding } from "./productTrade";
import { type Product, lendFor } from "./products";
import { Badge, Logo, Logos, tint } from "./viz";

/** A ring cut in pieces as large as their values, with room for a mark in the middle. */
export function Donut({ parts, size = 148, children }: { parts: { key: string; v: number; color: string }[]; size?: number; children?: ReactNode }) {
  const R = 41, C = 2 * Math.PI * R;
  const live = parts.filter((p) => p.v > 0);
  const total = live.reduce((a, p) => a + p.v, 0) || 1;
  const gap = live.length > 1 ? 2.2 : 0;
  let at = 0;
  return (
    <span className="donut" style={{ width: size, height: size }} aria-hidden>
      <svg viewBox="0 0 100 100">
        <circle className="donut-bg" cx={50} cy={50} r={R} />
        {live.map((p) => {
          const len = (p.v / total) * C;
          const dash = Math.max(0.6, len - gap);
          const el = <circle key={p.key} cx={50} cy={50} r={R} stroke={p.color} strokeDasharray={`${dash} ${C - dash}`} strokeDashoffset={-at} transform="rotate(-90 50 50)" />;
          at += len;
          return el;
        })}
      </svg>
      <span className="donut-mid">{children}</span>
    </span>
  );
}

/** One stock of a holding: its dollars, and its share of the holding in hundredths of a percent. */
export type Slice = { symbol: string; usd: bigint; bps: number };

/** One of our baskets held: the tokens, their worth, and a ring of the stocks the worth follows. */
export function BasketCard({ icon, mark, symbol, href, shares, value, slices, ret, posted }: {
  /** The token's mark, small beside its name and large in the ring. */
  icon: ReactNode; mark: ReactNode; symbol: string; href: string; shares: bigint; value: bigint; slices: Slice[];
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
        <Donut parts={slices.map((s) => ({ key: s.symbol, v: Number(s.usd), color: tint(s.symbol) }))}>{mark}</Donut>
        <ul className={"pfc-list" + (slices.length > 4 ? " two" : "")} aria-label={`What ${symbol} follows`}>
          {slices.map((s) => (
            <li key={s.symbol} style={{ ["--b" as string]: tint(s.symbol) }}>
              <Logo sym={s.symbol} size={30} />
              <b>{s.symbol}</b>
              <span>{(s.bps / 100).toFixed(2)}%</span>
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
        <Donut parts={held.map(({ x, value }) => ({ key: x.p.key, v: worth > 0n ? Number(value) : x.bps, color: tint(x.p.key) }))}>
          <b className="donut-n">{mix.parts.length}</b>
        </Donut>
        <ul className="pfc-list mine" aria-label={`What ${mix.name} holds`}>
          {held.map(({ x, value }) => {
            const actual = worth > 0n ? Number((value * 10_000n) / worth) / 100 : null;
            return (
              <li key={x.p.key} style={{ ["--b" as string]: tint(x.p.key) }}>
                <Logo sym={x.p.key} size={30} />
                <b>{x.p.key}</b>
                <span>{(x.bps / 100).toFixed(2)}%</span>
                <span className="mx-track" aria-hidden>
                  <i style={{ width: `${actual ?? x.bps / 100}%` }} />
                  <em style={{ left: `${x.bps / 100}%` }} />
                </span>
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

/** A loan's figures, read from Blend: what is posted and its worth, what is owed, and the most the
 * posted tokens allow. */
export type Debt = { key: string; href: string; posted: { sym: string; icon: ReactNode; amount: bigint; value: bigint }[]; owed: bigint; limit: bigint };

/** The most the products' pool lends against the tokens posted there: each token's own limit, summed. */
export function useProductLimit(address: string, posted: Product[]): bigint | null {
  const [got, setGot] = useState<{ key: string; limit: bigint } | null>(null);
  const key = `${address}:${posted.map((p) => p.key).join()}`;
  useEffect(() => {
    if (!posted.length) return;
    let live = true;
    const load = async () => {
      try {
        const loans: Loan[] = await Promise.all(posted.flatMap((p) => { const l = lendFor(p); return l ? [readLoan(address, l)] : []; }));
        if (live) setGot({ key, limit: loans.reduce((a, l) => a + l.limit, 0n) });
      } catch (e) {
        console.warn("loan limit read failed, keeping the last one:", explainError(e));
      }
    };
    void load();
    const t = setInterval(load, 30_000);
    return () => { live = false; clearInterval(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return got && got.key === key ? got.limit : null;
}

export function LoansCard({ debts }: { debts: Debt[] }) {
  return (
    <section className="card pfc pfc-loans" aria-label="Borrowed">
      <h2 className="pfc-title">Borrowed</h2>
      <ul className="pfc-debts">
        {debts.map((d) => {
          const used = d.limit > 0n ? Math.min(100, Number((d.owed * 10_000n) / d.limit) / 100) : 100;
          return (
            <li key={d.key}>
              <a href={d.href}>
                <span className="pfc-posted">
                  {d.posted.map((x) => <span key={x.sym} className="pfc-coll">{x.icon}<b>{fmt(x.amount, 7, 4)} {x.sym}</b><span>{usd7(x.value)}</span></span>)}
                </span>
                <span className="pfc-owed"><b>−{usd7(d.owed)}</b></span>
                <span className={"pfc-meter" + (used > 85 ? " hot" : "")} role="img" aria-label={`${usd7(d.owed)} owed of ${usd7(d.limit)} that can be borrowed`}>
                  <i style={{ width: `${used}%` }} />
                </span>
                <span className="pfc-limit"><b>{used.toFixed(0)}%</b> of {usd7(d.limit)}</span>
              </a>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
