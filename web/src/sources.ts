// The names and numbers every tab says the same way. No imports, so the tests can read it.

/** Source names in the guard's order: 0 primary, 1 witness, 2 check, 3 none. The short form, for a
 *  row under a heading that already carries the full name. */
export const SOURCE = ["Coinbase", "Binance", "Arbitrum", "—"] as const;
/** The same sources as every heading names them, on every tab: who signs, and which feed. */
export const SOURCE_NAME = ["Chainlink (Coinbase feed)", "Binance", "Chainlink (Arbitrum feed)", "—"] as const;
