// Which price guard Studio runs on, and how the app says so. Studio is a builder playground,
// deployed separately from the sMAG7 market; its factory record names the guard its vaults read.
import record from "../../deployments/factory-testnet.json";
import { C } from "./chain";

/** Studio's factory record names an older price guard than the live market's, so no vault it made
 *  can be verified against the live guard; the UI says so without asking. Redeploying the factory
 *  onto the live guard (deployments/factory-testnet.json) turns every note below off by itself. */
export const factoryBehind = record.guard !== C.guard;
/** The factory's deploy day: the guard it reads (CCMCGKCG…MJ2C) was deployed the same day, 17 Dec 2026. */
const guardDay = new Date(record.deployedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
/** Studio's own copy, in one place so a redeploy needs no other edit. */
export const STUDIO_GUARD = {
  /** Under the Studio tabs while the factory is behind. */
  banner: `Builder playground, separate from the sMAG7 market. Its factory reads the ${guardDay} price guard, not the live one, and that guard has had no prices since 21 Dec.`,
  /** On a directory row. */
  chip: "Older guard · not verified",
  /** On a vault page. */
  vault: (symbol: string) => `${symbol} reads Studio's ${guardDay} price guard, not the live one, so it is not verified here.`,
  /** When a check is asked for anyway. */
  error: `Studio's factory reads the ${guardDay} price guard, not the live one. No signature requested.`,
};
