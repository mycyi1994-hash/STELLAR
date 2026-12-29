// One's own basket (#market/MY), once it is saved: a mix of up to twelve stocks and coins in shares one
// chose, kept on chain for the account (contracts/basket). The page is the mix's own: how it did,
// what is in it and by how much, and a ticket whose buy is one order on each one's vault under one
// signature. There is no token of the mix, so no pool to supply. It is made and changed in the
// builder (builder.tsx).
import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Download, LoaderCircle, Pencil, SlidersHorizontal, X } from "lucide-react";
import type { Account } from "./account";
import { DEPLOY, Market, NAMES, explainError, parse7, txUrl, usd7 } from "./chain";
import { BasketCard, keepCard } from "./basketCard";
import { draftOf, getMeant } from "./draft";
import { History, Range, RANGES, Toast, pctText, useNarrow } from "./lib";
import { PICK, chartHeight, openStock, useStockRoute } from "./market";
import { isClosed } from "./marketStatus";
import { BASKET, Held, MAX_ORDER, MIN_ORDER, MY, MyMix, noteMix, readHeld, useMyMix } from "./mine";
import { least } from "./mix";
import { useMixLine } from "./mixLine";
import { demoFor } from "./products";
import { cleanAmount, grouped } from "./trade";
import { Chart, Four, Logo, Pt, Split, TimeScale } from "./viz";
import "./shelf.css";

const NAME_MAX = 32;
const BUY_PRESETS = [25, 50, 100, 250];
const SELL_PRESETS = [25, 50, 100];
const FEE_BPS = BigInt(DEPLOY.config.fee_bps);

/** What the account holds of its mix's stocks, read while the page is open: faster while an order is open. */
function useHeld(owner: string | undefined, mix: MyMix | null | undefined, settle: ((vault: string) => Promise<string>) | undefined) {
  const [got, setGot] = useState<{ key: string; held: Held[] } | null>(null);
  const key = `${owner}:${mix?.parts.map((x) => x.p.vault).join()}`;
  const settling = useRef(false);
  const load = useCallback(async () => {
    if (!owner || !mix) return;
    try {
      const held = await readHeld(owner, mix.parts.map((x) => x.p));
      setGot({ key: `${owner}:${mix.parts.map((x) => x.p.vault).join()}`, held });
      // An order whose price has arrived is filled by anyone: by us, now.
      const ready = held.filter((x) => x.order && x.ready);
      if (ready.length && settle && !settling.current) {
        settling.current = true;
        void Promise.all(ready.map((x) => settle(x.p.vault).catch(() => ""))).finally(() => (settling.current = false));
      }
    } catch (e) {
      console.warn("mix balances read failed, keeping the last ones:", explainError(e));
    }
  }, [owner, mix, settle]);
  const held = got && got.key === key ? got.held : null;
  const open = !!held?.some((x) => x.order);
  useEffect(() => {
    void load();
    const t = setInterval(load, open ? 6_000 : 20_000);
    return () => clearInterval(t);
  }, [load, open]);
  return { held, reload: load };
}

const Demo = () => <i className="demo-tag">Demo</i>;
const nameOf = (x: { key: string; title: string }) => NAMES[x.key] ?? x.title;

export function MyBasket(p: {
  /** Null while the market is first read: the page is there, its line and its figures wait. */
  m: Market | null; hist: History | null; range: Range; setRange: (r: Range) => void; now: number;
  /** Signed in, signed out (null), or a saved account still connecting (undefined). */
  me: Account | null | undefined;
  /** The account's dollars (7 decimals), once read. */
  cash?: bigint;
  toast: (t: Toast) => void;
  setFocus: (s: string | null) => void;
  /** The account's dollars changed: the app reads its balances again. */
  onChange: () => void;
}) {
  const { m, hist, range, setRange, now, me, cash, toast, setFocus, onChange } = p;
  // Back and Forward leave this page as they leave a stock's.
  useStockRoute(MY, setFocus);
  const { mix, reload } = useMyMix(me?.address);
  const { held, reload: reloadHeld } = useHeld(me?.address, mix, me?.settle);
  const narrow = useNarrow();
  const shortScreen = useNarrow("(max-height: 740px), (max-width: 355px)");
  const tablet = useNarrow("(min-width: 601px) and (max-width: 900px)");
  const [busy, setBusy] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [hover, setHover] = useState<Pt | null>(null);
  const build = useCallback(() => { openStock(PICK, setFocus); scrollTo({ top: 0 }); }, [setFocus]);
  // No basket, no page of one: it is made in the builder.
  useEffect(() => { if (me === null || (me && mix === null)) build(); }, [me, mix, build]);
  const parts = (mix?.parts ?? []).map((x) => ({ symbol: x.p.key, weight_bps: x.bps }));
  const title = mix?.name ?? "My basket";

  const act = async (text: string, build: (c: any) => Promise<unknown>, then?: () => void) => { // eslint-disable-line @typescript-eslint/no-explicit-any
    if (!me) return;
    setBusy(true);
    try {
      const hash = await me.send(async (w) => build(await w.at(BASKET)));
      toast({ kind: "ok", text, href: txUrl(hash) });
      then?.();
      await Promise.all([reload(), reloadHeld()]);
      onChange();
    } catch (e) {
      toast({ kind: "err", text: explainError(e) });
    } finally {
      setBusy(false);
    }
  };
  const rename = async () => {
    const next = (renaming ?? "").trim();
    if (!me || !mix || !next || next === mix.name) return setRenaming(null);
    await act("Renamed", (c) => c.rename({ owner: me.address, name: next }), () => { noteMix(me.address, { ...mix, name: next }); setRenaming(null); });
  };

  // How this mix did: today's mix at each time's recorded prices, as the change since the range began.
  const { pts, hist: from, hold } = useMixLine(parts, m, hist, range, now);
  const shown = hover ?? pts[pts.length - 1] ?? null;
  const height = chartHeight(narrow, shortScreen && !tablet, tablet);
  const worth = held?.reduce((a, x) => a + x.value, 0n) ?? 0n;

  if (!mix) return (
    <div className="mk-main"><section className="mk-hero" aria-busy="true"><div className="chart empty wait" style={{ height: height + 160 }} /></section></div>
  );
  return (
    <>
      <div className="mk-main">
        <section className="mk-hero" aria-label="Performance">
          <div className="mk-id asset-detail">
            {parts.length > 0 && <Four syms={parts.map((c) => c.symbol)} size={44} />}
            {renaming !== null ? (
              <form className="mx-rename" onSubmit={(e) => { e.preventDefault(); void rename(); }}>
                <input autoFocus value={renaming} maxLength={NAME_MAX} onChange={(e) => setRenaming(e.target.value)} aria-label="Basket name" disabled={busy} />
                <button type="submit" className="mk-back" aria-label="Save name" disabled={busy || !renaming.trim()}>{busy ? <LoaderCircle className="spin-ico" size={18} /> : <Check size={18} />}</button>
                <button type="button" className="mk-back" aria-label="Keep the name" onClick={() => setRenaming(null)} disabled={busy}><X size={18} /></button>
              </form>
            ) : (
              <>
                <span><h1 className="mk-asset-name" tabIndex={-1}>{title}</h1></span>
                {me && <button className="mk-back" aria-label="Rename" title="Rename" onClick={() => setRenaming(mix.name)}><Pencil size={16} /></button>}
                {me && <button className="mk-tool mx-edit" onClick={() => { draftOf(mix); build(); }}><SlidersHorizontal size={16} /> Edit</button>}
              </>
            )}
          </div>
          <div className="market-readout">
            <div className={"mk-price" + (shown ? (shown.v >= 0 ? " up" : " down") : "")}>{shown ? pctText(shown.v) : "\u00a0"}</div>
          </div>
          {pts.length > 1 && from ? (
            <Chart label={`${title}, change over the range`} pts={pts} sessions={from.sessions} view={range} height={height} priceAxis unit="percent"
              up={pts[pts.length - 1].v >= 0} long={range !== "1D"} onHover={setHover} animKey="my" hold={hold} />
          ) : <div className="chart empty wait" aria-busy={!from} style={{ height }} />}
          {pts.length > 1 ? <TimeScale pts={pts} day={range === "1D"} sessions={from?.sessions} hold={hold} /> : <div className="time-scale" aria-hidden="true"><div className="ticks" /></div>}
          <div className="mk-chart-foot">
            <div className="mk-ranges" role="tablist" aria-label="Range">
              {(Object.keys(RANGES) as Range[]).map((r) => (
                <button key={r} role="tab" aria-selected={range === r} className={range === r ? "on" : ""} onClick={() => { setHover(null); setRange(r); }}>{r}</button>
              ))}
            </div>
          </div>
        </section>

        <section className="mk-sec stocks-wrap" aria-label={`Inside ${title}`}>
          <div className="mk-sec-head">
            <h2>Inside {title}</h2>
          </div>
          <div className="mx-body">
            <div className="mx-card">
              <BasketCard title={title} parts={parts} />
              <button className="mk-tool" onClick={() => void keepCard(title, parts).catch(() => toast({ kind: "err", text: "The picture could not be made" }))}><Download size={17} /> Save card</button>
            </div>
            <div className="stocks has-w mine">
              {/* The share chosen for each stock, the share of what is held now, and what is held. */}
              <div className="mx-cols" aria-hidden><span /><span /><span className="mx-t">Target</span><span>Now</span><span>Held</span></div>
              {mix.parts.map((x) => {
                const h = held?.find((y) => y.p.vault === x.p.vault);
                const actual = worth > 0n && h ? Number((h.value * 10_000n) / worth) / 100 : null;
                return (
                  <button key={x.p.key} className="stock" data-sym={x.p.key} onClick={() => openStock(x.p.key, setFocus)}
                    aria-label={`${x.p.title}, target ${(x.bps / 100).toFixed(2)}% of ${title}${actual !== null ? `, now ${actual.toFixed(2)}%` : ""}${h ? `, ${usd7(h.value)} held` : ""}`}>
                    <Logo sym={x.p.key} size={34} />
                    <span className="stock-id mx-who"><b>{nameOf(x.p)}</b>{x.p.demo && <Demo />}</span>
                    <b className="stock-w mx-t">{(x.bps / 100).toFixed(2)}%</b>
                    <span className="mx-now">{actual !== null ? `${actual.toFixed(2)}%` : "—"}</span>
                    <span className="stock-px"><b>{h ? usd7(h.value) : "—"}</b></span>
                  </button>
                );
              })}
            </div>
          </div>
        </section>
      </div>

      <aside className="mk-side">
        <MixTicket me={me} mix={mix} held={held} worth={worth} cash={cash} busy={busy} act={act} closed={!!m && isClosed(m.nav)} />
      </aside>
    </>
  );
}

/** The mix's ticket: a buy is one order on each stock's vault for its share, a sale the same
 * fraction of each stock held, both under one signature. While those orders wait for their price
 * the ticket shows which are still open. */
function MixTicket({ me, mix, held, worth, cash, busy, act, closed }: {
  /** The stock market is shut: the guard's stocks wait for it, and nothing else does. */
  closed: boolean;
  me: Account | null | undefined; mix: MyMix; held: Held[] | null; worth: bigint; cash?: bigint; busy: boolean;
  act: (text: string, build: (c: any) => Promise<unknown>) => Promise<unknown>; // eslint-disable-line @typescript-eslint/no-explicit-any
}) {
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [amt, setAmt] = useState(getMeant);
  const [pct, setPct] = useState(100);
  const bps = mix.parts.map((x) => x.bps);
  const parts = mix.parts.map((x) => ({ symbol: x.p.key, weight_bps: x.bps }));
  const usd = parse7(amt || "0");
  const min = least(bps, MIN_ORDER);
  const most = (MAX_ORDER * 10_000n) / BigInt(Math.max(...bps));
  const open = held?.filter((x) => x.order) ?? [];
  const selling = (worth * BigInt(pct)) / 100n;
  // A sale names how many tokens of each stock, in the mix's order: that share of what is held.
  const amounts = mix.parts.map((x) => ((held?.find((h) => h.p.vault === x.p.vault)?.shares ?? 0n) * BigInt(pct)) / 100n);
  const buyErr = usd === 0n ? "Enter amount" : usd < min ? `Minimum ${usd7(min)}` : usd > most ? `Maximum ${usd7(most)}` : cash !== undefined && usd > cash ? "Not enough cash" : null;
  const sellErr = worth === 0n ? "Nothing to sell" : null;
  const err = side === "buy" ? buyErr : sellErr;
  const fee = ((side === "buy" ? usd : selling) * FEE_BPS) / 10_000n;
  const shown = grouped(amt);
  return (
    <section className="card trade panel ticket" aria-label={`Trade ${mix.name}`}>
      <div className="trade-actions">
        <div className="trade-context">
          <div className="trade-name"><Four syms={parts.map((c) => c.symbol)} size={30} /> {mix.name}</div>
          <small>{held ? usd7(worth) : "—"}</small>
        </div>
        <div className="seg" role="tablist" aria-label="Order side">
          <button role="tab" aria-selected={side === "buy"} className={side === "buy" ? "on" : ""} onClick={() => setSide("buy")}>Buy</button>
          <button role="tab" aria-selected={side === "sell"} className={side === "sell" ? "on" : ""} onClick={() => setSide("sell")}>Sell</button>
        </div>
      </div>
      {side === "buy" ? (
        <>
          <label className={`amount big${shown.length > 7 ? " long" : ""}`}>
            <span>$</span>
            <input inputMode="decimal" maxLength={12} value={shown} onChange={(e) => setAmt(cleanAmount(e.target.value, amt))} aria-label="Dollars to spend" style={{ width: `${Math.max(1, shown.length) + 0.4}ch` }} />
          </label>
          <div className="presets">
            {BUY_PRESETS.map((v) => <button key={v} aria-pressed={amt === String(v)} className={amt === String(v) ? "on" : ""} onClick={() => setAmt(String(v))}>${v}</button>)}
          </div>
          <Split components={parts} usd={usd > 0n ? usd : null} />
        </>
      ) : (
        <>
          <p className="amount big static">{usd7(selling)}</p>
          <div className="presets">
            {SELL_PRESETS.map((v) => <button key={v} aria-pressed={pct === v} className={pct === v ? "on" : ""} onClick={() => setPct(v)}>{v === 100 ? "All" : `${v}%`}</button>)}
          </div>
        </>
      )}
      <dl className="panel-kv trade-kv">
        <div><dt>Fee ({(Number(FEE_BPS) / 100).toFixed(2)}%)</dt><dd>{err ? "—" : usd7(fee)}</dd></div>
        {side === "buy" && me !== null && <div><dt>Cash</dt><dd className="hold-total">{cash !== undefined ? usd7(cash) : <span className="sk" />}</dd></div>}
      </dl>
      {open.length > 0 && (
        <div className="mx-open" role="status">
          <b>{closed && open.every((x) => !demoFor(x.p.key)) ? `${open.length} ${open[0].order!.buy ? "buy" : "sell"}${open.length === 1 ? "s" : ""} at the open` : `Filling ${mix.parts.length - open.length} of ${mix.parts.length}`}</b>
          <span aria-hidden>{mix.parts.map((x) => <span key={x.p.key} className={open.some((o) => o.p.vault === x.p.vault) ? "wait" : "done"}><Logo sym={x.p.key} size={30} /></span>)}</span>
        </div>
      )}
      <div className="ticket-action">
        {me ? (
          open.length > 0 ? (
            <button className="mx-cancel" disabled={busy} onClick={() => void act("Cancelled", (c) => c.cancel({ owner: me.address }))}>
              {busy ? <><LoaderCircle className="spin-ico" size={20} /> Signing…</> : "Cancel order"}
            </button>
          ) : (
            <button className="cta" disabled={busy || !!err}
              onClick={() => void (side === "buy" ? act("Ordered", (c) => c.buy({ owner: me.address, usd })) : act("Sale ordered", (c) => c.sell({ owner: me.address, amounts })))}>
              {busy ? <><LoaderCircle className="spin-ico" size={20} /> Signing…</> : err ?? (side === "buy" ? `Buy ${usd7(usd)}` : pct === 100 ? "Sell all" : `Sell ${pct}%`)}
            </button>
          )
        ) : <button className="cta" disabled><LoaderCircle className="spin-ico" size={20} /> Connecting…</button>}
      </div>
    </section>
  );
}
