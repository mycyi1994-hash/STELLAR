import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

// docs/guard-map.md names the function that does each step and the test that proves each rule.
test("the guard's map names functions and tests that exist", () => {
  const map = read("docs/guard-map.md");
  const guard = read("contracts/guard/src/lib.rs");
  const tests = read("contracts/guard/src/test.rs") + read("contracts/guard/src/corpus_test.rs");
  const rows = map.split("\n").filter((l) => l.startsWith("| ") && !/^\| (---|Rule|Step)/.test(l));
  let proofs = 0;
  for (const row of rows) {
    const cells = row.split(" | ");
    const step = /^\| \d\./.test(row);
    for (const [, name] of cells[1].matchAll(/`([a-z_0-9]+)`/g)) {
      if (step) assert.match(guard, new RegExp(`fn ${name}\\b`), name);
      else {
        assert.match(tests, new RegExp(`#\\[test\\]\\nfn ${name}\\(`), name);
        proofs++;
      }
    }
  }
  assert.ok(proofs > 20, `${proofs} tests named`);
  const lines = Number(/is ([\d,]+) lines/.exec(map)[1].replace(",", ""));
  assert.equal(guard.split("\n").length - 1, lines);
});
