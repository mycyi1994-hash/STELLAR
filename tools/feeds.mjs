// The feeds of sdk/src/feeds.mjs, with viem's description of the chain each source is on.
import { arbitrum, base } from "viem/chains";
import { SOURCES as FEEDS } from "../sdk/src/feeds.mjs";

export { SYMBOLS, endpoints } from "../sdk/src/feeds.mjs";
export const SOURCES = { index: { ...FEEDS.index, chain: base }, check: { ...FEEDS.check, chain: arbitrum } };
