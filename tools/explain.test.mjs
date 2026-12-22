import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { ERRORS, errorCode, explainCode, explainError, nyTime, plan, stateText, until } from "./explain.mjs";

/** The `Error` enum of a contract, as { code: name }, read from its source. */
function errorEnum(path) {
  const src = readFileSync(new URL(path, import.meta.url), "utf8");
  const body = /pub enum Error \{([\s\S]*?)\n\}/.exec(src)[1];
  return Object.fromEntries([...body.matchAll(/(\w+) = (\d+),/g)].map(([, name, code]) => [Number(code), name]));
}

test("every error code the vault and the guard can return has a sentence", () => {
  const codes = { ...errorEnum("../contracts/index/src/lib.rs"), ...errorEnum("../contracts/guard/src/lib.rs") };
  assert.ok(Object.keys(codes).length >= 20);
  for (const code of Object.keys(codes)) assert.ok(ERRORS[code], `no sentence for #${code} ${codes[code]}`);
  for (const code of [19, 21, 24]) assert.ok(ERRORS[code]);
});

test("codes 19, 21 and 24 read as what they are, never as undefined or paused", () => {
  assert.match(explainCode(19), /USDC.*2%.*\$1/);
  assert.match(explainCode(24), /no price has moved/);
  assert.equal(explainCode(21), "Order below the $1 minimum.");
  for (const c of [19, 21, 24]) assert.doesNotMatch(explainCode(c), /undefined|paused/);
  assert.equal(explainCode(77), "The contract refused with error #77.");
});

test("a thrown contract error becomes its code and sentence", () => {
  const e = new Error("HostError: Error(Contract, #19)\n\nEvent log (newest first): ...");
  assert.equal(errorCode(e), 19);
  assert.match(explainError(e), /^#19: USDC/);
  assert.equal(errorCode("network down"), null);
  assert.equal(explainError(new Error("network down\nstack")), "network down");
});

test("market states and the next open, in New York time", () => {
  assert.equal(stateText(0), "open");
  assert.equal(stateText(1), "closed for the weekend");
  assert.equal(stateText(2), "closed for a holiday");
  // Sun 20 Dec 2026 20:00 New York = Mon 21 Dec 01:00 UTC
  const open = Date.UTC(2026, 11, 21, 1) / 1000;
  assert.equal(nyTime(open), "Sun 20 Dec 20:00 New York");
  assert.equal(until(open, open - (16 * 3600 + 29 * 60)), "in 16h 29m");
  assert.equal(until(open, open - 30), "in 1m");
  assert.equal(until(open, open), "now");
});

test("closed market: explain, with the next open and the guard's reason; no trade", () => {
  const open = Date.UTC(2026, 11, 21, 1) / 1000;
  const p = plan({ tradable: false, state: 1, blocked_by: 4, next_open: open }, open - 3600);
  assert.equal(p.action, "explain");
  assert.deepEqual(p.lines, [
    "the US market is closed for the weekend",
    "guard verdict: #4: The US market is closed, so no price may be used.",
    "next open: Sun 20 Dec 20:00 New York (in 1h 0m)",
  ]);
});

test("open market: trade when tradable; explain a refusal or a pause otherwise", () => {
  assert.equal(plan({ tradable: true, state: 0, blocked_by: 0, next_open: 0 }, 0).action, "trade");
  const held = plan({ tradable: false, state: 0, blocked_by: 9, next_open: 0 }, 0);
  assert.equal(held.action, "explain");
  assert.deepEqual(held.lines, ["guard verdict: #9: No two price sources agree within 1%, so orders wait."]);
  const paused = plan({ tradable: false, state: 0, blocked_by: 0, next_open: 0 }, 0);
  assert.match(paused.lines[0], /paused/);
});
