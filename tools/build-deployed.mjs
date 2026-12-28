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
  // BinPool, the sMAG7 / USDC pool: its second build, with the market clock beside the feed (23 Dec 2026).
  { commit: "efcdbbfb50db8fdd949e8e70cdb859a534bf1edd", wasm: "orbit7_pool", as: "orbit7_pool" },
  // The vault that names its own token, one for each basket and single stock beside sMAG7, and the
  // router over their feeds (23 Dec 2026). Their NavFeeds are NavFeed 3.
  { commit: "3ef9591ddb4e884c2f05811b91a9e48eabbf131b", wasm: "orbit7_index", as: "orbit7_index_2" },
  { commit: "3ef9591ddb4e884c2f05811b91a9e48eabbf131b", wasm: "orbit7_router", as: "orbit7_router" },
  // AutoBuy, standing orders to buy a basket every so often, as redeployed after its review (24 Dec 2026).
  { commit: "a90c371858b51652a8cbee871312b0a10218de8f", wasm: "orbit7_auto", as: "orbit7_auto" },
  // MyBasket, a mix of twelve at most over a list of up to sixty-four vaults (28 Dec 2026): deployed
  // again the same day, unchanged, with the coins' vaults on its list.
  { commit: "da3b85a2268646e47e5b9bfe35df618ac860f855", wasm: "orbit7_basket", as: "orbit7_basket_3" },
  // DemoPrices: what the testnet demo's tokens are priced by, on both shelves (28 Dec 2026). Their vaults are
  // the vault that names its own token, above.
  { commit: "e67dbe516df47fef5cef798059ffcbcf1353d2bd", wasm: "orbit7_demo", as: "orbit7_demo" },
];

process.chdir(fileURLToPath(new URL("../", import.meta.url)));
const run = (cmd, args, cwd = ".") => execFileSync(cmd, args, { stdio: "inherit", cwd });
const version = execFileSync("stellar", ["version"], { encoding: "utf8" });
if (!/^stellar 30\.0\.1\b/m.test(version)) throw new Error("use the Stellar CLI 30.0.1");
const build = (cwd, only = []) => run("stellar", ["contract", "build", "--locked", "--optimize=false", ...only], cwd);
const wasms = "target/wasm32v1-none/release";
/** Build `commit` in a worktree of its own and hand each binary to `keep`. `only` is the arguments
 *  of one build, or a list of them for several packages of the same commit. */
const at = (commit, only, keep) => {
  const tree = `target/at-${commit.slice(0, 7)}`;
  rmSync(tree, { recursive: true, force: true });
  run("git", ["worktree", "prune"]);
  run("git", ["worktree", "add", "--detach", tree, commit]);
  for (const one of Array.isArray(only[0]) ? only : [only]) build(tree, one);
  mkdirSync(wasms, { recursive: true });
  for (const f of readdirSync(`${tree}/${wasms}`).filter((f) => /^orbit7_\w+\.wasm$/.test(f))) keep(`${tree}/${wasms}/${f}`, f);
  run("git", ["worktree", "remove", "--force", tree]);
};
if (!COMMIT) build(".");
else at(COMMIT, [], (from, f) => copyFileSync(from, `${wasms}/${f}`));
// One worktree a commit, however many of its contracts were deployed from it.
for (const commit of new Set(LATER.map((l) => l.commit))) {
  const from = LATER.filter((l) => l.commit === commit);
  for (const l of from) rmSync(`${wasms}/${l.as}.wasm`, { force: true });
  at(commit, from.map((l) => ["--package", l.wasm.replaceAll("_", "-")]), (file, f) => {
    for (const l of from) if (f === `${l.wasm}.wasm`) copyFileSync(file, `${wasms}/${l.as}.wasm`);
  });
  for (const l of from) if (!existsSync(`${wasms}/${l.as}.wasm`)) throw new Error(`${commit.slice(0, 7)} built no ${l.wasm}.wasm`);
}
if (COMMIT) build(".", ["--package", "orbit7-lender"]);
