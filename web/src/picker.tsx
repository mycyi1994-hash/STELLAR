// Everything a basket can hold, and the search over it (find.ts). The field keeps the keyboard: the
// arrows walk the list under it, Enter puts the marked one in or takes it out, Escape clears.
import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import { Check, Plus, Search, X } from "lucide-react";
import { Drawing } from "./drawings";
import { toggle } from "./draft";
import { THEMES, entry, search } from "./find";
import { MOST } from "./mix";
import type { Product } from "./products";
import { Logo } from "./viz";

export function Picker({ offered, nameOf, chosen, busy, phone, finding, setFinding, onPick }: {
  offered: Product[]; nameOf: (s: string) => string; chosen: string[]; busy: boolean; phone: boolean;
  /** On a phone, the search has the screen. */
  finding: boolean; setFinding: (on: boolean) => void;
  onPick: (sym: string) => void;
}) {
  const [theme, setTheme] = useState("All");
  const [text, setText] = useState("");
  const [at, setAt] = useState(0);
  const [refused, setRefused] = useState("");
  const field = useRef<HTMLInputElement>(null), list = useRef<HTMLDivElement>(null);
  const index = useMemo(() => offered.map((p) => entry(p.key, nameOf(p.key))), [offered, nameOf]);
  const asked = text.trim() !== "";
  // What is typed is looked for in everything, whatever the list was narrowed to.
  const rows = useMemo(() => (asked ? search(index, text) : theme === "All" ? offered.map((p) => p.key) : (THEMES.find(([t]) => t === theme)?.[1] ?? []).filter((s) => offered.some((p) => p.key === s))), [index, offered, asked, text, theme]);
  const full = chosen.length >= MOST;
  const mark = Math.min(at, rows.length - 1);

  useEffect(() => {
    // On a phone the field would bring the keyboard up over the page.
    if (!phone) field.current?.focus({ preventScroll: true });
    const key = (e: globalThis.KeyboardEvent) => { if (e.key === "/" && !(e.target as HTMLElement).closest("input")) { e.preventDefault(); field.current?.focus(); } };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { setAt(0); list.current?.scrollTo({ top: 0 }); }, [text, theme]);

  const pick = (s: string) => {
    if (busy) return;
    if (!toggle(s)) { setRefused(""); requestAnimationFrame(() => setRefused(s)); return; }
    setRefused("");
    onPick(s);
    // The page again, to see it go in.
    if (phone && finding) { field.current?.blur(); setFinding(false); setText(""); }
  };
  const keys = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Escape") { if (text) { e.preventDefault(); setText(""); } else { e.currentTarget.blur(); setFinding(false); } return; }
    if (e.key === "Enter") { if (rows[mark]) { pick(rows[mark]); e.currentTarget.select(); } return; }
    const to = ({ ArrowDown: mark + 1, ArrowUp: mark - 1, PageDown: mark + 8, PageUp: mark - 8 } as Record<string, number>)[e.key];
    if (to === undefined || !rows.length) return;
    e.preventDefault();
    const next = Math.max(0, Math.min(rows.length - 1, to));
    setAt(next);
    list.current?.querySelectorAll<HTMLElement>("[role=option]")[next]?.scrollIntoView({ block: "nearest" });
  };

  return (
    <section className={"mb-all" + (finding ? " finding" : "")} aria-label="Stocks and coins">
      <div className="mb-find">
        <label className="at-find">
          <Search size={19} aria-hidden />
          <input ref={field} type="text" enterKeyHint="search" autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false} placeholder="Search" maxLength={32} value={text}
            role="combobox" aria-expanded="true" aria-controls="mb-list" aria-autocomplete="list" aria-activedescendant={rows[mark] ? `mb-${rows[mark]}` : undefined} aria-label="Search stocks and coins"
            onChange={(e) => setText(e.target.value)} onKeyDown={keys} onFocus={() => phone && setFinding(true)} />
          {text && <button type="button" className="mb-x" aria-label="Clear search" onClick={() => { setText(""); field.current?.focus(); }}><X size={16} strokeWidth={2.6} /></button>}
        </label>
        {finding && <button className="mb-done" onClick={() => { setText(""); setFinding(false); }}>Done</button>}
      </div>
      <div className="mb-pills" role="group" aria-label="Kind">
        {["All", ...THEMES.map(([t]) => t)].map((t) => { const on = asked ? t === "All" : theme === t; return <button key={t} aria-pressed={on} className={on ? "on" : ""} onClick={(e) => { setText(""); setTheme(t); e.currentTarget.scrollIntoView({ block: "nearest", inline: "nearest" }); }}>{t}</button>; })}
      </div>
      {full && <p className={"mb-full" + (refused ? " no" : "")} role="status">Basket full · {MOST} of {MOST}</p>}
      <div className="mb-list" id="mb-list" ref={list} role="listbox" aria-multiselectable="true" aria-label="Stocks and coins">
        {rows.map((s, i) => {
          const on = chosen.includes(s), no = full && !on;
          return (
            <button key={s} id={`mb-${s}`} data-sym={s} role="option" aria-selected={on} aria-disabled={no || undefined} tabIndex={-1}
              className={"mb-asset" + (on ? " on" : "") + (no ? " no" : "") + (asked && i === mark ? " next" : "") + (refused === s ? " shake" : "")} onClick={() => { setAt(i); pick(s); }}>
              <Logo sym={s} size={phone ? 34 : 40} />
              <b>{nameOf(s)}</b>
              <i className="mb-tick" aria-hidden>{on ? <Check size={16} strokeWidth={3} /> : <Plus size={16} strokeWidth={3} />}</i>
            </button>
          );
        })}
        {!rows.length && <div className="mb-none" role="status"><Drawing kind="none" /><b>No match for “{text.trim()}”</b><button className="mk-tool" onClick={() => { setText(""); field.current?.focus(); }}>Show all</button></div>}
      </div>
    </section>
  );
}
