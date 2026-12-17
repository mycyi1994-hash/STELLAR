import { createPublicClient, http, parseAbi } from "viem";
import { SOURCES } from "../../tools/feeds.mjs";
import { C, DEPLOY, reader } from "./chain";

const abi = parseAbi([
  "function getRoundData(uint80) view returns (uint80, int256, uint256, uint256, uint80)",
  "function decimals() view returns (uint8)",
  "function description() view returns (string)",
]);
type Quote = { price: bigint; source_time: bigint; round: bigint; checked_at: bigint };

// Read the exact rounds stored on Stellar. A newer latestRoundData() price is not evidence
// for or against a particular report. This is a comparison of public RPCs, not a signature.
export async function audit(key: "index" | "check") {
  const source = SOURCES[key];
  const symbols = DEPLOY.config.components;
  if (source.feeds.map((f) => f.symbol).join() !== symbols.join()) throw Error("Unexpected symbol order");
  const relay = await reader(key === "index" ? C.indexRelay : C.checkRelay);
  const prices: Quote[] = (await relay.quotes({ assets: symbols })).result;
  if (prices.length !== symbols.length) throw Error("Incomplete feed");
  const evm = createPublicClient({
    chain: source.chain,
    transport: http(source.rpc, { timeout: 8000, retryCount: 0 }),
  });
  if ((await evm.getChainId()) !== source.chain.id) throw Error("Wrong chain");
  const calls = source.feeds
    .map(
      ({ feed: address }, i) =>
        [
          { address, abi, functionName: "getRoundData", args: [prices[i].round] },
          { address, abi, functionName: "decimals" },
          { address, abi, functionName: "description" },
        ] as const,
    )
    .flat();
  const data = await evm.multicall({ contracts: calls, allowFailure: false, batchSize: 0 });
  return source.feeds.map(({ symbol, description }, i) => {
    const [round, value, , time] = data[i * 3] as readonly bigint[];
    const q = prices[i];
    const matches =
      data[i * 3 + 1] === 8 &&
      data[i * 3 + 2] === description &&
      round === q.round &&
      q.price === value &&
      value > 0n &&
      time === q.source_time &&
      time > 0n;
    return {
      symbol,
      matches,
      round: q.round.toString(),
      source: Number(q.source_time),
      confirmed: Number(q.checked_at),
    };
  });
}
