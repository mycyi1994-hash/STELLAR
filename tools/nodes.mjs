// The Chainlink nodes that sign each feed's price, read from the feed's own contract.
//
//   node nodes.mjs          print every feed's nodes, checked against its digest
//
// A feed's contract publishes only a digest of its configuration; the node list itself is in the
// ConfigSet event that made it. The digest is a hash over the chain, the contract, the node list and
// the rest of the configuration, so recomputing it from the event shows that the list is the right
// one, whichever endpoint the event came from.
import { pathToFileURL } from "node:url";
import { decodeAbiParameters, encodeAbiParameters, keccak256, parseAbiParameters, toEventSelector } from "viem";
import { SOURCES } from "./feeds.mjs";
import { aggregator, config, rpc } from "../sdk/src/reports.mjs";

const CONFIG_SET = toEventSelector("ConfigSet(uint32,bytes32,uint64,address[],address[],uint8,bytes,uint64,bytes)");
const hex = (n) => "0x" + n.toString(16);

/** The event that set a contract's present configuration. */
async function configSet(source, address, digest) {
  const find = async (from, to) => {
    const logs = await rpc(source, "eth_getLogs", [{ address, topics: [CONFIG_SET], fromBlock: hex(from), toBlock: hex(to) }]);
    return logs.find((l) => l.data.slice(66, 130) === digest);
  };
  if (source === "index") {
    const [, block] = await details(source, address);
    return find(block, block);
  }
  // On Arbitrum the contract remembers Ethereum's block number. Its endpoint searches ten million
  // blocks at once, so look back from the newest.
  for (let to = Number(await rpc(source, "eth_blockNumber", [])); to > 0; to -= 9_000_000) {
    const log = await find(Math.max(0, to - 9_000_000), to);
    if (log) return log;
  }
}

async function details(source, address) {
  const r = await rpc(source, "eth_call", [{ to: address, data: "0x81ff7048" }, "latest"]);
  return r.slice(2).match(/.{64}/g).map((w) => Number("0x" + w));
}

/** { aggregator, digest, signers, need } of a feed now, all lowercase hex without 0x. */
export async function nodesOf(source, feed) {
  const address = await aggregator(source, feed);
  const { digest } = await config(source, address);
  const log = await configSet(source, address, digest);
  if (!log) throw new Error(`no ConfigSet for ${address}`);
  const shape = "uint32, bytes32, uint64, address[], address[], uint8, bytes, uint64, bytes";
  const [, , count, signers, transmitters, f, onchain, version, offchain] = decodeAbiParameters(parseAbiParameters(shape), log.data);
  const all = encodeAbiParameters(parseAbiParameters("uint256, address, uint64, address[], address[], uint8, bytes, uint64, bytes"), [
    BigInt(SOURCES[source].chain.id),
    address,
    count,
    signers,
    transmitters,
    f,
    onchain,
    version,
    offchain,
  ]);
  // The digest's first two bytes name its version, 1.
  if ("0001" + keccak256(all).slice(6) !== digest) throw new Error(`the node list of ${address} does not match its digest`);
  return { aggregator: address.slice(2), digest, signers: signers.map((s) => s.slice(2).toLowerCase()), need: f + 1 };
}

/** A node list as the contract's `Nodes`, for the Stellar SDK. */
export const toNodes = (n) => {
  const b = (h) => Buffer.from(h, "hex");
  return { aggregator: b(n.aggregator), digest: b(n.digest), signers: n.signers.map(b), need: n.need };
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  for (const source of ["index", "check"])
    for (const f of SOURCES[source].feeds) {
      const n = await nodesOf(source, f.feed);
      console.log(`${SOURCES[source].chain.name.padEnd(13)} ${f.symbol.padEnd(5)} 0x${n.aggregator} ${n.signers.length} nodes, ${n.need} must sign, digest ${n.digest}`);
    }
}
