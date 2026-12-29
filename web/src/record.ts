// What the relayers did, as tools/uptime.mjs counts it from Horizon (web/public/uptime.json), and how
// its numbers are written. No imports, so the tests can read it.

export type SourceRecord = { contract: string; confirmations: number; open_minutes: number; fresh_pct: number | null; longest_wait_s: number };
export type Uptime = {
  generated: string;
  from: string;
  sources: { primary: SourceRecord; check: SourceRecord; witness: SourceRecord };
  enough_for_a_price: { open_minutes: number; pct: number | null };
  hours?: Hours;
};
/** Hour by hour from `from` (unix seconds): the percent of its open minutes that had a price for all seven, null with none open. */
export type Hours = { from: number; pct: (number | null)[] };

/** The file's contents if they have the shape this page shows, else null (the card is then left out). */
export function asUptime(x: unknown): Uptime | null {
  const u = x as Partial<Uptime> | null;
  const row = (r?: SourceRecord) => !!r && typeof r.confirmations === "number" && typeof r.longest_wait_s === "number";
  if (!u || typeof u.from !== "string" || typeof u.generated !== "string" || !u.enough_for_a_price) return null;
  if (!u.sources || !row(u.sources.primary) || !row(u.sources.check) || !row(u.sources.witness)) return null;
  // The hours came later: a file without them, or with others, still has its totals.
  const h = u.hours;
  if (h && !(typeof h.from === "number" && Array.isArray(h.pct) && h.pct.every((v) => v === null || typeof v === "number"))) return { ...(u as Uptime), hours: undefined };
  return u as Uptime;
}

/** A share of minutes, never rounded up: 99.96 reads "99.9%", and only a full record reads "100%".
 *  A source with no open minutes yet has none ("–"). */
export function pctText(pct: number | null | undefined) {
  if (pct === null || pct === undefined || !Number.isFinite(pct)) return "–";
  const tenths = Math.floor(pct * 10 + 1e-6) / 10;
  return `${tenths % 1 === 0 ? tenths.toFixed(0) : tenths.toFixed(1)}%`;
}

/** The longest gap between two confirmations while the market was open. None on record reads "–". */
export function waitText(s: number, openMinutes: number) {
  if (!openMinutes) return "–";
  s = Math.max(0, Math.round(s));
  if (s < 60) return `${s}\u00a0s`;
  if (s < 3600) return s % 60 ? `${Math.floor(s / 60)}\u00a0min\u00a0${s % 60}\u00a0s` : `${s / 60}\u00a0min`;
  const m = Math.floor((s % 3600) / 60);
  return m ? `${Math.floor(s / 3600)}\u00a0h\u00a0${m}\u00a0min` : `${Math.floor(s / 3600)}\u00a0h`;
}

/** "22 Dec, 05:48 UTC": the record's first minute. */
export function sinceText(from: string) {
  const d = new Date(from);
  const day = d.toLocaleDateString("en-GB", { timeZone: "UTC", day: "numeric", month: "short" }).replace(/ /g, "\u00a0");
  const time = d.toLocaleTimeString("en-GB", { timeZone: "UTC", hour: "2-digit", minute: "2-digit", hour12: false });
  return `${day},\u00a0${time}\u00a0UTC`;
}
