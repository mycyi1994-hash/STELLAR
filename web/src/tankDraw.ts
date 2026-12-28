// Moves and paints the tank (tank.tsx): a pipe from each pick, and a layer of it in the glass. The
// sizes come from the page; this only takes them there. A new pick's pipe is laid, it pours in at
// the top and the level comes back up; one taken out drains away and the rest settle. The figures on
// the layers are the page's own elements, carried along here so that nothing is laid out twice.
//
// Still, for a viewer who asked for less motion: everything is put where it belongs at once and
// painted once. Settled, it paints half as often, unless it is kept moving; out of sight, not at all.
import { moving } from "./motion";

export type Layer = { sym: string; /** Its height in pixels. */ h: number; /** Where its mark stands. */ y: number; color: string };
export type Size = { w: number; h: number; /** The glass: its left edge, width and height, and the air left at the top. */ x: number; tw: number; th: number; air: number; /** The marks: their centre and their radius. */ mx: number; mr: number };
export type Start = "pour" | "rise" | "stand";
type Live = { sym: string; color: string; s: number; v: number; to: number; my: number; mv: number; mto: number; pipe: number; wait: number; pouring: boolean; out: number; gone: boolean; /** Drains as another is poured in its place, so that the glass stays full. */ swap?: boolean; row?: HTMLElement; mark?: HTMLElement };
type Drop = { x: number; y: number; vx: number; vy: number; r: number; c: string; life: number };

const STEP = 1 / 120;
const smooth = (x: number) => { const t = Math.max(0, Math.min(1, x)); return t * t * (3 - 2 * t); };
/** A point of the pipe's curve, `t` of the way along it. */
const along = (x0: number, y0: number, x1: number, y1: number, t: number): [number, number] => {
  const m = (x0 + x1) / 2, u = 1 - t, a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
  return [a * x0 + (b + c) * m + d * x1, (a + b) * y0 + (c + d) * y1];
};

export class Tank {
  private g: CanvasRenderingContext2D;
  private size: Size = { w: 0, h: 0, x: 0, tw: 0, th: 0, air: 0, mx: 0, mr: 0 };
  /** From the bottom of the glass up; those on their way out keep their place. */
  private all: Live[] = [];
  private drops: Drop[] = [];
  private raf = 0;
  private last = 0;
  private rest = 0;
  private t = 0;
  /** How rough the surface is, and which way it leans and how fast. */
  private rough = 0;
  private lean = 0;
  private leaning = 0;
  private stir = 0;
  /** How far the light in the pipes has run. */
  private run = 0;
  held = "";
  dark = false;
  private watch: MutationObserver;
  private near = true;
  private sight: IntersectionObserver;

  /** `start`: how what is there first comes in. Poured one after another, risen all together, or standing. */
  constructor(private canvas: HTMLCanvasElement, private start: Start = "pour") {
    this.g = canvas.getContext("2d")!;
    // The theme and the pause button are both attributes of the page.
    this.watch = new MutationObserver(() => this.wake());
    this.watch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-still"] });
    this.sight = new IntersectionObserver((seen) => { this.near = seen[seen.length - 1].isIntersecting; if (this.near) this.wake(); });
    this.sight.observe(canvas);
  }
  end() { cancelAnimationFrame(this.raf); this.raf = 0; this.watch.disconnect(); this.sight.disconnect(); }

  resize(size: Size) {
    const was = this.size, dpr = Math.min(2, devicePixelRatio || 1);
    this.size = size;
    if (this.canvas.width !== Math.round(size.w * dpr) || this.canvas.height !== Math.round(size.h * dpr)) {
      this.canvas.width = Math.round(size.w * dpr); this.canvas.height = Math.round(size.h * dpr);
      this.g.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    // Another size is not a change of the basket: what stands keeps its proportions.
    const k = was.th ? (size.th - size.air) / (was.th - was.air) : 1;
    if (Number.isFinite(k) && k > 0) for (const l of this.all) { l.s *= k; l.v *= k; }
  }
  carry(sym: string, row: HTMLElement | null, mark: HTMLElement | null) {
    const l = this.all.find((x) => x.sym === sym && !x.gone);
    if (l) { l.row = row ?? undefined; l.mark = mark ?? undefined; }
  }

  /** What is to be in the glass, from the bottom up. */
  set(next: Layer[]) {
    const old = new Map(this.all.filter((l) => !l.gone).map((l) => [l.sym, l]));
    const want = new Map(next.map((l) => [l.sym, l]));
    const first = this.start !== "pour" && !this.all.length;
    let fresh = 0;
    // One filling for another goes quicker than a filling into an empty glass.
    const beat = this.all.some((l) => !l.gone && !want.has(l.sym)) ? 0.07 : 0.13;
    const now: Live[] = next.map((l) => {
      const was = old.get(l.sym);
      if (was) { was.to = l.h; was.mto = l.y; was.color = l.color; return was; }
      // Several at once come in one after another.
      return { sym: l.sym, color: l.color, s: !first ? 0 : this.start === "rise" ? l.h * 0.4 : l.h, v: 0, to: l.h, my: l.y, mv: 0, mto: l.y, pipe: first ? 1 : 0, wait: first ? 0 : fresh++ * beat, pouring: !first, out: first ? 1 : 0, gone: false };
    });
    if (first && this.start === "rise") this.rough = 1.2;
    // Those that leave as others come drain at the pace of the pouring: the glass is never seen empty.
    const leaving = this.all.filter((l) => !l.gone && !want.has(l.sym)).length;
    let left = 0;
    // One that left goes on standing where it stood, over the one that was beneath it, until it is dry.
    const out: Live[] = [...now];
    this.all.forEach((l, i) => {
      if (!l.gone && want.has(l.sym)) return;
      if (!l.gone) { l.gone = true; l.to = 0; l.pouring = false; l.row = l.mark = undefined; if (fresh) { l.swap = true; l.wait = 0.38 + (left++ * beat * (fresh - 1)) / Math.max(1, leaving - 1); } else { l.wait = 0; this.push(-26); } }
      const under = this.all.slice(0, i).reverse().find((x) => out.includes(x));
      out.splice(under ? out.indexOf(under) + 1 : 0, 0, l);
    });
    this.all = out;
    this.wake();
  }
  /** A push from one side: the whole body of it leans and comes back. */
  push(by: number) { if (!moving()) return; this.leaning += by; this.rough = Math.min(1.6, this.rough + Math.abs(by) / 60); this.wake(); }
  /** Kept moving: by 1 while a signature is on its way, by less where it is only to look alive. */
  churn(by: number) { this.stir = by * 0.75; this.wake(); }

  wake() {
    this.dark = document.documentElement.dataset.theme !== "light";
    this.rest = 0;
    if (!moving()) { this.snap(); this.paint(); return; }
    if (!this.raf) { this.last = performance.now(); this.raf = requestAnimationFrame(this.tick); }
  }
  private snap() {
    cancelAnimationFrame(this.raf); this.raf = 0;
    this.all = this.all.filter((l) => !l.gone);
    for (const l of this.all) { l.s = l.to; l.my = l.mto; l.v = l.mv = l.wait = 0; l.pipe = l.out = 1; l.pouring = false; }
    this.rough = this.lean = this.leaning = 0; this.drops = [];
  }

  private tick = (now: number) => {
    if (!moving()) { this.snap(); this.paint(); return; }
    this.raf = this.near ? requestAnimationFrame(this.tick) : 0;
    const calm = this.rest > 1;
    if (calm && now - this.last < 30) return;
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    if (!this.size.th) return;
    this.t += dt;
    this.run += dt * (78 + this.stir * 336);
    let busy = false;
    for (let left = dt; left > 0; left -= STEP) busy = this.move(Math.min(STEP, left)) || busy;
    this.rest = busy ? 0 : this.rest + dt;
    this.paint();
  };

  private move(dt: number): boolean {
    let busy = this.rough > 0.03 || this.drops.length > 0 || this.stir > 0;
    for (const l of this.all) {
      if (l.wait > 0) { l.wait -= dt; busy = true; if (!l.gone) continue; }
      l.pipe = l.gone ? Math.max(0, l.pipe - dt / 0.45) : Math.min(1, l.pipe + dt / 0.38);
      l.mv += ((l.mto - l.my) * 190 - l.mv * 25) * dt; l.my += l.mv * dt;
      if (l.gone ? l.wait > 0 : l.pipe < 1) { busy = true; continue; }
      // Poured in slowly, drained quickly, and under a finger at once.
      const k = l.sym === this.held ? 420 : l.pouring || l.swap ? 34 : l.gone ? 60 : 88;
      l.v += ((l.to - l.s) * k - l.v * 2 * Math.sqrt(k) * (l.pouring || l.gone ? 1 : 0.62)) * dt;
      l.s = Math.max(0, l.s + l.v * dt);
      if (l.pouring && l.s > l.to * 0.965) { l.pouring = false; this.leaning += 12; }
      l.out = l.pouring ? 0 : Math.min(1, l.out + dt / 0.5);
      if (Math.abs(l.to - l.s) > 0.15 || Math.abs(l.v) > 0.5 || Math.abs(l.mto - l.my) > 0.15 || l.out < 1) busy = true;
    }
    this.all = this.all.filter((l) => !(l.gone && l.s < 0.4 && l.pipe <= 0));
    const pouring = this.all.some((l) => l.pouring && l.wait <= 0 && l.pipe >= 1);
    this.rough += ((pouring ? Math.max(this.rough, 0.7) : this.stir) - this.rough) * dt * (pouring || this.stir > this.rough ? 5 : 1.5);
    if (this.stir) this.leaning += Math.sin(this.t * 2.6) * 200 * this.stir * dt;
    this.leaning += (-this.lean * 30 - this.leaning * 2.6) * dt; this.lean += this.leaning * dt;
    for (const d of this.drops) { d.vy += 900 * dt; d.x += d.vx * dt; d.y += d.vy * dt; d.life -= dt; }
    this.drops = this.drops.filter((d) => d.life > 0);
    return busy || Math.abs(this.lean) > 0.2;
  }

  /** The surface of layer `i` at `x` across the glass, from its level. */
  private wave(x: number, i: number, big: number, room: number): number {
    const a = Math.min(big * (1 + this.rough * 1.9), room * 0.16);
    return Math.sin(x / 72 + this.t * (0.9 + (i % 3) * 0.25) + i * 1.7) * a + Math.sin(x / 31 - this.t * (1.1 + this.rough) + i) * a * 0.35 + (x / this.size.tw - 0.5) * this.lean * 2;
  }

  paint() {
    const { w, h, x: X, tw: TW, th: TH, mx, mr } = this.size, g = this.g;
    if (!TH) return;
    g.clearRect(0, 0, w, h);
    const floor = TH, r = Math.min(40, TW * 0.09);
    // From the top down: the level each layer's surface stands at.
    const sum = this.all.reduce((a, l) => a + l.s, 0), room = TH - this.size.air, fit = sum > room + 14 ? (room + 14) / sum : 1;
    let base = floor;
    const at = this.all.map((l, i) => { const low = base; base -= l.s * fit; return { l, i, top: base, low, mid: (base + low) / 2 }; });
    const surface = base;

    // ---- the ground it stands on, and the pipes
    const shade = g.createRadialGradient(0, 0, 0, 0, 0, 1);
    shade.addColorStop(0, this.dark ? "rgba(0,0,0,.6)" : "rgba(19,20,23,.24)"); shade.addColorStop(1, "rgba(19,20,23,0)");
    g.save(); g.translate(X + TW / 2, TH + 7); g.scale(TW * 0.5, 13); g.fillStyle = shade; g.beginPath(); g.arc(0, 0, 1, 0, 7); g.fill(); g.restore();
    const n = Math.max(1, this.all.filter((l) => !l.gone).length);
    const widest = Math.min(44, ((TH / n) * 0.8));
    // Narrower while it pours, so that the bend over the rim is all in sight.
    const pour = Math.min(26, TW * 0.075);
    const thick = (l: Live) => { const full = Math.max(mr > 16 ? 7 : 5, Math.min(widest, Math.max(l.s, l.to) * 0.3)); return (Math.min(full, pour) + Math.max(0, full - pour) * (l.gone ? 1 : smooth(l.out))) * smooth(l.pipe * 1.4); };
    const mouth = pour / 2 + 7;
    for (const { l, mid } of at) {
      if ((l.wait > 0 && !l.gone) || l.pipe <= 0) continue;
      const wide = thick(l), x0 = mx, x1 = X + 6, y1 = mouth + (mid - mouth) * (l.gone ? 1 : smooth(l.out)), m = (x0 + x1) / 2;
      const [cx, cy] = l.pipe < 1 && !l.gone ? along(x0, l.my, x1, y1, smooth(l.pipe)) : [x1, y1];
      const line = (dy: number) => { g.beginPath(); g.moveTo(x0, l.my + dy); if (l.pipe < 1 && !l.gone) { for (let k = 1; k <= 14; k++) { const [px, py] = along(x0, l.my + dy, x1, y1 + dy, (smooth(l.pipe) * k) / 14); g.lineTo(px, py); } } else g.bezierCurveTo(m, l.my + dy, m, y1 + dy, x1, y1 + dy); g.stroke(); };
      g.lineCap = "round"; g.setLineDash([]);
      g.strokeStyle = l.color; g.lineWidth = wide; line(0);
      g.strokeStyle = "rgba(0,0,0,.16)"; g.lineWidth = wide * 0.24; line(wide * 0.36);
      g.strokeStyle = "rgba(255,255,255,.34)"; g.lineWidth = wide * 0.18; line(-wide * 0.24);
      if (l.pipe >= 1 && moving()) {
        g.strokeStyle = "rgba(255,255,255,.5)"; g.lineWidth = Math.max(1.4, Math.min(2.4, wide * 0.12)); g.setLineDash([26, 104]);
        for (const [k, f] of [[0, -0.04], [1, 0.14]]) { g.lineDashOffset = -(l.pouring ? this.t * 330 : this.run) - k * 57 - l.my; line(wide * f); }
        g.setLineDash([]);
      }
      // The collar where it goes through the glass.
      if (cx >= x1 - 1) { const c = wide + 9; g.fillStyle = l.color; g.beginPath(); g.roundRect(X - 7, cy - c / 2, 11, c, 4); g.fill(); g.fillStyle = "rgba(0,0,0,.22)"; g.fill(); }
    }
    // Nothing in it yet: the places where the picks will stand.
    if (!this.all.length) for (const f of [0.25, 0.5, 0.75]) {
      g.strokeStyle = this.dark ? "rgba(255,255,255,.2)" : "rgba(19,20,23,.18)"; g.lineWidth = 2; g.setLineDash([5, 6]);
      g.beginPath(); g.arc(mx, TH * f, mr, 0, 7); g.stroke();
      g.beginPath(); g.moveTo(mx + mr + 6, TH * f); g.lineTo(X - 6, TH * f); g.stroke(); g.setLineDash([]);
    }

    // ---- the glass and what is in it
    g.save();
    g.beginPath(); g.roundRect(X, 0, TW, TH, r); g.clip();
    g.fillStyle = this.dark ? "#23262d" : "#eceef1"; g.fillRect(X, 0, TW, TH);
    const COLS = Math.max(14, Math.round(TW / 16));
    const edge = (top: number, i: number, big: number, tall: number) => { for (let k = 0; k <= COLS; k++) { const x = (k / COLS) * TW, y = top + this.wave(x, i, big, tall); if (k) g.lineTo(X + x, y); else g.moveTo(X + x, y); } };
    for (let k = at.length - 1; k >= 0; k--) {
      const { l, i, top, low } = at[k];
      if (l.s < 0.3) continue;
      const big = k === at.length - 1 ? 5.5 : 3.6, tall = Math.min(l.s, k ? at[k - 1].l.s * 2 : l.s);
      const body = () => { g.beginPath(); edge(top, i, big, tall); g.lineTo(X + TW, TH + 40); g.lineTo(X, TH + 40); g.closePath(); };
      body(); g.fillStyle = l.color; g.fill();
      const lit = g.createLinearGradient(0, top - 8, 0, Math.max(low, top + 20) + 8);
      lit.addColorStop(0, "rgba(255,255,255,.26)"); lit.addColorStop(0.28, "rgba(255,255,255,.02)"); lit.addColorStop(1, "rgba(0,0,0,.2)");
      g.fillStyle = lit; g.fill();
      g.beginPath(); edge(top + 1.2, i, big, tall); g.strokeStyle = "rgba(255,255,255,.55)"; g.lineWidth = 2; g.stroke();
      if (moving()) for (let b = 0; b < 4; b++) {
        const q = (this.t * (0.06 + b * 0.013) + b * 0.27 + i * 0.13) % 1, rise = l.s * fit - 14;
        if (rise < 8) break;
        g.globalAlpha = 0.3 * Math.sin(q * Math.PI); g.fillStyle = "#fff"; g.beginPath();
        g.arc(X + 34 + ((b * 137 + i * 83) % Math.max(1, TW - 68)), low - 5 - q * rise, 1.8 + (b % 3), 0, 7); g.fill(); g.globalAlpha = 1;
      }
    }
    // ---- what is being poured, from the mouth of its pipe to the surface
    for (const { l } of at) {
      if (!l.pouring || l.wait > 0 || l.pipe < 1) continue;
      const wide = thick(l) * 0.78 * Math.min(1, smooth((l.to - l.s) / Math.max(1, l.to * 0.3)) + 0.12), reach = Math.min(TW * 0.3, 120), y1 = Math.max(surface, mouth + 6) + 5, x1 = X + reach * Math.min(1, 0.42 + (y1 - mouth) / 260);
      g.lineCap = "round"; g.strokeStyle = l.color; g.lineWidth = wide;
      const jet = (dy: number) => { g.beginPath(); g.moveTo(X - 4, mouth + dy); g.quadraticCurveTo(x1, mouth + dy, x1 + dy, y1); g.stroke(); };
      jet(0); g.strokeStyle = "rgba(255,255,255,.35)"; g.lineWidth = wide * 0.22; jet(-wide * 0.2);
      if (this.drops.length < 70) for (let k = 0; k < 2; k++) this.drops.push({ x: x1 + (Math.random() - 0.5) * wide, y: y1 - 4, vx: (Math.random() - 0.5) * 210, vy: -110 - Math.random() * 210, r: 1.4 + Math.random() * 3, c: l.color, life: 0.8 });
    }
    // A drop that falls back in is gone.
    this.drops = this.drops.filter((d) => d.vy < 0 || d.y < surface + 4);
    for (const d of this.drops) { g.globalAlpha = Math.min(1, d.life * 4); g.fillStyle = d.c; g.beginPath(); g.arc(d.x, d.y, d.r, 0, 7); g.fill(); }
    g.globalAlpha = 1;
    // ---- the glass in front
    const glass = g.createLinearGradient(X, 0, X + TW, 0);
    for (const [p, c] of [[0, "rgba(0,0,0,.24)"], [0.06, "rgba(255,255,255,.26)"], [0.15, "rgba(255,255,255,.03)"], [0.84, "rgba(0,0,0,0)"], [0.95, "rgba(0,0,0,.12)"], [1, "rgba(0,0,0,.3)"]] as const) glass.addColorStop(p, c);
    g.fillStyle = glass; g.fillRect(X, 0, TW, TH);
    g.fillStyle = "rgba(255,255,255,.4)"; g.beginPath(); g.roundRect(X + TW * 0.032, r * 0.7, Math.max(4, TW * 0.016), TH - r * 2.1, 5); g.fill();
    g.restore();
    g.strokeStyle = this.dark ? "rgba(255,255,255,.3)" : "rgba(255,255,255,.8)"; g.lineWidth = 3; g.beginPath(); g.roundRect(X + 1.5, 1.5, TW - 3, TH - 3, r - 1.5); g.stroke();
    g.strokeStyle = this.dark ? "rgba(255,255,255,.12)" : "rgba(19,20,23,.16)"; g.lineWidth = 1; g.beginPath(); g.roundRect(X + 0.5, 0.5, TW - 1, TH - 1, r); g.stroke();

    // ---- the page's own elements, carried along
    const tilt = Math.atan((this.lean * 2) / TW).toFixed(4);
    for (const { l, top, low } of at) {
      if (l.row) { const a = `translateY(${((top + low) / 2).toFixed(1)}px) rotate(${tilt}rad)`; if (l.row.style.transform !== a) l.row.style.transform = a; const s = `${(low - top).toFixed(1)}px`; if (l.row.style.getPropertyValue("--h") !== s) l.row.style.setProperty("--h", s); }
      // While a layer is still too thin for its words, they are not drawn over the next one's.
      if (l.row) { const o = low - top >= 17 ? "" : Math.max(0, (low - top - 10) / 7).toFixed(2); if (l.row.style.opacity !== o) l.row.style.opacity = o; }
      if (l.mark) { const a = `translateY(${l.my.toFixed(1)}px)`; if (l.mark.style.transform !== a) l.mark.style.transform = a; }
    }
  }
}
