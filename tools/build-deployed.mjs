// Reproduce all testnet binaries with the Stellar CLI release that includes the optimizer.
// No signing keys or writes to any network.
//
// Studio was deployed from commit STUDIO_COMMIT, optimized. Its binaries are rebuilt from that
// commit in a temporary git worktree, so later changes to the shared guard do not touch them. The
// quorum fixture's optimized guard and clock are kept under target/.../quorum/.
// The market (clock, relays, guard, vault, NavFeed) is built from this checkout, unoptimized.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, mkdirSync, copyFileSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import hedge from "../deployments/hedge-testnet.json" with { type: "json" };
import factory from "../deployments/factory-testnet.json" with { type: "json" };
import quorum from "../deployments/quorum-proof.json" with { type: "json" };
import backing from "../deployments/backing-testnet.json" with { type: "json" };

const STUDIO_COMMIT = "d31a8bcc7873373a6356e088b2cd3e47098a0b60";
const root = fileURLToPath(new URL("../", import.meta.url));
process.chdir(root);
const dir = "target/wasm32v1-none/release";
const wasm = (name, base = ".") => base + "/" + dir + "/orbit7_" + name + ".wasm";
const digest = (path) =>
  createHash("sha256").update(readFileSync(path)).digest("hex");
function build(cwd, ...args) {
  execFileSync("stellar", ["contract", "build", "--locked", ...args], {
    stdio: "inherit",
    cwd,
  });
}
function compare(name, expected, base = ".") {
  const got = digest(wasm(name, base));
  if (got !== expected)
    throw Error(name + ": expected " + expected + ", got " + got);
  console.log(name, got);
}
const version = execFileSync("stellar", ["version"], { encoding: "utf8" });
if (!/^stellar 30\.0\.1\b/m.test(version))
  throw Error("Use Stellar CLI 30.0.1 with additional-libs");
const tree = "target/studio-" + STUDIO_COMMIT.slice(0, 7);
rmSync(tree, { recursive: true, force: true });
execFileSync("git", ["worktree", "prune"]);
execFileSync("git", ["worktree", "add", "--detach", tree, STUDIO_COMMIT], { stdio: "inherit" });
build(tree, "--optimize=true");
const studio = {
  hedge: hedge.wasmHash,
  weighted: factory.vaultHash,
  factory: factory.factoryHash,
  backing: backing.wasmHash,
  ...quorum.wasm,
  lab_fixture: digest("web/public/lab-fixture.wasm"),
};
for (const [name, expected] of Object.entries(studio)) compare(name, expected, tree);
mkdirSync(dir + "/quorum", { recursive: true });
for (const name of ["clock", "guard"])
  copyFileSync(wasm(name, tree), dir + "/quorum/orbit7_" + name + ".wasm");
execFileSync("git", ["worktree", "remove", "--force", tree]);
const market = {
  clock: "88f764fb6e2814aeb7564ba70b88b20d426731f4da2d9b7b4abdb5272a95389f",
  guard: "87a6d297bf1302e1ea9ec25ccfc39b55e0a00cefa19365093732b7fca395bd18",
  navfeed: "11237fcdf6f8312ac7020577e8ee470ab52e5dcf49c4052ebf6acf15ae81fafe",
  index: "285ce54c9da79d40f7faaaee844e13651bf2c98bfc1aaa0444dc57afd21a6538",
  oracle: "d841c5e2a665c7cf8cf26dce9591a4b1c0c7f5b446ff4519a64235234e477523",
};
for (const [name, expected] of Object.entries(market)) {
  build(root, "--package", "orbit7-" + name, "--optimize=false");
  compare(name, expected);
}
