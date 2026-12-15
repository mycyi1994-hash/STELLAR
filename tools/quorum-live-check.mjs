// Compare the recorded two-phase exercise against Stellar transactions and
// historical Chainlink rounds. Read-only. Does not require a signing key.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { Address, rpc, scValToNative } from "@stellar/stellar-sdk";
import { AGG_ABI, checkFeeds, clientFor } from "./chainlink.mjs";
import { SOURCES, SYMBOLS } from "./feeds.mjs";
import { openRelays, validateDeployment, verifyGuard } from "./quorum.mjs";

const sources = ["index", "check"];
const txPattern = /^[a-f0-9]{64}$/;
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const ids = (a) => a.map((v) => Number(v));
export function checkRecording(record, manifest) {
  validateDeployment(manifest);
  assert.equal(record.network, "testnet");
  assert.equal(record.scripted, false);
  assert.equal(record.workersStopped, true);
  assert.deepEqual(record.contracts, manifest.contracts);
  assert.deepEqual(record.signers, manifest.signers);
  assert.deepEqual(
    record.phases.map((p) => p.name),
    ["all-online", "failover"],
  );
  assert.ok(Date.parse(record.stoppedAt) > Date.parse(record.startedAt));
  const [online, failover] = record.phases;
  const txs = new Set();
  const unique = (tx) => {
    assert.match(tx, txPattern);
    assert(!txs.has(tx));
    txs.add(tx);
  };
  assert.deepEqual(online.workers, [0, 1, 2]);
  assert.deepEqual(failover.workers, [0, 1]);
  for (const phase of record.phases) {
    for (const v of phase.votes) {
      unique(v.tx);
      assert(sources.includes(v.source));
      assert(phase.workers.includes(v.signer));
      assert(v.ledger < phase.verdict.ledger);
      assert.equal(typeof v.confirmed, "boolean");
    }
    for (const key of sources) {
      const f = phase.feeds[key];
      const votes = phase.votes.filter((v) => v.source === key);
      assert.deepEqual([...new Set(votes.map((v) => v.signer))].sort(), phase.workers);
      assert(votes.some((v) => v.confirmed));
      assert([3, 5, 6, 7].includes(f.participants));
      assert.deepEqual(
        f.quotes.map((q) => q.symbol),
        SYMBOLS,
      );
      for (const q of f.quotes) {
        assert(BigInt(q.price) > 0n && BigInt(q.round) > 0n);
        assert(Number.isSafeInteger(q.sourceTime) && q.sourceTime > 0);
      }
      for (const i of phase.workers)
        assert.equal(Math.max(...votes.filter((v) => v.signer === i).map((v) => v.observedAt)), f.lastSeen[i]);
      assert.equal(f.participationPct.length, 3);
      assert(f.participationPct.every((x) => x > 0 && x <= 100));
      assert(f.confirmedMinutes > 0 && f.confirmedMinutes <= f.observedMinutes);
    }
    unique(phase.verdict.tx);
    assert.equal(phase.verdict.oldestConfirmed, Math.min(...sources.map((k) => phase.feeds[k].confirmedAt)));
    const maxGap = phase.feeds.index.quotes.reduce((max, q, i) => {
      const ref = BigInt(phase.feeds.check.quotes[i].price);
      const diff = BigInt(q.price) - ref;
      return Math.max(max, Number(((diff < 0n ? -diff : diff) * 10000n) / ref));
    }, 0);
    assert.equal(phase.verdict.maxGapBps, maxGap);
  }
  const cutoff = Math.max(...sources.map((k) => online.feeds[k].lastSeen[2])) + 45;
  assert(failover.votes.every((v) => v.observedAt > cutoff));
  for (const key of sources) {
    const first = online.feeds[key],
      last = failover.feeds[key];
    assert.equal(last.participants, 3);
    assert.equal(last.lastSeen[2], first.lastSeen[2]);
    assert(last.confirmedAt > first.confirmedAt && last.confirmedAt > cutoff);
  }
}
async function chainlink(phases, key) {
  const source = SOURCES[key],
    evm = clientFor(source);
  assert.equal(await evm.getChainId(), source.chain.id);
  await checkFeeds(evm, source.feeds);
  const quotes = phases.flatMap((p) => p.feeds[key].quotes);
  const rows = await evm.multicall({
    contracts: quotes.map((q, i) => ({
      address: source.feeds[i % SYMBOLS.length].feed,
      abi: AGG_ABI,
      functionName: "getRoundData",
      args: [BigInt(q.round)],
    })),
    allowFailure: false,
  });
  for (const [i, q] of quotes.entries()) {
    const [id, price, , timestamp] = rows[i];
    assert.equal(id, BigInt(q.round));
    assert.equal(price, BigInt(q.price));
    assert.equal(timestamp, BigInt(q.sourceTime));
  }
  console.log(key, quotes.length, "historical feed values and timestamps match chain", source.chain.id);
}
async function invocation(server, item, target, method) {
  const tx = await server.getTransaction(item.tx);
  assert.equal(tx.status, "SUCCESS", "Missing or failed receipt " + item.tx + " (check testnet retention)");
  assert.equal(tx.txHash, item.tx);
  assert.equal(tx.ledger, item.ledger);
  const ops = tx.envelopeXdr.v1.tx.operations;
  assert.equal(ops.length, 1);
  const fn = ops[0].body.value.hostFunction.value;
  assert.equal(Address.fromScAddress(fn.contractAddress).toString(), target);
  assert.equal(fn.functionName.toString(), method);
  return {
    args: fn.args.map((a) => scValToNative(a)),
    result: scValToNative(tx.returnValue),
    at: Number(tx.createdAt),
  };
}
async function checkPhase(server, record, phase) {
  const { contracts } = record;
  const votes = await Promise.all(
    phase.votes.map(async (v) => {
      const { args, result, at } = await invocation(server, v, contracts[v.source + "Relay"], "post");
      assert.equal(args[0], record.signers[v.signer]);
      assert.equal(Number(args[1]), v.observedAt);
      assert.equal(result, v.confirmed);
      assert(at >= v.observedAt && at - v.observedAt <= 45);
      return {
        ...v,
        posts: args[2].map((p) => ({
          symbol: p.asset,
          round: String(p.round),
          price: String(p.price),
          sourceTime: Number(p.source_time),
        })),
      };
    }),
  );
  for (const key of sources) {
    const feed = phase.feeds[key];
    const chosen = votes.filter(
      (v) =>
        v.source === key &&
        v.observedAt >= feed.confirmedAt &&
        feed.participants & (1 << v.signer) &&
        v.posts.every((q, i) => Object.keys(q).every((field) => q[field] === feed.quotes[i][field])),
    );
    assert(new Set(chosen.map((v) => v.signer)).size >= 2, "Fewer than two authenticated matching votes");
    assert.equal(Math.min(...chosen.map((v) => v.observedAt)), feed.confirmedAt);
    assert(chosen.some((v) => v.confirmed));
  }
  const g = await invocation(server, phase.verdict, contracts.guard, "verdict");
  assert.deepEqual(g.args, [SYMBOLS]);
  assert.equal(g.result.reason, phase.verdict.reason);
  assert.equal(g.result.max_gap_bps, phase.verdict.maxGapBps);
  assert.equal(Number(g.result.oldest_confirmed), phase.verdict.oldestConfirmed);
  assert.deepEqual(
    g.result.prices.map(String),
    phase.feeds.index.quotes.map((q) => q.price),
  );
  assert.deepEqual(
    g.result.checks.map(String),
    phase.feeds.check.quotes.map((q) => q.price),
  );
  console.log(
    phase.name,
    votes.length,
    "signed submissions and guard receipt verified. Reason",
    phase.verdict.reason,
  );
}

async function verify() {
  const read = (name) =>
    JSON.parse(readFileSync(new URL("../deployments/quorum-live" + name + ".json", import.meta.url)));
  const record = read(""),
    d = read("-manifest");
  checkRecording(record, d);
  if (process.argv.includes("--offline"))
    return console.log("Recording consistent. On-chain checks skipped by request.");
  const server = new rpc.Server(d.rpcUrl, { timeout: 30000 });
  const [relays] = await Promise.all([
    openRelays(d),
    verifyGuard(d),
    ...sources.map((k) => chainlink(record.phases, k)),
    ...record.phases.map((p) => checkPhase(server, record, p)),
  ]);
  assert.equal(sha(await server.getContractWasmByContractId(d.contracts.clock)), d.wasm.clock);
  await Promise.all(
    relays.map(async ({ key, relay }) => {
      const h = (await relay.health()).result;
      const feed = record.phases.at(-1).feeds[key];
      assert.equal(Number(h.confirmed_at), feed.confirmedAt);
      assert.equal(h.participants, feed.participants);
      assert.deepEqual(ids(h.last_seen), feed.lastSeen);
    }),
  );
  console.log("Verified both deployments, unchanged last votes and two-source guard.");
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  verify().catch((e) => {
    console.error(
      String(e.message)
        .slice(0, 300)
        .replace(/https?:\/\/\S+/g, "[endpoint]"),
      e.stack
        ?.split("\n")
        .filter((l) => l.includes("quorum-live-check.mjs"))
        .join("\n"),
    );
    process.exitCode = 1;
  });
}
