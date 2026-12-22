// Stellar's signed prices next to what Chainlink's own contracts on Base and Arbitrum say: the same
// round, and the same node list by its configuration digest. All three chains are read from this browser.
import { SOURCES, type SourceKey } from "../../sdk/src/feeds.mjs";
import { aggregator, config, round } from "../../sdk/src/reports.mjs";
import { C, reader } from "./chain";

type Quote = { price: bigint; source_time: bigint };
type Nodes = { aggregator: Uint8Array; digest: Uint8Array; signers: Uint8Array[]; need: number };
export type Compared = { symbol: string; price: number; time: number; samePrice: boolean; sameNodes: boolean; need: number; nodes: number };
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

export async function compare(source: SourceKey): Promise<Compared[]> {
  const { feeds } = SOURCES[source];
  const feed = await reader(source === "index" ? C.primaryFeed : C.checkFeed);
  const quotes: Quote[] = (await feed.quotes({ assets: feeds.map((f) => f.symbol) })).result;
  return Promise.all(
    feeds.map(async ({ symbol, feed: address }, i) => {
      const q = quotes[i];
      const [nodes, contract, newest] = await Promise.all([
        feed.nodes({ asset: symbol }).then((x: { result: Nodes }) => x.result) as Promise<Nodes>,
        aggregator(source, address),
        round(source, address),
      ]);
      const { digest } = await config(source, contract);
      let r = newest;
      // Chainlink may be a round or two ahead.
      for (let n = 0; n < 30 && r.time > Number(q.source_time); n++) r = await round(source, address, r.round - 1n);
      return {
        symbol,
        price: Number(q.price) / 1e8,
        time: Number(q.source_time),
        samePrice: r.price === q.price && r.time === Number(q.source_time),
        sameNodes: hex(nodes.digest) === digest && "0x" + hex(nodes.aggregator) === contract,
        need: nodes.need,
        nodes: nodes.signers.length,
      };
    }),
  );
}
