// The tank a basket fills: how tall each layer stands, and the colour of what is in it. Pure, so that
// the tests can read it; tankDraw.ts moves and paints it.

/**
 * The height of each layer in a tank `room` tall, by its share. One too thin to be read stands
 * `floor` tall, and the taller ones give up what it takes, in proportion, so that no layer ever
 * stands taller than one with a larger share.
 */
export function heights(shares: readonly number[], room: number, floor: number): number[] {
  const n = shares.length;
  if (!n) return [];
  const least = Math.min(floor, room / n);
  const thin = new Set<number>();
  for (;;) {
    const left = room - thin.size * least;
    const sum = shares.reduce((a, s, i) => (thin.has(i) ? a : a + s), 0);
    const more = shares.flatMap((s, i) => (!thin.has(i) && (sum > 0 ? (s / sum) * left : 0) < least ? [i] : []));
    if (!more.length || thin.size + more.length === n) return shares.map((s, i) => (thin.has(i) ? least : more.length ? left / (n - thin.size) : (s / sum) * left));
    more.forEach((i) => thin.add(i));
  }
}

const part = (v: number) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const split = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
/** The contrast of white on `hex`. */
export const onWhite = (hex: string): number => { const [r, g, b] = split(hex); return 1.05 / (0.2126 * part(r) + 0.7152 * part(g) + 0.0722 * part(b) + 0.05); };
/** `hex`, no brighter than white can be read on: a yellow or a pale one is deepened. */
export function deep(hex: string, least = 2.45): string {
  let c = hex;
  for (let k = 0; k < 40 && onWhite(c) < least; k++) c = "#" + split(c).map((v) => Math.round(v * 0.97).toString(16).padStart(2, "0")).join("");
  return c;
}
