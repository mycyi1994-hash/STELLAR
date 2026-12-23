// What an app page shows while its code loads: the real header and bottom bar (from the first chunk), and
// two quiet placeholders. No data: the tab's own skeleton replaces this as soon as it runs.
import { Layers, ShieldCheck, TrendingUp, Wallet } from "lucide-react";

const MENU = [
  { id: "market", label: "Trade", icon: <TrendingUp size={20} /> },
  { id: "portfolio", label: "Portfolio", icon: <Wallet size={20} /> },
  { id: "pool", label: "Earn", icon: <Layers size={20} /> },
  { id: "guard", label: "Prices", icon: <ShieldCheck size={20} /> },
];
const TABS = [...MENU, { id: "build", label: "Developers" }];
const current = () => {
  // Same reading as App's tabOf: the first part of the route, in any case.
  const first = location.hash.slice(1).toLowerCase().split("/")[0];
  return TABS.some((t) => t.id === first) ? first : "market";
};

export function AppShell() {
  const tab = current();
  const menu = MENU.map((t) => (
    <button key={t.id} aria-label={t.label} className={tab === t.id ? "on" : ""} aria-current={tab === t.id ? "page" : undefined} onClick={() => { location.hash = t.id; }}>
      {t.icon}
      <span>{t.label}</span>
    </button>
  ));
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
      <main className="view" aria-busy="true">
        <p className="shell-note" role="status">Opening {TABS.find((t) => t.id === tab)!.label}…</p>
        <span className="shell-sk big" />
        <span className="shell-sk" />
      </main>
      <nav className="tabbar" aria-label="Sections">{menu}</nav>
    </div>
  );
}
