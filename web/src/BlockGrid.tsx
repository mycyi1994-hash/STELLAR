// The shape of a deposit, drawn block by block: a column of blocks for every bin, dollars below the
// price and the token above it. Press a block to fill its column up to it (press the top block again
// to take it off), drag across the columns to paint, drag under the grid to empty them, or use the
// arrow keys on a column. A column's height is its bin's part of the deposit on its side.
import { KeyboardEvent, PointerEvent, useId, useLayoutEffect, useRef, useState } from "react";
import { LEVELS } from "./bins";

export function BlockGrid({ levels, price, low, high, onPaint }: {
  /** Blocks per column, lowest price first: half the columns below the price, half above. */
  levels: number[];
  /** The active bin's price and the prices at the two ends, in dollars. */
  price: number; low: number; high: number;
  onPaint: (next: number[]) => void;
}) {
  const id = useId();
  const svg = useRef<SVGSVGElement | null>(null);
  const keys = useRef<(SVGRectElement | null)[]>([]);
  const latest = useRef(levels);
  useLayoutEffect(() => { latest.current = levels; });
  // Where the stroke last was, so a fast drag fills the columns it passed over.
  const stroke = useRef<{ index: number; level: number } | null>(null);
  const count = levels.length, half = count / 2;
  const [focus, setFocus] = useState(half - 1);
  const W = 720, gap = 14, row = 19, top = 34, bottom = top + LEVELS * row, H = bottom + 26;
  const pitch = (W - gap) / count;
  const cell = Math.max(2, pitch - (pitch > 9 ? 3 : 1.5));
  const left = (i: number) => i * pitch + (i >= half ? gap : 0);
  const priceX = half * pitch + gap / 2;

  const apply = (changes: { index: number; level: number }[]) => {
    const next = [...latest.current];
    for (const { index, level } of changes) next[index] = Math.max(0, Math.min(LEVELS, Math.round(level)));
    latest.current = next;
    onPaint(next);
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
  return (
    <svg ref={svg} className="lq-grid" viewBox={`0 0 ${W} ${H}`} role="group" aria-labelledby={`${id}-t`}
      onPointerDown={(e) => { if (e.button !== 0) return; stroke.current = null; e.currentTarget.setPointerCapture(e.pointerId); paint(e, true); }}
      onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) paint(e, false); }}
      onPointerUp={end} onPointerCancel={end}>
      <title id={`${id}-t`}>Your shape, a column of blocks for every bin: press or drag to draw, or use the arrow keys on a column</title>
      {levels.map((level, i) => {
        const below = i < half;
        const side = below ? total(0, half) : total(half, count);
        return (
          <g key={i} className={below ? "usd" : "tok"}>
            {Array.from({ length: LEVELS }, (_, r) => (
              <rect key={r} className={r < level ? "on" : "off"} x={left(i) + (pitch - cell) / 2} y={bottom - (r + 1) * row + 1.5} width={cell} height={row - 3} rx={Math.min(3, cell / 3)} />
            ))}
            <rect ref={(el) => { keys.current[i] = el; }} className="key" x={left(i)} y={top} width={pitch} height={LEVELS * row}
              tabIndex={i === focus ? 0 : -1} role="slider" aria-valuemin={0} aria-valuemax={LEVELS} aria-valuenow={level}
              aria-valuetext={`${level} of ${LEVELS} blocks${side > 0 ? `, ${Math.round((level / side) * 100)}% of the ${below ? "dollars" : "tokens"}` : ""}`}
              aria-label={`Bin ${below ? half - i : i - half + 1} ${below ? "below" : "above"} the price`}
              onFocus={() => setFocus(i)} onKeyDown={(e) => key(e, i)} />
          </g>
        );
      })}
      <line className="now" x1={priceX} x2={priceX} y1={top - 6} y2={bottom + 4} />
      <g className="pill">
        <rect x={priceX - 42} y={2} width={84} height={24} rx={12} />
        <text x={priceX} y={18.5} textAnchor="middle">${price.toFixed(2)}</text>
      </g>
      <text className="tick" x={0} y={H - 6}>${low.toFixed(2)}</text>
      <text className="tick" x={W} y={H - 6} textAnchor="end">${high.toFixed(2)}</text>
    </svg>
  );
}
