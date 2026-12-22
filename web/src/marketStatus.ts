import type { Market } from "./units";

type Snapshot = Pick<Market, "nav" | "pool" | "components">;
export type MarketNotice = {
  state: "open" | "held" | "closed" | "paused";
  title: string;
  detail: string;
};

/** Time left until `t`, in the app's one duration style: "1d 12h", "5h 20m" or "45m". */
export function until(t: number, now: number) {
  let s = Math.max(0, t - now);
  let d = Math.floor(s / 86400);
  s -= d * 86400;
  let h = Math.floor(s / 3600);
  let m = Math.ceil((s - h * 3600) / 60);
  if (m === 60) [h, m] = [h + 1, 0];
  if (h === 24) [d, h] = [d + 1, 0];
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${m}m`;
  return `${m}m`;
}

/** The app's one clock: New York time, 24 h. "Sun 20:00 New York", or with date "Dec 19, 16:00 New York". */
export function nyTime(t: number, opts: { date?: boolean } = {}) {
  const d = new Date(t * 1000);
  const time = d.toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", hour12: false }).replace(/^24:/, "00:");
  const day = opts.date
    ? d.toLocaleDateString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric" }) + ","
    : d.toLocaleDateString("en-US", { timeZone: "America/New_York", weekday: "short" });
  return day + " " + time + " New York";
}

// "Sun 20:00 New York (in 1d 12h)", or null if the clock gave no reopening time.
export function reopening(nextOpen: bigint | number | undefined, now = Date.now() / 1000): string | null {
  const t = Number(nextOpen ?? 0);
  if (!t || t <= now) return null;
  return nyTime(t) + " (in " + until(t, now) + ")";
}

/** The US market is closed (weekend, night, holiday), as opposed to the guard holding prices. */
export const isClosed = (nav: Pick<Market["nav"], "state" | "blocked_by">) => nav.state !== 0 || nav.blocked_by === 4;

/** How long the vault keeps an order from being cancelled once it could fill. */
export const CANCEL_LOCK = 900;
/** The vault refuses a cancel (`OrderReady`) while the guard accepts prices and the order could have
 * filled for less than 15 minutes: it is about to fill. Prices held or market closed: cancel any time.
 * The vault also restarts the 15 minutes at a reopening, which is not in nav_info: it then refuses. */
export const cancelLocked = (nav: Pick<Market["nav"], "live" | "state" | "blocked_by">, placedAt: number, now: number, fillDelay: number) =>
  nav.live && !isClosed(nav) && now < placedAt + fillDelay + CANCEL_LOCK;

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
    return { state: "closed", title, detail: opens ? "Opens " + opens + "." : "" };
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
