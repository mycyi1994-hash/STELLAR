// What an app tab shows while its code loads: the real header and tab bar (from the first chunk), and
// two quiet placeholders. No data: the tab's own skeleton replaces this as soon as it runs.
import { Layers, Shapes, ShieldCheck, TrendingUp, Wallet } from "lucide-react";

const TABS = [
  { id: "market", label: "Market", icon: <TrendingUp size={20} /> },
  { id: "portfolio", label: "Portfolio", icon: <Wallet size={20} /> },
  { id: "guard", label: "Guard", icon: <ShieldCheck size={20} /> },
  { id: "pool", label: "Pool", icon: <Layers size={20} /> },
  { id: "studio", label: "Studio", icon: <Shapes size={20} /> },
];
const current = () => {
  const h = location.hash;
  if (h.startsWith("#studio")) return "studio";
  const t = TABS.find((x) => h === `#${x.id}` || h.startsWith(`#${x.id}/`));
  return t ? t.id : "market";
};

export function AppShell() {
  const tab = current();
  const items = TABS.map((t) => (
    <button key={t.id} aria-label={t.label} className={tab === t.id ? "on" : ""} aria-current={tab === t.id ? "page" : undefined} onClick={() => { location.hash = t.id; }}>
      {t.icon}
      <span>{t.label}</span>
    </button>
  ));
  return (
    <div className="app app-shell" data-tab={tab}>
      <header className="top">
        <a className="brand" href="./" aria-label="Orbit7">
          <img src="./logo.svg" alt="" width={28} height={28} />
          <span>Orbit7</span>
        </a>
        <nav className="tabs" aria-label="Sections">{items}</nav>
        <div className="top-end"><span className="market-network"><span />Testnet</span></div>
      </header>
      <main className="view" aria-busy="true">
        <p className="shell-note" role="status">Opening {TABS.find((t) => t.id === tab)!.label}…</p>
        <span className="shell-sk big" />
        <span className="shell-sk" />
      </main>
      <nav className="tabbar" aria-label="Sections">{items}</nav>
    </div>
  );
}
