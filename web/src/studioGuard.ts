// Which price guard Studio runs on, and how the app says so. Studio is a builder playground,
// deployed separately from the sMAG7 market; its factory record names the guard its vaults read.
import record from "../../deployments/factory-testnet.json";
import example from "../../deployments/factory-example-testnet.json";
import { C } from "./chain";

/** Studio's factory record names an older price guard than the live market's, so no vault it made
 *  can be verified against the live guard; the UI says so without asking. Redeploying the factory
 *  onto the live guard (deployments/factory-testnet.json) turns every note below off by itself. */
export const factoryBehind = record.guard !== C.guard;
/** The recorded sAI vault came from an earlier factory, or from one whose guard is not the live one:
 *  it stays listed as a retired example and is never offered for verification. */
export const exampleRetired = factoryBehind || example.factory !== record.factory;
export const isRetired = (vault: string) => exampleRetired && vault === example.vault;
/** The factory's deploy day: while it is behind, the guard it reads was deployed the same day. */
const guardDay = new Date(record.deployedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
/** Studio's own copy, in one place so a redeploy needs no other edit. */
export const STUDIO_GUARD = {
  /** Under the Studio tabs while the factory is behind. */
  banner: `Builder playground, separate from the sMAG7 market. Its factory reads the ${guardDay} price guard, not the live one.`,
  /** On a directory row. */
  chip: "Older guard · not verified",
  /** The recorded example, once retired: on its row and on its page. */
  retiredTag: "Retired example",
  retiredChip: "Older guard · not verified",
  retired: (symbol: string) => `${symbol} is a retired example on an older price guard. It is kept as a record and is not verified here.`,
  /** On a vault page. */
  vault: (symbol: string) => `${symbol} reads Studio's ${guardDay} price guard, not the live one, so it is not verified here.`,
  /** When a check is asked for anyway. */
  error: `Studio's factory reads the ${guardDay} price guard, not the live one. No signature requested.`,
};
