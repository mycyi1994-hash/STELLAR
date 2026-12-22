// Light or dark: the viewer's own choice, kept in localStorage; until they choose, the system setting.
// The inline script in index.html applies the same rule before the first paint.
import { useSyncExternalStore } from "react";
import { Moon, Sun } from "lucide-react";

export type Theme = "light" | "dark";
const KEY = "orbit7-theme";
const subs = new Set<() => void>();

const system = matchMedia("(prefers-color-scheme: dark)");
let session: Theme | null = null; // the choice when storage is blocked

function chosen(): Theme | null {
  try {
    const t = localStorage.getItem(KEY);
    if (t === "dark" || t === "light") return t;
  } catch {
    /* storage blocked */
  }
  return session;
}
const read = (): Theme => chosen() ?? (system.matches ? "dark" : "light");
system.addEventListener("change", () => {
  if (chosen()) return;
  applyTheme();
  subs.forEach((f) => f());
});
export function applyTheme(t: Theme = read()) {
  document.documentElement.dataset.theme = t;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", t === "dark" ? "#0a0c10" : "#f7f6f2");
}
export function setTheme(t: Theme) {
  session = t;
  try {
    localStorage.setItem(KEY, t);
  } catch {
    /* private mode: the choice lasts for this page only */
  }
  applyTheme(t);
  subs.forEach((f) => f());
}
export function useTheme(): Theme {
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => (document.documentElement.dataset.theme === "dark" ? "dark" : "light"),
  );
}

/** Two-icon switch, as on most product sites: sun for light, moon for dark. */
export function ThemeToggle() {
  const t = useTheme();
  return (
    <div className="theme-toggle" role="group" aria-label="Colour theme">
      <button aria-pressed={t === "light"} aria-label="Light theme" onClick={() => setTheme("light")}><Sun size={15} /></button>
      <button aria-pressed={t === "dark"} aria-label="Dark theme" onClick={() => setTheme("dark")}><Moon size={15} /></button>
    </div>
  );
}
