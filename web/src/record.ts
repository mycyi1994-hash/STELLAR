// What the relayers did, as tools/uptime.mjs counts it from Horizon (web/public/uptime.json), and how
// its numbers are written. No imports, so the tests can read it.

export type SourceRecord = { contract: string; confirmations: number; open_minutes: number; fresh_pct: number | null; longest_wait_s: number };
export type Uptime = {
  generated: string;
  from: string;
  sources: { primary: SourceRecord; check: SourceRecord; witness: SourceRecord };
  enough_for_a_price: { open_minutes: number; pct: number | null };
};

/** The file's contents if they have the shape this page shows, else null (the card is then left out). */
export function asUptime(x: unknown): Uptime | null {
  const u = x as Partial<Uptime> | null;
  const row = (r?: SourceRecord) => !!r && typeof r.confirmations === "number" && typeof r.longest_wait_s === "number";
  if (!u || typeof u.from !== "string" || typeof u.generated !== "string" || !u.enough_for_a_price) return null;
  if (!u.sources || !row(u.sources.primary) || !row(u.sources.check) || !row(u.sources.witness)) return null;
  return u as Uptime;
}

/** A share of minutes, never rounded up: 99.96 reads "99.9%", and only a full record reads "100%".
 *  A source with no open minutes yet has none ("–"). */
export function pctText(pct: number | null | undefined) {
  if (pct === null || pct === undefined || !Number.isFinite(pct)) return "–";
  const tenths = Math.floor(pct * 10 + 1e-6) / 10;
  return `${tenths % 1 === 0 ? tenths.toFixed(0) : tenths.toFixed(1)}%`;
}

/** How long the record runs, in its two largest units: "3 d 4 h", "2 h 8 min", "40 min". */
export function spanText(from: string, to: string) {
  const min = Math.max(0, Math.floor((Date.parse(to) - Date.parse(from)) / 60_000));
  const [d, h, m] = [Math.floor(min / 1440), Math.floor((min % 1440) / 60), min % 60];
  if (d) return h ? `${d}\u00a0d\u00a0${h}\u00a0h` : `${d}\u00a0d`;
  if (h) return m ? `${h}\u00a0h\u00a0${m}\u00a0min` : `${h}\u00a0h`;
  return `${m}\u00a0min`;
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
