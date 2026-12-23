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
import { client, deployment, serverFor } from "./stellar.mjs";

const REGISTRY = "CDBL7MNO7UI5OAAIC67UIWKQ4P3S6RVQSFCQXUHUW6TOFCXSYRPNHY4S";
const d = deployment();
const server = serverFor(d.rpcUrl);
const file = new URL("../deployments/registry-testnet.json", import.meta.url);
const blend = JSON.parse(readFileSync(new URL("../deployments/blend-testnet.json", import.meta.url), "utf8"));
const sha = (b) => createHash("sha256").update(b).digest("hex");
const local = (name) => new URL(`../target/wasm32v1-none/release/${name}.wasm`, import.meta.url);

/** The commits the binaries are built from (tools/build-deployed.mjs). */
const V1 = "f7d79f0";
const V2 = "e8bd980";
const V3 = "955f3a3";
const V4 = "7fe1d39";
/** Registry name -> versions, oldest first: the binary `npm run build:deployed` leaves, and the
 *  commit it builds it from. */
const WASMS = {
  "orbit7-clock": [["1.0.0", "orbit7_clock", V1]],
  "orbit7-signed-feed": [["1.0.0", "orbit7_signed", V1]],
  "orbit7-witness": [["1.0.0", "orbit7_witness", V1]],
  "orbit7-guard": [["1.0.0", "orbit7_guard", V1]],
  "orbit7-vault": [["1.0.0", "orbit7_index", V1]],
  "orbit7-bundle": [["1.0.0", "orbit7_bundle", V1]],
  "orbit7-oracle-adapter": [["1.0.0", "orbit7_oracle", V1]],
  // 2.0.0 lists what each stock token counts in. 3.0.0 gives a token counted in shares no price
  // while only one side, the token or the guard, has counted a split.
  "orbit7-nav-feed": [["1.0.0", "orbit7_navfeed", V1], ["2.0.0", "orbit7_navfeed_2", V2], ["3.0.0", "orbit7_navfeed_3", V3]],
  // The clock that is always open, for assets that trade at every hour.
  "orbit7-always-clock": [["1.0.0", "orbit7_always", V1]],
  // The replay of past moments, and the stand-ins it shows a guard.
  "orbit7-replay": [["1.0.0", "orbit7_replay", V1]],
  "orbit7-replay-stage": [["1.0.0", "orbit7_stage", V1]],
  // The stand-in for the contract of a token counted in today's shares: its admin sets the number.
  // For trying a NavFeed that lists such a token; never for a real one.
  "orbit7-test-ratio": [["1.0.0", "orbit7_test_ratio", V4]],
};
/** The guard over Stellar's own oracles was replaced a day after the first (each adapter got its
 *  own age limit), and its pool with it. A Registry name is given once, so the first ones keep
 *  theirs and the second have names of their own. */
const open1 = d.open.previous?.[0] ?? d.open;
const open2 = d.open.previous?.length ? d.open : {};
const xlm1 = blend.open?.previous?.[0] ?? blend.open;
const xlm2 = blend.open?.previous?.length ? blend.open : {};
/** Registry name -> the contract, and the wasm it runs. */
const CONTRACTS = {
  "orbit7-clock": [d.contracts.clock, "orbit7-clock@1.0.0"],
  "orbit7-primary-feed": [d.contracts.primaryFeed, "orbit7-signed-feed@1.0.0"],
  "orbit7-check-feed": [d.contracts.checkFeed, "orbit7-signed-feed@1.0.0"],
  "orbit7-witness": [d.contracts.witness, "orbit7-witness@1.0.0"],
  "orbit7-guard": [d.contracts.guard, "orbit7-guard@1.0.0"],
  "orbit7-strict-guard": [d.contracts.strictGuard, "orbit7-guard@1.0.0"],
  "orbit7-open-guard": [open1.guard, "orbit7-guard@1.0.0"],
  "orbit7-open-guard-2": [open2.guard, "orbit7-guard@1.0.0"],
  "orbit7-vault": [d.contracts.vault, "orbit7-vault@1.0.0"],
  "orbit7-bundle": [d.contracts.bundle, "orbit7-bundle@1.0.0"],
  "orbit7-nav-feed": [blend.navfeed, "orbit7-nav-feed@1.0.0"],
  "orbit7-nav-feed-xlm": [xlm1?.navfeed, "orbit7-nav-feed@1.0.0"],
  "orbit7-nav-feed-xlm-2": [xlm2.navfeed, "orbit7-nav-feed@3.0.0"],
  "orbit7-nav-feed-share": [blend.share?.pool && blend.share.navfeed, "orbit7-nav-feed@3.0.0"],
  "orbit7-share-ratio": [blend.share?.pool && blend.share.ratio, "orbit7-test-ratio@1.0.0"],
  "orbit7-nav-feed-strict": [blend.strict?.navfeed, "orbit7-nav-feed@2.0.0"],
  "orbit7-open-clock": [d.open.clock, "orbit7-always-clock@1.0.0"],
  "orbit7-oracle-chainlink": [d.open.chainlink, "orbit7-oracle-adapter@1.0.0"],
  "orbit7-oracle-redstone": [open1.redstone, "orbit7-oracle-adapter@1.0.0"],
  "orbit7-oracle-reflector": [open1.reflector, "orbit7-oracle-adapter@1.0.0"],
  "orbit7-oracle-redstone-2": [open2.redstone, "orbit7-oracle-adapter@1.0.0"],
  "orbit7-oracle-reflector-2": [open2.reflector, "orbit7-oracle-adapter@1.0.0"],
  "orbit7-replay": [d.replay.replay, "orbit7-replay@1.0.0"],
  "orbit7-replay-guard": [d.replay.replayGuard, "orbit7-guard@1.0.0"],
  "orbit7-replay-clock": [d.replay.clockStage, "orbit7-replay-stage@1.0.0"],
  "orbit7-replay-primary": [d.replay.primaryStage, "orbit7-replay-stage@1.0.0"],
  "orbit7-replay-check": [d.replay.checkStage, "orbit7-replay-stage@1.0.0"],
  "orbit7-replay-witness": [d.replay.witnessStage, "orbit7-replay-stage@1.0.0"],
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
    for (const [version, bin, commit] of versions) {
      const had = record.wasms[name].find((w) => w.version === version);
      if (had) {
        had.commit = commit;
        continue;
      }
      if (!existsSync(local(bin))) throw new Error(`${bin}.wasm is not built: npm run build:deployed`);
      const hash = sha(readFileSync(local(bin)));
      const tx = send("publish_hash", "--wasm_name", name, "--author", author, "--wasm_hash", hash, "--version", version);
      record.wasms[name].push({ version, hash, local: bin, commit, tx });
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
  save();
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
    // Without the binaries only the Registry and the record are compared. In CI they must be there.
    line(h === w.hash && (built === null ? !process.env.CI : built === h), `wasm ${`unverified/${name}@${w.version}`.padEnd(40)} ${h.slice(0, 16)}${built === null ? "" : built === h ? "  = this repository's build" : "  the build here differs"}`);
  }
}
for (const [name, c] of Object.entries(record.contracts)) {
  const id = (await registry.fetch_contract_id({ contract_name: name })).result.unwrap();
  const code = sha(await server.getContractWasmByContractId(id));
  line(id === c.id && code === hashOf[c.wasm], `${`unverified/${name}`.padEnd(36)} ${id}${id === c.id ? "" : `  the record says ${c.id}`}${code === hashOf[c.wasm] ? `  runs ${c.wasm}` : "  runs other code"}`);
}
// The record is the deployment's: every contract in deployments/ is in it under its name.
for (const [name, [id, wasm]] of Object.entries(CONTRACTS)) {
  const c = record.contracts[name];
  if (id && (c?.id !== id || c.wasm !== wasm)) line(false, `${`unverified/${name}`.padEnd(36)} the record is not of ${id}: run npm run registry`);
}
if (bad) throw new Error(`${bad} Registry name(s) do not match`);
