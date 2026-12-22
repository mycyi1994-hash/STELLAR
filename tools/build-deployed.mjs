// Reproduces the testnet binaries, so that `npm run verify` can compare them with what runs there.
//
//   node build-deployed.mjs    needs the Stellar CLI 30.0.1
//
// It builds the contracts from COMMIT, the commit they were deployed from, in a git worktree of its
// own, and leaves the binaries in target/. A redeploy moves COMMIT. While it is null the deployment
// was made from this checkout, and that is what is built.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";

const COMMIT = "f7d79f0f1e41d49c9c0c00193605f9d42718ce5a";

process.chdir(fileURLToPath(new URL("../", import.meta.url)));
const run = (cmd, args, cwd = ".") => execFileSync(cmd, args, { stdio: "inherit", cwd });
const version = execFileSync("stellar", ["version"], { encoding: "utf8" });
if (!/^stellar 30\.0\.1\b/m.test(version)) throw new Error("use the Stellar CLI 30.0.1");
const build = (cwd) => run("stellar", ["contract", "build", "--locked", "--optimize=false"], cwd);
const wasms = "target/wasm32v1-none/release";
if (!COMMIT) build(".");
else {
  const tree = `target/at-${COMMIT.slice(0, 7)}`;
  rmSync(tree, { recursive: true, force: true });
  run("git", ["worktree", "prune"]);
  run("git", ["worktree", "add", "--detach", tree, COMMIT]);
  build(tree);
  mkdirSync(wasms, { recursive: true });
  for (const f of readdirSync(`${tree}/${wasms}`).filter((f) => /^orbit7_\w+\.wasm$/.test(f))) copyFileSync(`${tree}/${wasms}/${f}`, `${wasms}/${f}`);
  run("git", ["worktree", "remove", "--force", tree]);
}
