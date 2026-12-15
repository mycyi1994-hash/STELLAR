import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { Keypair, contract } from "@stellar/stellar-sdk";
import { SYMBOLS, SOURCES } from "./feeds.mjs";
import { observe, signersFrom, summarize, validateDeployment } from "./quorum.mjs";

const members = Array.from({ length: 3 }, () => Keypair.random().publicKey());
const wasm = new URL("../target/wasm32v1-none/release/orbit7_quorum.wasm", import.meta.url);

test("three different public keys, isolated testnet manifest, bound guard", () => {
  assert.deepEqual(signersFrom(members.join(", ")), members);
  for (const value of [
    "",
    members.slice(0, 2).join(),
    [members[0], members[0], members[2]].join(),
    [members[0], members[1], "invalid"].join(),
  ]) {
    assert.throws(() => signersFrom(value), /three distinct/);
  }
  const d = JSON.parse(readFileSync(new URL("../deployments/testnet.json", import.meta.url)));
  d.signers = members;
  d.quorumSha256 = "a".repeat(64);
  validateDeployment(d);
  assert.throws(() => validateDeployment({ ...d, passphrase: "invalid" }), /Testnet/);
  assert.throws(() => validateDeployment({ ...d, guard: { ...d.guard, primary: d.guard.check } }), /manifest/);
});

test("uptime counts missing minutes and distinguishes no quorum from stale prices", () => {
  const h = {
    since: 600n,
    as_of: 900n,
    active_minutes: [6n, 0n, 3n],
    last_seen: [899n, 0n, 780n],
    confirmed_minutes: 2n,
    confirmed_at: 600n,
    participants: 5,
  };
  const report = summarize(h, members, 300);
  assert.equal(report.confirmation, "fresh");
  assert.equal(report.observedMinutes, 6);
  assert.equal(report.confirmationPct, 33.33);
  assert.deepEqual(
    report.operators.map((op) => op.participationPct),
    [100, 0, 50],
  );
  assert.deepEqual(
    report.operators.map((op) => op.lastSeenSecondsAgo),
    [1, null, 120],
  );
  assert.deepEqual(
    report.operators.map((op) => op.signedLatest),
    [true, false, true],
  );
  assert.equal(summarize({ ...h, as_of: 901n }, members, 300).confirmation, "stale");
  assert.equal(summarize({ ...h, confirmed_at: 0n }, members, 300).confirmation, "waiting");
});

test("worker timestamps before the source read and preserves integer precision", async () => {
  let time = 1000n;
  const relay = { health: async () => ({ result: { as_of: time } }) };
  const q = await observe(relay, async () => {
    time += 6n;
    return [{ symbol: "AAPL", price: 10_000_000_000n, sourceTime: 999n, round: (1n << 64n) + 5n }];
  });
  assert.equal(q.observed_at, 1000n);
  assert.deepEqual(q.posts[0], {
    asset: "AAPL",
    price: 10_000_000_000n,
    source_time: 999n,
    round: 18446744073709551621n,
  });
});

test(
  "both constructor and signed report encode against the built Soroban ABI",
  { skip: !existsSync(wasm) },
  () => {
    const spec = contract.Spec.fromWasm(readFileSync(wasm));
    for (const { name } of Object.values(SOURCES)) {
      const cfg = { source: name, signers: members, symbols: SYMBOLS };
      assert.equal(spec.funcArgsToScVals("__constructor", { cfg }).length, 1);
    }
    const posts = SYMBOLS.map((asset) => ({ asset, price: 10_000_000_000n, source_time: 1000n, round: 99n }));
    const args = { signer: members[0], observed_at: 1000n, posts };
    assert.equal(spec.funcArgsToScVals("post", args).length, 3);
  },
);

test("signers read one credential mount, reject conflicting credentials or the wrong machine", async () => {
  const { signingSecret } = await import("./quorum.mjs");
  const { mkdtempSync, writeFileSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const temp = mkdtempSync(join(tmpdir(), "orbit7-signer-"));
  try {
    const signer = Keypair.random();
    const file = join(temp, "credential");
    writeFileSync(file, signer.secret() + "\n", { mode: 0o600 });
    const env = { QUORUM_SECRET_FILE: file, QUORUM_OPERATOR_PUBLIC: signer.publicKey() };
    assert.equal(signingSecret(env), signer.secret());
    assert.throws(() => signingSecret({ ...env, QUORUM_SECRET: signer.secret() }), /single/);
    assert.throws(() => signingSecret({ ...env, QUORUM_OPERATOR_PUBLIC: members[0] }), /match/);
    assert.throws(() => signingSecret({}), /Missing/);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});

test("a missing operator is unhealthy even when the other two keep the feed fresh", async () => {
  const { operatorHealth } = await import("./quorum.mjs");
  const fresh = {
    confirmation: "fresh",
    operators: members.map((key, n) => ({ key, lastSeenSecondsAgo: [6, 120, null][n] })),
  };
  const report = { index: fresh, check: fresh, guard: { reason: 4, maxGapBps: 0 } };
  assert.equal(operatorHealth(report, members[1]).healthy, true);
  assert.deepEqual(operatorHealth(report, members[2]).problems, ["index: signer silent", "check: signer silent"]);
  assert.equal(
    operatorHealth({ ...report, check: { ...fresh, confirmation: "stale" } }, members[0]).healthy,
    false,
  );
  assert.throws(() => operatorHealth(report, undefined), /missing/);
});

test("live failover evidence requires two fresh signers after the third vote has expired", async () => {
  const { checkRecording } = await import("./quorum-live-check.mjs");
  const load = (suffix) =>
    JSON.parse(readFileSync(new URL("../deployments/quorum-live" + suffix + ".json", import.meta.url)));
  const manifest = load("-manifest"),
    record = load("");
  checkRecording(record, manifest);
  for (const mutate of [
    (x) => (x.phases[1].feeds.index.participants = 7),
    (x) => (x.phases[1].votes[0].signer = 2),
    (x) => (x.phases[1].votes[0].observedAt = x.phases[0].feeds.check.lastSeen[2] + 10),
    (x) => x.phases[1].verdict.maxGapBps++,
    (x) => (x.phases[1].verdict.tx = x.phases[0].verdict.tx),
    (x) => x.phases[0].votes.pop(),
  ]) {
    const invalid = structuredClone(record);
    mutate(invalid);
    assert.throws(() => checkRecording(invalid, manifest));
  }
});
