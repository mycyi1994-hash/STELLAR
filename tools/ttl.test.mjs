import test from "node:test";
import assert from "node:assert/strict";
import { chunks, due, idsIn, smaller } from "./ttl.mjs";

const C = "CB4PBHIUEHTOB5AFZ5XJQJI3LJURSRKYKYT4W76WPLAZGQ3QWAAPMIIL";
const G = "GC36OAMELRN4IEWHWCVBTWZLMV7JVVICVOPIVA36GRLPJKP3XTBFITRO";

test("contract ids and addresses in a record, each once", () => {
  const text = JSON.stringify({ a: C, b: [C, G], hash: "af45f681", url: `https://x/contract/${C}` });
  assert.deepEqual(idsIn(text), { contracts: [C], addresses: [C, G] });
  assert.deepEqual(idsIn("{}"), { contracts: [], addresses: [] });
});

test("only entries under the limit are extended", () => {
  const r = due([{ until: 1100 }, { until: 1500 }, { until: 1499 }], 1000, 500);
  assert.deepEqual(r, { extend: [{ until: 1100 }, { until: 1499 }], enough: [{ until: 1500 }] });
});

test("batches keep every entry", () => {
  assert.deepEqual(chunks([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
});

test("a step for code that costs too much is halved, down to the smallest", () => {
  assert.equal(smaller(800_000, 10_000), 400_000);
  assert.equal(smaller(15_000, 10_000), 10_000);
  assert.equal(smaller(10_000, 10_000), null);
});
