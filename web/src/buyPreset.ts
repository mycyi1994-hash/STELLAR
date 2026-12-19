// The buy amount the home page's order card hands to the Market ticket. Home saves the chosen preset
// when the visitor follows the card's button; the app reads it once, then forgets it.
export const BUY_PRESETS = [25, 50, 100, 250] as const;
export const BUY_DEFAULT = 100;
const KEY = "orbit7.buy";

export function saveBuyPreset(usd: number) {
  try {
    sessionStorage.setItem(KEY, String(usd));
  } catch {
    /* storage blocked: the ticket starts at its default */
  }
}

/** The amount Home chose, as the ticket's text value, or null. Read once: the key is removed after
 * this render (a second read in the same render, as React's strict mode does, sees the same value). */
export function readBuyPreset(): string | null {
  try {
    const v = sessionStorage.getItem(KEY);
    if (v !== null) setTimeout(() => { try { sessionStorage.removeItem(KEY); } catch { /* blocked */ } }, 0);
    return v && (BUY_PRESETS as readonly number[]).includes(Number(v)) ? v : null;
  } catch {
    return null;
  }
}
