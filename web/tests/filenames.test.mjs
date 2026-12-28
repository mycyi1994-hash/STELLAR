import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";

// macOS and Windows treat "StrictLoan" and "strictLoan" as one name, so an import without an
// extension would take whichever file is tried first.
test("no two files of the repository share a name but for its case", () => {
  const files = execFileSync("git", ["ls-files"], { cwd: new URL("../..", import.meta.url), encoding: "utf8" }).split("\n").filter(Boolean);
  const seen = new Map();
  const add = (key, file) => {
    assert.ok(!seen.has(key), `${seen.get(key)} and ${file}`);
    seen.set(key, file);
  };
  for (const file of files) {
    add(file.toLowerCase(), file);
    if (/\.(tsx?|mjs|js)$/.test(file)) add(`import ${file.toLowerCase().replace(/(\.d)?\.(tsx?|mjs|js)$/, "")}`, file);
  }
});
