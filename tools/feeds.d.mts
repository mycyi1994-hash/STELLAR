import type { Chain, Address } from "viem";
export const SOURCES: Record<
  "index" | "check",
  {
    chain: Chain;
    rpc: string;
    name: string;
    feeds: { symbol: string; feed: Address; description: string }[];
  }
>;
