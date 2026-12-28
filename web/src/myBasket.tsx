// One's own basket (#market/MY): a mix of the seven stocks in shares one chooses, kept on chain for
// the account (contracts/basket). The page is the mix's own: how it did, what is in it and by how
// much, an editor that keeps the shares adding up, and a ticket whose buy is one order on each
// stock's vault under one signature. There is no token of the mix, so no pool to supply.
import { ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, LoaderCircle, Pencil, SlidersHorizontal, Trash2, X } from "lucide-react";
import type { Account } from "./account";
import { DEPLOY, Market, explainError, parse7, txUrl, usd7 } from "./chain";
import { History, Range, RANGES, Toast, pctText, rangePoints, useNarrow } from "./lib";
import { holdKind } from "./chartTime";
import { basketSeries } from "./basket";
import { chartHeight, openStock, useStockRoute } from "./market";
import { BASKET, Held, MAX_ORDER, MIN_ORDER, MY, MyMix, SINGLES, noteMix, readHeld, takeStart, useMyMix } from "./mine";
import { least, move, problem, seed, whole } from "./mix";
import { cleanAmount, grouped } from "./trade";
import { Chart, Logo, Logos, Mix, Pt, Split, TimeScale, tint } from "./viz";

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

export function MyBasket(p: {
  /** Null while the market is first read: the page is there, its line and its figures wait. */
  m: Market | null; hist: History | null; range: Range; setRange: (r: Range) => void; now: number;
  /** Signed in, signed out (null), or a saved account still connecting (undefined). */
  me: Account | null | undefined;
  /** The account's dollars (7 decimals), once read. */
  cash?: bigint;
  toast: (t: Toast) => void;
  /** The sign-up button, for a visitor with no account. */
  start: ReactNode;
  setFocus: (s: string | null) => void;
  /** The account's dollars changed: the app reads its balances again. */
  onChange: () => void;
}) {
  const { m, hist, range, setRange, now, me, cash, toast, start, setFocus, onChange } = p;
  // Back and Forward leave this page as they leave a stock's.
  useStockRoute(MY, setFocus);
  const { mix, reload } = useMyMix(me?.address);
  const { held, reload: reloadHeld } = useHeld(me?.address, mix, me?.settle);
  const narrow = useNarrow();
  const shortScreen = useNarrow("(max-height: 740px), (max-width: 355px)");
  const tablet = useNarrow("(min-width: 601px) and (max-width: 900px)");
  const all = SINGLES.map((s) => s.components[0]);

  // The editor's shares, in whole percents by SINGLES' order; null while the saved mix is shown.
  const [draft, setDraft] = useState<number[] | null>(null);
  const [name, setName] = useState("My basket");
  const [busy, setBusy] = useState(false);
  // Dollars to put in as the basket is made; none makes it and buys nothing yet.
  const [first, setFirst] = useState("100");
  const [renaming, setRenaming] = useState<string | null>(null);
  const [hover, setHover] = useState<Pt | null>(null);
  const began = useRef<string[] | null | undefined>(undefined);
  if (began.current === undefined) began.current = takeStart();
  // No mix yet (or no account): the page opens on the editor, from the basket one came from.
  const none = me === null || mix === null;
  useEffect(() => {
    if (none && !draft) setDraft(seed(began.current ?? all, all));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [none]);
  const saved = mix ? SINGLES.map((s) => mix.parts.find((x) => x.p.vault === s.vault)?.bps ?? 0) : null;
  const editing = !!draft;
  const bps = draft ? draft.map((x) => x * 100) : saved;
  const title = editing ? name.trim() || "My basket" : mix?.name ?? "My basket";

  const edit = () => {
    if (!mix || !saved) return;
    setName(mix.name);
    setDraft(whole(saved));
  };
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
  const save = () => {
    if (!me || !draft) return;
    const parts = SINGLES.flatMap((s, i) => (draft[i] > 0 ? [{ vault: s.vault, bps: draft[i] * 100 }] : []));
    const named = name.trim() || "My basket";
    const usd = mix ? 0n : parse7(first || "0");
    return act(usd > 0n ? "Created" : "Saved", (c) => c.set({ owner: me.address, name: named, parts }), () => {
      noteMix(me.address, { name: named, parts: SINGLES.flatMap((s, i) => (draft[i] > 0 ? [{ p: s, bps: draft[i] * 100 }] : [])) });
      setDraft(null);
      if (usd > 0n) void act("Ordered", (c) => c.buy({ owner: me.address, usd }));
    });
  };
  const rename = () => {
    const next = (renaming ?? "").trim();
    if (!me || !mix || !next || next === mix.name) return setRenaming(null);
    return act("Renamed", (c) => c.rename({ owner: me.address, name: next }), () => { noteMix(me.address, { ...mix, name: next }); setRenaming(null); });
  };
  const remove = () => me && act("Deleted", (c) => c.clear({ owner: me.address }), () => { noteMix(me.address, null); setDraft(seed(all, all)); setName("My basket"); });

  // How this mix did: today's mix at each time's recorded prices, as the change since the range began.
  const live = new Map((m?.components ?? []).map((c) => [c.symbol, Number(c.price) / 1e8]));
  const priced = !!m;
  const inMix = bps ? all.flatMap((s, i) => (bps[i] > 0 ? [{ symbol: s, weight_bps: bps[i] }] : [])) : [];
  const lineKey = inMix.map((c) => `${c.symbol}${c.weight_bps}`).join();
  const minute = now - (now % 60);
  const pts = useMemo(() => {
    if (!hist || !inMix.length || !priced) return [];
    const line = basketSeries(hist.prices, inMix.map((c) => c.symbol), inMix.map((c) => c.weight_bps / 1e4), inMix.map((c) => live.get(c.symbol) ?? 0), 100);
    const raw = rangePoints(hist, line.length ? line : undefined, range, minute, 100).filter((q) => Number.isFinite(q.v));
    const first = raw[0]?.v;
    return first ? raw.map((q) => ({ t: q.t, v: (q.v / first - 1) * 100 })) : [];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hist, lineKey, range, minute, priced]);
  const hold = hist ? holdKind(pts, hist.sessions, hist.step) : null;
  const shown = hover ?? pts[pts.length - 1] ?? null;
  const height = chartHeight(narrow, shortScreen && !tablet, tablet);
  const worth = held?.reduce((a, x) => a + x.value, 0n) ?? 0n;
  const put = mix ? 0n : parse7(first || "0");
  const lowest = least(inMix.map((c) => c.weight_bps), MIN_ORDER), highest = (MAX_ORDER * 10_000n) / BigInt(Math.max(1, ...inMix.map((c) => c.weight_bps)));
  const why = !draft ? null : problem(draft) ?? (put === 0n ? null : put < lowest ? `At least ${usd7(lowest)}` : put > highest ? `At most ${usd7(highest)}` : cash !== undefined && put > cash ? "Not enough USDC" : null);

  return (
    <>
      <div className={"mk-main" + (editing ? " mx-first" : "")}>
        <section className="mk-hero" aria-label="Performance">
          <div className="mk-id asset-detail">
            {inMix.length > 0 && <Logos syms={inMix.map((c) => c.symbol)} size={44} />}
            {renaming !== null ? (
              <form className="mx-rename" onSubmit={(e) => { e.preventDefault(); void rename(); }}>
                <input autoFocus value={renaming} maxLength={NAME_MAX} onChange={(e) => setRenaming(e.target.value)} aria-label="Basket name" disabled={busy} />
                <button type="submit" className="mk-back" aria-label="Save name" disabled={busy || !renaming.trim()}>{busy ? <LoaderCircle className="spin-ico" size={18} /> : <Check size={18} />}</button>
                <button type="button" className="mk-back" aria-label="Keep the name" onClick={() => setRenaming(null)} disabled={busy}><X size={18} /></button>
              </form>
            ) : (
              <>
                <span><h1 className="mk-asset-name" tabIndex={-1}>{title}</h1></span>
                {mix && !editing && me && <button className="mk-back" aria-label="Rename" title="Rename" onClick={() => setRenaming(mix.name)}><Pencil size={16} /></button>}
              </>
            )}
          </div>
          <div className="market-readout">
            <div className={"mk-price" + (shown ? (shown.v >= 0 ? " up" : " down") : "")}>{shown ? pctText(shown.v) : "\u00a0"}</div>
          </div>
          {pts.length > 1 && hist ? (
            <Chart label={`${title}, change over the range`} pts={pts} sessions={hist.sessions} view={range} height={height} priceAxis unit="percent"
              up={pts[pts.length - 1].v >= 0} long={range !== "1D"} onHover={setHover} animKey="my" hold={hold} />
          ) : <div className="chart empty wait" aria-busy={!hist} style={{ height }} />}
          {pts.length > 1 ? <TimeScale pts={pts} day={range === "1D"} sessions={hist?.sessions} hold={hold} /> : <div className="time-scale" aria-hidden="true"><div className="ticks" /></div>}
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
            {mix && !editing && me && <button className="mk-tool" onClick={edit}><SlidersHorizontal size={16} /> Edit</button>}
          </div>
          {inMix.length > 0 && <Mix parts={inMix} />}
          {editing && draft ? (
            <div className="mx-rows" role="group" aria-label="Shares">
              {SINGLES.map((s, i) => (
                <label key={s.key} className={"mx-row" + (draft[i] ? "" : " off")} style={{ ["--b" as string]: tint(s.key), ["--v" as string]: `${draft[i]}%` }}>
                  <Logo sym={s.key} size={40} />
                  <b>{s.key}</b>
                  <input type="range" min={0} max={100} step={1} value={draft[i]} disabled={busy} aria-label={`${s.key} share`} aria-valuetext={`${draft[i]}%`}
                    onChange={(e) => setDraft(move(draft, i, Number(e.target.value)))} />
                  <output>{draft[i]}%</output>
                </label>
              ))}
            </div>
          ) : (
            <div className="stocks has-w mine">
              {/* The share chosen for each stock, the share of what is held now, and what is held. */}
              <div className="mx-cols" aria-hidden><span /><span /><span>Target</span><span>Now</span><span>Held</span></div>
              {(mix?.parts ?? []).map((x) => {
                const h = held?.find((y) => y.p.vault === x.p.vault);
                const actual = worth > 0n && h ? Number((h.value * 10_000n) / worth) / 100 : null;
                return (
                  <button key={x.p.key} className="stock" data-sym={x.p.key} onClick={() => openStock(x.p.key, setFocus)}
                    aria-label={`${x.p.title}, target ${(x.bps / 100).toFixed(2)}% of ${title}${actual !== null ? `, now ${actual.toFixed(2)}%` : ""}${h ? `, ${usd7(h.value)} held` : ""}`}>
                    <Logo sym={x.p.key} size={40} />
                    <span className="stock-id"><b>{x.p.key}</b></span>
                    <b className="stock-w">{(x.bps / 100).toFixed(2)}%</b>
                    <span className="mx-now">{actual !== null ? `${actual.toFixed(2)}%` : "—"}</span>
                    <span className="stock-px"><b>{h ? usd7(h.value) : "—"}</b></span>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      </div>

      <aside className="mk-side">
        {editing && draft ? (
          <section className="card trade panel ticket mx-save" aria-label="Save your basket">
            <label className="mx-name">
              <span>Name</span>
              <input value={name} maxLength={NAME_MAX} onChange={(e) => setName(e.target.value)} disabled={busy} />
            </label>
            {!mix && <>
              <label className="mx-name mx-usd">
                <span>Buy now</span>
                <span className="mx-dollars"><i aria-hidden>$</i><input inputMode="decimal" maxLength={12} placeholder="0" value={grouped(first)} onChange={(e) => setFirst(cleanAmount(e.target.value, first))} disabled={busy} aria-label="Dollars to put in now" /></span>
              </label>
              <div className="presets">{[0, 50, 100, 250].map((v) => <button key={v} disabled={busy} aria-pressed={parse7(first || "0") === BigInt(v) * 10_000_000n} className={parse7(first || "0") === BigInt(v) * 10_000_000n ? "on" : ""} onClick={() => setFirst(String(v))}>{v ? `$${v}` : "Later"}</button>)}</div>
            </>}
            <Split components={inMix} usd={put > 0n ? put : null} />
            <div className="ticket-action">
              {me ? (
                <button className="cta" disabled={busy || !!why} onClick={() => void save()}>
                  {busy ? <><LoaderCircle className="spin-ico" size={20} /> Signing…</> : why ?? (mix ? "Save" : put > 0n ? `Create and buy ${usd7(put)}` : "Create basket")}
                </button>
              ) : me === undefined ? (
                <button className="cta" disabled><LoaderCircle className="spin-ico" size={20} /> Connecting…</button>
              ) : <div className="onboard">{start ?? <button className="cta" disabled><LoaderCircle className="spin-ico" size={20} /> Connecting…</button>}</div>}
            </div>
            {mix && me && (
              <div className="mx-more">
                <button className="link" disabled={busy} onClick={() => setDraft(null)}>Cancel</button>
                <button className="link" disabled={busy} onClick={() => void remove()}><Trash2 size={15} /> Delete</button>
              </div>
            )}
          </section>
        ) : mix && bps ? (
          <MixTicket me={me} mix={mix} held={held} worth={worth} cash={cash} busy={busy} act={act} />
        ) : (
          <section className="card trade panel ticket" aria-busy="true"><button className="cta" disabled><LoaderCircle className="spin-ico" size={20} /> Connecting…</button></section>
        )}
      </aside>
    </>
  );
}

/** The mix's ticket: a buy is one order on each stock's vault for its share, a sale the same
 * fraction of each stock held, both under one signature. While those orders wait for their price
 * the ticket shows which are still open. */
function MixTicket({ me, mix, held, worth, cash, busy, act }: {
  me: Account | null | undefined; mix: MyMix; held: Held[] | null; worth: bigint; cash?: bigint; busy: boolean;
  act: (text: string, build: (c: any) => Promise<unknown>, then?: () => void) => Promise<void>; // eslint-disable-line @typescript-eslint/no-explicit-any
}) {
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [amt, setAmt] = useState("100");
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
  const buyErr = usd === 0n ? "Enter amount" : usd < min ? `At least ${usd7(min)}` : usd > most ? `At most ${usd7(most)}` : cash !== undefined && usd > cash ? "Not enough USDC" : null;
  const sellErr = worth === 0n ? "Nothing to sell" : null;
  const err = side === "buy" ? buyErr : sellErr;
  const fee = ((side === "buy" ? usd : selling) * FEE_BPS) / 10_000n;
  const shown = grouped(amt);
  return (
    <section className="card trade panel ticket" aria-label={`Trade ${mix.name}`}>
      <div className="trade-actions">
        <div className="trade-context">
          <div className="trade-name"><Logos syms={parts.map((c) => c.symbol)} size={30} /> {mix.name}</div>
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
        <div className="mx-open" role="status" aria-label={`${open.length} of ${mix.parts.length} orders waiting for their price`}>
          {mix.parts.map((x) => <span key={x.p.key} className={open.some((o) => o.p.vault === x.p.vault) ? "wait" : "done"}><Logo sym={x.p.key} size={30} /></span>)}
        </div>
      )}
      <div className="ticket-action">
        {me ? (
          open.length > 0 ? (
            <button className="cta" disabled={busy} onClick={() => void act("Cancelled", (c) => c.cancel({ owner: me.address }))}>
              {busy ? <><LoaderCircle className="spin-ico" size={20} /> Signing…</> : `Filling ${mix.parts.length - open.length} of ${mix.parts.length} · Cancel`}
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
