import test from "node:test";
import assert from "node:assert/strict";
import { decide, QUIET_CLOSED, QUIET_OPEN, quietLimit } from "./keep-relaying.mjs";

const OPEN = Date.UTC(2026, 11, 22, 15, 0) / 1000; // Tuesday 10:00 New York
const SUNDAY_OPEN = Date.UTC(2026, 11, 21, 1, 0) / 1000;
const SATURDAY = Date.UTC(2026, 11, 19, 15, 0) / 1000;
const fresh = { primary: 20, check: 31, witness: 25 };

test("all relays confirmed: nothing to do", () => {
  assert.deepEqual(decide({ ages: fresh, own: "primary", upFor: 9999, now: OPEN }), { restart: false, ask: [] });
});

test("one quiet relay: the other jobs ask for it, once in ten minutes", () => {
  const ages = { ...fresh, witness: QUIET_OPEN + 1 };
  assert.deepEqual(decide({ ages, own: "primary", upFor: 9999, now: OPEN }).ask, ["witness"]);
  assert.deepEqual(decide({ ages, own: "check", upFor: 9999, now: OPEN }).ask, ["witness"]);
  assert.deepEqual(decide({ ages, own: "primary", upFor: 9999, now: OPEN, asked: { witness: OPEN - 599 } }).ask, []);
  assert.deepEqual(decide({ ages, own: "primary", upFor: 9999, now: OPEN, asked: { witness: OPEN - 600 } }).ask, ["witness"]);
});

test("its own quiet relay is restarted, but not while it is still starting", () => {
  const ages = { ...fresh, witness: 1000 };
  assert.deepEqual(decide({ ages, own: "witness", upFor: QUIET_OPEN + 1, now: OPEN }), { restart: true, ask: [] });
  assert.equal(decide({ ages, own: "witness", upFor: QUIET_OPEN, now: OPEN }).restart, false);
});

test("a relay that was never confirmed is quiet", () => {
  assert.deepEqual(decide({ ages: { ...fresh, check: null }, own: "primary", upFor: 9999, now: OPEN }).ask, ["check"]);
});

test("closed-market heartbeats, and the first minutes after a reopening, are not quiet", () => {
  assert.equal(quietLimit(SATURDAY), QUIET_CLOSED);
  assert.equal(quietLimit(SUNDAY_OPEN + 60), QUIET_CLOSED);
  assert.equal(quietLimit(SUNDAY_OPEN + QUIET_OPEN + 1), QUIET_OPEN);
  assert.equal(quietLimit(OPEN), QUIET_OPEN);
});
