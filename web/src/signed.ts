// Chainlink's newest signed prices, carried into the user's own transaction (contracts/bundle).
import { SYMBOLS } from "../../sdk/src/feeds.mjs";
import type { FeedReports } from "../../sdk/src/index";
import type { Writers } from "./account";
import { C } from "./units";

const WAIT = 8_000;

/** Signed reports that Stellar does not have yet; none if Base or Arbitrum does not answer in time. */
export async function newerPrices(): Promise<FeedReports[]> {
  try {
    const { Orbit7 } = await import("../../sdk/src/index");
    const late = new Promise<never>((_, no) => setTimeout(() => no(Error("no answer in time")), WAIT));
    return await Promise.race([new Orbit7({ contracts: { primaryFeed: C.primaryFeed, checkFeed: C.checkFeed } }).newer(SYMBOLS), late]);
  } catch (e) {
    console.warn("the newest signed prices could not be read, so the ones on Stellar are used:", e);
    return [];
  }
}

/** `method` of a contract as the user's call, in one transaction with `prices`. Without prices, or if they
 * do not go through (someone else may have posted them meanwhile), the call alone. */
export async function withPrices(w: Writers, user: string, prices: FeedReports[], client: any, contract: string, method: string, args: object) {
  if (prices.length) {
    try {
      const tx = await (await w.at(C.bundle)).call({ user, prices, contract, function: method, args: client.spec.funcArgsToScVals(method, args) });
      void tx.simulationData; // throws if the simulation failed
      return tx;
    } catch (e) {
      console.warn("prices and call together failed, so the call goes alone:", e);
    }
  }
  return client[method](args);
}
