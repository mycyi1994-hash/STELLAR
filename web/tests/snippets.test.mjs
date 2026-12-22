import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { BUNDLE, RUST, TYPESCRIPT } from "../src/snippets.ts";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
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
