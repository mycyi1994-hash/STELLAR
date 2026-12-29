// A logo picked from the list flies to its pipe: the same mark, from where it was pressed to where it
// stands in the line. With motion off it is simply there.
import { moving } from "./motion";

export function fly(sym: string) {
  const from = document.querySelector<HTMLElement>(`.mb-asset[data-sym="${sym}"] .logo`);
  if (!from || !moving()) return;
  const a = from.getBoundingClientRect();
  if (!a.width) return;
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const to = document.querySelector<HTMLElement>(`.mb-row[data-sym="${sym}"] .tk-coin`), mark = to?.closest<HTMLElement>(".tk-mark");
    if (!to || !mark) return;
    // Where it will stand: its own way in is not over yet, so the line it stands in is asked.
    const b = to.getBoundingClientRect(), size = to.offsetWidth || b.width;
    const x = b.left + b.width / 2 - (a.left + a.width / 2), y = b.top + b.height / 2 - (a.top + a.height / 2), k = size / a.width;
    const ghost = from.cloneNode(true) as HTMLElement;
    Object.assign(ghost.style, { position: "fixed", left: `${a.left}px`, top: `${a.top}px`, width: `${a.width}px`, height: `${a.height}px`, margin: "0", zIndex: "60", pointerEvents: "none", borderRadius: "50%", boxShadow: "0 14px 26px -8px #0008" });
    ghost.setAttribute("aria-hidden", "true");
    document.body.append(ghost);
    const high = Math.min(-60, y - 50);
    ghost.animate([
      { transform: "none" },
      { transform: `translate(${x * 0.45}px, ${high < y ? Math.min(y * 0.4, 0) - 70 : y * 0.4}px) scale(${1.25 * k})`, offset: 0.5 },
      { transform: `translate(${x}px, ${y}px) scale(${k})` },
    ], { duration: 520, easing: "cubic-bezier(.4, .1, .3, 1)" }).finished.finally(() => ghost.remove());
    mark.animate([{ opacity: 0 }, { opacity: 0, offset: 0.93 }, { opacity: 1 }], { duration: 520 });
  }));
}
