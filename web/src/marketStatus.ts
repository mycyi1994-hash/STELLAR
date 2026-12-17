import type { Market } from "./chain";

type Snapshot = Pick<Market, "nav" | "pool" | "components">;
export type MarketNotice = {
  state: "open" | "held" | "closed" | "paused";
  title: string;
  detail: string;
};

// nav_info and components are separate reads. Name a stock only if its gap
// agrees with the vault's reading. A newer component list may already differ.
export function marketNotice({ nav, pool, components }: Snapshot, limitBps: number): MarketNotice {
  const limit = (limitBps / 100) + "%";
  const gap = (nav.max_gap_bps / 100).toFixed(2) + "%";
  if (pool.paused || (nav.live && !nav.tradable)) {
    return { state: "paused", title: "Buys paused", detail: "The vault is not accepting new buys." };
  }
  if (nav.state !== 0 || nav.blocked_by === 4) {
    return { state: "closed", title: "US market closed", detail: "Orders wait for a confirmed price after reopening." };
  }
  if (nav.blocked_by === 5) {
    return { state: "held", title: "Orders on hold", detail: "Waiting for a fresh price confirmation." };
  }
  if (nav.blocked_by === 9 && nav.max_gap_bps > limitBps) {
    const stock = components.find(c => c.gap_bps === nav.max_gap_bps);
    const subject = stock ? stock.symbol + " prices" : "Price sources";
    return { state: "held", title: "Orders on hold", detail: subject + " differ by " + gap + ", above the " + limit + " limit." };
  }
  if (!nav.live || !nav.tradable || nav.blocked_by !== 0) {
    return { state: "held", title: "Orders on hold", detail: "Waiting for the price checks to pass." };
  }
  return { state: "open", title: "Price checks passed", detail: "Largest price gap " + gap + " · " + limit + " limit" };
}
