// What moves. The seven stocks travel their orbits behind every page, each in its own colour; the
// chosen tab's mark slides to the next one chosen; a figure that changed says which way. Nothing here
// makes up a number: a figure is never counted up to, only marked when the one read is new.
//
// All of it stops for a viewer whose system asks for less motion, and for one who presses Pause at
// the foot of the page (kept in localStorage). Looping motion is paused where it stands (motion.css).
import { type CSSProperties, type ReactNode, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { Pause, Play } from "lucide-react";
import { nyParts } from "./lib";
import { moodAt } from "./mood";
import { tint } from "./viz";

const KEY = "orbit7-still";
const root = document.documentElement;
const subs = new Set<() => void>();
const calm = matchMedia("(prefers-reduced-motion: reduce)");
try { if (localStorage.getItem(KEY) === "1") root.dataset.still = ""; } catch { /* storage blocked */ }
/** True while things may move. */
export const moving = () => !calm.matches && root.dataset.still === undefined;

/** Pause or play what loops. Nothing where the system already asks for stillness. */
export function MotionToggle() {
  const still = useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => root.dataset.still !== undefined);
  if (calm.matches) return null;
  const flip = () => {
    if (still) delete root.dataset.still; else root.dataset.still = "";
    try { if (still) localStorage.removeItem(KEY); else localStorage.setItem(KEY, "1"); } catch { /* this page only */ }
    subs.forEach((f) => f());
  };
  return <button type="button" className="motion-toggle" aria-label={still ? "Play motion" : "Pause motion"} title={still ? "Play motion" : "Pause motion"} onClick={flip}>{still ? <Play size={14} /> : <Pause size={14} />}</button>;
}

const SEVEN = ["AAPL", "MSFT", "NVDA", "AMZN", "META", "TSLA", "GOOGL"];
const ring = (rx: number, ry: number) => `M${-rx},0A${rx},${ry} 0 1 1 ${rx},0A${rx},${ry} 0 1 1 ${-rx},0`;

/** Seven orbits, one a stock: lights in that stock's colour run along each. `home`: the front page's, nearer together. Decoration: hidden from readers, and nothing can be pressed. */
const STARS = [[8, 18, 4], [17, 62, 3], [31, 9, 3], [46, 88, 4], [58, 15, 3], [69, 74, 3], [77, 8, 5], [86, 38, 3], [93, 66, 4], [96, 14, 3]];
/** The colour of the hour in New York behind the page, with stars at night; checked once a minute. */
function Sky({ shut }: { shut?: boolean }) {
  const read = () => { const p = nyParts(Date.now() / 1000); return moodAt(new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay(), p.h + p.min / 60, shut); };
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 60_000); return () => clearInterval(t); }, []);
  const mood = read();
  return <div className={`mood ${mood}`} aria-hidden>{mood === "night" && STARS.map(([x, y, s], i) => <i key={x} style={{ ["--x" as string]: `${x}%`, ["--y" as string]: `${y}%`, ["--s" as string]: `${s}px`, ["--d" as string]: `${i * -0.9}s` }} />)}</div>;
}

export function OrbitField({ home = false, shut }: { home?: boolean; /** The market's calendar has it shut; undefined until read. */ shut?: boolean }) {
  const rings = SEVEN.map((s, i) => {
    const rx = (home ? 330 : 300) + i * (home ? 82 : 150);
    return { s, i, rx, ry: rx * (home ? 0.52 : 0.4), dur: 26 + i * 7 };
  });
  return (<>
    <Sky shut={shut} />
    <div className={"of" + (home ? " of-home" : "")} aria-hidden>
      <div className="of-sys">
        <svg>{rings.map((r) => <path key={r.s} d={ring(r.rx, r.ry)} pathLength={1} style={{ animationDelay: `${r.i * 0.1}s` }} />)}</svg>
        {rings.map((r) => [0, 1, 2].map((k) => (
          <i key={r.s + k} className="of-light"
            style={{ offsetPath: `path("${ring(r.rx, r.ry)}")`, color: tint(r.s), animationDuration: `${r.dur}s`, animationDelay: `${-(r.dur * (k / 3 + r.i * 0.137)).toFixed(2)}s` } as CSSProperties} />
        )))}
      </div>
    </div>
  </>);
}

/** Groups of choices whose chosen one is marked by a single mark that slides (motion.css draws it). */
const GROUPS = ".tabs, .seg, .mk-ranges, .route";
/** Keeps each group's mark under the choice that is `.on`: one observer for the page, so a group
 * need not know of it. Until a group has been measured its choices draw their own mark. */
export function useSlidingMarks() {
  useLayoutEffect(() => {
    const seen = new Set<HTMLElement>();
    const place = (g: HTMLElement) => {
      const on = [...g.children].find((c): c is HTMLElement => c instanceof HTMLElement && c.classList.contains("on"));
      if (!on || !on.offsetWidth) { delete g.dataset.slide; return; }
      for (const [k, v] of [["--mx", on.offsetLeft], ["--my", on.offsetTop], ["--mw", on.offsetWidth], ["--mh", on.offsetHeight]] as const) g.style.setProperty(k, `${v}px`);
      // The first time it is simply there; it slides from then on.
      if (g.dataset.slide === undefined) { g.dataset.slide = ""; requestAnimationFrame(() => { if (g.dataset.slide === "") g.dataset.slide = "on"; }); }
    };
    const ro = new ResizeObserver((all) => all.forEach((e) => place((e.target.matches(GROUPS) ? e.target : e.target.parentElement) as HTMLElement)));
    const take = (el: Element) => {
      for (const g of [...(el.matches(GROUPS) ? [el] : []), ...el.querySelectorAll(GROUPS)] as HTMLElement[]) {
        if (!seen.has(g)) { seen.add(g); ro.observe(g); }
        place(g);
      }
    };
    take(document.body);
    const mo = new MutationObserver((all) => {
      for (const x of all) {
        const t = x.target as HTMLElement;
        if (x.type === "attributes") { if (t.parentElement?.matches(GROUPS)) place(t.parentElement); }
        else {
          if (t.matches?.(GROUPS)) place(t);
          x.addedNodes.forEach((n) => { if (n instanceof HTMLElement) take(n); });
          x.removedNodes.forEach((n) => { if (n instanceof HTMLElement) for (const g of seen) if (!g.isConnected) { ro.unobserve(g); seen.delete(g); } });
        }
      }
    });
    mo.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["class"] });
    return () => { mo.disconnect(); ro.disconnect(); };
  }, []);
}

/** A figure that says when it has changed: up in green, down in red, for a moment. `v` is what is
 * compared; the first one shown is not a change, nor is one of another thing (`of`). */
export function Tick({ v, of = "", children }: { v: number | null | undefined; of?: string; children: ReactNode }) {
  const el = useRef<HTMLSpanElement>(null);
  const was = useRef({ v, of });
  useEffect(() => {
    const p = was.current;
    was.current = { v, of };
    if (v == null || p.v == null || p.of !== of || p.v === v || !moving()) return;
    const up = v > p.v;
    el.current?.animate([{ color: up ? "var(--green)" : "var(--red)", transform: `translateY(${up ? "" : "-"}.18em)`, opacity: 0.5 }, { color: up ? "var(--green)" : "var(--red)", transform: "none", opacity: 1, offset: 0.3 }, {}], { duration: 1100, easing: "ease-out" });
  }, [v, of]);
  return <span className="tick" ref={el}>{children}</span>;
}
