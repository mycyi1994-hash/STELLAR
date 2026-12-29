// A basket as a card to hold: its parts as layers of their colours, each as deep as its share, in a
// white frame with the basket's name. It leans to the pointer and the light runs over it. The same
// card can be kept as a picture (cardImage), drawn on a canvas from the same shares.
import { type PointerEvent as Press, useRef } from "react";
import { LOGOS, LOGO_INK, MSFT_SQUARES } from "./logos";
import { heights } from "./tankModel";
import { BRAND, Logo, centsBy, fluid } from "./viz";
import "./basketCard.css";

export type Part = { symbol: string; weight_bps: number };
const dark = () => document.documentElement.dataset.theme !== "light";
/** Whole percents that add up to a hundred. */
const whole = (parts: Part[]) => centsBy(100n, parts.map((p) => p.weight_bps)).map(Number);
const WAVE = "M0 14V7C40 -2 80 -1 120 6S200 14 240 5V14Z";

export function BasketCard({ title, parts, lean = true }: { title: string; parts: Part[]; /** It follows the pointer. */ lean?: boolean }) {
  const el = useRef<HTMLSpanElement>(null);
  const follow = (e: Press) => {
    const c = el.current!, at = c.getBoundingClientRect(), x = (e.clientX - at.left) / at.width, y = (e.clientY - at.top) / at.height;
    for (const [k, v] of [["--ry", `${(x - 0.5) * 22}deg`], ["--rx", `${(0.5 - y) * 18}deg`], ["--px", `${x * 100}%`], ["--py", `${y * 100}%`]]) c.style.setProperty(k, v);
    c.dataset.held = "";
  };
  const rest = () => { const c = el.current!; delete c.dataset.held; for (const k of ["--rx", "--ry", "--px", "--py"]) c.style.removeProperty(k); };
  const pct = whole(parts), many = parts.length > 7;
  return (
    <span className={"bc" + (many ? " many" : "")} ref={el} role="img" aria-label={`${title}: ${parts.map((p, i) => `${p.symbol} ${pct[i]}%`).join(", ")}`} {...(lean ? { onPointerMove: follow, onPointerLeave: rest } : {})}>
      <span className="bc-in">
        <span className="bc-top"><b>{title}</b><img alt="" src="./logo.svg" width={24} height={24} draggable={false} /></span>
        <span className="bc-win">
          {parts.map((p, i) => (
            <span key={p.symbol} style={{ flexGrow: Math.max(1, p.weight_bps), color: fluid(p.symbol, dark()) }}>
              {i > 0 && <svg viewBox="0 0 240 14" preserveAspectRatio="none"><path d={WAVE} /></svg>}
              <Logo sym={p.symbol} size={many ? 22 : 34} /><b>{pct[i]}%</b>
            </span>
          ))}
        </span>
        <span className="bc-shine" />
      </span>
    </span>
  );
}

const W = 960, H = 1344, PAD = 44, TOP = 150, R = 56;
/** The card as a picture, for keeping or sending. */
export async function cardImage(title: string, parts: Part[]): Promise<Blob> {
  const c = Object.assign(document.createElement("canvas"), { width: W + 160, height: H + 160 });
  const g = c.getContext("2d")!;
  const font = getComputedStyle(document.body).fontFamily;
  await Promise.all([document.fonts.load(`800 60px ${font}`), document.fonts.load(`700 40px ${font}`)]).catch(() => {});
  const round = (x: number, y: number, w: number, h: number, r: number) => { g.beginPath(); g.roundRect(x, y, w, h, r); };
  const back = g.createLinearGradient(0, 0, c.width, c.height);
  back.addColorStop(0, "#fbf3ec"); back.addColorStop(1, "#f3f2ef");
  g.fillStyle = back; g.fillRect(0, 0, c.width, c.height);
  g.translate(80, 80);
  g.save(); g.shadowColor = "#00000033"; g.shadowBlur = 70; g.shadowOffsetY = 34; g.fillStyle = "#fff"; round(0, 0, W, H, 84); g.fill(); g.restore();
  const mark = new Image();
  mark.src = "./logo.svg";
  await mark.decode().catch(() => {});
  if (mark.naturalWidth || mark.width) g.drawImage(mark, W - PAD - 84, 38, 84, 84);
  g.fillStyle = "#131417"; g.textBaseline = "middle"; g.font = `800 60px ${font}`;
  let name = title;
  while (g.measureText(name).width > W - PAD * 2 - 130 && name.length > 2) name = name.slice(0, -2) + "…";
  g.fillText(name, PAD + 6, 84);
  round(PAD, TOP, W - PAD * 2, H - TOP - PAD, R); g.clip();
  const tall = heights(parts.map((p) => p.weight_bps), H - TOP - PAD, 74), pct = whole(parts);
  let y = TOP;
  parts.forEach((p, i) => {
    const h = tall[i], x = PAD, w = W - PAD * 2, lift = i ? 34 : 0;
    g.fillStyle = fluid(p.symbol, false);
    g.beginPath(); g.moveTo(x, y + h + 40); g.lineTo(x, y - lift * 0.4);
    if (lift) g.bezierCurveTo(x + w * 0.25, y - lift, x + w * 0.45, y - lift * 0.4, x + w * 0.6, y); else g.lineTo(x + w * 0.6, y);
    if (lift) g.bezierCurveTo(x + w * 0.75, y + lift * 0.3, x + w * 0.9, y - lift * 0.3, x + w, y - lift * 0.7); else g.lineTo(x + w, y);
    g.lineTo(x + w, y + h + 40); g.fill();
    const r = Math.min(46, h * 0.36), cx = x + 40 + r, cy = y + h / 2;
    g.fillStyle = "#fff"; g.beginPath(); g.arc(cx, cy, r, 0, 7); g.fill();
    const d = LOGOS[p.symbol];
    g.save();
    if (d) {
      const s = (r * 1.12) / 24;
      g.translate(cx - 12 * s, cy - 12 * s); g.scale(s, s);
      if (p.symbol === "MSFT") MSFT_SQUARES.forEach(([a, b, col]) => { g.fillStyle = col; g.fillRect(a, b, 11.4, 11.4); });
      else { g.fillStyle = LOGO_INK[p.symbol] ?? "#15171c"; g.fill(new Path2D(d)); }
    } else {
      g.fillStyle = BRAND[p.symbol] ?? "#15171c"; g.font = `800 ${r * 0.62}px ${font}`; g.textAlign = "center"; g.fillText(p.symbol, cx, cy);
    }
    g.restore();
    g.fillStyle = "#fff"; g.font = `800 ${Math.min(64, h * 0.5)}px ${font}`; g.textAlign = "right"; g.fillText(`${pct[i]}%`, x + w - 38, cy); g.textAlign = "left";
    y += h;
  });
  const light = g.createLinearGradient(PAD, TOP, W, H);
  light.addColorStop(0, "#ffffff55"); light.addColorStop(0.3, "#ffffff00"); light.addColorStop(0.55, "#ffffff2b"); light.addColorStop(0.7, "#ffffff00");
  g.fillStyle = light; g.fillRect(PAD, TOP, W - PAD * 2, H - TOP - PAD);
  return new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error("no picture"))), "image/png"));
}

/** Hands the picture to the phone's share sheet where there is one, else saves it. */
export async function keepCard(title: string, parts: Part[]) {
  const blob = await cardImage(title, parts);
  const file = new File([blob], `${title.replace(/[^\w ]/g, "").trim().replace(/ +/g, "-") || "basket"}.png`, { type: "image/png" });
  if (matchMedia("(pointer: coarse)").matches && navigator.canShare?.({ files: [file] })) return navigator.share({ files: [file] }).catch(() => {});
  const url = URL.createObjectURL(blob);
  Object.assign(document.createElement("a"), { href: url, download: file.name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
