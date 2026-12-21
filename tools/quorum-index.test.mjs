import test from "node:test";
import assert from "node:assert/strict";
import { indexPlan, checkVotes } from "./quorum-index.mjs";
import manifest from "../deployments/quorum-live-manifest.json" with { type: "json" };
import base from "../deployments/testnet.json" with { type: "json" };

// The recorded quorum guard has the 18 Dec Arbitrum age limit (48 h); sMAG7's is 26 h since 21 Dec,
// so the plan refuses it as recorded. The checks below run on a copy with sMAG7's policy.
const POLICY = ["max_gap_bps", "max_age", "check_max_age"];
const aligned = structuredClone(manifest);
for (const f of POLICY) aligned.guard[f] = base.guard[f];

test("a quorum guard with another risk policy than sMAG7 is refused", () => {
  if (POLICY.every((f) => manifest.guard[f] === base.guard[f])) return;
  assert.throws(() => indexPlan(manifest, base.admin), /Risk policy differs/);
});
test("candidate keeps basket and caps and points only at the selected guard", () => {
  assert.deepEqual(indexPlan(aligned, base.admin), { ...base.config, guard: manifest.contracts.guard });
  for (const change of [
    (d) => d.guard.max_age++,
    (d) => (d.signers[0] = d.signers[1]),
    (d) => (d.contracts.guard = base.contracts.guard),
    (d) => (d.rpcUrl = "https://example.org"),
  ]) {
    const d = structuredClone(aligned);
    change(d);
    assert.throws(() => indexPlan(d, base.admin));
  }
});
test("both feeds need a fresh majority, including at the age boundary", () => {
  const ok = { confirmed_at: 700n, participants: 3 };
  checkVotes([ok, { ...ok, participants: 6 }], 1000);
  for (const bad of [{ confirmed_at: 699n }, { confirmed_at: 1001n }, { participants: 8 }, { participants: 2 }]) {
    assert.throws(() => checkVotes([ok, { ...ok, ...bad }], 1000));
  }
});
