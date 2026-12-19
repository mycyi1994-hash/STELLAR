// Light or dark, chosen per browser. Light is the default; the choice is kept in localStorage.
import { useSyncExternalStore } from "react";
import { Moon, Sun } from "lucide-react";

export type Theme = "light" | "dark";
const KEY = "orbit7-theme";
const subs = new Set<() => void>();

function read(): Theme {
  try {
    return localStorage.getItem(KEY) === "dark" ? "dark" : "light";
  } catch {
    return "light";
  }
}
export function applyTheme(t: Theme = read()) {
  document.documentElement.dataset.theme = t;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", t === "dark" ? "#0a0c10" : "#f7f6f2");
}
export function setTheme(t: Theme) {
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
