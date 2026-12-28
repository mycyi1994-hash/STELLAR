// A change of nodes that really happened: on 18 June 2026 Chainlink replaced one of the ten nodes of
// all seven Arbitrum feeds.
//
//   node rotation.mjs          fetch it and write replays/rotation.json, which the contract tests use
//   node rotation.mjs --show   deploy a feed with the nodes of the day before and give it the change, on
//                              testnet, from a throwaway account. Writes deployments/rotation-testnet.json
//
// For each stock: the nodes before (`before`), the bytes of the new configuration (`config`), the
// nodes it names (`after`), and the first report made under it. `replace_nodes` in contracts/signed
// takes `config` and `report` and needs nothing else.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { Keypair, contract, rpc as stellarRpc } from "@stellar/stellar-sdk";
import { keccak256, recoverAddress } from "viem";
import { SOURCES } from "./feeds.mjs";
import { CONFIG_SET, configured, fromNodes, toNodes } from "./nodes.mjs";
import { NEW_TRANSMISSION, aggregator, contents, reportIn, rpc, toContract } from "../sdk/src/reports.mjs";
import { BID } from "./fee.mjs";
import { deployed, deployment, explorer, friendbot, send } from "./stellar.mjs";

const file = new URL("../replays/rotation.json", import.meta.url);
const hex = (n) => "0x" + n.toString(16);
// Arbitrum's endpoint searches ten million blocks at once. All this happened early in 2026.
const [START, END, SPAN] = [396_000_000, 479_000_000, 9_000_000];
const logs = (address, topic, [from, to]) => rpc("check", "eth_getLogs", [{ address, topics: [topic], fromBlock: hex(from), toBlock: hex(to) }]);

async function fetchAll() {
  const out = {};
  for (const f of SOURCES.check.feeds) {
    const address = await aggregator("check", f.feed);
    const found = [];
    for (let from = START; from < END; from += SPAN) found.push(...(await logs(address, CONFIG_SET, [from, from + SPAN - 1])));
    const [first, second] = found;
    const { nodes: before } = configured("check", address, first);
    const { nodes: after, config } = configured("check", address, second);
    const block = Number(second.blockNumber);
    const [next] = await logs(address, NEW_TRANSMISSION, [block, block + 1_000_000]);
    const { input } = await rpc("check", "eth_getTransactionByHash", [next.transactionHash]);
    const signed = reportIn(input);
    const { price, time } = contents(signed.report);
    const at = Number((await rpc("check", "eth_getBlockByNumber", [second.blockNumber, false])).timestamp);
    const report = { asset: f.symbol, context: signed.context, report: signed.report, signatures: signed.signatures, price: String(price), time, tx: next.transactionHash };
    out[f.symbol] = { at, tx: second.transactionHash, before, after, config, report };
    const joined = after.signers.filter((s) => !before.signers.includes(s)).length;
    console.log(f.symbol.padEnd(5), new Date(at * 1000).toISOString(), `configuration ${after.count}, ${joined} new node, first report ${time - at} s later at $${Number(price) / 1e8}`);
  }
  writeFileSync(file, JSON.stringify(out, null, 1) + "\n");
}

/** How many of `signers` signed a report. */
async function signedBy(signers, r) {
  const hash = keccak256(`${keccak256(`0x${r.report}`)}${r.context}`);
  const who = await Promise.all(r.signatures.map((s) => recoverAddress({ hash, signature: `0x${s.slice(0, 128)}${(parseInt(s.slice(128), 16) + 27).toString(16)}` })));
  return who.filter((a) => signers.includes(a.slice(2).toLowerCase())).length;
}

async function show() {
  const all = JSON.parse(readFileSync(file, "utf8"));
  const d = deployment();
  const kp = Keypair.random();
  await friendbot(kp.publicKey());
  const code = await new stellarRpc.Server(d.rpcUrl).getContractWasmByContractId(d.contracts.checkFeed);
  const opts = { fee: BID, rpcUrl: d.rpcUrl, networkPassphrase: d.passphrase, publicKey: kp.publicKey(), signTransaction: contract.basicNodeSigner(kp, d.passphrase).signTransaction };
  const feeds = Object.entries(all).map(([asset, x]) => ({ asset, nodes: toNodes(x.before) }));
  // The watcher is the same throwaway key, and never used: nothing here is announced or confirmed.
  const args = { source: "Chainlink on Arbitrum, with its nodes of 17 June 2026", feeds, watchers: [kp.publicKey()] };
  const feed = await deployed(await contract.Client.deploy(args, { ...opts, wasmHash: createHash("sha256").update(code).digest("hex") }));
  const steps = [];
  for (const [asset, x] of Object.entries(all)) {
    const tx = await send(await feed.replace_nodes({ config: Buffer.from(x.config, "hex"), report: toContract(asset, x.report) }));
    const ok = JSON.stringify(fromNodes((await feed.nodes({ asset })).result)) === JSON.stringify(x.after);
    const signed_by_old = await signedBy(x.before.signers, x.report);
    steps.push({ asset, signed_by_old, needed: x.before.need, ok, tx });
    console.log(`${ok ? "ok " : "BAD"} ${asset.padEnd(5)} ${signed_by_old} of the old nodes signed, ${x.before.need} needed  ${explorer(tx)}`);
  }
  const record = { ranAt: new Date().toISOString(), scripted: true, account: kp.publicKey(), feed: feed.options.contractId, steps };
  writeFileSync(new URL("../deployments/rotation-testnet.json", import.meta.url), JSON.stringify(record, null, 2) + "\n");
  process.exitCode = steps.every((s) => s.ok) ? 0 : 1;
}

await (process.argv.includes("--show") ? show() : fetchAll());
