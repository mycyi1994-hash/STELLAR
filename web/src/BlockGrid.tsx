// The shape of a deposit, drawn block by block: a column of blocks for every bin, dollars below the
// price and the token above it. Press a block to fill its column up to it (press the top block again
// to take it off), drag across the columns to paint, drag under the grid to empty them, or use the
// arrow keys on a column. A column's height is its bin's part of the deposit on its side. What is in
// the pool already is the darker of the empty blocks, so one sees where the others are while drawing.
import { KeyboardEvent, PointerEvent, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { LEVELS } from "./bins";

export function BlockGrid({ levels, price, low, high, height, pool, quiet, onPaint }: {
  /** Blocks per column, lowest price first: half the columns below the price, half above. */
  levels: number[];
  /** The active bin's price and the prices at the two ends, in dollars. */
  price: number; low: number; high: number;
  /** The drawing's height in pixels. Its width is what the page gives it. */
  height: number;
  /** The pool's own liquidity in each column, 0 to 1 of the fullest one. */
  pool?: number[];
  /** A side that takes nothing now: its blocks stand back. */
  quiet?: "usd" | "tok" | null;
  /** Without it the grid is a picture: nothing on it can be pressed. */
  onPaint?: (next: number[]) => void;
}) {
  const id = useId();
  const svg = useRef<SVGSVGElement | null>(null);
  const keys = useRef<(SVGRectElement | null)[]>([]);
  const latest = useRef(levels);
  useLayoutEffect(() => { latest.current = levels; });
  // Drawn in the page's own pixels, so its figures are the page's size at any width.
  const [W, setW] = useState(1072);
  useLayoutEffect(() => { const w = svg.current?.clientWidth; if (w) setW(w); }, []);
  useEffect(() => {
    if (!svg.current) return;
    const ro = new ResizeObserver(([e]) => { const w = Math.round(e.contentRect.width); if (w) setW(w); });
    ro.observe(svg.current);
    return () => ro.disconnect();
  }, []);
  // Where the stroke last was, so a fast drag fills the columns it passed over.
  const stroke = useRef<{ index: number; level: number } | null>(null);
  const count = levels.length, half = count / 2;
  const [at0, setFocus] = useState(half - 1);
  const focus = Math.min(at0, count - 1);
  const H = height, gap = 14, top = 38, bottom = H - 28, row = (bottom - top) / LEVELS;
  const pitch = (W - gap) / count;
  const cell = Math.max(2, pitch - (pitch > 9 ? 4 : 1.5));
  const left = (i: number) => i * pitch + (i >= half ? gap : 0);
  const priceX = half * pitch + gap / 2;

  const apply = (changes: { index: number; level: number }[]) => {
    const next = [...latest.current];
    for (const { index, level } of changes) next[index] = Math.max(0, Math.min(LEVELS, Math.round(level)));
    latest.current = next;
    onPaint?.(next);
  };
  const at = (e: PointerEvent<SVGSVGElement>) => {
    const box = svg.current?.getBoundingClientRect();
    if (!box || !box.width || !box.height) return null;
    const x = ((e.clientX - box.left) / box.width) * W, y = ((e.clientY - box.top) / box.height) * H;
    const index = Math.max(0, Math.min(count - 1, x < priceX ? Math.floor(x / pitch) : Math.floor((x - gap) / pitch)));
    return { index, level: Math.max(0, Math.min(LEVELS, Math.ceil((bottom - y) / row))) };
  };
  const paint = (e: PointerEvent<SVGSVGElement>, first: boolean) => {
    const point = at(e);
    if (!point) return;
    // Pressing a column's top block takes it off, so a column comes down one block at a time.
    const level = first && point.level > 0 && point.level === latest.current[point.index] ? point.level - 1 : point.level;
    const from = stroke.current ?? { index: point.index, level };
    const span = Math.abs(point.index - from.index);
    apply(Array.from({ length: span + 1 }, (_, k) => ({
      index: from.index + Math.sign(point.index - from.index) * k,
      level: span ? from.level + ((level - from.level) * k) / span : level,
    })));
    stroke.current = { index: point.index, level };
  };
  const end = (e: PointerEvent<SVGSVGElement>) => {
    stroke.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
  };
  const key = (e: KeyboardEvent<SVGRectElement>, index: number) => {
    const by = ({ ArrowUp: 1, ArrowDown: -1, PageUp: 3, PageDown: -3 } as Record<string, number>)[e.key];
    if (by !== undefined) { e.preventDefault(); apply([{ index, level: latest.current[index] + by }]); }
    else if (e.key === "Home" || e.key === "End") { e.preventDefault(); apply([{ index, level: e.key === "Home" ? 0 : LEVELS }]); }
    else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      const next = index + (e.key === "ArrowLeft" ? -1 : 1);
      if (next >= 0 && next < count) { setFocus(next); keys.current[next]?.focus(); }
    }
  };
  const total = (from: number, to: number) => levels.slice(from, to).reduce((a, b) => a + b, 0);
  const draw = onPaint && {
    onPointerDown: (e: PointerEvent<SVGSVGElement>) => { if (e.button !== 0) return; stroke.current = null; e.currentTarget.setPointerCapture(e.pointerId); paint(e, true); },
    onPointerMove: (e: PointerEvent<SVGSVGElement>) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) paint(e, false); },
    onPointerUp: end, onPointerCancel: end,
  };
  return (
    <svg ref={svg} className={"lq-grid" + (onPaint ? "" : " still")} viewBox={`0 0 ${W} ${H}`} style={{ height: H }} role="group" aria-labelledby={`${id}-t`} {...draw}>
      <title id={`${id}-t`}>{onPaint ? "Your shape, a column of blocks for every bin: press or drag to draw, or use the arrow keys on a column" : "Your liquidity, a column of blocks for every bin"}</title>
      {levels.map((level, i) => {
        const below = i < half;
        const side = below ? total(0, half) : total(half, count);
        const x = left(i) + (pitch - cell) / 2;
        const block = (r: number) => ({ x, y: bottom - (r + 1) * row + 2, width: cell, height: row - 4, rx: Math.min(6, cell / 3) });
        const name = below ? "usd" : "tok";
        const share = Math.max(0, Math.min(1, pool?.[i] ?? 0));
        const taken = share > 0 ? Math.max(1, Math.round(share * LEVELS)) : 0;
        return (
          <g key={i} className={name + (quiet === name ? " quiet" : "")}>
            {Array.from({ length: LEVELS - level }, (_, k) => <rect key={k} className={level + k < taken ? "off pool" : "off"} {...block(level + k)} />)}
            {Array.from({ length: level }, (_, k) => <rect key={k} className="on" {...block(k)} />)}
            {onPaint && <rect ref={(el) => { keys.current[i] = el; }} className="key" x={left(i)} y={top} width={pitch} height={bottom - top}
              tabIndex={i === focus ? 0 : -1} role="slider" aria-valuemin={0} aria-valuemax={LEVELS} aria-valuenow={level}
              aria-valuetext={`${level} of ${LEVELS} blocks${side > 0 ? `, ${Math.round((level / side) * 100)}% of the ${below ? "dollars" : "tokens"}` : ""}`}
              aria-label={`Bin ${below ? half - i : i - half + 1} ${below ? "below" : "above"} the price`}
              onFocus={() => setFocus(i)} onKeyDown={(e) => key(e, i)} />}
          </g>
        );
      })}
      <line className="now" x1={priceX} x2={priceX} y1={top - 8} y2={bottom + 4} />
      <g className="pill">
        <rect x={priceX - 48} y={1} width={96} height={28} rx={14} />
        <text x={priceX} y={20.5} textAnchor="middle">${price.toFixed(2)}</text>
      </g>
      <text className="tick" x={0} y={H - 6}>${low.toFixed(2)}</text>
      <text className="tick" x={W} y={H - 6} textAnchor="end">${high.toFixed(2)}</text>
    </svg>
  );
}
