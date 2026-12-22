import test from "node:test";
import assert from "node:assert/strict";
import runs from "../../deployments/scenarios-testnet.json" with { type: "json" };
import { stepLabel } from "../src/stepLabel.ts";

test("every recorded guard step has its own label", () => {
  const labels = runs.steps.map((s) => stepLabel(s));
  runs.steps.forEach((s, i) => assert.ok(labels[i], `no label for "${s.step}" (${s.got}) in web/src/stepLabel.ts`));
  assert.equal(new Set(labels).size, labels.length);
});
test("a label follows its step, wherever the step is in the list", () => {
  const got = (label) => runs.steps.find((s) => stepLabel(s) === label)?.got;
  assert.equal(got("USDC back at $1"), "filled");
  assert.match(got("Binance feed swapped"), /^held/);
  assert.match(got("50-cent order, $1 min"), /TooSmall/);
  assert.equal(stepLabel({ step: "a new step", got: "filled" }), null);
  assert.equal(stepLabel({ step: "5. sources back within 1%", got: "filled" }), "Back within 1%");
  for (const fn of ["prices", "checked_prices"])
    assert.equal(stepLabel({ step: `   guard.${fn}(), as any app would call it`, got: "refused: #9 PriceMismatch" }), "An app asks: sources apart");
});
