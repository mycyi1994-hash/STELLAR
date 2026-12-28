// The app builds read clients from web/src/specs.json. A deployed id missing from it would fall back
// to two extra ledger lookups per page; regenerate with `node tools/specs.mjs` after a redeploy.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url)));
const deploy = read("../../deployments/testnet.json");
const blend = read("../../deployments/blend-testnet.json");
const demo = read("../../deployments/demo-testnet.json");
const products = read("../../deployments/products-testnet.json");
const specs = read("../src/specs.json");

test("every contract read on load has a bundled interface", () => {
  const ids = [...Object.values(deploy.contracts), deploy.replay.replay, blend.pool, blend.navfeed, blend.blend.USDC, demo.prices, products.products[0].vault];
  for (const id of ids) {
    assert.ok(Array.isArray(specs[id]) && specs[id].length > 0, `missing spec for ${id}`);
  }
});

test("bundled interfaces carry the functions the app calls", () => {
  const names = (id) => specs[id].map((e) => Buffer.from(e, "base64").toString("latin1")).join(" ");
  for (const fn of ["nav_info", "components", "pool", "recent_fills"]) assert.match(names(deploy.contracts.vault), new RegExp(fn));
  for (const fn of ["dollar", "verdict_and_sources"]) assert.match(names(deploy.contracts.guard), new RegExp(fn));
  for (const fn of ["get_positions", "get_reserve"]) assert.match(names(blend.pool), new RegExp(fn));
});
