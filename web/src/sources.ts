// The names and numbers every tab says the same way. No imports, so the tests can read it.

/** Source names in the guard's order: 0 primary, 1 witness, 2 check, 3 none. The short form, for a
 *  row under a heading that already carries the full name. */
export const SOURCE = ["Coinbase", "Binance", "Arbitrum", "—"] as const;
/** The same sources as every heading names them, on every tab: who signs, and which feed. */
export const SOURCE_NAME = ["Chainlink (Coinbase feed)", "Binance", "Chainlink (Arbitrum feed)", "—"] as const;
/** Dollars a stock must trade on Binance in an hour for its price there to count (FLOOR_USD in
 *  tools/binance.mjs, the floor the Witness contract was deployed with). */
export const FLOOR_USD = 250;
/** The hours the guard calls open, said once wherever a page says the market is open. */
export const HOURS = "Sunday 20:00 to Friday 20:00 New York, holidays out";
