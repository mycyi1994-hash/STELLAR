import { lazy, Suspense } from "react";
import { Activity, ArrowLeftRight, Clock3, LoaderCircle, ShieldCheck } from "lucide-react";
import type { StudioProps } from "../Studio";
import { useSection } from "./shared";
import { Boundary } from "../Boundary";
import { StudioHead } from "../ToolRecord";
import "./operations.css";
const Basket = lazy(() => import("./Basket"));
const Quorum = lazy(() => import("./Quorum"));
const Hedge = lazy(() => import("./Hedge"));
const Keeper = lazy(() => import("./Keeper"));
const areas = [
  ["basket", "Reserves", ArrowLeftRight],
  ["quorum", "Price relays", Activity],
  ["hedge", "LP hedge", ShieldCheck],
  ["keeper", "Keeper", Clock3],
] as const;

export default function Operations(props: StudioProps) {
  const active = useSection();
  const section = areas.find(([id]) => id === active) ?? areas[0];
  return (
    <div className="op-panel">
      <StudioHead title="Operations" status={section[0] !== "basket" ? "Recorded on a separate deployment" : undefined} />
      <nav aria-label="Operation type" className="op-nav">
          {areas.map(([id, name, Icon]) => (
            <a key={id} href={"#studio/ops/" + id} aria-current={section[0] === id ? "page" : undefined}>
              <Icon size={15} />
              {name}
            </a>
          ))}
      </nav>
      <Boundary key={section[0]} area={section[0]}>
      <Suspense
        fallback={
          <div className="center-pad">
            <LoaderCircle className="spin-ico" />
          </div>
        }
      >
        {section[0] === "basket" && <Basket key={props.account?.address ?? "guest"} {...props} />}
        {section[0] === "quorum" && <Quorum />}
        {section[0] === "hedge" && <Hedge />}
        {section[0] === "keeper" && <Keeper />}
      </Suspense>
      </Boundary>
    </div>
  );
}
