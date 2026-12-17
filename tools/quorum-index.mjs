// Opt-in deployment. Never rotates, pauses or writes to the public pool.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { pathToFileURL, fileURLToPath } from "node:url";
import { rpc, StrKey } from "@stellar/stellar-sdk";
import { openRelays, validateDeployment, verifyGuard } from "./quorum.mjs";
import { SYMBOLS } from "./feeds.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const base = JSON.parse(readFileSync(root + "deployments/testnet.json", "utf8"));
const output = root + "deployments/quorum-index-testnet.json";
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const localHash = (name) => sha(readFileSync(root + "target/wasm32v1-none/release/orbit7_" + name + ".wasm"));

export function indexPlan(manifest, admin) {
  validateDeployment(manifest);
  const { guard, contracts } = manifest;
  if (manifest.rpcUrl !== base.rpcUrl || !StrKey.isValidEd25519PublicKey(admin))
    throw Error("Expected the Stellar testnet RPC and a public admin address");
  if (
    [contracts.guard, contracts.indexRelay, contracts.checkRelay].some((id) =>
      Object.values(base.contracts).includes(id),
    )
  )
    throw Error("Use isolated quorum contracts");
  for (const field of ["max_gap_bps", "max_age", "check_max_age"]) {
    if (guard[field] !== base.guard[field]) throw Error("Risk policy differs from sMAG7");
  }
  return { ...base.config, admin, guard: contracts.guard, components: [...SYMBOLS] };
}

export function checkVotes(health, now) {
  if (health.length !== 2) throw Error("Missing relay");
  for (const h of health) {
    const at = Number(h.confirmed_at);
    if (
      ![3, 5, 6, 7].includes(h.participants) ||
      !Number.isSafeInteger(at) ||
      at <= 0 ||
      at > now ||
      now - at > base.guard.max_age
    )
      throw Error("Need two fresh signers on each relay");
  }
}

async function preflight(d) {
  if (d.quorumSha256 !== localHash("quorum") || (d.guardSha256 ?? d.wasm?.guard) !== localHash("guard"))
    throw Error("Build hashes differ from manifest");
  const server = new rpc.Server(base.rpcUrl);
  if (sha(await server.getContractWasmByContractId(d.contracts.clock)) !== localHash("clock"))
    throw Error("Unexpected MarketClock code");
  const [relays, guard] = await Promise.all([openRelays(d), verifyGuard(d)]);
  const health = await Promise.all(relays.map(async ({ relay }) => (await relay.health()).result));
  checkVotes(health, Math.floor(Date.now() / 1000));
  const verdict = (await guard.verdict({ assets: SYMBOLS })).result;
  if (verdict.reason !== 0 || verdict.prices.length !== 7) throw Error("PriceGuard unavailable or holding prices");
}

async function main() {
  const [action, path, alias] = process.argv.slice(2);
  if (!["plan", "check", "deploy"].includes(action) || !path || !alias || process.argv.length !== 5)
    throw Error("Use plan|check <manifest> <public admin> or deploy <manifest> <CLI alias>");
  const d = JSON.parse(readFileSync(path, "utf8"));
  const stellar = (...args) =>
    execFileSync("stellar", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }).trim();
  if (
    action === "deploy" &&
    (!/^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,62}$/.test(alias) || StrKey.isValidEd25519SecretSeed(alias))
  )
    throw Error("Expected a Stellar CLI alias");
  const config = indexPlan(d, action === "deploy" ? stellar("keys", "address", alias) : alias);
  console.log(JSON.stringify(config, null, 2));
  if (action === "plan") return;
  await preflight(d);
  if (action === "check") return;
  if (existsSync(output)) throw Error("A candidate already exists");
  const digest = localHash("index");
  const vault = stellar(
    "contract",
    "deploy",
    "--wasm",
    "target/wasm32v1-none/release/orbit7_index.wasm",
    "--source",
    alias,
    "--network",
    "testnet",
    "--",
    "--cfg",
    JSON.stringify(config),
  );
  if (!StrKey.isValidContract(vault)) throw Error("Check CLI deployment receipt");
  console.log("Isolated testnet candidate", vault);
  writeFileSync(
    output,
    JSON.stringify({ network: "testnet", vault, config, digest, signers: d.signers }, null, 2) + "\n",
    { flag: "wx" },
  );
  if (sha(await new rpc.Server(base.rpcUrl).getContractWasmByContractId(vault)) !== digest)
    throw Error("Unexpected vault code");
  await preflight(d);
  stellar("contract", "invoke", "--id", vault, "--source", alias, "--network", "testnet", "--", "start");
  console.log("Candidate started without deposits. Public vault and Blend unchanged.");
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
