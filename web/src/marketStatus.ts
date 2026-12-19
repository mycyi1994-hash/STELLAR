import type { Market } from "./chain";

type Snapshot = Pick<Market, "nav" | "pool" | "components">;
export type MarketNotice = {
  state: "open" | "held" | "closed" | "paused";
  title: string;
  detail: string;
};

// "Sun 20:00 New York (in 41h)", or null if the clock gave no reopening time.
export function reopening(nextOpen: bigint | number | undefined, now = Date.now() / 1000): string | null {
  const t = Number(nextOpen ?? 0);
  if (!t || t <= now) return null;
  const when = new Date(t * 1000).toLocaleString("en-US", { timeZone: "America/New_York", weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false });
  const h = Math.round((t - now) / 3600);
  return when.replace(",", "") + " New York (in " + (h < 1 ? "under an hour" : h + "h") + ")";
}

/** The US market is closed (weekend, night, holiday), as opposed to the guard holding prices. */
export const isClosed = (nav: Pick<Market["nav"], "state" | "blocked_by">) => nav.state !== 0 || nav.blocked_by === 4;

// nav_info and components are separate reads. Name a stock only if its gap
// agrees with the vault's reading. A newer component list may already differ.
export function marketNotice({ nav, pool, components }: Snapshot, limitBps: number): MarketNotice {
  const limit = (limitBps / 100) + "%";
  const gap = (nav.max_gap_bps / 100).toFixed(2) + "%";
  if (pool.paused || (nav.live && !nav.tradable)) {
    return { state: "paused", title: "Buys paused", detail: "The vault is not accepting new buys." };
  }
  if (isClosed(nav)) {
    const title = nav.state === 2 ? "US market holiday" : nav.state === 3 ? "US market closed early" : "US market closed";
    const opens = reopening(nav.next_open);
    return { state: "closed", title, detail: (opens ? "Opens " + opens + ". " : "") + "Orders wait until then. Practice any hour." };
  }
  if (nav.blocked_by === 20) {
    return { state: "held", title: "Prices stopped", detail: "A price relay changed hands, so the guard stops every price." };
  }
  if (nav.blocked_by === 19) {
    return { state: "held", title: "Orders on hold", detail: "USDC is more than 2% off $1 on Reflector." };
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
  return { state: "open", title: "Prices agree", detail: "Largest price gap " + gap + " · " + limit + " limit" };
}
