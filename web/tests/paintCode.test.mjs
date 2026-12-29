import assert from "node:assert/strict";
import { test } from "node:test";
import { inks } from "../src/paintCode.ts";
import { BUNDLE, RUST, TYPESCRIPT } from "../src/snippets.ts";

test("coloured code is still the code, letter for letter", () => {
  for (const code of [RUST, TYPESCRIPT, BUNDLE, "", "let a = 1;"]) assert.equal(inks(code).map((x) => x.text).join(""), code);
});

test("each kind of word has its ink", () => {
  const ink = (code, word) => inks(code).find((x) => x.text.trim() === word)?.ink;
  const rust = '#[contractclient(name = "GuardClient")]\npub trait Guard {\n    fn checked_prices(env: Env) -> Vec<i128>;\n}\nlet p = vec![env, 8]; // 8 decimals';
  assert.equal(ink(rust, '#[contractclient(name = "GuardClient")]'), "attr");
  assert.equal(ink(rust, "fn"), "key");
  assert.equal(ink(rust, "checked_prices"), "call");
  assert.equal(ink(rust, "Env"), "type");
  assert.equal(ink(rust, "i128"), "type");
  assert.equal(ink(rust, "vec!"), "call");
  assert.equal(ink(rust, "8"), "num");
  // A keyword or a quote inside a comment is only the comment.
  assert.equal(ink('x // if "a"', '// if "a"'), "note");
  assert.equal(ink('from "@orbit7/sdk"', '"@orbit7/sdk"'), "str");
});
