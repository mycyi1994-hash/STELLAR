import assert from "node:assert/strict";
import { test } from "node:test";
import { assess, EXIT, JOB, MIN_XLM, STALE_AFTER } from "./watchdog.mjs";

const fresh = { index: 20, backup: 25, check: 31 };

test("all three relays confirmed: ok", () => {
  assert.deepEqual(assess({ ages: fresh, xlm: 9000 }), { status: "ok", problems: [], stale: [] });
});

test("a closed-market heartbeat is not stale, one second past the limit is", () => {
  assert.equal(assess({ ages: { ...fresh, index: STALE_AFTER } }).status, "ok");
  assert.equal(assess({ ages: { ...fresh, index: STALE_AFTER + 1 } }).status, "degraded");
});

test("one source stopped: degraded, and it is named", () => {
  const v = assess({ ages: { ...fresh, backup: 3600 }, xlm: 9000 });
  assert.equal(v.status, "degraded");
  assert.deepEqual(v.problems, ["Binance relay not confirmed for 60 min"]);
  assert.deepEqual(v.stale.map((k) => JOB[k]), ["backup"]);
});

test("no relay confirmed: down", () => {
  const v = assess({ ages: { index: 1200, backup: 1300, check: 1250 } });
  assert.equal(v.status, "down");
  assert.equal(v.problems.length, 3);
});

test("a relay with no quote counts as stopped", () => {
  const v = assess({ ages: { ...fresh, check: null } });
  assert.equal(v.status, "degraded");
  assert.deepEqual(v.problems, ["Arbitrum relay never confirmed"]);
});

test("a low balance is a warning, an unread balance is not", () => {
  assert.equal(assess({ ages: fresh, xlm: MIN_XLM - 1 }).status, "degraded");
  assert.deepEqual(assess({ ages: fresh, xlm: MIN_XLM - 1 }).stale, []); // nothing to restart
  assert.equal(assess({ ages: fresh, xlm: MIN_XLM }).status, "ok");
  assert.equal(assess({ ages: fresh, xlm: null }).status, "ok");
});

test("every status has its own exit code", () => {
  assert.deepEqual(EXIT, { ok: 0, down: 1, degraded: 2, unknown: 3 });
});

test("one balance per relayer key: each low one is named", () => {
  const v = assess({ ages: fresh, xlm: { index: 9000, backup: MIN_XLM - 1, check: null } });
  assert.equal(v.status, "degraded");
  assert.deepEqual(v.problems, [`Binance relayer holds ${MIN_XLM - 1} XLM, under ${MIN_XLM}`]);
  assert.equal(assess({ ages: fresh, xlm: { index: 9000, backup: 9000, check: 9000 } }).status, "ok");
});
