// Reproduce all testnet binaries with the Stellar CLI release that includes the optimizer.
// No signing keys or writes to any network.
//
// Studio was deployed from commit STUDIO_COMMIT, optimized. Its binaries are rebuilt from that
// commit in a temporary git worktree, so later changes to the shared guard do not touch them. The
// quorum fixture's optimized guard and clock are kept under target/.../quorum/.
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
// The 18 Dec market deployment's code (unchanged in contracts/ from then to this commit).
const MARKET_COMMIT = "c9d779b919edb80d2ea211f6b8fa9f3f399828ad";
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
  guard: "0f9c0a46e6655dc84de29a62fede8a94eb459ec10daeaa16dec2f54c8ca7127d",
  navfeed: "bdb3a95f67c125678868e9548303dc497d0235666a6e423c299558730276c0a6",
  index: "bf10d0d9eef781cda6b1f2f39e4b49b82359aa99083a21095730ea35a5faec2e",
  oracle: "d841c5e2a665c7cf8cf26dce9591a4b1c0c7f5b446ff4519a64235234e477523",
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
execFileSync("git", ["worktree", "remove", "--force", marketTree]);
const tree = worktree(STUDIO_COMMIT);
build(tree, "--optimize=true");
const studio = {
  hedge: hedge.wasmHash,
  weighted: factory.vaultHash,
  factory: factory.factoryHash,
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
