// What an app tab shows while its code loads: the real header and tab bar (from the first chunk), and
// two quiet placeholders. No data: the tab's own skeleton replaces this as soon as it runs.
import { Fragment } from "react";
import { Code2, Layers, ShieldCheck, TrendingUp, Wallet } from "lucide-react";

const TABS = [
  { id: "guard", label: "Guard", icon: <ShieldCheck size={20} /> },
  { id: "build", label: "Build", icon: <Code2 size={20} /> },
  { id: "market", label: "Index", icon: <TrendingUp size={20} /> },
  { id: "portfolio", label: "Portfolio", icon: <Wallet size={20} /> },
  { id: "pool", label: "Pool", icon: <Layers size={20} /> },
];
const current = () => {
  // Same reading as App's tabOf: the first part of the route, in any case.
  const first = location.hash.slice(1).toLowerCase().split("/")[0];
  return TABS.some((t) => t.id === first) ? first : "guard";
};

export function AppShell() {
  const tab = current();
  const items = (demo: boolean) => TABS.map((t) => (
    <Fragment key={t.id}>
    {demo && t.id === "guard" && <span className="tabs-for" aria-hidden>For lenders</span>}
    {demo && t.id === "market" && <span className="tabs-demo" aria-hidden>Demo app</span>}
    <button aria-label={t.label} className={tab === t.id ? "on" : ""} aria-current={tab === t.id ? "page" : undefined} onClick={() => { location.hash = t.id; }}>
      {t.icon}
      <span>{t.label}</span>
    </button>
    </Fragment>
  ));
  return (
    <div className="app app-shell" data-tab={tab}>
      <header className="top">
        <a className="brand" href="./" aria-label="Orbit7 home">
          <img src="./logo.svg" alt="" width={28} height={28} />
          <span>Orbit7<small className="brand-half">{tab === "guard" || tab === "build" ? "For lenders" : "Demo app"}</small></span>
        </a>
        <nav className="tabs" aria-label="Sections">{items(true)}</nav>
        <div className="top-end"><span className="market-network"><span />Testnet<em>· no real money</em></span></div>
      </header>
      <main className="view" aria-busy="true">
        <p className="shell-note" role="status">Opening {TABS.find((t) => t.id === tab)!.label}…</p>
        <span className="shell-sk big" />
        <span className="shell-sk" />
      </main>
      <nav className="tabbar" aria-label="Sections">{items(false)}</nav>
    </div>
  );
}
