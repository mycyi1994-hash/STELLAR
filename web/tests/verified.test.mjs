import assert from "node:assert/strict";
import { test } from "node:test";
import registry from "../../deployments/registry-testnet.json" with { type: "json" };
import deploy from "../../deployments/testnet.json" with { type: "json" };
import { matches, recorded } from "../src/verifiedModel.ts";

test("both stock guards are on record under their names, running the same wasm", () => {
  const a = recorded("orbit7-guard", deploy.contracts.guard);
  const b = recorded("orbit7-strict-guard", deploy.contracts.strictGuard);
  assert.ok(a && b);
  assert.equal(a.hash, b.hash);
  assert.equal(a.hash, registry.wasms["orbit7-guard"][0].hash);
  // The badge names the commit CI builds that wasm from.
  assert.match(a.commit, /^[0-9a-f]{7}$/);
  assert.equal(a.commit, b.commit);
});

test("a name is not on record for another contract", () => {
  assert.equal(recorded("orbit7-guard", deploy.contracts.strictGuard), null);
  assert.equal(recorded("no-such-name", deploy.contracts.guard), null);
});

test("verified takes the name, the published wasm and the running wasm, all three", () => {
  const want = { id: "C1", hash: "aa" };
  assert.equal(matches(want, { named: "C1", published: "aa", running: "aa" }), true);
  assert.equal(matches(want, { named: "C2", published: "aa", running: "aa" }), false);
  assert.equal(matches(want, { named: "C1", published: "bb", running: "aa" }), false);
  assert.equal(matches(want, { named: "C1", published: "aa", running: "bb" }), false);
});
