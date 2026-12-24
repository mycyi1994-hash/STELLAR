import { ChevronRight, Moon, ShieldAlert, ShieldCheck } from "lucide-react";
import type { MarketNotice } from "./marketStatus";

/** Keyboard users reach the ticket in one step: the chart, ranges, status and seven stocks come
 * first in the page order. Shown only while focused; its words come from CSS (`.skip-trade`), so
 * the page's text stays the same. */
export function SkipToTrade() {
  const go = () => {
    const tab = document.querySelector<HTMLElement>(".ticket [role=tab][aria-selected=true], .ticket .cta, .card.order .order-btn");
    if (!tab) return;
    tab.focus({ preventScroll: true });
    tab.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  };
  return <button className="skip-trade" aria-label="Skip to trade" onClick={go} />;
}

export function IndexName() {
  return (
    <div className="index-name">
      <img src="./smag7.svg" width="44" height="44" alt="" />
      <div>
        <h1>Magnificent 7 · sMAG7</h1>
      </div>
    </div>
  );
}

/** The market state in one row: its title and a chevron to the Guard tab. A closed market's opening
 * time is not repeated here; a hold keeps its reason. */
export function GuardNotice({ notice, onOpen }: { notice: MarketNotice; onOpen: () => void }) {
  const Icon = notice.state === "open" ? ShieldCheck : notice.state === "closed" ? Moon : ShieldAlert;
  const why = notice.state === "held" || notice.state === "paused" ? notice.detail : "";
  return (
    <div className={"mk-status " + notice.state}>
      <button className={"market-check " + notice.state} onClick={onOpen} aria-label={notice.title + " · View guard"}>
        <i className="mk-status-ico"><Icon size={18} /></i>
        <span aria-live="polite"><b>{notice.title}</b>{why && <span>{why}</span>}</span>
        <ChevronRight size={17} />
      </button>
    </div>
  );
}
