// Making or changing a basket of one's own (#market/PICK), on one screen: everything it can hold on
// one side, what is in it on the other, and the button always in sight. The page does not scroll; the
// two lists do. On a phone the second side is a sheet over the first. What is being made is the
// device's until it is saved (draft.ts); saved, the basket has a page of its own (#market/MY).
import { KeyboardEvent, ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, LoaderCircle, Pencil, Search, X } from "lucide-react";
import type { Account } from "./account";
import { type Market, NAMES, explainError, parse7, txUrl, usd7 } from "./chain";
import { useWeekMoves } from "./demoReads";
import { draftBack, draftFrom, draftOf, getDraft, same, setDraft, setMeant, toggle, useDraft } from "./draft";
import { type History, type Toast, pctText, useNarrow } from "./lib";
import { ALL, PICK, openStock, useStockRoute } from "./market";
import { BASKET, MAX_ORDER, MIN_ORDER, MY, noteMix, readOldMix, singleFor, useMyMix } from "./mine";
import { MOST, equal, isEven, least, problem, share } from "./mix";
import { useMixLine } from "./mixLine";
import { OFFERED, anyBasket, isCoin } from "./products";
import { cleanAmount, grouped } from "./trade";
import { Badge, Logo, Mix, tint } from "./viz";

const NAME_MAX = 32;
const PRESETS = [0, 50, 100, 250];
/** Ready-made ones to start from, by page key. */
const STARTS = ["MAG7", "COIN5", "MAG7BTC", "CRYPTO6", "COIN3", "AI4"];
const SEVEN = OFFERED.filter((p) => NAMES[p.key]).map((p) => p.key);
const nameOf = (key: string) => NAMES[key] ?? singleFor(key)?.title ?? key;
const D7 = 10_000_000n;

export function Builder({ m, hist, now, me, cash, toast, start, setFocus, onChange }: {
  m: Market | null; hist: History | null; now: number;
  /** Signed in, signed out (null), or a saved account still connecting (undefined). */
  me: Account | null | undefined;
  /** The account's dollars (7 decimals), once read. */
  cash?: bigint;
  toast: (t: Toast) => void;
  /** The sign-in button, for a visitor with no account. */
  start: ReactNode;
  setFocus: (s: string | null) => void;
  onChange: () => void;
}) {
  useStockRoute(PICK, setFocus);
  const { mix, reload } = useMyMix(me?.address);
  const draft = useDraft();
  const phone = useNarrow("(max-width: 900px)");
  const [going, setGoing] = useState<"" | "one" | "save" | "buy">("");
  const busy = going !== "";
  const go = (key: string | null) => { openStock(key, setFocus); scrollTo({ top: 0 }); };

  // With nothing begun: the saved basket, to be changed, or one saved on an earlier deployment.
  useEffect(() => {
    if (draft || busy) return;
    if (mix) return draftOf(mix);
    if (!me || mix === undefined) return;
    let live = true;
    readOldMix(me.address).then((old) => { if (live && !getDraft() && old && old.parts.length > 1) draftBack(old); }, () => {});
    return () => { live = false; };
  }, [draft, mix, me, busy]);
  const change = draft?.base === "edit" && !!mix;

  const syms = draft?.syms ?? [], pcts = draft?.pcts ?? [];
  const n = syms.length;
  const parts = syms.map((s, i) => ({ symbol: s, weight_bps: pcts[i] * 100 }));
  const bps = parts.map((c) => c.weight_bps);
  const put = change ? 0n : parse7(draft?.usd || "0");
  const lowest = least(bps, MIN_ORDER), highest = (MAX_ORDER * 10_000n) / BigInt(Math.max(1, ...bps));
  const why = !draft || n < 2 ? "Pick 2 or more" : problem(pcts) ?? (put === 0n ? null : put < lowest ? `Minimum ${usd7(lowest)}` : put > highest ? `Maximum ${usd7(highest)}` : cash !== undefined && put > cash ? "Not enough cash" : null);
  const whole = put % D7 === 0n ? `$${grouped(String(put / D7))}` : usd7(put);
  const word = change ? "Save" : draft?.back ? "Save basket" : mix ? (put > 0n ? `Replace and buy ${whole}` : "Replace my basket") : put > 0n ? `Create and buy ${whole}` : "Create basket";
  const set = (next: number[]) => draft && setDraft({ ...draft, pcts: next });

  const send = async (as: "one" | "save" | "buy", text: string, build: (c: any) => Promise<unknown>, failed?: string): Promise<boolean> => { // eslint-disable-line @typescript-eslint/no-explicit-any
    if (!me) return false;
    setGoing(as);
    try {
      const hash = await me.send(async (w) => build(await w.at(BASKET)));
      toast({ kind: "ok", text, href: txUrl(hash) });
      return true;
    } catch (e) {
      if (failed) console.warn(failed, explainError(e));
      toast({ kind: "err", text: failed ?? explainError(e) });
      return false;
    }
  };
  const save = async () => {
    if (!me || !draft) return;
    const list = syms.flatMap((s, i) => { const p = singleFor(s); return p ? [{ p, bps: pcts[i] * 100 }] : []; });
    const name = draft.name.trim() || "My basket";
    const saved = change && same(draft, mix!) ? true
      : await send(put > 0n ? "save" : "one", change || draft.back ? "Saved" : "Created", (c) => c.set({ owner: me.address, name, parts: list.map((x) => ({ vault: x.p.vault, bps: x.bps })) }));
    if (saved) {
      const bought = put > 0n ? await send("buy", "Ordered", (c) => c.buy({ owner: me.address, usd: put }), "Saved. Buy not sent") : true;
      setMeant(put > 0n && !bought ? draft.usd : "100");
      noteMix(me.address, { name, parts: list });
      go(MY);
      setDraft(null);
      void reload();
      onChange();
    }
    setGoing("");
  };
  const remove = async () => {
    if (!me) return;
    if (await send("one", "Deleted", (c) => c.clear({ owner: me.address }))) { noteMix(me.address, null); setDraft(null); go(ALL); onChange(); }
    setGoing("");
  };

  const line = useMixLine(parts, m, hist, "1W", now).pts;
  const moved = line.length > 1 ? line[line.length - 1].v : null;
  // The phone's sheet. Open, it is a step of its own in the history: Back closes it, not the page.
  const [open, setOpen] = useState(false);
  const lift = () => { if (!phone || open) return; history.pushState({ ...history.state, sheet: true }, ""); setOpen(true); };
  const lower = () => { if (open) history.back(); };
  useEffect(() => {
    if (!open) return;
    const back = () => setOpen(false);
    const key = (e: globalThis.KeyboardEvent) => { if (e.key === "Escape") history.back(); };
    addEventListener("popstate", back);
    addEventListener("keydown", key);
    return () => { removeEventListener("popstate", back); removeEventListener("keydown", key); };
  }, [open]);

  const says = busy ? { one: "Signing…", save: "Saving · 1 of 2", buy: "Buying · 2 of 2" }[going as "one"] : "";
  const cta = me === undefined ? <button className="cta" disabled><LoaderCircle className="spin-ico" size={20} /> Connecting…</button>
    : me || n < 2 ? <button className="cta" disabled={busy || !!why} onClick={() => void save()}>{busy ? <><LoaderCircle className="spin-ico" size={20} /> {says}</> : why ?? word}</button>
    : <div className="onboard">{start ?? <button className="cta" disabled><LoaderCircle className="spin-ico" size={20} /> Connecting…</button>}</div>;
  return (
    <div className="mb">
      <header className="mb-head">
        {!change && <button className="mk-back" onClick={() => go(ALL)} aria-label="Back to all tokens" title="Back to all tokens"><ArrowLeft size={19} /></button>}
        <label className="mb-name">
          <span className="sr-only">Basket name</span>
          <input value={draft?.name ?? "My basket"} maxLength={NAME_MAX} disabled={busy || !draft} style={{ width: `calc(${Math.max(4, (draft?.name ?? "My basket").length)} * .56em + 12px)` }}
            onChange={(e) => draft && setDraft({ ...draft, name: e.target.value })} aria-label="Basket name" />
          <Pencil size={16} aria-hidden />
        </label>
        <div className="mb-acts">
          {change ? <>
            <button className="mk-tool" disabled={busy} onClick={() => void remove()}>Delete basket</button>
            <button className="mk-tool" disabled={busy} onClick={() => { go(MY); setDraft(null); }}>Cancel</button>
          </> : n > 0 && <button className="mk-tool" disabled={busy} onClick={() => setDraft(null)}>Clear</button>}
        </div>
      </header>

      <Assets chosen={syms} busy={busy} away={open} phone={phone} />

      <section className={"mb-mine" + (open ? " open" : "")} aria-label="In my basket">
        <div className="mb-sum" onClick={() => (open ? lower() : n > 0 && lift())}>
          {phone && <button className="mb-grip" aria-expanded={open} aria-label={open ? "Close my basket" : "Open my basket"} disabled={!n} onClick={(e) => { e.stopPropagation(); if (open) lower(); else lift(); }} />}
          <b aria-live="polite">{n} of {MOST}</b>
          {moved !== null && <span className="mb-week"><span>1W</span> <span className={moved >= 0 ? "up" : "down"}>{pctText(moved)}</span></span>}
          <button className="mb-even" style={n > 1 && !isEven(pcts) ? undefined : { visibility: "hidden" }} disabled={busy} onClick={(e) => { e.stopPropagation(); set(equal(n)); }}>Make equal</button>
          <span className="mb-few" aria-hidden>{syms.slice(0, 7).map((s) => <Logo key={s} sym={s} size={28} />)}</span>
        </div>
        {n > 0 ? <Mix parts={parts} /> : <div className="mix none" aria-hidden><i /></div>}
        {n > 0 ? (
          <ul className="mb-rows">
            {syms.map((s, i) => <Row key={s} sym={s} pct={pcts[i]} most={100 - (n - 1)} only={n < 2} dollars={put > 0n ? (put * BigInt(pcts[i])) / 100n : null} busy={busy}
              set={(v) => set(share(pcts, i, v))} out={() => { toggle(s); if (n === 1 && open) lower(); }} />)}
          </ul>
        ) : (
          <div className="mb-start">
            <h2>Start from</h2>
            {STARTS.map((k) => {
              const b = k === "MAG7" ? { title: "Magnificent 7", components: SEVEN } : anyBasket(k);
              return b && <button key={k} onClick={() => draftFrom(b.components)}><span>{k === "MAG7" ? <img alt="" width={30} height={30} src="./smag7.svg" /> : <Badge sym={k} size={30} />}</span><b>{b.title}</b></button>;
            })}
          </div>
        )}
        <div className="mb-foot">
          {!change && n > 1 && (
            <div className="mb-usd">
              <label><i aria-hidden>$</i><input inputMode="decimal" maxLength={9} placeholder="0" value={grouped(draft!.usd)} disabled={busy} onChange={(e) => setDraft({ ...draft!, usd: cleanAmount(e.target.value, draft!.usd) })} aria-label="Dollars to put in now" /></label>
              {PRESETS.map((v) => { const on = put === BigInt(v) * D7; return <button key={v} aria-pressed={on} className={on ? "on" : ""} disabled={busy || (v > 0 && BigInt(v) * D7 < lowest)} onClick={() => setDraft({ ...draft!, usd: String(v) })}>{v ? `$${v}` : "Later"}</button>; })}
            </div>
          )}
          {cta}
        </div>
      </section>
    </div>
  );
}

/** One thing in the basket: its share by a slider for big moves and a box for exact ones, and its dollars. */
function Row({ sym, pct, most, only, dollars, busy, set, out }: { sym: string; pct: number; most: number; only: boolean; dollars: bigint | null; busy: boolean; set: (v: number) => void; out: () => void }) {
  const [typed, setTyped] = useState<string | null>(null);
  const name = nameOf(sym);
  const commit = () => { if (typed !== null && typed !== "") set(Number(typed)); setTyped(null); };
  const keys = (e: KeyboardEvent<HTMLLIElement>) => {
    if (e.key !== "Delete" || (e.target as HTMLElement).tagName === "INPUT" && (e.target as HTMLInputElement).type === "text") return;
    const next = (e.currentTarget.nextElementSibling ?? e.currentTarget.previousElementSibling)?.querySelector<HTMLElement>("input");
    out();
    next?.focus();
  };
  return (
    <li className="mb-row" data-sym={sym} style={{ ["--b" as string]: tint(sym), ["--v" as string]: `${pct}%` }} onKeyDown={keys}>
      <Logo sym={sym} size={28} />
      <span className="mb-who"><b>{name}</b>{singleFor(sym)?.demo && <i className="demo-tag">Demo</i>}</span>
      <input type="range" min={1} max={Math.max(1, most)} value={pct} disabled={busy || only} aria-label={`${name} share`} aria-valuetext={`${pct}%`} onChange={(e) => set(Number(e.target.value))}
        style={{ ["--v" as string]: `${most > 1 ? ((pct - 1) / (most - 1)) * 100 : 100}%` }} />
      <span className="mb-pct"><input type="text" inputMode="numeric" maxLength={3} value={typed ?? String(pct)} disabled={busy || only} aria-label={`${name} percent`} onFocus={(e) => { setTyped(String(pct)); e.target.select(); }}
        onChange={(e) => setTyped(e.target.value.replace(/\D/g, ""))} onBlur={commit}
        onKeyDown={(e) => { if (e.key === "Enter") { commit(); e.currentTarget.blur(); } if (e.key === "ArrowUp" || e.key === "ArrowDown") { e.preventDefault(); const v = pct + (e.key === "ArrowUp" ? 1 : -1); set(v); setTyped(String(Math.max(1, Math.min(most, v)))); } }} />%</span>
      <span className="mb-usd1">{dollars === null ? "" : dollars >= 1000n * D7 ? usd7(dollars, 0) : usd7(dollars)}</span>
      <button className="mb-out" disabled={busy} onClick={out} aria-label={`Remove ${name}`} title={`Remove ${name}`}><X size={16} /></button>
    </li>
  );
}

type Kind = "all" | "stocks" | "coins";
/** Everything there is to put in: a press puts one in or takes it out, and no row changes place. */
function Assets({ chosen, busy, away, phone }: { chosen: string[]; busy: boolean; away: boolean; phone: boolean }) {
  const [kind, setKind] = useState<Kind>("all");
  const [find, setFind] = useState("");
  const [at, setAt] = useState(0);
  const week = useWeekMoves(useMemo(() => OFFERED.map((p) => p.key), []));
  const box = useRef<HTMLInputElement>(null), list = useRef<HTMLDivElement>(null);
  const q = find.trim().toLowerCase();
  const rows = OFFERED.filter((p) => (kind === "all" || isCoin(p.key) === (kind === "coins")) && (!q || `${p.key} ${nameOf(p.key)}`.toLowerCase().includes(q)));
  const full = chosen.length >= MOST;
  useEffect(() => {
    // On a phone the field would bring the keyboard up over the list.
    if (!phone) box.current?.focus({ preventScroll: true });
    const key = (e: globalThis.KeyboardEvent) => { if (e.key === "/" && !(e.target as HTMLElement).closest("input")) { e.preventDefault(); box.current?.focus(); } };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => setAt(0), [kind, q]);
  const arrows = (e: KeyboardEvent<HTMLDivElement>) => {
    const wide = phone ? 1 : 2;
    const to = ({ ArrowRight: at + 1, ArrowLeft: at - 1, ArrowDown: at + wide, ArrowUp: at - wide, Home: 0, End: rows.length - 1 } as Record<string, number>)[e.key];
    if (to === undefined || to < 0 || to >= rows.length) return;
    e.preventDefault();
    setAt(to);
    list.current?.querySelectorAll<HTMLElement>("[role=option]")[to]?.focus();
  };
  return (
    <section className="mb-all" aria-label="Stocks and coins" {...(away ? ({ inert: "" } as object) : {})}>
      <div className="mb-tools">
        <div className="seg" role="group" aria-label="Kind">
          {([["all", "All"], ["stocks", "Stocks"], ["coins", "Coins"]] as const).map(([k, label]) => <button key={k} aria-pressed={kind === k} className={kind === k ? "on" : ""} onClick={() => setKind(k)}>{label}</button>)}
        </div>
        <label className="at-find"><Search size={18} aria-hidden /><input ref={box} type="search" placeholder="Search" maxLength={24} value={find} onChange={(e) => setFind(e.target.value)} aria-label="Search stocks and coins"
          onKeyDown={(e) => { if (e.key === "Enter" && rows[0] && !busy) { toggle(rows[0].key); e.currentTarget.select(); } }} /></label>
      </div>
      <div className="mb-list" ref={list} role="listbox" aria-multiselectable="true" aria-label="Stocks and coins" onKeyDown={arrows}>
        {rows.map((p, i) => {
          const on = chosen.includes(p.key), no = full && !on, v = week[p.key];
          return (
            <button key={p.key} data-sym={p.key} role="option" aria-selected={on} aria-disabled={no || undefined} tabIndex={i === Math.min(at, rows.length - 1) ? 0 : -1} className={"mb-asset" + (on ? " on" : "") + (no ? " no" : "")}
              onClick={() => { setAt(i); if (!busy) toggle(p.key); }}>
              <Logo sym={p.key} size={32} />
              <span className="mb-who"><b>{nameOf(p.key)}</b>{p.demo && <i className="demo-tag">Demo</i>}</span>
              <small className={v === undefined ? "" : v >= 0 ? "up" : "down"}>{v === undefined ? "" : pctText(v)}</small>
            </button>
          );
        })}
        {!rows.length && <p className="at-none">No match</p>}
      </div>
    </section>
  );
}
