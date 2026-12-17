import { lazy, ReactNode, Suspense, useEffect, useState } from "react";
import { Boundary } from "./Boundary";
import { Activity, Blocks, FileCheck2, Code2, FlaskConical, Scale, LoaderCircle } from "lucide-react";
import type { Market } from "./chain";
import type { Account } from "./account";
import "./studio.css";
import "./studioPolish.css";

const Factory = lazy(() => import("./Factory"));
const Lab = lazy(() => import("./Lab"));
const Risk = lazy(() => import("./Risk"));
const Playground = lazy(() => import("./Playground"));
const Proof = lazy(() => import("./Proof"));
const Operations = lazy(() => import("./operations"));
const pages = [
  ["factory", "Factory", Blocks],
  ["lab", "Demo lab", FlaskConical],
  ["risk", "LP risk", Scale],
  ["sdk", "API", Code2],
  ["ops", "Ops", Activity],
  ["proof", "Proof", FileCheck2],
] as const;
function current() {
  const page = location.hash.split("/")[1];
  return pages.find(([id]) => id === page)?.[0] ?? "factory";
}
export type StudioProps = { market: Market | null; account: Account | null; onboard: ReactNode };

export default function Studio(props: StudioProps) {
  const [page, select] = useState(current);
  useEffect(() => {
    function onChange() {
      select(current());
      window.scrollTo(0, 0);
    }
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  return (
    <main className="view o7-studio">
      <nav aria-label="Studio tools" className="o7-switch">
        {pages.map(([id, name, Icon]) => (
          <a key={id} href={"#studio/" + id} aria-current={page === id ? "page" : undefined}>
            <Icon size={16} />
            {name}
          </a>
        ))}
      </nav>
      <Boundary key={page} area={page}>
      <Suspense
        fallback={
          <div className="center-pad" role="status">
            <LoaderCircle className="spin-ico" aria-label="Loading" />
          </div>
        }
      >
        {page === "factory" && <Factory {...props} />}
        {page === "lab" && <Lab />}
        {page === "risk" && <Risk snap={props.market} />}
        {page === "sdk" && <Playground />}
        {page === "ops" && <Operations {...props} />}
        {page === "proof" && <Proof market={props.market} />}
      </Suspense>
      </Boundary>
    </main>
  );
}
