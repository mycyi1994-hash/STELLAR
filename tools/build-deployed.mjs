// Reproduce all testnet binaries with the Stellar CLI release that includes the optimizer.
// No signing keys or writes to any network.
//
// Studio's factory and weighted vault are built optimized from MARKET_COMMIT too. Studio's other
// contracts (hedge venue, basket receipts, quorum fixture, lab fixture) were deployed earlier from
// commit STUDIO_COMMIT, optimized, and are rebuilt from that commit in a temporary git worktree, so
// later changes to the shared guard do not touch them. The quorum fixture's optimized guard and
// clock are kept under target/.../quorum/.
// The market (clock, relays, guard, vault, NavFeed) is built unoptimized from MARKET_COMMIT, the
// commit its testnet contracts were deployed from, in its own worktree; the binaries are copied to
// target/ for `npm run verify`. When this checkout's market contracts are ahead of the deployment
// (merged, not yet redeployed), CI still proves the live code. A redeploy moves MARKET_COMMIT and the
// hashes below to the deploying commit.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, mkdirSync, copyFileSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import hedge from "../deployments/hedge-testnet.json" with { type: "json" };
import factory from "../deployments/factory-testnet.json" with { type: "json" };
import quorum from "../deployments/quorum-proof.json" with { type: "json" };
import backing from "../deployments/backing-testnet.json" with { type: "json" };

const STUDIO_COMMIT = "d31a8bcc7873373a6356e088b2cd3e47098a0b60";
// The 22 Dec market deployment's code.
const MARKET_COMMIT = "d55f4309adbebdf59716193a99355254bd083b09";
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
const market = {
  clock: "88f764fb6e2814aeb7564ba70b88b20d426731f4da2d9b7b4abdb5272a95389f",
  guard: "4c376c947013a8b25976e7dc4366c113f3a86d48f69fbb37ea46f7cf934a4013",
  navfeed: "6d379f5ff2b16319ecd918ec31035df19838b96cbdf0e49b688f157fe2325603",
  index: "9142e979c5b2d27f7f40ce12c598e8d0c588b80c56e6f487bc35b7be89abb867",
  oracle: "bae8e0720cfbe768496b813e486fee5ec76ff4550ab0b8a15989315f2f642d54",
};
function worktree(commit) {
  const t = "target/at-" + commit.slice(0, 7);
  rmSync(t, { recursive: true, force: true });
  execFileSync("git", ["worktree", "prune"]);
  execFileSync("git", ["worktree", "add", "--detach", t, commit], { stdio: "inherit" });
  return t;
}
const marketTree = worktree(MARKET_COMMIT);
mkdirSync(dir, { recursive: true });
for (const [name, expected] of Object.entries(market)) {
  build(marketTree, "--package", "orbit7-" + name, "--optimize=false");
  compare(name, expected, marketTree);
  copyFileSync(wasm(name, marketTree), wasm(name));
}
for (const [name, expected] of [["weighted", factory.vaultHash], ["factory", factory.factoryHash]]) {
  build(marketTree, "--package", "orbit7-" + name, "--optimize=true");
  compare(name, expected, marketTree);
  copyFileSync(wasm(name, marketTree), wasm(name));
}
execFileSync("git", ["worktree", "remove", "--force", marketTree]);
const tree = worktree(STUDIO_COMMIT);
build(tree, "--optimize=true");
const studio = {
  hedge: hedge.wasmHash,
  backing: backing.wasmHash,
  ...quorum.wasm,
  lab_fixture: digest("web/public/lab-fixture.wasm"),
};
try {
  for (const [name, expected] of Object.entries(studio)) compare(name, expected, tree);
} catch (e) {
  // Studio's binaries are optimized, which a stellar-cli installed without `additional-libs` skips.
  throw Error(e.message + "\nThe market contracts above match. Studio's are optimized builds: install the CLI with `cargo install --locked stellar-cli@30.0.1 --features additional-libs`.");
}
mkdirSync(dir + "/quorum", { recursive: true });
for (const name of ["clock", "guard"])
  copyFileSync(wasm(name, tree), dir + "/quorum/orbit7_" + name + ".wasm");
execFileSync("git", ["worktree", "remove", "--force", tree]);
