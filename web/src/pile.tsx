// The front page's last picture: the marks of what the guard prices fall in and come to rest in a heap,
// and a pointer pushes them about. Circles, gravity and a little friction; it stops working out where
// they are once they lie still, and never starts for a viewer who asked for less motion.
import { type ReactNode, useEffect, useRef } from "react";
import { moving } from "./motion";

type Ball = { x: number; y: number; vx: number; vy: number; r: number; a: number };
const G = 2100, STEP = 1 / 120;

/** One step of the heap in a box `w` wide and `h` high; `push`: the pointer, a ball of its own. */
function fall(all: Ball[], w: number, h: number, push: { x: number; y: number; r: number } | null) {
  for (const b of all) { b.vy += G * STEP; b.x += b.vx * STEP; b.y += b.vy * STEP; b.vx *= 0.998; }
  for (let round = 0; round < 3; round++) {
    for (let i = 0; i < all.length; i++) {
      const a = all[i];
      for (let j = i + 1; j < all.length; j++) {
        const b = all[j];
        const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1, over = a.r + b.r - d;
        if (over <= 0) continue;
        const nx = dx / d, ny = dy / d, ma = a.r * a.r, mb = b.r * b.r, sum = ma + mb;
        a.x -= (nx * over * mb) / sum; a.y -= (ny * over * mb) / sum;
        b.x += (nx * over * ma) / sum; b.y += (ny * over * ma) / sum;
        const rel = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
        if (rel >= 0) continue;
        const p = rel * (rel < -140 ? 1.28 : 1);
        a.vx += (nx * p * mb) / sum; a.vy += (ny * p * mb) / sum;
        b.vx -= (nx * p * ma) / sum; b.vy -= (ny * p * ma) / sum;
      }
      if (push) {
        const dx = a.x - push.x, dy = a.y - push.y, d = Math.hypot(dx, dy) || 1, over = a.r + push.r - d;
        if (over > 0) { a.x += (dx / d) * over; a.y += (dy / d) * over; a.vx += (dx / d) * over * 9; a.vy += (dy / d) * over * 9; }
      }
      if (a.x < a.r) { a.x = a.r; a.vx = Math.abs(a.vx) * 0.4; }
      if (a.x > w - a.r) { a.x = w - a.r; a.vx = -Math.abs(a.vx) * 0.4; }
      if (a.y > h - a.r) { a.y = h - a.r; a.vy = a.vy > 140 ? -a.vy * 0.34 : 0; a.vx *= 0.985; }
    }
  }
  for (const b of all) b.a += (b.vx / b.r) * STEP;
}

export function Pile({ sizes, children }: { /** The diameter of each child, in order. */ sizes: number[]; children: ReactNode[] }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current!;
    const items = [...el.children] as HTMLElement[];
    let w = el.clientWidth, h = el.clientHeight, frame = 0, seen = false, still = 0, last = 0, rest = 0;
    const small = w < 700 ? 0.68 : 1;
    const all: Ball[] = sizes.map((d, i) => ({ r: (d * small) / 2, x: w * (0.08 + 0.84 * ((i * 0.381966) % 1)), y: -80 - i * 74, vx: ((i % 3) - 1) * 40, vy: 0, a: ((i % 5) - 2) * 0.3 }));
    let push: { x: number; y: number; r: number } | null = null;
    const paint = () => all.forEach((b, i) => { items[i].style.width = items[i].style.height = `${b.r * 2}px`; items[i].style.transform = `translate(${(b.x - b.r).toFixed(1)}px, ${(b.y - b.r).toFixed(1)}px) rotate(${b.a.toFixed(3)}rad)`; });
    const settle = () => { for (let i = 0; i < 900; i++) fall(all, w, h, null); paint(); };
    const tick = (t: number) => {
      frame = 0;
      if (!moving()) return settle();
      rest = Math.min(rest + Math.min(t - last, 50) / 1000, 0.05); last = t;
      for (; rest >= STEP; rest -= STEP) fall(all, w, h, push);
      paint();
      still = !push && all.every((b) => Math.hypot(b.vx, b.vy) < 26) ? still + 1 : 0;
      if (seen && still < 40) frame = requestAnimationFrame(tick);
    };
    const wake = () => { still = 0; if (!frame && seen) { last = performance.now(); frame = requestAnimationFrame(tick); } };
    const io = new IntersectionObserver(([e]) => { seen = e.isIntersecting; if (seen) wake(); }, { threshold: 0.35 });
    io.observe(el);
    const ro = new ResizeObserver(() => { if (el.clientWidth === w && el.clientHeight === h) return; w = el.clientWidth; h = el.clientHeight; wake(); });
    ro.observe(el);
    const host = el.parentElement!;
    const move = (e: PointerEvent) => { if (e.pointerType === "touch") return; const at = el.getBoundingClientRect(); push = { x: e.clientX - at.left, y: e.clientY - at.top, r: 34 }; wake(); };
    const leave = () => { push = null; };
    host.addEventListener("pointermove", move); host.addEventListener("pointerleave", leave);
    paint();
    return () => { cancelAnimationFrame(frame); io.disconnect(); ro.disconnect(); host.removeEventListener("pointermove", move); host.removeEventListener("pointerleave", leave); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return <div className="pile" ref={box} aria-hidden>{children}</div>;
}
