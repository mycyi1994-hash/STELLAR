/** What SignedFeed answers a report it does not take (`Error` in contracts/signed). Its numbers are
 *  its own: 4 is NotANode here and MarketClosed in the guard, so every message names the contract. */
const ERRORS: Record<number, string> = {
  2: "UnknownAsset",
  3: "WrongFeed",
  4: "NotANode",
  5: "TooFewNodes",
  6: "Malformed",
  7: "BadPrice",
  8: "FromTheFuture",
};
export default ERRORS;
