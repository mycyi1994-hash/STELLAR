// The seven Coinbase tokenized-stock NAV feeds on Base mainnet (Chainlink AggregatorV3, 8 decimals).
// Source: Coinbase's public API, https://api.coinbase.com/v1/tokenized-stocks/nav-feeds
// (nav_feed_address of each token). The relayer checks each feed's on-chain description() against
// `description` before it posts anything.
export const FEEDS = [
  { symbol: "AAPL", feed: "0x787f13dEa48Db0897CbCDD985de77809D837F988", description: "Coinbase AAPL" },
  { symbol: "MSFT", feed: "0xeB10A6c9aa7E537aEd766C08c35Dae35B321b18c", description: "Coinbase MSFT" },
  { symbol: "NVDA", feed: "0x04689a41629776563E6822F76f2e57D148d28513", description: "Coinbase NVDA" },
  { symbol: "AMZN", feed: "0x06A8E4b3aBB3B7543d8396FB2B763d22820cB295", description: "Coinbase AMZN" },
  { symbol: "META", feed: "0x6526aE6797A76123638b863AeE4dD27Ba4E4b27D", description: "Coinbase META" },
  { symbol: "TSLA", feed: "0xFaf869185383a24F8cb00e27BdA6b63B9905DCb4", description: "Coinbase TSLA" },
  { symbol: "GOOGL", feed: "0x5bF49E0ffA937CE2FfF033c739aD7C634c4D34F2", description: "Coinbase GOOGL" },
];
