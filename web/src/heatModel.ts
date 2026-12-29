// A rectangle cut into pieces by size, each as near to a square as it can be (squarified treemap).
// Pure, so that the tests can read it.
export type Cell = { x: number; y: number; w: number; h: number };

/** `sizes`, largest first, as cells that fill `w` by `h` with nothing left over. */
export function tiled(sizes: readonly number[], w: number, h: number): Cell[] {
  const sum = sizes.reduce((a, b) => a + b, 0);
  if (!(sum > 0) || !(w > 0) || !(h > 0)) return [];
  const area = sizes.map((s) => (s / sum) * w * h);
  const out: Cell[] = [];
  let box = { x: 0, y: 0, w, h }, i = 0;
  // The worst side-to-side of a row of these areas laid along `side`.
  const worst = (row: number[], side: number) => { const all = row.reduce((a, b) => a + b, 0), t = all / side; return Math.max(...row.map((a) => Math.max(t / (a / t), a / t / t))); };
  while (i < area.length) {
    const side = Math.min(box.w, box.h);
    const row = [area[i++]];
    while (i < area.length && worst([...row, area[i]], side) <= worst(row, side)) row.push(area[i++]);
    const deep = row.reduce((a, b) => a + b, 0) / side;
    let at = 0;
    for (const a of row) {
      const len = a / deep;
      out.push(box.w >= box.h ? { x: box.x, y: box.y + at, w: deep, h: len } : { x: box.x + at, y: box.y, w: len, h: deep });
      at += len;
    }
    box = box.w >= box.h ? { ...box, x: box.x + deep, w: box.w - deep } : { ...box, y: box.y + deep, h: box.h - deep };
  }
  return out;
}
