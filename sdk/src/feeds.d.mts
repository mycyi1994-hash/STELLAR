export type SourceKey = "index" | "check";
export type FeedSource = {
  name: string;
  chainId: number;
  rpcEnv: string;
  rpcs: string[];
  feeds: { symbol: string; feed: `0x${string}`; description: string }[];
};
export const SOURCES: Record<SourceKey, FeedSource>;
export const SYMBOLS: string[];
export function endpoints(source: FeedSource): string[];
