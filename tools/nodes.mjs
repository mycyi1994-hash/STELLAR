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
import { aggregator, config, round, rpc, signedReport, toContract } from "../sdk/src/reports.mjs";
import { send } from "./stellar.mjs";

export const CONFIG_SET = toEventSelector("ConfigSet(uint32,bytes32,uint64,address[],address[],uint8,bytes,uint64,bytes)");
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

/**
 * What a ConfigSet event of a feed's contract configured, in lowercase hex without 0x:
 * nodes   { chain, aggregator, count, digest, signers, need }, the contract's `Nodes`
 * config  the bytes the digest is a hash of, which `replace_nodes` takes
 */
export function configured(source, address, log) {
  const shape = "uint32, bytes32, uint64, address[], address[], uint8, bytes, uint64, bytes";
  const [, digest, count, signers, transmitters, f, onchain, version, offchain] = decodeAbiParameters(parseAbiParameters(shape), log.data);
  const chain = SOURCES[source].chain.id;
  const all = encodeAbiParameters(parseAbiParameters("uint256, address, uint64, address[], address[], uint8, bytes, uint64, bytes"), [
    BigInt(chain),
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
  if ("0x0001" + keccak256(all).slice(6) !== digest) throw new Error(`the node list of ${address} does not match its digest`);
  const nodes = {
    chain,
    aggregator: address.slice(2),
    count: Number(count),
    digest: digest.slice(2),
    signers: signers.map((s) => s.slice(2).toLowerCase()),
    need: f + 1,
  };
  return { nodes, config: all.slice(2) };
}

/** A feed's configuration now, as `configured` gives it. */
export async function configurationOf(source, feed) {
  const address = await aggregator(source, feed);
  const { digest } = await config(source, address);
  const log = await configSet(source, address, digest);
  if (!log) throw new Error(`no ConfigSet for ${address}`);
  return configured(source, address, log);
}

/** A feed's nodes now. */
export const nodesOf = async (source, feed) => (await configurationOf(source, feed)).nodes;

/** A node list as the contract's `Nodes`, for the Stellar SDK. */
export const toNodes = (n) => {
  const b = (h) => Buffer.from(h, "hex");
  return { chain: BigInt(n.chain), aggregator: b(n.aggregator), count: BigInt(n.count), digest: b(n.digest), signers: n.signers.map(b), need: n.need };
};

/** The contract's `Nodes` back in the form above. */
export const fromNodes = (n) => {
  const h = (b) => Buffer.from(b).toString("hex");
  return { chain: Number(n.chain), aggregator: h(n.aggregator), count: Number(n.count), digest: h(n.digest), signers: n.signers.map(h), need: n.need };
};

/** Whether the present nodes can show the change themselves (`replace_nodes`): the same contract, a later
 *  configuration whose reports carry enough signatures, and more of them still in it than must sign. With
 *  just enough, a round that exactly those signed would take longer to come than an announcement does. */
export const provable = (present, live) =>
  live.chain === present.chain &&
  live.aggregator === present.aggregator &&
  live.count > present.count &&
  live.need >= present.need &&
  live.signers.filter((s) => present.signers.includes(s)).length > present.need;

/**
 * Show a feed that Chainlink replaced a stock's nodes: the new configuration and a report under it that
 * the feed's present nodes signed. A round in which a new node signed is no proof, so this tries the
 * newest `rounds`. Returns the transaction, or null if none of them will do.
 */
export async function handOver(feed, source, { feed: proxy, symbol }, configuration, rounds = 10) {
  let r = await round(source, proxy);
  for (let i = 0; i < rounds; i++) {
    const tx = await feed.replace_nodes({ config: Buffer.from(configuration, "hex"), report: toContract(symbol, await signedReport(source, proxy, r)) });
    if (!tx.simulation?.error) return send(tx);
    r = await round(source, proxy, r.round - 1n);
  }
  return null;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  for (const source of ["index", "check"])
    for (const f of SOURCES[source].feeds) {
      const n = await nodesOf(source, f.feed);
      console.log(`${SOURCES[source].chain.name.padEnd(13)} ${f.symbol.padEnd(5)} 0x${n.aggregator} ${n.signers.length} nodes, ${n.need} must sign, digest ${n.digest}`);
    }
}
