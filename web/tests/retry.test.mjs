import { test } from "node:test";
import assert from "node:assert/strict";
import { retry429 } from "../src/retry.ts";

const busy = { response: { status: 429 }, config: { url: "rpc" } };
const now = () => Promise.resolve();

test("a 429 is asked again, and the answer that comes is the answer", async () => {
  let asked = 0;
  const got = await retry429(async (config) => {
    assert.equal(config, busy.config);
    if (++asked < 2) throw busy;
    return "answer";
  }, now)(busy);
  assert.deepEqual([got, asked], ["answer", 2]);
});
test("after two more 429s it gives up", async () => {
  let asked = 0;
  await assert.rejects(retry429(async () => { asked++; throw busy; }, now)(busy), (e) => e === busy);
  assert.equal(asked, 2);
});
test("any other failure is not asked again", async () => {
  let asked = 0;
  const down = { response: { status: 503 }, config: {} };
  await assert.rejects(retry429(async () => { asked++; }, now)(down), (e) => e === down);
  const other = new Error("no such contract");
  await assert.rejects(retry429(async () => { throw other; }, now)(busy), (e) => e === other);
  assert.equal(asked, 0);
});
