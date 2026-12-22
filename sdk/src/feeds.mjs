// The Chainlink feeds whose signed prices Orbit7 brings to Stellar, all AggregatorV3 with 8 decimals.
// The scripts in tools/ check each feed's on-chain description() before using it. (The third source,
// Binance's stock tokens, is in tools/binance.mjs.)
//
// index: the Coinbase tokenized-stock NAV feeds on Base mainnet, live 24 hours on trading days. The
//   guard's primary source. From Coinbase's public API,
//   https://api.coinbase.com/v1/tokenized-stocks/nav-feeds (nav_feed_address of each token).
// check: the US stock price feeds on Arbitrum One, which move in regular NYSE hours (0.5% deviation,
//   24 h heartbeat). The guard's check source. From Chainlink's feed directory,
//   https://reference-data-directory.vercel.app/feeds-ethereum-mainnet-arbitrum-1.json
//
// rpcs: public endpoints, tried in order. An env variable (Node) puts one's own first.
export const SYMBOLS = ["AAPL", "MSFT", "NVDA", "AMZN", "META", "TSLA", "GOOGL"];

export const SOURCES = {
  index: {
    name: "Chainlink tokenized-stock NAV (Coinbase), Base mainnet",
    chainId: 8453,
    rpcEnv: "BASE_RPC_URL",
    rpcs: ["https://base.drpc.org", "https://mainnet.base.org", "https://base-rpc.publicnode.com", "https://1rpc.io/base"],
    feeds: [
      { symbol: "AAPL", feed: "0x787f13dEa48Db0897CbCDD985de77809D837F988", description: "Coinbase AAPL" },
      { symbol: "MSFT", feed: "0xeB10A6c9aa7E537aEd766C08c35Dae35B321b18c", description: "Coinbase MSFT" },
      { symbol: "NVDA", feed: "0x04689a41629776563E6822F76f2e57D148d28513", description: "Coinbase NVDA" },
      { symbol: "AMZN", feed: "0x06A8E4b3aBB3B7543d8396FB2B763d22820cB295", description: "Coinbase AMZN" },
      { symbol: "META", feed: "0x6526aE6797A76123638b863AeE4dD27Ba4E4b27D", description: "Coinbase META" },
      { symbol: "TSLA", feed: "0xFaf869185383a24F8cb00e27BdA6b63B9905DCb4", description: "Coinbase TSLA" },
      { symbol: "GOOGL", feed: "0x5bF49E0ffA937CE2FfF033c739aD7C634c4D34F2", description: "Coinbase GOOGL" },
    ],
  },
  check: {
    name: "Chainlink US stock price, Arbitrum One",
    chainId: 42161,
    rpcEnv: "ARBITRUM_RPC_URL",
    rpcs: ["https://arb1.arbitrum.io/rpc", "https://arbitrum.drpc.org", "https://arbitrum-one-rpc.publicnode.com"],
    feeds: [
      { symbol: "AAPL", feed: "0x8d0CC5f38f9E802475f2CFf4F9fc7000C2E1557c", description: "AAPL / USD" },
      { symbol: "MSFT", feed: "0xDde33fb9F21739602806580bdd73BAd831DcA867", description: "MSFT / USD" },
      { symbol: "NVDA", feed: "0x4881A4418b5F2460B21d6F08CD5aA0678a7f262F", description: "NVDA / USD" },
      { symbol: "AMZN", feed: "0xd6a77691f071E98Df7217BED98f38ae6d2313EBA", description: "AMZN / USD" },
      { symbol: "META", feed: "0xcd1bd86fDc33080DCF1b5715B6FCe04eC6F85845", description: "META / USD" },
      { symbol: "TSLA", feed: "0x3609baAa0a9b1f0FE4d6CC01884585d0e191C3E3", description: "TSLA / USD" },
      { symbol: "GOOGL", feed: "0x1D1a83331e9D255EB1Aaf75026B60dFD00A252ba", description: "GOOGL / USD" },
    ],
  },
};

/** A source's endpoints, one's own first. */
export function endpoints(source) {
  const own = globalThis.process?.env?.[source.rpcEnv];
  return own ? [own, ...source.rpcs] : source.rpcs;
}
