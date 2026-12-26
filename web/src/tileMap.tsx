// A map of tiles (tiles.ts): what something is made of, each part a tile whose area is its share.
// The tile carries the part's mark, its name and its figure, so the drawing needs no legend.
import type { CSSProperties, ReactNode } from "react";
import { floored, nearEqual, tileRows, tileTree, type TileNode } from "./tiles";
import { Spark } from "./viz";

export type Tile = {
  key: string;
  /** What its area stands for: dollars, or hundredths of a percent; one unit across a map. */
  weight: number;
  /** Where the tile leads, when it leads somewhere. */
  href?: string;
  className?: string;
  style?: CSSProperties;
  /** What a screen reader says for the tile. */
  label: string;
  face: ReactNode;
};

/** A tile's face: its mark and name at the top, its figure under them with its share or its move
 * beside it, and the line of its week along the foot where the tile is tall enough for one. */
export function Face({ icon, name, value, note, tone, line, foot }: {
  icon?: ReactNode; name: ReactNode; value?: ReactNode; note?: ReactNode; tone?: "up" | "down"; line?: number[];
  /** Drawn along the foot in place of a line. */
  foot?: ReactNode }) {
  return (
    <span className="tm-in">
      <span className="tm-top">
        {icon && <span className="tm-ico">{icon}</span>}
        <b className="tm-name">{name}</b>
      </span>
      <span className="tm-fig">
        {value !== undefined && <b className="tm-val bd-val">{value}</b>}
        {note && <span className={`tm-note ${tone ?? ""}`}>{note}</span>}
      </span>
      {foot ? <span className="tm-foot">{foot}</span>
        : line && line.length > 1 && <span className="tm-line" aria-hidden><Spark values={line} up={line[line.length - 1] >= line[0]} w={120} h={30} /></span>}
    </span>
  );
}

/** `narrow`: a phone's width, where the map is taller than wide and its first split is a stack.
 * `rowH`: the height of a row of even tiles; `height`: the height of a map of unequal ones.
 * `fill`: the map is `height` tall whatever its layout, so what stands in for it while it is read
 * can be exactly as tall. */
export function TileMap({ tiles, label, narrow = false, min = 0.08, height = 200, rowH = 104, fill = false, className = "" }: {
  tiles: Tile[]; label: string; narrow?: boolean; min?: number; height?: number; rowH?: number; fill?: boolean; className?: string }) {
  const shown = tiles.filter((t) => t.weight > 0);
  if (!shown.length) return null;
  // Even rows for parts of near-equal size, and for a single one; a map of unequal tiles otherwise,
  // which for two parts is the two side by side, or one over the other on a phone.
  const even = shown.length === 1 || nearEqual(shown.map((t) => t.weight));
  const cols = narrow ? 2 : shown.length <= 4 ? shown.length : Math.ceil(shown.length / 2);
  const ws = floored(shown.map((t) => t.weight), min);
  const items = shown.map((t, i) => ({ item: t, w: ws[i] }));
  const tree = even ? tileRows(items, cols) : tileTree(items, narrow ? "col" : "row");
  if (!tree) return null;
  const rows = Math.ceil(shown.length / cols);
  const h = !fill && even ? rows * rowH + (rows - 1) * 4 : height;
  return (
    <div className={`tm ${className}`} role="group" aria-label={label} style={{ ["--tm-h" as string]: `${h}px` }}>
      <Branch n={tree} />
    </div>
  );
}

function Branch({ n }: { n: TileNode<Tile> }) {
  if ("leaf" in n) {
    const t = n.leaf;
    const cls = `tm-tile ${t.className ?? ""}`;
    return t.href
      ? <a className={cls} style={t.style} href={t.href} aria-label={t.label}>{t.face}</a>
      : <div className={cls} style={t.style} role="img" aria-label={t.label}>{t.face}</div>;
  }
  return (
    <div className={`tm-g ${n.dir}`}>
      <div className="tm-c" style={{ flexGrow: n.a.w }}><Branch n={n.a} /></div>
      <div className="tm-c" style={{ flexGrow: n.b.w }}><Branch n={n.b} /></div>
    </div>
  );
}
