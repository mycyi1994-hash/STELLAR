import { test } from "node:test";
import assert from "node:assert/strict";
import { busy, patient } from "./stellar.mjs";

const config = { url: "rpc" };
const full = { status: 200, config, data: { error: { code: -32004, message: "preflight queue full; retry later" } } };
const fine = { status: 200, config, data: { result: 1 } };
const refused = (status) => ({ response: { status }, config });

test("busy is the RPC's own word for it, or HTTP 429 or 503", () => {
  assert.deepEqual([full, fine, { status: 429 }, { status: 503 }, { status: 500 }, undefined].map(busy), [true, false, true, true, false, false]);
});
test("a busy answer or failure is asked again after 1, 3 and 8 seconds", async () => {
  for (const first of [full, refused(429), refused(503)]) {
    const waits = [];
    let asked = 0;
    const [answered, failed] = patient(
      async (c) => {
        assert.equal(c, config);
        if (++asked === 1) return full;
        if (asked === 2) throw refused(503);
        return fine;
      },
      async (ms) => void waits.push(ms),
    );
    assert.equal(await (first === full ? answered(first) : failed(first)), fine);
    assert.deepEqual(waits, [1000, 3000, 8000]);
  }
});
test("still busy after that: what the RPC said last is the outcome", async () => {
  const now = async () => {};
  const [answered, failed] = patient(async () => full, now);
  assert.equal(await answered(full), full);
  assert.equal(await failed(refused(429)), full);
  const last = refused(503);
  const [, down] = patient(async () => {
    throw last;
  }, now);
  await assert.rejects(down(refused(429)), (e) => e === last);
});
test("anything else is left as it is", async () => {
  let asked = 0;
  const [answered, failed] = patient(async () => void asked++, async () => {});
  assert.equal(await answered(fine), fine);
  const broken = { response: { status: 500 }, config };
  await assert.rejects(failed(broken), (e) => e === broken);
  assert.equal(asked, 0);
  const other = new Error("no such contract");
  const [, thrown] = patient(async () => {
    throw other;
  }, async () => {});
  await assert.rejects(thrown(refused(429)), (e) => e === other);
});
