/** The codes a lending app gets instead of a price (`Error` in contracts/guard). */
const ERRORS: Record<number, string> = {
  4: "MarketClosed",
  5: "StalePrice",
  9: "PriceMismatch",
  14: "BadPrice",
  19: "DollarOffPeg",
  24: "NotTrading",
};
export default ERRORS;
