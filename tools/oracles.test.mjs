// Each adapter over one of Stellar's own oracles has the age limit that goes with that oracle, and
// the deployment on testnet was made with these limits.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { AGES, CRYPTO, ORACLES, adapterArgs, openAges } from "./oracles.mjs";

const HOUR = 3600;
const d = JSON.parse(readFileSync(new URL("../deployments/testnet.json", import.meta.url), "utf8"));

test("an adapter's limit is its oracle's own longest wait plus a margin of two hours at most", () => {
  for (const [name, o] of Object.entries(ORACLES)) {
    assert.ok(o.maxAge > o.renews, `${name}: a still price that was written on time must still count`);
    assert.ok(o.maxAge - o.renews <= 2 * HOUR, `${name}: ${(o.maxAge - o.renews) / HOUR} h of margin`);
    assert.equal(adapterArgs(name).max_age, String(o.maxAge));
  }
});

test("RedStone, which writes every six hours, is not given Chainlink's day", () => {
  assert.equal(ORACLES.chainlink.maxAge, 26 * HOUR);
  assert.equal(ORACLES.redstone.maxAge, 7 * HOUR);
  assert.equal(ORACLES.reflector.maxAge, HOUR);
});

test("the guard's one number for its signed sources cuts neither adapter short", () => {
  const ages = openAges();
  assert.equal(ages.signed_max_age, Math.max(ORACLES.chainlink.maxAge, ORACLES.redstone.maxAge));
  assert.equal(ages.witness_max_age, ORACLES.reflector.maxAge);
});

test("every adapter lists the same four assets, each under its oracle's own name for it", () => {
  for (const name of Object.keys(ORACLES)) {
    const { feeds } = adapterArgs(name);
    assert.deepEqual(feeds.map((f) => f.asset), CRYPTO);
    for (const f of feeds) assert.deepEqual(Object.keys(f.lookup), [ORACLES[name].kind]);
  }
});

test("the record of the testnet deployment has these limits and these oracles", () => {
  assert.deepEqual(d.open.ages, AGES);
  assert.deepEqual(d.open.oracles, Object.fromEntries(Object.entries(ORACLES).map(([k, o]) => [k, o.id])));
  for (const [k, v] of Object.entries(openAges())) assert.equal(d.open.rules[k], v, k);
});
