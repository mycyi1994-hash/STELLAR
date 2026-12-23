// What an app page shows while its code loads: the real header and bottom bar (from the first chunk), and
// two quiet placeholders. No data: the tab's own skeleton replaces this as soon as it runs.
import { Code2, LayoutGrid, ShieldCheck } from "lucide-react";

const TABS = [
  { id: "guard", label: "Guard" },
  { id: "build", label: "Build" },
  { id: "market", label: "Index" },
  { id: "portfolio", label: "Portfolio" },
  { id: "pool", label: "Pool" },
];
const DEMO = TABS.slice(2);
const MENU = [
  { id: "guard", label: "Guard", icon: <ShieldCheck size={20} /> },
  { id: "build", label: "Build", icon: <Code2 size={20} /> },
  { id: "market", label: "Demo", icon: <LayoutGrid size={20} /> },
];
const current = () => {
  // Same reading as App's tabOf: the first part of the route, in any case.
  const first = location.hash.slice(1).toLowerCase().split("/")[0];
  return TABS.some((t) => t.id === first) ? first : "guard";
};

export function AppShell() {
  const tab = current();
  const demo = DEMO.some((d) => d.id === tab);
  const menu = MENU.map((t) => {
    const on = t.id === "market" ? demo : tab === t.id;
    return (
      <button key={t.id} aria-label={t.label} className={on ? "on" : ""} aria-current={on ? "page" : undefined} onClick={() => { location.hash = t.id; }}>
        {t.icon}
        <span>{t.label}</span>
      </button>
    );
  });
  return (
    <div className="app app-shell" data-tab={tab}>
      <header className="top">
        <a className="brand" href="./" aria-label="Orbit7 home">
          <img src="./logo.svg" alt="" width={28} height={28} />
          <span>Orbit7</span>
        </a>
        <nav className="tabs" aria-label="Sections">{menu}</nav>
        <div className="top-end" />
      </header>
      {demo && (
        <nav className="subtabs" aria-label="Demo">
          {DEMO.map((t) => (
            <button key={t.id} aria-label={t.label} className={tab === t.id ? "on" : ""} aria-current={tab === t.id ? "page" : undefined} onClick={() => { location.hash = t.id; }}>{t.label}</button>
          ))}
        </nav>
      )}
      <main className="view" aria-busy="true">
        <p className="shell-note" role="status">Opening {TABS.find((t) => t.id === tab)!.label}…</p>
        <span className="shell-sk big" />
        <span className="shell-sk" />
      </main>
      <nav className="tabbar" aria-label="Sections">{menu}</nav>
    </div>
  );
}
