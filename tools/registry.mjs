// Stellar Registry (testnet): each deployed wasm published under a name by its hash, and each
// contract under a name of its own. A builder can then deploy the same code by name, and anyone
// can check that a name leads to the code this repository builds.
//
//   node registry.mjs           publish and register what is missing (CLI identity orbit7-admin),
//                               then check. Resumes; the record is deployments/registry-testnet.json
//   node registry.mjs --check   read only, no key: every name resolves in the Registry to the
//                               recorded hash or contract, and that contract runs that wasm
//
// `npm run build:deployed` first: the hashes are those of its binaries. `unverified/` is the
// Registry's open namespace on testnet, which needs no vote.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { rpc } from "@stellar/stellar-sdk";
import { client, deployment } from "./stellar.mjs";

const REGISTRY = "CDBL7MNO7UI5OAAIC67UIWKQ4P3S6RVQSFCQXUHUW6TOFCXSYRPNHY4S";
const d = deployment();
const server = new rpc.Server(d.rpcUrl);
const file = new URL("../deployments/registry-testnet.json", import.meta.url);
const blend = JSON.parse(readFileSync(new URL("../deployments/blend-testnet.json", import.meta.url), "utf8"));
const sha = (b) => createHash("sha256").update(b).digest("hex");
const local = (name) => new URL(`../target/wasm32v1-none/release/${name}.wasm`, import.meta.url);

/** Registry name -> versions, oldest first, each the binary `npm run build:deployed` leaves. */
const WASMS = {
  "orbit7-clock": [["1.0.0", "orbit7_clock"]],
  "orbit7-signed-feed": [["1.0.0", "orbit7_signed"]],
  "orbit7-witness": [["1.0.0", "orbit7_witness"]],
  "orbit7-guard": [["1.0.0", "orbit7_guard"]],
  "orbit7-vault": [["1.0.0", "orbit7_index"]],
  "orbit7-bundle": [["1.0.0", "orbit7_bundle"]],
  "orbit7-oracle-adapter": [["1.0.0", "orbit7_oracle"]],
  // 2.0.0 lists what each stock token counts in.
  "orbit7-nav-feed": [["1.0.0", "orbit7_navfeed"], ["2.0.0", "orbit7_navfeed_2"]],
};
/** Registry name -> the contract, and the wasm it runs. */
const CONTRACTS = {
  "orbit7-clock": [d.contracts.clock, "orbit7-clock@1.0.0"],
  "orbit7-primary-feed": [d.contracts.primaryFeed, "orbit7-signed-feed@1.0.0"],
  "orbit7-check-feed": [d.contracts.checkFeed, "orbit7-signed-feed@1.0.0"],
  "orbit7-witness": [d.contracts.witness, "orbit7-witness@1.0.0"],
  "orbit7-guard": [d.contracts.guard, "orbit7-guard@1.0.0"],
  "orbit7-strict-guard": [d.contracts.strictGuard, "orbit7-guard@1.0.0"],
  "orbit7-open-guard": [d.open.guard, "orbit7-guard@1.0.0"],
  "orbit7-vault": [d.contracts.vault, "orbit7-vault@1.0.0"],
  "orbit7-bundle": [d.contracts.bundle, "orbit7-bundle@1.0.0"],
  "orbit7-nav-feed": [blend.navfeed, "orbit7-nav-feed@1.0.0"],
  "orbit7-nav-feed-xlm": [blend.open?.navfeed, "orbit7-nav-feed@1.0.0"],
  "orbit7-nav-feed-strict": [blend.strict?.navfeed, "orbit7-nav-feed@2.0.0"],
};

const record = existsSync(file)
  ? JSON.parse(readFileSync(file, "utf8"))
  : { note: "Names in Stellar Registry on testnet, written by tools/registry.mjs. `npm run verify` checks them.", registry: REGISTRY, namespace: "unverified", wasms: {}, contracts: {} };
const save = () => writeFileSync(file, JSON.stringify(record, null, 1) + "\n");

/** A Registry call signed by the admin's CLI identity. Returns the transaction's hash, which the
 *  CLI prints on stderr. */
function send(...args) {
  try {
    const r = execFileSync("sh", ["-c", 'stellar contract invoke --id "$0" --network testnet --source orbit7-admin -- "$@" 2>&1', REGISTRY, ...args], { encoding: "utf8" });
    return /Signing transaction: ([0-9a-f]{64})/.exec(r)?.[1] ?? null;
  } catch (e) {
    throw new Error(String(e.stdout ?? e.message).split("\n").filter(Boolean).slice(-2).join(" "));
  }
}

if (!process.argv.includes("--check")) {
  const author = execFileSync("stellar", ["keys", "address", "orbit7-admin"], { encoding: "utf8" }).trim();
  record.author = author;
  for (const [name, versions] of Object.entries(WASMS)) {
    record.wasms[name] ??= [];
    for (const [version, bin] of versions) {
      if (record.wasms[name].some((w) => w.version === version)) continue;
      if (!existsSync(local(bin))) throw new Error(`${bin}.wasm is not built: npm run build:deployed`);
      const hash = sha(readFileSync(local(bin)));
      const tx = send("publish_hash", "--wasm_name", name, "--author", author, "--wasm_hash", hash, "--version", version);
      record.wasms[name].push({ version, hash, local: bin, tx });
      save();
      console.log(`published ${name}@${version}  ${hash.slice(0, 16)}`);
    }
  }
  for (const [name, [id, wasm]] of Object.entries(CONTRACTS)) {
    if (!id || record.contracts[name]?.id === id) continue;
    const tx = send("register_contract", "--contract_name", name, "--contract_address", id, "--owner", author);
    record.contracts[name] = { id, wasm, tx };
    save();
    console.log(`registered ${name}  ${id}`);
  }
}

// ---- check ------------------------------------------------------------------------------------
const registry = await client(d, REGISTRY);
let bad = 0;
const line = (ok, text) => {
  if (!ok) bad++;
  console.log(`  ${ok ? "ok " : "BAD"} ${text}`);
};
console.log(`Stellar Registry ${REGISTRY}`);
const hashOf = {};
for (const [name, versions] of Object.entries(record.wasms)) {
  for (const w of versions) {
    const h = Buffer.from((await registry.fetch_hash({ wasm_name: name, version: w.version })).result.unwrap()).toString("hex");
    hashOf[`${name}@${w.version}`] = h;
    const built = existsSync(local(w.local)) ? sha(readFileSync(local(w.local))) : null;
    line(h === w.hash && (built === null || built === h), `wasm ${`unverified/${name}@${w.version}`.padEnd(40)} ${h.slice(0, 16)}${built === null ? "" : built === h ? "  = this repository's build" : "  the build here differs"}`);
  }
}
for (const [name, c] of Object.entries(record.contracts)) {
  const id = (await registry.fetch_contract_id({ contract_name: name })).result.unwrap();
  const code = sha(await server.getContractWasmByContractId(id));
  line(id === c.id && code === hashOf[c.wasm], `${`unverified/${name}`.padEnd(36)} ${id}${id === c.id ? "" : `  the record says ${c.id}`}${code === hashOf[c.wasm] ? `  runs ${c.wasm}` : "  runs other code"}`);
}
if (bad) throw new Error(`${bad} Registry name(s) do not match`);
