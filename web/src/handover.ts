// Practice → Market hand-over. Practice records what was practised; Market reads it once, picks the
// same amount, brings its order card into view and pulses the create button. Session storage only:
// nothing leaves the tab, and nothing is created without the user's own tap (a passkey needs one).
import { RefObject, useEffect } from "react";

const INTENT = "orbit7.intent";
const PRACTICED = "orbit7.practiced";
/** An intent older than this is ignored (the user wandered off and came back later). */
const FRESH_MS = 10 * 60_000;
export const PRESETS = [25, 50, 100, 250];

export type Intent = { create: boolean; amount: number; at: number };

/** The account button's label. Market's Onboard and BuyBar use the same words (keep them identical). */
export const passkeys = () =>
  typeof window !== "undefined" && !!window.PublicKeyCredential && window.isSecureContext &&
  !/^(?:\d+\.){3}\d+$/.test(window.location.hostname) && !window.location.hostname.includes(":");
export const createLabel = () => (passkeys() ? "Continue with passkey" : "Create account");
/** Developer tools (an account whose key lives in this browser) show only with `?dev` in the address. */
export const devTools = () => typeof location !== "undefined" && new URLSearchParams(location.search).has("dev");

export function saveIntent(create: boolean, amount: number) {
  try {
    sessionStorage.setItem(INTENT, JSON.stringify({ create, amount, at: Date.now() }));
  } catch {
    /* storage blocked: Market opens with its defaults */
  }
}

export function peekIntent(): Intent | null {
  try {
    const i = JSON.parse(sessionStorage.getItem(INTENT) ?? "null") as Intent | null;
    if (!i || !PRESETS.includes(i.amount) || !(Date.now() - i.at < FRESH_MS)) return null;
    return i;
  } catch {
    return null;
  }
}

/** Market's starting amount: the practised preset, else $100. */
export const intentAmount = () => String(peekIntent()?.amount ?? 100);

export function markPracticed() {
  try {
    sessionStorage.setItem(PRACTICED, "1");
  } catch {
    /* ignore */
  }
}
export function practiced() {
  try {
    return sessionStorage.getItem(PRACTICED) === "1";
  } catch {
    return false;
  }
}

/** Market's order card: on the first mount after Practice, scroll it into view and pulse its main
 * button once. The intent is cleared only once the scroll runs (StrictMode mounts twice in dev). */
export function useHandover(card: RefObject<HTMLElement | null>) {
  useEffect(() => {
    if (!peekIntent()) return;
    let timer = 0;
    const frame = requestAnimationFrame(() => {
      try {
        sessionStorage.removeItem(INTENT);
      } catch {
        /* ignore */
      }
      const el = card.current;
      if (!el) return;
      const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
      el.scrollIntoView({ behavior: still ? "auto" : "smooth", block: "center" });
      const cta = el.querySelector<HTMLElement>(".cta");
      if (!cta) return;
      cta.classList.add("handover");
      timer = window.setTimeout(() => cta.classList.remove("handover"), 1400);
    });
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [card]);
}
