// One's own basket (#market/MY): a mix of up to twelve stocks in shares one chooses, kept on chain for
// the account (contracts/basket). While it is being made or changed (draft.ts) the page is its editor:
// the stocks picked, each one's share, a name, and how much to buy. Saved, it is the mix's own page:
// how it did, what is in it and by how much, and a ticket whose buy is one order on each stock's
// vault under one signature. There is no token of the mix, so no pool to supply.
import { ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { Check, LoaderCircle, Pencil, Plus, SlidersHorizontal, Trash2, X } from "lucide-react";
import type { Account } from "./account";
import { DEPLOY, Market, NAMES, explainError, parse7, txUrl, usd7 } from "./chain";
import { draftBack, draftOf, setDraft, toggle, useDraft } from "./draft";
import { History, Range, RANGES, Toast, pctText, useNarrow } from "./lib";
import { PICK, chartHeight, openStock, useStockRoute } from "./market";
import { isClosed } from "./marketStatus";
import { BASKET, Held, MAX_ORDER, MIN_ORDER, MY, MyMix, noteMix, readHeld, readOldMix, singleFor, useMyMix } from "./mine";
import { MOST, equal, isEven, least, move, problem } from "./mix";
import { useMixLine } from "./mixLine";
import { demoFor } from "./products";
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

type Going = "" | "one" | "save" | "buy";
const SAYS: Record<Exclude<Going, "">, string> = { one: "Signing…", save: "Saving · 1 of 2", buy: "Buying · 2 of 2" };
const Demo = () => <i className="demo-tag">Demo</i>;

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
  const draft = useDraft();
  const { held, reload: reloadHeld } = useHeld(me?.address, draft ? null : mix, me?.settle);
  const narrow = useNarrow();
  const phone = useNarrow("(max-width: 900px)");
  const shortScreen = useNarrow("(max-height: 740px), (max-width: 355px)");
  const tablet = useNarrow("(min-width: 601px) and (max-width: 900px)");
  const [going, setGoing] = useState<Going>("");
  const busy = going !== "";
  const [renaming, setRenaming] = useState<string | null>(null);
  const [hover, setHover] = useState<Pt | null>(null);
  // What the first buy was to be, kept for the ticket if that buy was not sent.
  const [meant, setMeant] = useState("100");
  const pickMore = useCallback(() => { openStock(PICK, setFocus); scrollTo({ top: 0 }); }, [setFocus]);

  // Nothing being made and nothing saved: a basket of the deployment before this one is offered as it
  // was, and else the page is the picker.
  useEffect(() => {
    if (draft || me === undefined || (me && mix !== null)) return;
    if (!me) return pickMore();
    let live = true;
    readOldMix(me.address).catch(() => null).then((old) => { if (live) { if (old && old.parts.length > 1) draftBack(old); else pickMore(); } });
    return () => { live = false; };
  }, [draft, me, mix, pickMore]);

  const editing = !!draft;
  // The saved basket being changed; a draft from elsewhere takes its place.
  const change = draft?.base === "edit" && !!mix;
  const parts = draft ? draft.syms.flatMap((s, i) => (draft.pcts[i] > 0 ? [{ symbol: s, weight_bps: draft.pcts[i] * 100 }] : [])) : (mix?.parts ?? []).map((x) => ({ symbol: x.p.key, weight_bps: x.bps }));
  const title = draft ? draft.name.trim() || "My basket" : mix?.name ?? "My basket";

  /** One transaction on the contract. Says whether it went. */
  const act = async (text: string, build: (c: any) => Promise<unknown>, then?: () => void, as: Exclude<Going, ""> = "one", failed?: string): Promise<boolean> => { // eslint-disable-line @typescript-eslint/no-explicit-any
    if (!me) return false;
    setGoing(as);
    try {
      const hash = await me.send(async (w) => build(await w.at(BASKET)));
      toast({ kind: "ok", text, href: txUrl(hash) });
      then?.();
      await Promise.all([reload(), reloadHeld()]);
      onChange();
      return true;
    } catch (e) {
      if (failed) console.warn(failed, explainError(e));
      toast({ kind: "err", text: failed ?? explainError(e) });
      return false;
    } finally {
      setGoing("");
    }
  };
  const put = change ? 0n : parse7(draft?.usd || "0");
  const save = async () => {
    if (!me || !draft) return;
    const list = draft.syms.flatMap((s, i) => { const x = singleFor(s); return x && draft.pcts[i] > 0 ? [{ p: x, bps: draft.pcts[i] * 100 }] : []; });
    const named = draft.name.trim() || "My basket";
    setMeant(put > 0n ? draft.usd : "100");
    const saved = await act(change || draft.back ? "Saved" : "Created", (c) => c.set({ owner: me.address, name: named, parts: list.map((x) => ({ vault: x.p.vault, bps: x.bps })) }),
      () => { noteMix(me.address, { name: named, parts: list }); setDraft(null); }, put > 0n ? "save" : "one");
    if (saved && put > 0n) await act("Ordered", (c) => c.buy({ owner: me.address, usd: put }), undefined, "buy", "Saved. Buy not sent");
  };
  const rename = async () => {
    const next = (renaming ?? "").trim();
    if (!me || !mix || !next || next === mix.name) return setRenaming(null);
    await act("Renamed", (c) => c.rename({ owner: me.address, name: next }), () => { noteMix(me.address, { ...mix, name: next }); setRenaming(null); });
  };
  const remove = () => me && act("Deleted", (c) => c.clear({ owner: me.address }), () => { noteMix(me.address, null); setDraft(null); });

  // How this mix did: today's mix at each time's recorded prices, as the change since the range began.
  const { pts, hist: from, hold } = useMixLine(parts, m, hist, range, now);
  const shown = hover ?? pts[pts.length - 1] ?? null;
  const height = chartHeight(narrow, shortScreen && !tablet, tablet);
  const worth = held?.reduce((a, x) => a + x.value, 0n) ?? 0n;

  const bps = parts.map((c) => c.weight_bps);
  const lowest = least(bps, MIN_ORDER), highest = (MAX_ORDER * 10_000n) / BigInt(Math.max(1, ...bps));
  const why = !draft ? null : problem(draft.pcts) ?? (put === 0n ? null : put < lowest ? `Minimum ${usd7(lowest)}` : put > highest ? `Maximum ${usd7(highest)}` : cash !== undefined && put > cash ? "Not enough cash" : null);
  const word = change ? "Save" : draft?.back ? "Save basket" : mix ? (put > 0n ? `Replace and buy ${usd7(put)}` : "Replace my basket") : put > 0n ? `Create and buy ${usd7(put)}` : "Create basket";
  const go = busy ? <><LoaderCircle className="spin-ico" size={20} /> {SAYS[going as Exclude<Going, "">]}</> : why ?? word;
  const set = (pcts: number[]) => draft && setDraft({ ...draft, pcts });

  if (!draft && !mix) return (
    <div className="mk-main"><section className="mk-hero" aria-busy="true"><div className="chart empty wait" style={{ height: height + 160 }} /></section></div>
  );
  return (
    <>
      <div className={"mk-main" + (editing ? " mx-first" : "")}>
        <section className="mk-hero" aria-label="Performance">
          <div className="mk-id asset-detail">
            {parts.length > 0 && <Logos syms={parts.map((c) => c.symbol)} size={44} />}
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
            {mix && !editing && me && <button className="mk-tool" onClick={() => draftOf(mix)}><SlidersHorizontal size={16} /> Edit</button>}
            {draft && draft.syms.length > 1 && !isEven(draft.pcts) && <button className="mk-tool" disabled={busy} onClick={() => set(equal(draft.syms.length))}>Make equal</button>}
          </div>
          {parts.length > 0 && <Mix parts={parts} />}
          {draft ? (
            <div className="mx-rows" role="group" aria-label="Shares">
              {draft.syms.map((s, i) => {
                const x = singleFor(s)!;
                return (
                  <div key={s} data-sym={s} className={"mx-row" + (draft.pcts[i] ? "" : " off")} style={{ ["--b" as string]: tint(s), ["--v" as string]: `${draft.pcts[i]}%` }}>
                    <Logo sym={s} size={36} />
                    <span className="mx-who"><b>{NAMES[s] ?? x.title}</b>{x.demo && <Demo />}</span>
                    <input type="range" min={0} max={100} step={1} value={draft.pcts[i]} disabled={busy} aria-label={`${s} share`} aria-valuetext={`${draft.pcts[i]}%`}
                      onChange={(e) => set(move(draft.pcts, i, Number(e.target.value)))} />
                    <output>{draft.pcts[i]}%</output>
                    <button type="button" className="mx-out" disabled={busy} onClick={() => toggle(s)} aria-label={`Remove ${x.title}`} title={`Remove ${x.title}`}><X size={18} /></button>
                  </div>
                );
              })}
              {draft.syms.length < MOST && <button type="button" className="mx-add" disabled={busy} onClick={pickMore}><Plus size={18} /> Add stocks</button>}
            </div>
          ) : (
            <div className="stocks has-w mine">
              {/* The share chosen for each stock, the share of what is held now, and what is held. */}
              <div className="mx-cols" aria-hidden><span /><span /><span className="mx-t">Target</span><span>Now</span><span>Held</span></div>
              {(mix?.parts ?? []).map((x) => {
                const h = held?.find((y) => y.p.vault === x.p.vault);
                const actual = worth > 0n && h ? Number((h.value * 10_000n) / worth) / 100 : null;
                return (
                  <button key={x.p.key} className="stock" data-sym={x.p.key} onClick={() => openStock(x.p.key, setFocus)}
                    aria-label={`${x.p.title}, target ${(x.bps / 100).toFixed(2)}% of ${title}${actual !== null ? `, now ${actual.toFixed(2)}%` : ""}${h ? `, ${usd7(h.value)} held` : ""}`}>
                    <Logo sym={x.p.key} size={40} />
                    <span className="stock-id mx-who"><b>{x.p.key}</b>{x.p.demo && <Demo />}</span>
                    <b className="stock-w mx-t">{(x.bps / 100).toFixed(2)}%</b>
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
        {draft ? (
          <section className="card trade panel ticket mx-save" aria-label="Save your basket">
            <label className="mx-name">
              <span>Name</span>
              <input value={draft.name} maxLength={NAME_MAX} onChange={(e) => setDraft({ ...draft, name: e.target.value })} disabled={busy} />
            </label>
            {!change && <>
              <label className="mx-name mx-usd">
                <span>Buy now</span>
                <span className="mx-dollars"><i aria-hidden>$</i><input inputMode="decimal" maxLength={12} placeholder="0" value={grouped(draft.usd)} onChange={(e) => setDraft({ ...draft, usd: cleanAmount(e.target.value, draft.usd) })} disabled={busy} aria-label="Dollars to put in now" /></span>
              </label>
              <div className="presets">{[0, 50, 100, 250].map((v) => { const on = parse7(draft.usd || "0") === BigInt(v) * 10_000_000n; return <button key={v} disabled={busy || (v > 0 && BigInt(v) * 10_000_000n < lowest)} aria-pressed={on} className={on ? "on" : ""} onClick={() => setDraft({ ...draft, usd: String(v) })}>{v ? `$${v}` : "Later"}</button>; })}</div>
            </>}
            {parts.length > 1 && !(phone && change) && <Split components={parts} usd={put > 0n ? put : null} />}
            {!(phone && change) && (
              <div className="ticket-action">
                {draft.syms.length < 2 ? <button className="cta" onClick={pickMore}><Plus size={18} /> Add stocks</button>
                  : me ? <button className="cta" disabled={busy || !!why} onClick={() => void save()}>{go}</button>
                  : me === undefined ? <button className="cta" disabled><LoaderCircle className="spin-ico" size={20} /> Connecting…</button>
                  : <div className="onboard">{start ?? <button className="cta" disabled><LoaderCircle className="spin-ico" size={20} /> Connecting…</button>}</div>}
              </div>
            )}
            {change && me && (
              <div className="mx-more">
                {!phone && <button className="link" disabled={busy} onClick={() => setDraft(null)}>Cancel</button>}
                <button className="link" disabled={busy} onClick={() => void remove()}><Trash2 size={15} /> Delete basket</button>
              </div>
            )}
          </section>
        ) : mix ? (
          <MixTicket key={meant} me={me} mix={mix} held={held} worth={worth} cash={cash} busy={busy} act={act} first={meant} says={going ? SAYS[going] : ""} closed={!!m && isClosed(m.nav)} />
        ) : null}
      </aside>
      {/* On a phone the way to save a changed basket stays in sight under its twelve rows. */}
      {phone && change && me && (
        <section className="pk-tray two" aria-label="Save your basket">
          <button className="mk-tool" disabled={busy} onClick={() => setDraft(null)}>Cancel</button>
          {draft!.syms.length < 2 ? <button className="cta" onClick={pickMore}><Plus size={18} /> Add stocks</button> : <button className="cta" disabled={busy || !!why} onClick={() => void save()}>{go}</button>}
        </section>
      )}
    </>
  );
}

/** The mix's ticket: a buy is one order on each stock's vault for its share, a sale the same
 * fraction of each stock held, both under one signature. While those orders wait for their price
 * the ticket shows which are still open. */
function MixTicket({ me, mix, held, worth, cash, busy, act, first, says, closed }: {
  /** The amount to open with, and whether the stock market is shut: the demo's never is. */
  first: string; closed: boolean;
  /** What is being signed now. */
  says: string;
  me: Account | null | undefined; mix: MyMix; held: Held[] | null; worth: bigint; cash?: bigint; busy: boolean;
  act: (text: string, build: (c: any) => Promise<unknown>) => Promise<unknown>; // eslint-disable-line @typescript-eslint/no-explicit-any
}) {
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [amt, setAmt] = useState(first);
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
        <div className="mx-open" role="status">
          <b>{closed && open.every((x) => !demoFor(x.p.key)) ? `${open.length} ${open[0].order!.buy ? "buy" : "sell"} at the open` : `Filling ${mix.parts.length - open.length} of ${mix.parts.length}`}</b>
          <span aria-hidden>{mix.parts.map((x) => <span key={x.p.key} className={open.some((o) => o.p.vault === x.p.vault) ? "wait" : "done"}><Logo sym={x.p.key} size={30} /></span>)}</span>
        </div>
      )}
      <div className="ticket-action">
        {me ? (
          open.length > 0 ? (
            <button className="mx-cancel" disabled={busy} onClick={() => void act("Cancelled", (c) => c.cancel({ owner: me.address }))}>
              {busy ? <><LoaderCircle className="spin-ico" size={20} /> {says || "Signing…"}</> : "Cancel order"}
            </button>
          ) : (
            <button className="cta" disabled={busy || !!err}
              onClick={() => void (side === "buy" ? act("Ordered", (c) => c.buy({ owner: me.address, usd })) : act("Sale ordered", (c) => c.sell({ owner: me.address, amounts })))}>
              {busy ? <><LoaderCircle className="spin-ico" size={20} /> {says || "Signing…"}</> : err ?? (side === "buy" ? `Buy ${usd7(usd)}` : pct === 100 ? "Sell all" : `Sell ${pct}%`)}
            </button>
          )
        ) : <button className="cta" disabled><LoaderCircle className="spin-ico" size={20} /> Connecting…</button>}
      </div>
    </section>
  );
}
