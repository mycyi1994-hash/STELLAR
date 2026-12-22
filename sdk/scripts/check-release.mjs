// Validate the package a consumer will install. The publication simulation is always offline.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const root = fileURLToPath(new URL("../", import.meta.url));
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const args = process.argv.slice(2);
if (args.some((arg) => arg !== "--live")) throw new Error("Only --live is optional");
const run = (prog, flags, cwd = root) =>
  execFileSync(prog, flags, {
    cwd,
    stdio: ["ignore", "pipe", "inherit"],
    encoding: "utf8",
    timeout: 150_000,
  });
const npm = (flags, cwd = root) => run(process.execPath, [process.env.npm_execpath, ...flags], cwd);
const temp = mkdtempSync(join(tmpdir(), "orbit7-consumer-"));
const expected = [
  "LICENSE",
  "README.md",
  "dist/feeds.d.mts",
  "dist/feeds.mjs",
  "dist/index.d.ts",
  "dist/index.js",
  "dist/reports.d.mts",
  "dist/reports.mjs",
  "package.json",
].sort();
function pack(dir) {
  mkdirSync(dir);
  const [artifact] = JSON.parse(npm(["pack", ".", "--json", "--pack-destination", dir]));
  assert.equal(artifact.name, pkg.name);
  assert.equal(artifact.version, pkg.version);
  assert.deepEqual(artifact.files.map((f) => f.path).sort(), expected);
  const path = join(dir, artifact.filename);
  const digest = createHash("sha256").update(readFileSync(path)).digest("hex");
  return { path, artifact, digest };
}
try {
  const first = pack(join(temp, "first"));
  const second = pack(join(temp, "second"));
  assert.equal(first.digest, second.digest, "Two builds did not produce identical tarballs");
  const receipt = JSON.parse(
    npm(["publish", first.path, "--dry-run", "--offline", "--ignore-scripts", "--access", "public", "--json"]),
  );
  const preview = receipt[pkg.name] ?? receipt;
  assert.equal(preview.id, first.artifact.id);
  assert.equal(preview.integrity, first.artifact.integrity);
  const consumer = join(temp, "consumer");
  mkdirSync(consumer);
  for (const file of ["package.json", "check.ts", "report.mjs"])
    cpSync(resolve(root, "../examples/integrator", file), join(consumer, file));
  npm(["install", "--ignore-scripts", "--no-save", "--no-audit", "--no-fund", first.path], consumer);
  run(
    "tsc",
    ["--noEmit", "--strict", "--skipLibCheck", "--module", "NodeNext", "--target", "es2022", "check.ts"],
    consumer,
  );
  const resolved = run(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      'import {Orbit7} from "@orbit7/sdk"; new Orbit7(); console.log(import.meta.resolve("@orbit7/sdk"))',
    ],
    consumer,
  );
  assert.ok(fileURLToPath(resolved.trim()).startsWith(join(consumer, "node_modules", "@orbit7", "sdk")));
  if (args.includes("--live")) process.stdout.write(run(process.execPath, ["report.mjs", "NVDA"], consumer));
  const dest = join(root, "dist-release");
  mkdirSync(dest, { recursive: true });
  const file = first.artifact.filename;
  cpSync(first.path, join(dest, file));
  writeFileSync(join(dest, file + ".sha256"), first.digest + "  " + file + "\n");
  console.log("Verified clean install, declarations, reproducible build and offline npm publish dry run.");
  console.log(join(dest, file), first.digest);
} finally {
  rmSync(temp, { recursive: true, force: true });
}
