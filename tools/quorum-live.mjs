// End-to-end proof on Stellar testnet using separate local processes, real
// Chainlink rounds and a deliberately stopped third process. No persistent keys.
import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { readFileSync, writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { Keypair, Networks, Operation, TransactionBuilder, contract, rpc } from "@stellar/stellar-sdk";
import { client, friendbot, pad } from "./stellar.mjs";
import { SOURCES, SYMBOLS } from "./feeds.mjs";
import { summarize } from "./quorum.mjs";

if (process.argv.length !== 3 || process.argv[2] !== "--send") {
  console.log("node tools/quorum-live.mjs --send   # testnet only, separate temporary deployment");
  process.exit(0);
}

const rpcUrl = "https://soroban-testnet.stellar.org";
const server = new rpc.Server(rpcUrl, { timeout: 30000 });
const networkPassphrase = Networks.TESTNET;
const deployer = Keypair.random();
const opts = {
  networkPassphrase,
  rpcUrl,
  server,
  publicKey: deployer.publicKey(),
  signTransaction: contract.basicNodeSigner(deployer, networkPassphrase).signTransaction,
};
const keys = ["index", "check"];
const bytes = Object.fromEntries(
  ["quorum", "clock", "guard"].map((name) => [
    name,
    readFileSync(new URL("../target/wasm32v1-none/release/orbit7_" + name + ".wasm", import.meta.url)),
  ]),
);
const wasm = Object.fromEntries(
  Object.entries(bytes).map(([name, b]) => [name, createHash("sha256").update(b).digest("hex")]),
);
const startedAt = new Date().toISOString();
const snapshotPath = new URL("../deployments/quorum-live.json", import.meta.url);
const manifestPath = new URL("../deployments/quorum-live-manifest.json", import.meta.url);
const deploymentTransactions = {};
const write = (path, doc) =>
  writeFileSync(path, JSON.stringify(doc, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2) + "\n");
async function publish(name) {
  const installed = await server.getContractWasmByHash(Buffer.from(wasm[name], "hex")).catch(() => null);
  if (installed && Buffer.from(installed).equals(bytes[name])) return;
  const tx = new TransactionBuilder(await server.getAccount(deployer.publicKey()), {
    networkPassphrase,
    fee: "10000",
  })
    .addOperation(Operation.uploadContractWasm({ wasm: bytes[name] }))
    .setTimeout(90)
    .build();
  const ready = await server.prepareTransaction(tx);
  ready.sign(deployer);
  const sent = await server.sendTransaction(ready);
  assert.equal(sent.status, "PENDING");
  assert.equal((await server.pollTransaction(sent.hash, { attempts: 30 })).status, "SUCCESS");
}
async function deploy(name, code, args) {
  const tx = await contract.Client.deploy(args, { ...opts, wasmHash: wasm[code] });
  const sent = await pad(tx).signAndSend();
  assert.equal(sent.getTransactionResponse?.status, "SUCCESS");
  deploymentTransactions[name] = sent.sendTransactionResponse.hash;
  const id = sent.result.options.contractId;
  console.log(name, id);
  return id;
}
async function setup(signers) {
  for (const name of Object.keys(bytes)) await publish(name);
  const relay = (key) =>
    deploy(key + "Relay", "quorum", { cfg: { signers, symbols: SYMBOLS, source: SOURCES[key].name } });
  const indexRelay = await relay("index");
  const checkRelay = await relay("check");
  const clock = await deploy("clock", "clock", null);
  const guard = {
    clock,
    primary: indexRelay,
    check: checkRelay,
    max_age: 300,
    check_max_age: 172800,
    max_gap_bps: 300,
  };
  const guardId = await deploy("guard", "guard", { cfg: { ...guard, max_age: 300n, check_max_age: 172800n } });
  const contracts = { indexRelay, checkRelay, clock, guard: guardId };
  const d = {
    network: "testnet",
    rpcUrl,
    passphrase: networkPassphrase,
    signers,
    contracts,
    guard,
    deployedAt: new Date().toISOString(),
    quorumSha256: wasm.quorum,
    wasm,
    deploymentTransactions,
  };
  return d;
}

function worker() {
  const child = fork(new URL("./quorum-live-worker.mjs", import.meta.url), [], {
    env: {
      ...Object.fromEntries(
        [
          "PATH",
          "NODE_EXTRA_CA_CERTS",
          "NODE_USE_ENV_PROXY",
          "HTTPS_PROXY",
          "HTTP_PROXY",
          "NO_PROXY",
          "https_proxy",
          "http_proxy",
          "no_proxy",
        ]
          .filter((k) => process.env[k])
          .map((k) => [k, process.env[k]]),
      ),
    },
  });
  function ask(action, data = {}) {
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        child.kill();
        finish({ error: "Worker timeout" });
      }, 120000);
      const ended = () => finish({ error: "Worker stopped" });
      function finish({ error, result }) {
        clearTimeout(timeout);
        child.off("exit", ended);
        child.off("message", finish);
        if (error) reject(new Error(error));
        else resolve(result);
      }
      child.once("exit", ended);
      child.once("message", finish);
      child.send({ action, ...data });
    });
  }
  async function stop() {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const ended = once(child, "exit");
    child.kill("SIGTERM");
    await ended;
  }
  return { ask, stop };
}
async function main() {
  const ops = [worker(), worker(), worker()];
  let record, manifest;
  try {
    const [signers] = await Promise.all([
      Promise.all(ops.map((o) => o.ask("fund"))),
      friendbot(deployer.publicKey()),
    ]);
    console.log("Funded testnet signers");
    const d = (manifest = await setup(signers));
    const readers = Object.fromEntries(
      await Promise.all(keys.map(async (k) => [k, await client(d, d.contracts[k + "Relay"])])),
    );
    const guard = await client(d, d.contracts.guard, deployer.secret());
    await Promise.all(ops.map(async (o, i) => assert.equal(await o.ask("prepare", { deployment: d }), i)));
    console.log("Three workers verified both Chainlink feed descriptions and network IDs");
    async function phase(name, workers, prior) {
      const votes = [],
        feeds = {};
      for (const source of keys) {
        let success = false;
        for (let pass = 0; pass < 4 && !success; pass++) {
          const used = new Set(votes.filter((v) => v.source === source).map((v) => v.signer));
          const startHealth = (await readers[source].health()).result;
          if (used.size < workers.length || startHealth.confirmed_at === 0n || prior) {
            await Promise.all(
              workers.map(async (i, n) => {
                await sleep(n * 7000);
                try {
                  const vote = await ops[i].ask("post", { source });
                  console.log(name, source, i, vote.tx, vote.confirmed);
                  votes.push(vote);
                  used.add(i);
                } catch (e) {
                  console.log("Retryable vote error", source, i, e.message);
                }
              }),
            );
          }
          const h = (await readers[source].health()).result;
          success =
            used.size === workers.length &&
            Number(h.confirmed_at) > (prior?.feeds[source].confirmedAt ?? 0) &&
            (!prior || (h.participants === 3 && Number(h.last_seen[2]) === prior.feeds[source].lastSeen[2]));
          if (success) {
            const q = (await readers[source].quotes({ assets: SYMBOLS })).result;
            const r = summarize(h, signers, d.guard.max_age);
            assert.equal(r.confirmation, "fresh");
            feeds[source] = {
              participants: h.participants,
              confirmedAt: Number(h.confirmed_at),
              lastSeen: h.last_seen.map(Number),
              observedMinutes: r.observedMinutes,
              confirmedMinutes: r.confirmedMinutes,
              participationPct: r.operators.map((o) => o.participationPct),
              confirmationPct: r.confirmationPct,
              quotes: q.map((v, i) => ({
                symbol: SYMBOLS[i],
                round: v.round.toString(),
                price: v.price.toString(),
                sourceTime: Number(v.source_time),
              })),
            };
          }
        }
        if (!success) throw Error("Cannot obtain a fresh majority for " + source);
      }
      const tx = await guard.verdict({ assets: SYMBOLS });
      const sent = await tx.signAndSend({ force: true });
      assert.equal(sent.getTransactionResponse?.status, "SUCCESS");
      const v = sent.result;
      const verdict = {
        reason: v.reason,
        maxGapBps: v.max_gap_bps,
        tx: sent.sendTransactionResponse.hash,
        ledger: sent.getTransactionResponse.ledger,
        oldestConfirmed: Number(v.oldest_confirmed),
      };
      console.log(name, JSON.stringify(verdict));
      return { name, workers, votes, feeds, verdict };
    }
    const first = await phase("all-online", [0, 1, 2]);
    await ops[2].stop();
    console.log("Stopped worker C. Waiting out the 45-second contract vote window.");
    const last = Math.max(...keys.map((key) => first.feeds[key].lastSeen[2]));
    while (Number((await readers.index.health()).result.as_of) <= last + 45) await sleep(5000);
    const replay = await phase("failover", [0, 1], first);
    record = {
      network: "testnet",
      scripted: false,
      startedAt,
      contracts: d.contracts,
      signers,
      phases: [first, replay],
    };
  } finally {
    await Promise.all(ops.map((o) => o.stop()));
  }
  write(manifestPath, manifest);
  write(snapshotPath, { ...record, workersStopped: true, stoppedAt: new Date().toISOString() });
  console.log("All workers stopped, recorded public deployment and receipts.");
}
main().catch((e) => {
  console.error(
    e.message.slice(0, 300).replace(/S[A-Z2-7]{55}/g, "[redacted]"),
    e.stack
      ?.split("\n")
      .filter((s) => s.includes("quorum-live.mjs"))
      .join("\n"),
  );
  process.exitCode = 1;
});
