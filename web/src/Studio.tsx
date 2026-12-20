import { lazy, ReactNode, Suspense, useEffect, useState } from "react";
import { Boundary } from "./Boundary";
import { Blocks, FileCheck2, Code2, FlaskConical, LoaderCircle } from "lucide-react";
import type { Market } from "./chain";
import type { Account } from "./account";
import { records } from "./ToolRecord";
import { factoryBehind, STUDIO_GUARD } from "./studioGuard";
import "./studio.css";

const Factory = lazy(() => import("./Factory"));
const Lab = lazy(() => import("./Lab"));
const Risk = lazy(() => import("./Risk"));
const Playground = lazy(() => import("./Playground"));
// A linked Proof record (#studio/proof/<id>) arrives with the page, in one paint.
const Proof = lazy(() => import("./Proof").then((m) => m.preload(location.hash.split("/")[2]).then(() => m, () => m)));

// Four tabs. Each tab's label is its page's h1, word for word.
// A tab owns one or more route segments: #studio/<segment>/…
const tabs = [
  ["build", "Build", Blocks, "factory", ["factory"]],
  ["sdk", "API", Code2, "sdk", ["sdk"]],
  ["sim", "Simulate", FlaskConical, "lab", ["lab", "risk"]],
  ["proof", "Proof center", FileCheck2, "proof", ["proof"]],
] as const;
type Page = "factory" | "sdk" | "lab" | "risk" | "proof";
const pages: readonly string[] = tabs.flatMap((t) => t[4]);
const tabOf = (page: Page) => tabs.find((t) => (t[4] as readonly string[]).includes(page))!;

/** Old links keep landing: #studio/ops/<tool> was Operations; its tools are now Proof records. */
function redirect() {
  const [root, page, sub] = location.hash.split("/");
  // The Early close record now lives only as its Guard lab scenario.
  if (root === "#studio" && page === "proof" && sub === "close") return history.replaceState(history.state, "", "#studio/lab/early");
  if (root !== "#studio" || page !== "ops") return;
  const id = records.some(([key]) => key === sub) ? sub : records[0][0];
  history.replaceState(history.state, "", "#studio/proof/" + id);
}
function current(): Page {
  redirect();
  // "#Studio/SDK/" reads as "#studio/sdk"; a page Studio does not have lands on Build, not on an error.
  const tidy = location.hash.replace(/\/+$/, "");
  const [root, seg, ...rest] = tidy.split("/");
  const page = (seg ?? "").toLowerCase();
  if (!pages.includes(page)) {
    if (location.hash !== "#studio/factory") history.replaceState(history.state, "", "#studio/factory");
    return "factory";
  }
  const clean = [root.toLowerCase(), page, ...rest].join("/");
  if (clean !== location.hash) history.replaceState(history.state, "", clean);
  return page as Page;
}
// Simulate opens the tool you used last (Guard lab or LP risk), for this tab session.
const simKey = "orbit7.studio.sim";
function lastSim(): string {
  try {
    return sessionStorage.getItem(simKey) === "risk" ? "risk" : "lab";
  } catch {
    return "lab";
  }
}
export type StudioProps = { market: Market | null; account: Account | null; onboard: ReactNode;
  /** The app's market read failed outright (not just slow). */
  down?: boolean };

/** Simulate's two tools, as one segmented control under the page title. */
function SimSwitch({ page }: { page: Page }) {
  return (
    <nav className="st-sub" aria-label="Simulator">
      {([["lab", "Guard lab"], ["risk", "LP risk"]] as const).map(([id, name]) => (
        <a key={id} href={"#studio/" + id} aria-current={page === id ? "page" : undefined}>
          {name}
        </a>
      ))}
    </nav>
  );
}

export default function Studio(props: StudioProps) {
  const [page, select] = useState(current);
  const [hash, setHash] = useState(() => location.hash);
  useEffect(() => {
    let last = "";
    function onChange() {
      if (!location.hash.startsWith("#studio")) return;
      const id = current();
      select(id);
      setHash(location.hash);
      if (id === "lab" || id === "risk") {
        try {
          sessionStorage.setItem(simKey, id);
        } catch {
          /* optional */
        }
      }
      const [, , sub, symbol] = location.hash.split("/");
      let title: string = tabOf(id)[1];
      if (id === "lab") title = "Guard lab";
      if (id === "risk") title = "LP risk";
      if (id === "proof") title = records.find(([key]) => key === sub)?.[1] ?? "Proof center";
      if (id === "factory" && sub === "explore") title = "Vault directory";
      if (id === "factory" && symbol && /^[a-zA-Z0-9_]{1,32}$/.test(symbol)) title = symbol;
      document.title = title + " · Studio · Orbit7";
      // Opening a Proof record keeps the reader where they are; every other move starts at the top.
      if (!(last === "proof" && id === "proof")) window.scrollTo(0, 0);
      last = id;
    }
    onChange();
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  const active = tabOf(page)[0];
  const sim = <SimSwitch page={page} />;
  return (
    <main className="view o7-studio">
      <nav aria-label="Studio tools" className="o7-switch">
        {tabs.map(([id, name, Icon, href]) => (
          <a
            key={id}
            href={"#studio/" + (id === "sim" ? lastSim() : href)}
            // "page" only on the tab's own page; on a page below it (directory, a vault) the tab is the section
            aria-current={active === id ? (id !== "build" || hash === "#studio/factory" ? "page" : "true") : undefined}
          >
            <Icon size={16} aria-hidden />
            {name === "Proof center" ? <span>Proof<span className="st-tab-more"> center</span></span> : name}
          </a>
        ))}
      </nav>
      {/* Build makes vaults with Studio's factory, which reads an older guard: say so there, so they are
          never read as the live market's. API, Simulate and Proof center read the live guard, so not there. */}
      {factoryBehind && page === "factory" && <p className="st-guard-note" role="note">{STUDIO_GUARD.banner}</p>}
      <Boundary key={page} area={page}>
        <Suspense
          fallback={
            <div className="center-pad st-wait" role="status">
              <LoaderCircle className="spin-ico" aria-label="Loading" />
            </div>
          }
        >
          {page === "factory" && <Factory {...props} />}
          {page === "lab" && <Lab switcher={sim} />}
          {page === "risk" && <Risk snap={props.market} switcher={sim} />}
          {page === "sdk" && <Playground />}
          {page === "proof" && <Proof {...props} />}
        </Suspense>
      </Boundary>
    </main>
  );
}
