import assert from "node:assert/strict";
import { test } from "node:test";
import { assess, EXIT, MIN_XLM, STALE_AFTER } from "./watchdog.mjs";

const fresh = { primary: 20, check: 31, witness: 25 };

test("all three sources confirmed: ok", () => {
  assert.deepEqual(assess({ ages: fresh, xlm: { primary: 9000 } }), { status: "ok", problems: [], stale: [] });
});

test("a closed-market heartbeat is not stale, one second past the limit is", () => {
  assert.equal(assess({ ages: { ...fresh, primary: STALE_AFTER } }).status, "ok");
  assert.equal(assess({ ages: { ...fresh, primary: STALE_AFTER + 1 } }).status, "degraded");
});

test("one source stopped: degraded, and it is named", () => {
  const v = assess({ ages: { ...fresh, witness: 3600 }, xlm: { primary: 9000 } });
  assert.equal(v.status, "degraded");
  assert.deepEqual(v.problems, ["Binance prices not confirmed for 60 min"]);
  assert.deepEqual(v.stale, ["witness"]);
});

test("nothing confirmed: down", () => {
  const v = assess({ ages: { primary: 1200, witness: 1300, check: 1250 } });
  assert.equal(v.status, "down");
  assert.equal(v.problems.length, 3);
});

test("a source with no price counts as stopped", () => {
  const v = assess({ ages: { ...fresh, check: null } });
  assert.equal(v.status, "degraded");
  assert.deepEqual(v.problems, ["Arbitrum prices never confirmed"]);
});

test("a low balance is a warning, an unread balance is not", () => {
  assert.equal(assess({ ages: fresh, xlm: { primary: MIN_XLM - 1 } }).status, "degraded");
  assert.deepEqual(assess({ ages: fresh, xlm: { primary: MIN_XLM - 1 } }).stale, []); // nothing to restart
  assert.equal(assess({ ages: fresh, xlm: { primary: MIN_XLM } }).status, "ok");
  assert.equal(assess({ ages: fresh, xlm: { primary: null } }).status, "ok");
});

test("every status has its own exit code", () => {
  assert.deepEqual(EXIT, { ok: 0, down: 1, degraded: 2, unknown: 3 });
});

test("each low key is named", () => {
  const v = assess({ ages: fresh, xlm: { primary: 9000, witness: MIN_XLM - 1, check: null } });
  assert.equal(v.status, "degraded");
  assert.deepEqual(v.problems, [`the witness key holds ${MIN_XLM - 1} XLM, under ${MIN_XLM}`]);
  assert.equal(assess({ ages: fresh, xlm: { primary: 9000, witness: 9000, check: 9000 } }).status, "ok");
});

test("an announced node list is a warning, with nothing to restart", () => {
  const v = assess({ ages: fresh, announced: [{ role: "check", symbol: "TSLA", from: 1798000000 }] });
  assert.equal(v.status, "degraded");
  assert.deepEqual(v.stale, []);
  assert.match(v.problems[0], /^new nodes for TSLA on Arbitrum are announced and count from 2026-12-23T/);
});
