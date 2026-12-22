import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { BUNDLE, RUST, TYPESCRIPT } from "../src/snippets.ts";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
test("every SDK version the README has named is kept on the site", () => {
  // The version in sdk/package.json is packed at build time (vite.config.ts); the ones before it
  // are files in public/, so an install line once given keeps working.
  const now = JSON.parse(read("../../sdk/package.json")).version;
  for (const v of ["0.6.0", "0.6.1", "0.7.0"]) if (v !== now) assert.ok(existsSync(new URL(`../public/orbit7-sdk-${v}.tgz`, import.meta.url)), v);
  assert.ok(read("../../sdk/README.md").includes(`orbit7-sdk-${now}.tgz`));
});
test("the SDK snippets are the README's", () => {
  const readme = read("../../sdk/README.md");
  assert.ok(readme.includes(TYPESCRIPT));
  assert.ok(readme.includes(BUNDLE));
});
test("the Rust snippet has the example lender's trait and call", () => {
  const lender = read("../../examples/lender/src/lib.rs");
  assert.ok(lender.includes(RUST.split("\n\n")[0]));
  assert.match(lender, /GuardClient::new\(env, &t\.guard\)\.checked_prices\(&vec!\[env, /);
});
