// The tank to look at: what something holds, each part a layer as deep as its share, fed by a pipe
// from its mark. The front page fills it with the baskets, the Portfolio with what an account holds.
// The builder's own (tank.tsx) is the one whose layers can be dragged.
import { type PointerEvent as Press, type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { type Start, Tank as Drawing } from "./tankDraw";
import { heights } from "./tankModel";
import "./glass.css";

export type GlassLayer = {
  id: string;
  name: ReactNode;
  /** What its depth stands for, in one unit across the glass. */
  share: number;
  color: string;
  mark: ReactNode;
  /** What stands at the right end of the layer. */
  end?: ReactNode;
  /** What a screen reader says for it. */
  label: string;
  /** A layer leads to a page, or opens, or is only there to be read. */
  href?: string;
  open?: () => void;
};
export type Fit = { /** The glass's left edge. */ x: number; mark: number; /** The least a layer is deep. */ floor: number; /** The largest letters. */ f: number; air: number };

export function Glass({ layers, fit, label, demo = false, alive = 0, start = "pour" }: {
  /** From the top of the glass down. */
  layers: GlassLayer[];
  fit: Fit; label: string;
  /** Priced by the testnet demo and not by a guard: said once, on the glass. */
  demo?: boolean;
  /** Never at rest: how much it moves with nothing happening to it (tankDraw.ts `churn`). */
  alive?: number;
  /** How what it first holds comes in: only when poured are its figures waited for. */
  start?: Start;
}) {
  const box = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null);
  const draw = useRef<Drawing | null>(null);
  const rows = useRef(new Map<string, HTMLElement>()), marks = useRef(new Map<string, HTMLElement>());
  const [room, setRoom] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const d = (draw.current = new Drawing(canvas.current!, start));
    const el = box.current!;
    const measure = () => setRoom((r) => (r.w === el.clientWidth && r.h === el.clientHeight ? r : { w: el.clientWidth, h: el.clientHeight }));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => { ro.disconnect(); d.end(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const n = layers.length, { w } = room, h = Math.max(0, room.h - 20), { x, air } = fit;
  const mark = Math.min(fit.mark, (h / Math.max(n, 1)) * 0.86), mx = mark / 2 + 4, tw = Math.max(0, w - x - 2);
  const tall = h > air ? heights(layers.map((l) => l.share), h - air, fit.floor) : [];
  // Whether it opens or leads somewhere too: a basket opens once what is in it is read, and its row is then another element.
  const key = layers.map((l) => `${l.id}${l.share.toFixed(4)}${l.color}${l.href ? "a" : l.open ? "b" : ""}`).join();
  useLayoutEffect(() => {
    const d = draw.current;
    if (!d || !h || !w) return;
    d.resize({ w, h: room.h, x, tw, th: h, air, mx, mr: mark / 2 });
    d.set(layers.map((l, i) => ({ sym: l.id, h: tall[i], y: (h * (i + 0.5)) / n, color: l.color })).reverse());
    for (const l of layers) d.carry(l.id, rows.current.get(l.id) ?? null, marks.current.get(l.id) ?? null);
    // Its figures are in their places from the first frame.
    d.paint();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, w, room.h, x, mark, air, fit.floor]);
  useLayoutEffect(() => { draw.current?.churn(alive); }, [alive]);

  // A pointer drawn across the glass takes the surface with it.
  const at = useRef<number | null>(null);
  const stir = (e: Press) => {
    const was = at.current;
    at.current = e.clientX;
    if (was !== null) draw.current?.push(Math.max(-26, Math.min(26, (e.clientX - was) * 0.55)));
  };
  return (
    <div className="gl" data-start={start} ref={box} onPointerMove={stir} onPointerLeave={() => { at.current = null; }}>
      <canvas ref={canvas} aria-hidden />
      <ul aria-label={label} style={{ ["--x" as string]: `${x}px`, ["--w" as string]: `${tw}px`, ["--mx" as string]: `${mx}px`, ["--mark" as string]: `${mark}px` }}>
        {layers.map((l, i) => {
          const row = {
            className: "gl-row", "aria-label": l.label, "data-id": l.id,
            ref: (el: HTMLElement | null) => { if (el) rows.current.set(l.id, el); else rows.current.delete(l.id); },
            style: { ["--f" as string]: `${Math.min(fit.f, Math.max(15, (tall[i] ?? 0) * 0.42)).toFixed(1)}px` },
          };
          const inside = <><span className="gl-name">{l.name}</span>{l.end}</>;
          const into = { className: "gl-coin", tabIndex: -1, "aria-hidden": true } as const;
          return (
            <li key={l.id}>
              <span className="gl-mark" ref={(el) => { if (el) marks.current.set(l.id, el); else marks.current.delete(l.id); }} style={{ ["--b" as string]: l.color }}>
                {l.href ? <a {...into} href={l.href}>{l.mark}</a> : l.open ? <button type="button" {...into} onClick={l.open}>{l.mark}</button> : <span className="gl-coin" aria-hidden>{l.mark}</span>}
              </span>
              {l.href ? <a {...row} href={l.href}>{inside}</a> : l.open ? <button type="button" {...row} onClick={l.open}>{inside}</button> : <div {...row} role="group">{inside}</div>}
            </li>
          );
        })}
      </ul>
      {demo && <i className="gl-demo" style={{ left: x + tw / 2, top: h }}>Demo</i>}
    </div>
  );
}
