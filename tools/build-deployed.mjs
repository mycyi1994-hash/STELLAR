// Reproduces the testnet binaries, so that `npm run verify` can compare them with what runs there.
//
//   node build-deployed.mjs    needs the Stellar CLI 30.0.1
//
// It builds the contracts from COMMIT, the commit they were deployed from, in a git worktree of its
// own, and leaves the binaries in target/. A redeploy moves COMMIT. While it is null the deployment
// was made from this checkout, and that is what is built. A contract deployed later, from a later
// commit, is in LATER: it is built there and kept beside the others under another name. The example
// lender is no part of the deployment: `npm run moments -- --loan` deploys a fresh one each time,
// so it is built from this checkout.
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";

const COMMIT = "f7d79f0f1e41d49c9c0c00193605f9d42718ce5a";
// NavFeed 2, which lists what each token counts in: the strict pool's feed (22 Dec 2026).
// NavFeed 3, which gives a token counted in shares no price while only one side has counted a
// split: in the Registry under the same name, read by no pool of ours.
const LATER = [
  { commit: "e8bd980ca71ec80d993474a87fa120d5c88e98a2", wasm: "orbit7_navfeed", as: "orbit7_navfeed_2" },
  { commit: "955f3a37042fa231e07565865874b12f278a22a2", wasm: "orbit7_navfeed", as: "orbit7_navfeed_3" },
  // The stand-in that reports a test token's share ratio to the Share pool's NavFeed (23 Dec 2026).
  { commit: "7fe1d39dd6491462f1565d5d6fd2d150feea9526", wasm: "orbit7_test_ratio", as: "orbit7_test_ratio" },
];

process.chdir(fileURLToPath(new URL("../", import.meta.url)));
const run = (cmd, args, cwd = ".") => execFileSync(cmd, args, { stdio: "inherit", cwd });
const version = execFileSync("stellar", ["version"], { encoding: "utf8" });
if (!/^stellar 30\.0\.1\b/m.test(version)) throw new Error("use the Stellar CLI 30.0.1");
const build = (cwd, only = []) => run("stellar", ["contract", "build", "--locked", "--optimize=false", ...only], cwd);
const wasms = "target/wasm32v1-none/release";
/** Build `commit` in a worktree of its own and hand each binary to `keep`. */
const at = (commit, only, keep) => {
  const tree = `target/at-${commit.slice(0, 7)}`;
  rmSync(tree, { recursive: true, force: true });
  run("git", ["worktree", "prune"]);
  run("git", ["worktree", "add", "--detach", tree, commit]);
  build(tree, only);
  mkdirSync(wasms, { recursive: true });
  for (const f of readdirSync(`${tree}/${wasms}`).filter((f) => /^orbit7_\w+\.wasm$/.test(f))) keep(`${tree}/${wasms}/${f}`, f);
  run("git", ["worktree", "remove", "--force", tree]);
};
if (!COMMIT) build(".");
else at(COMMIT, [], (from, f) => copyFileSync(from, `${wasms}/${f}`));
for (const l of LATER) {
  rmSync(`${wasms}/${l.as}.wasm`, { force: true });
  at(l.commit, ["--package", l.wasm.replaceAll("_", "-")], (from, f) => f === `${l.wasm}.wasm` && copyFileSync(from, `${wasms}/${l.as}.wasm`));
  if (!existsSync(`${wasms}/${l.as}.wasm`)) throw new Error(`${l.commit.slice(0, 7)} built no ${l.wasm}.wasm`);
}
if (COMMIT) build(".", ["--package", "orbit7-lender"]);
