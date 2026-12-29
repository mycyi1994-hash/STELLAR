// Making or changing a basket of one's own (#market/PICK), on one screen: everything it can hold on
// the left (picker.tsx), and on the right what is in it, flowing into one glass (tank.tsx), with the
// amount and the button under it. The page does not scroll; the list does. On a phone the glass is
// over the list. What is being made is the device's until it is saved (draft.ts); saved, the basket
// has a page of its own (#market/MY).
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, LoaderCircle, Equal, Minus, Pencil, Plus, RotateCcw } from "lucide-react";
import type { Account } from "./account";
import { type Market, NAMES, explainError, parse7, txUrl, usd7 } from "./chain";
import { draftBack, draftFrom, draftOf, getDraft, same, setDraft, setMeant, toggle, useDraft } from "./draft";
import { type History, type Toast, pctText, useNarrow } from "./lib";
import { ALL, PICK, openStock, useStockRoute } from "./market";
import { BASKET, MAX_ORDER, MIN_ORDER, MY, noteMix, readOldMix, singleFor, useMyMix } from "./mine";
import { moving } from "./motion";
import { MOST, equal, isEven, least, mover, problem } from "./mix";
import { useMixLine } from "./mixLine";
import { Picker } from "./picker";
import { OFFERED, anyBasket } from "./products";
import { Tank } from "./tank";
import { cleanAmount, grouped } from "./trade";
import { fly } from "./fly";
import { Logo, fluid } from "./viz";
import "./shelf.css";

const NAME_MAX = 32;
/** What the minus and the plus step through. Nothing now is a choice too: the basket is made, and bought later. */
const STEPS = [0, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10_000];
/** Ready-made ones to start from, by page key: every stock and coin in them is priced by a guard. */
const STARTS = ["MAG7", "MAG7BTC", "COIN3", "AI4", "CLOUD3", "BIG4"];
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
  const [cheer, setCheer] = useState(false);
  /** The layer whose share is at hand. */
  const [picked, setPicked] = useState<string | null>(null);
  const [finding, setFinding] = useState(false);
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
  const word = change ? "Save" : draft?.back ? (put > 0n ? "Save and buy" : "Save basket") : mix ? (put > 0n ? "Replace and buy" : "Replace my basket") : put > 0n ? "Buy" : "Create basket";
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
      // One last wave before its own page.
      if (bought && moving()) { setCheer(true); await new Promise((f) => setTimeout(f, 900)); }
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

  const moved = useMixLine(parts, m, hist, "1M", now).pts.at(-1)?.v ?? null;
  const moveTo = useRef(mover());
  const drop = useCallback((s: string) => { toggle(s); setPicked((p) => (p === s ? null : p)); }, []);
  // The one just picked is the one at hand; one taken out is not.
  const onPick = useCallback((s: string) => { const put = !!getDraft()?.syms.includes(s); setPicked(put ? s : null); if (put) fly(s); }, []);
  const dark = document.documentElement.dataset.theme !== "light";
  const steps = STEPS.map((v) => BigInt(v) * D7).filter((v) => v === 0n || (v >= lowest && v <= highest));
  const less = steps.filter((v) => v < put).at(-1), more = steps.find((v) => v > put);
  const step = (v?: bigint) => v !== undefined && draft && setDraft({ ...draft, usd: String(v / D7) });

  const says = busy ? { one: "Signing…", save: "Saving · 1 of 2", buy: "Buying · 2 of 2" }[going as "one"] : "";
  const cta = me === undefined ? <button className="cta" disabled><LoaderCircle className="spin-ico" size={20} /> Connecting…</button>
    : me || n < 2 ? <button className="cta" disabled={busy || !!why} onClick={() => void save()}>{busy ? <><LoaderCircle className="spin-ico" size={20} /> {says}</> : why ?? word}</button>
    : <div className="onboard">{start ?? <button className="cta" disabled><LoaderCircle className="spin-ico" size={20} /> Connecting…</button>}</div>;
  return (
    <div className={"mb" + (finding ? " finding" : "")}>
      <Picker offered={OFFERED} nameOf={nameOf} chosen={syms} busy={busy} phone={phone} finding={finding} setFinding={setFinding} onPick={onPick} />

      <section className="mb-mine" aria-label="My basket">
        <header className="mb-head">
          {!change && <button className="mk-back" onClick={() => go(ALL)} aria-label="Back to all tokens" title="Back to all tokens"><ArrowLeft size={19} /></button>}
          <label className="mb-name">
            <span className="sr-only">Basket name</span>
            <input value={draft?.name ?? "My basket"} maxLength={NAME_MAX} disabled={busy || !draft} style={{ width: `calc(${Math.max(4, (draft?.name ?? "My basket").length)} * .56em + 12px)` }}
              onChange={(e) => draft && setDraft({ ...draft, name: e.target.value })} aria-label="Basket name" />
            <Pencil size={16} aria-hidden />
          </label>
          <span className="sr-only" role="status">{n} of {MOST}</span>
          <div className="mb-acts">
            {n > 1 && !isEven(pcts) && <button className="mk-tool" disabled={busy} onClick={() => set(equal(n))} aria-label="Make equal" title="Make equal"><Equal size={18} aria-hidden /><span>Make equal</span></button>}
            {change ? <>
              <button className="mk-tool" disabled={busy} onClick={() => void remove()}>Delete</button>
              <button className="mk-tool" disabled={busy} onClick={() => { go(MY); setDraft(null); }}>Cancel</button>
            </> : n > 0 && <button className="mk-tool" disabled={busy} onClick={() => { setDraft(null); setPicked(null); }} aria-label="Clear" title="Clear"><RotateCcw size={16} aria-hidden /><span>Clear</span></button>}
          </div>
          {moved !== null && <span className={"mb-moved " + (moved >= 0 ? "up" : "down")}><b>{pctText(moved)}</b> <i>1M</i></span>}
        </header>

        <Tank syms={syms} pcts={pcts} nameOf={nameOf} busy={busy} cheer={cheer} demo={syms.some((s) => !!singleFor(s)?.demo)} picked={picked} setPicked={setPicked} set={(i, v) => set(moveTo.current(syms.join(), pcts, i, v))} out={drop}>
          <h2>Start from</h2>
          <div className="mb-start">
            {STARTS.map((k) => {
              const b = k === "MAG7" ? { title: "Magnificent 7", components: SEVEN } : anyBasket(k);
              return b && <button key={k} onClick={() => draftFrom(b.components)}><span className="mb-band" aria-hidden>{b.components.map((s) => <i key={s} style={{ ["--c" as string]: fluid(s, dark) }}>{b.components.length < 5 && <Logo sym={s} size={26} />}</i>)}</span><b>{b.title}</b></button>;
            })}
          </div>
        </Tank>

        <div className="mb-foot">
          {!change && (
            <div className="mb-usd">
              <button disabled={busy || n < 2 || less === undefined} onClick={() => step(less)} aria-label="Less money"><Minus size={20} strokeWidth={2.6} /></button>
              <label><i aria-hidden>$</i><input inputMode="decimal" maxLength={9} placeholder="0" value={grouped(draft?.usd ?? "100")} disabled={busy || n < 2} style={{ width: `${Math.max(1, grouped(draft?.usd ?? "100").length)}ch` }}
                onChange={(e) => setDraft({ ...draft!, usd: cleanAmount(e.target.value, draft!.usd) })} aria-label="Dollars to put in now" /></label>
              <button disabled={busy || n < 2 || more === undefined} onClick={() => step(more)} aria-label="More money"><Plus size={20} strokeWidth={2.6} /></button>
            </div>
          )}
          {cta}
        </div>
      </section>
    </div>
  );
}
