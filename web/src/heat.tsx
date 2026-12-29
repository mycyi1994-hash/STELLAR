// The week as a map (#market/ALL): every stock and coin in one picture, as large as it moved, green
// where it rose and red where it fell. Pressing one opens its page.
import { useEffect, useMemo, useRef, useState } from "react";
import { type History, pctText, rangePoints } from "./lib";
import { useWeekMoves } from "./demoReads";
import { NAMES } from "./chain";
import { tiled } from "./heatModel";
import { Logo } from "./viz";

export function Heat({ keys, nameOf, hist, now, go }: { keys: string[]; nameOf: (s: string) => string; hist: History | null; now: number; go: (key: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = box.current!;
    const ro = new ResizeObserver(() => setRoom({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const copied = useWeekMoves(useMemo(() => keys.filter((k) => !NAMES[k]), [keys]));
  // The seven stocks' weeks are in the site's own record, the rest's are Binance's.
  const moves = useMemo(() => keys.flatMap((k) => {
    if (!NAMES[k]) return copied[k] === undefined ? [] : [{ k, v: copied[k] }];
    const line = hist?.prices[k];
    const pts = line?.length ? rangePoints(hist, line, "1W", now, line[line.length - 1]).filter((q) => Number.isFinite(q.v)) : [];
    return pts.length > 1 && pts[0].v > 0 ? [{ k, v: (pts[pts.length - 1].v / pts[0].v - 1) * 100 }] : [];
  }).sort((a, b) => Math.abs(b.v) - Math.abs(a.v)), [keys, copied, hist, now]);
  const most = Math.max(1, ...moves.map((x) => Math.abs(x.v)));
  // A move ten times another's is not drawn ten times as large: the small ones must still be read.
  const cells = room.w && moves.length ? tiled(moves.map((x) => Math.sqrt(Math.abs(x.v) + most * 0.04)), room.w, room.h) : [];
  return (
    <div className="ht" ref={box} aria-busy={!cells.length || undefined}>
      {cells.map((c, i) => {
        const { k, v } = moves[i], small = Math.min(c.w, c.h);
        return (
          <button key={k} data-sym={k} className={(v >= 0 ? "up" : "down") + (small < 62 ? " s" : small > 130 ? " l" : "")} onClick={() => go(k)} aria-label={`${nameOf(k)}, ${pctText(v)} this week`} title={nameOf(k)}
            style={{ left: c.x, top: c.y, width: c.w, height: c.h, ["--k" as string]: `${Math.round(38 + 62 * Math.sqrt(Math.abs(v) / most))}%`, animationDelay: `${i * 18}ms` }}>
            <span><Logo sym={k} size={small > 130 ? 52 : small < 62 ? 20 : 32} />{c.h > 92 && c.w > 54 && <b>{k}</b>}{c.h > 58 && c.w > 58 && <i>{pctText(v)}</i>}</span>
          </button>
        );
      })}
    </div>
  );
}
