import { lazy, ReactNode, Suspense, useEffect, useState } from "react";
import { Boundary } from "./Boundary";
import { Blocks, FileCheck2, Code2, FlaskConical, LoaderCircle } from "lucide-react";
import type { Market } from "./chain";
import type { Account } from "./account";
import { records } from "./ToolRecord";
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
  ["proof", "Proof", FileCheck2, "proof", ["proof"]],
] as const;
type Page = "factory" | "sdk" | "lab" | "risk" | "proof";
const pages: readonly string[] = tabs.flatMap((t) => t[4]);
const tabOf = (page: Page) => tabs.find((t) => (t[4] as readonly string[]).includes(page))!;

/** Old links keep landing: #studio/ops/<tool> was Operations; its tools are now Proof records. */
function redirect() {
  const [root, page, sub] = location.hash.split("/");
  // The Early close record now lives only as its Guard lab scenario.
  if (root === "#studio" && page === "proof" && sub === "close") return history.replaceState(history.state, "", "#studio/lab");
  if (root !== "#studio" || page !== "ops") return;
  const id = records.some(([key]) => key === sub) ? sub : records[0][0];
  history.replaceState(history.state, "", "#studio/proof/" + id);
}
function current(): Page {
  redirect();
  const page = location.hash.split("/")[1];
  return (pages.includes(page) ? page : "factory") as Page;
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
  useEffect(() => {
    let last = "";
    function onChange() {
      if (!location.hash.startsWith("#studio")) return;
      const id = current();
      select(id);
      const [, , sub, symbol] = location.hash.split("/");
      let title: string = tabOf(id)[1];
      if (id === "lab") title = "Guard lab";
      if (id === "risk") title = "LP risk";
      if (id === "proof") title = records.find(([key]) => key === sub)?.[1] ?? "Proof";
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
          <a key={id} href={"#studio/" + href} aria-current={active === id ? "page" : undefined}>
            <Icon size={16} />
            {name}
          </a>
        ))}
      </nav>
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
