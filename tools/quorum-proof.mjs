// One-shot quorum exercise. Two disposable testnet accounts, a third signer that
// stays offline, synthetic observations, no interaction with the live deployment.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { Keypair, Networks, Operation, TransactionBuilder, contract, rpc } from "@stellar/stellar-sdk";
import { friendbot, pad } from "./stellar.mjs";
import { SYMBOLS } from "./feeds.mjs";

if (process.argv.length !== 3 || process.argv[2] !== "--send") {
  console.log("node tools/quorum-proof.mjs --send   # isolated testnet contracts, scripted prices");
  process.exit(0);
}
const rpcUrl = "https://soroban-testnet.stellar.org";
const server = new rpc.Server(rpcUrl, { timeout: 30000 });
const networkPassphrase = Networks.TESTNET;
const signers = [Keypair.random(), Keypair.random()];
const publicKeys = [...signers.map(k => k.publicKey()), Keypair.random().publicKey()];
const opts = key => ({
  rpcUrl, networkPassphrase, timeoutInSeconds: 60, publicKey: key.publicKey(),
  signTransaction: contract.basicNodeSigner(key, networkPassphrase).signTransaction, server,
});
const bytes = Object.fromEntries(["clock", "guard", "quorum"].map(k =>
  [k, readFileSync(new URL("../target/wasm32v1-none/release/orbit7_" + k + ".wasm", import.meta.url))]));
const wasm = Object.fromEntries(Object.entries(bytes).map(([k, b]) =>
  [k, createHash("sha256").update(b).digest("hex")]));
const deploymentTransactions = {};
async function upload(key, name) {
  const hash = Buffer.from(wasm[name], "hex");
  const found = await server.getContractWasmByHash(hash).catch(() => null);
  if (found && Buffer.from(found).equals(bytes[name])) return;
  const tx = new TransactionBuilder(await server.getAccount(key.publicKey()), { fee: "10000", networkPassphrase })
    .addOperation(Operation.uploadContractWasm({ wasm: bytes[name] })).setTimeout(120).build();
  const prepared = await server.prepareTransaction(tx);
  prepared.sign(key);
  const sent = await server.sendTransaction(prepared);
  assert.equal(sent.status, "PENDING", "upload " + name);
  assert.equal((await server.pollTransaction(sent.hash, { attempts: 30 })).status, "SUCCESS");
  console.log("Uploaded", name, sent.hash);
}
async function confirmed(tx, label) {
  const sent = await pad(tx).signAndSend();
  const hash = sent.sendTransactionResponse?.hash;
  console.log(label, hash, sent.getTransactionResponse?.status);
  assert.equal(sent.getTransactionResponse?.status, "SUCCESS");
  return { hash, result: sent.result };
}
async function deploy(key, label, name, args = null) {
  const tx = await contract.Client.deploy(args, { ...opts(key), wasmHash: wasm[name] });
  const { hash, result } = await confirmed(tx, label);
  deploymentTransactions[label] = hash;
  return result.options.contractId;
}
async function proof() {
  await Promise.all(signers.map(k => friendbot(k.publicKey())));
  console.log("Two temporary test accounts funded");
  const [a, b] = signers;
  await Promise.all([upload(a, "quorum"), upload(b, "clock")]);
  const relay = (key, name) => deploy(key, name, "quorum", {
    cfg: { source: "Scripted test: " + name, symbols: SYMBOLS, signers: publicKeys },
  });
  const [indexRelay, checkRelay] = await Promise.all([relay(a, "indexRelay"), relay(b, "checkRelay")]);
  const [clock] = await Promise.all([deploy(a, "clock", "clock"), upload(b, "guard")]);
  const guard = await deploy(b, "guard", "guard", {
    cfg: { clock, primary: indexRelay, check: checkRelay, max_gap_bps: 300, max_age: 300n, check_max_age: 172800n },
  });
  const contracts = { indexRelay, checkRelay, guard, clock };
  const source = async (id, key) => contract.Client.from({ ...opts(key), contractId: id });
  const [first, second, guardClient] = await Promise.all([
    Promise.all([source(indexRelay, a), source(indexRelay, b)]),
    Promise.all([source(checkRelay, b), source(checkRelay, a)]),
    source(guard, a),
  ]);
  const observed_at = (await first[0].health()).result.as_of;
  const snapshots = [10000000000n, 10050000000n].map(price => SYMBOLS.map((asset, i) => ({
    asset, price: price + BigInt(i) * 100000000n, source_time: observed_at, round: 1n,
  })));
  const feeds = [first, second];
  const transactions = [[], []];
  for (let i = 0; i < 2; i++) {
    // Each stage uses A and B exactly once. Wait for both before reusing either
    // account to avoid racing sequence numbers on asymmetric RPC connections.
    await Promise.all(feeds.map(async (clients, j) => {
      const signer = publicKeys[(i + j) % 2];
      const tx = await clients[i].post({ signer, observed_at, posts: snapshots[j] });
      const { hash, result } = await confirmed(tx, ["index","check"][j] + " vote " + (i + 1));
      transactions[j].push(hash);
      assert.equal(result, i === 1);
    }));
  }
  const [index, check] = await Promise.all(feeds.map(async (clients, j) => {
    const h = (await clients[0].health()).result;
    assert.equal(h.participants, 3);
    assert.equal(h.last_seen[2], 0n);
    assert.equal(h.confirmed_at, observed_at);
    return { transactions: transactions[j], participants: h.participants, confirmedAt: Number(h.confirmed_at) };
  }));
  const v = (await guardClient.verdict({ assets: SYMBOLS })).result;
  assert.ok(v.reason === 0 || v.reason === 4);
  const proof = {
    network: "testnet", scripted: true, observedAt: new Date().toISOString(),
    signers: publicKeys, contracts, wasm, deploymentTransactions, feeds: { index, check },
    verdict: { reason: v.reason, maxGapBps: v.max_gap_bps },
  };
  writeFileSync(new URL("../deployments/quorum-proof.json", import.meta.url), JSON.stringify(proof, null, 2) + "\n");
  console.log("Verified on testnet", proof.verdict);
}
proof().catch(error => {
  console.error(error.message?.slice(0, 500), error.stack?.split("\n").filter(l => l.includes("quorum-proof")).join("\n"));
  process.exitCode = 1;
});
