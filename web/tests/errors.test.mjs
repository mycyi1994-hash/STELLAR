import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import GUARD from "../src/guardErrors.ts";
import SIGNED from "../src/signedErrors.ts";
import { FLOOR_USD } from "../src/sources.ts";

/** The `Error` enum of a contract, as { code: name }, read from its source. */
function errorEnum(path) {
  const src = readFileSync(new URL(path, import.meta.url), "utf8");
  const body = /pub enum Error \{([\s\S]*?)\n\}/.exec(src)[1];
  return Object.fromEntries([...body.matchAll(/(\w+) = (\d+),/g)].map(([, name, code]) => [Number(code), name]));
}

test("the codes on the Build tab are the contracts' own, each under its contract's name", () => {
  const [guard, signed] = [errorEnum("../../contracts/guard/src/lib.rs"), errorEnum("../../contracts/signed/src/lib.rs")];
  for (const [code, name] of Object.entries(GUARD)) assert.equal(guard[code], name, `guard #${code}`);
  for (const [code, name] of Object.entries(SIGNED)) assert.equal(signed[code], name, `signed feed #${code}`);
  // The same number means two things, which is why a message names its contract.
  assert.notEqual(GUARD[4], SIGNED[4]);
});

test("the floor the app names is the one the witness posts under", () => {
  const tools = readFileSync(new URL("../../tools/binance.mjs", import.meta.url), "utf8");
  assert.equal(Number(/export const FLOOR_USD = (\d+);/.exec(tools)[1]), FLOOR_USD);
});
