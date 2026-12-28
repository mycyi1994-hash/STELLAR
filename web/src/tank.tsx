// What is in the basket, drawn as what it is: each pick stands in a line on the left, and flows into
// one glass where its layer is as deep as its share. A share is changed on the drawing itself: drag a
// layer, press its minus or plus, or type over its figure.
import { type KeyboardEvent, type PointerEvent as Press, type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { Minus, Plus, X } from "lucide-react";
import { Tank as Drawing } from "./tankDraw";
import { deep, heights } from "./tankModel";
import { BRAND, Logo } from "./viz";

/** What a pick looks like as a liquid. Apple's mark has no colour of its own. */
const fluid = (sym: string, dark: boolean) => (sym === "AAPL" ? (dark ? "#4a4f5b" : "#1e2025") : deep(BRAND[sym] ?? "#8a8f9c"));

export function Tank({ syms, pcts, nameOf, busy, cheer, demo, picked, setPicked, set, out, children }: {
  syms: string[]; pcts: number[]; nameOf: (s: string) => string; busy: boolean;
  /** Saved and bought: one last wave. */
  cheer: boolean;
  /** Something in it is priced by the testnet demo and not by a guard: said once, on the glass. */
  demo: boolean;
  picked: string | null; setPicked: (s: string | null) => void;
  set: (i: number, v: number) => void; out: (s: string) => void;
  /** What stands in the glass while nothing else does. */
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null);
  const draw = useRef<Drawing | null>(null);
  const rows = useRef(new Map<string, HTMLElement>()), marks = useRef(new Map<string, HTMLElement>());
  const [room, setRoom] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const d = (draw.current = new Drawing(canvas.current!));
    const el = box.current!;
    const measure = () => setRoom((r) => (r.w === el.clientWidth && r.h === el.clientHeight ? r : { w: el.clientWidth, h: el.clientHeight }));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => { ro.disconnect(); d.end(); };
  }, []);

  const n = syms.length;
  const { w } = room, h = Math.max(0, room.h - 20);
  const slim = w < 560;
  const air = slim ? 18 : 32, pad = slim ? 0 : 4;
  // The marks: as large as the line has room for, and never so large that two touch.
  const mark = Math.min(slim ? 40 : 54, Math.max(20, (h / Math.max(n, 3)) * 0.84));
  const mx = pad + (slim ? 22 : 30), x = Math.round(slim ? Math.max(84, w * 0.27) : Math.min(300, w * 0.33)), tw = Math.max(0, w - x - pad);
  const tall = h > air ? heights(pcts, h - air, slim ? 21 : 25) : [];
  const dark = document.documentElement.dataset.theme !== "light";
  useLayoutEffect(() => {
    const d = draw.current;
    if (!d || !h || !w) return;
    d.resize({ w, h: room.h, x, tw, th: h, air, mx, mr: mark / 2 });
    // The last one picked is on top, in the glass and in the line.
    d.set(syms.map((s, i) => ({ sym: s, h: tall[i], y: h * (1 - (i + 0.5) / n), color: fluid(s, dark) })));
    for (const s of syms) d.carry(s, rows.current.get(s) ?? null, marks.current.get(s) ?? null);
    d.wake();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [syms.join(), pcts.join(), w, room.h, dark]);
  useLayoutEffect(() => { draw.current?.churn(busy); }, [busy]);
  useLayoutEffect(() => { if (cheer) draw.current?.push(190); }, [cheer]);

  const drag = (e: Press<HTMLElement>, i: number) => {
    if (busy || n < 2 || e.button || (e.target as HTMLElement).closest("button, input")) { if (!busy && n < 2) setPicked(syms[i]); return; }
    const from = e.clientY, had = pcts[i], sym = syms[i], el = e.currentTarget;
    let moved = false, last = had;
    el.setPointerCapture(e.pointerId);
    const move = (v: PointerEvent) => {
      if (!moved && Math.abs(v.clientY - from) < 4) return;
      if (!moved) { moved = true; setPicked(sym); draw.current!.held = sym; el.classList.add("held"); }
      const to = Math.max(1, Math.min(100 - (n - 1), Math.round(had + ((from - v.clientY) / (h - air)) * 100)));
      if (to !== last) { draw.current?.push((to - last) * (to % 2 ? 1.4 : -1.4)); last = to; set(i, to); }
    };
    const up = () => {
      el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", up); el.removeEventListener("pointercancel", up);
      el.classList.remove("held");
      if (draw.current) draw.current.held = "";
      if (!moved) setPicked(picked === sym ? null : sym);
    };
    el.addEventListener("pointermove", move); el.addEventListener("pointerup", up); el.addEventListener("pointercancel", up);
  };

  return (
    <div className={"tk" + (slim ? " slim" : "") + (busy ? " busy" : "")} ref={box}>
      <canvas ref={canvas} aria-hidden />
      <ul className="tk-in" aria-label="In my basket" style={{ ["--x" as string]: `${x}px`, ["--w" as string]: `${tw}px`, ["--mx" as string]: `${mx}px`, ["--mark" as string]: `${mark}px` }}>
        {syms.map((s, i) => [s, i] as const).reverse().map(([s, i]) => (
          <li key={s} className={"mb-row" + (picked === s ? " on" : "")} data-sym={s}>
            <span className="tk-mark" ref={(el) => { if (el) marks.current.set(s, el); else marks.current.delete(s); }} style={{ ["--b" as string]: fluid(s, dark) }}>
              <span className="tk-coin" onClick={() => !busy && setPicked(picked === s ? null : s)}><Logo sym={s} size={Math.round(mark)} /></span>
              <button className="mb-out" disabled={busy} onClick={() => out(s)} aria-label={`Remove ${nameOf(s)}`} title={`Remove ${nameOf(s)}`}><X size={14} strokeWidth={3} /></button>
            </span>
            <div className="tk-row" ref={(el) => { if (el) rows.current.set(s, el); else rows.current.delete(s); }} onPointerDown={(e) => drag(e, i)}
              style={{ ["--f" as string]: `${Math.min(slim ? 24 : 32, Math.max(slim ? 14 : 16, (tall[i] ?? 0) * 0.42)).toFixed(1)}px` }}>
              <b>{nameOf(s)}</b>
              <Share name={nameOf(s)} pct={pcts[i]} most={100 - (n - 1)} still={busy || n < 2} set={(v) => set(i, v)} onFocus={() => setPicked(s)} />
            </div>
          </li>
        ))}
      </ul>
      {demo && <i className="demo-tag" style={{ left: x + tw / 2, top: h }}>Demo</i>}
      {!n && <div className="tk-start" style={{ left: x, width: tw, height: h }}>{children}</div>}
    </div>
  );
}

/** One share: its figure, which can be typed over, between a minus and a plus. */
function Share({ name, pct, most, still, set, onFocus }: { name: string; pct: number; most: number; still: boolean; set: (v: number) => void; onFocus: () => void }) {
  const [typed, setTyped] = useState<string | null>(null);
  const commit = () => { if (typed) set(Number(typed)); setTyped(null); };
  const keys = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") { commit(); e.currentTarget.blur(); }
    const by = ({ ArrowUp: 1, ArrowDown: -1, PageUp: 5, PageDown: -5 } as Record<string, number>)[e.key];
    if (!by) return;
    e.preventDefault();
    const v = Math.max(1, Math.min(most, pct + by));
    set(v);
    setTyped(String(v));
  };
  const text = typed ?? String(pct);
  return (
    <span className="mb-pct">
      <button disabled={still || pct <= 1} onClick={() => set(pct - 1)} aria-label={`Less ${name}`} tabIndex={-1}><Minus size={16} strokeWidth={3} /></button>
      <label><input type="text" inputMode="numeric" maxLength={3} value={text} disabled={still} style={{ width: `${Math.max(1, text.length)}ch` }} role="spinbutton" aria-valuemin={1} aria-valuemax={Math.max(1, most)} aria-valuenow={pct} aria-valuetext={`${pct}%`} aria-label={`${name} percent`}
        onFocus={(e) => { setTyped(String(pct)); e.target.select(); onFocus(); }} onChange={(e) => setTyped(e.target.value.replace(/\D/g, ""))} onBlur={commit} onKeyDown={keys} />%</label>
      <button disabled={still || pct >= most} onClick={() => set(pct + 1)} aria-label={`More ${name}`} tabIndex={-1}><Plus size={16} strokeWidth={3} /></button>
    </span>
  );
}
