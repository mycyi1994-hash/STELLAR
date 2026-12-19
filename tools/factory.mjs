// Testnet only. A dry run never opens a key or sends a transaction (deploy --reuse-code reads the
// recorded code from testnet). With --send, deploy an immutable Orbit7 factory or create a vault
// from an exported Studio plan; create --record writes the launch receipt (the sAI example's
// deployments/factory-example-testnet.json).
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { Keypair, Networks, Operation, TransactionBuilder, contract, rpc } from "@stellar/stellar-sdk";
import { buyUsdc, deployment, friendbot, explorer } from "./stellar.mjs";
import { callArgs, validate } from "../web/src/factoryPlan.ts";
import { recordProblems } from "./factory-record.mjs";

const { values: args, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    send: { type: "boolean" },
    ephemeral: { type: "boolean" },
    source: { type: "string" },
    plan: { type: "string" },
    out: { type: "string" },
    "reuse-code": { type: "boolean" },
    record: { type: "string" },
    help: { type: "boolean" },
  },
});
const [action] = positionals;
if (args.help || !action || positionals.length !== 1 || !["deploy", "create"].includes(action)) {
  console.log(
    "npm run factory -- deploy [--reuse-code] [--out record.json] [--ephemeral | --source CLI_ALIAS] [--send]",
  );
  console.log(
    "npm run factory -- create --plan plan.json [--out record.json] [--record example.json] [--ephemeral | --source CLI_ALIAS] [--send]",
  );
  process.exit(args.help || !action ? 0 : 1);
}

const d = deployment();
if (d.network !== "testnet" || d.passphrase !== Networks.TESTNET) throw new Error("Stellar testnet only");
const recorded = new URL("../deployments/factory-testnet.json", import.meta.url);
const file = args.out ?? recorded;
const read = (path) => JSON.parse(readFileSync(path, "utf8"));
const digest = (b) => createHash("sha256").update(b).digest("hex");
const wasm = (name) =>
  readFileSync(new URL("../target/wasm32v1-none/release/orbit7_" + name + ".wasm", import.meta.url));
const server = new rpc.Server(d.rpcUrl, { timeout: 30000 });
const networkPassphrase = Networks.TESTNET;

async function signer() {
  if (!!args.ephemeral === !!args.source) throw new Error("Choose --ephemeral or --source CLI_ALIAS.");
  if (args.ephemeral) {
    const kp = Keypair.random();
    await friendbot(kp.publicKey());
    return kp;
  }
  if (!/^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,62}$/.test(args.source) || /^S[A-Z2-7]{55}$/.test(args.source)) {
    throw new Error("Use a named testnet CLI identity. Do not pass a secret.");
  }
  const key = execFileSync("stellar", ["keys", "secret", args.source], { encoding: "utf8" }).trim();
  return Keypair.fromSecret(key);
}

function options(kp) {
  return {
    rpcUrl: d.rpcUrl,
    server,
    networkPassphrase,
    publicKey: kp.publicKey(),
    signTransaction: contract.basicNodeSigner(kp, networkPassphrase).signTransaction,
  };
}

async function upload(kp, bytes) {
  const sha = digest(bytes);
  const found = await server.getContractWasmByHash(Buffer.from(sha, "hex")).catch(() => null);
  if (found && digest(found) === sha) return sha;
  const tx = new TransactionBuilder(await server.getAccount(kp.publicKey()), {
    fee: "10000",
    networkPassphrase,
  })
    .addOperation(Operation.uploadContractWasm({ wasm: bytes }))
    .setTimeout(90)
    .build();
  const ready = await server.prepareTransaction(tx);
  ready.sign(kp);
  const sent = await server.sendTransaction(ready);
  if (
    sent.status === "ERROR" ||
    (await server.pollTransaction(sent.hash, { attempts: 30 })).status !== "SUCCESS"
  ) {
    throw new Error("WASM upload failed: " + sent.hash);
  }
  console.log("Uploaded", sha, explorer(sent.hash));
  return sha;
}

async function submit(tx) {
  const sent = await tx.signAndSend();
  const hash = sent.sendTransactionResponse?.hash;
  if (!hash || sent.getTransactionResponse?.status !== "SUCCESS")
    throw new Error("No confirmed transaction: " + hash);
  console.log(explorer(hash));
  return { result: sent.result, hash };
}

if (action === "deploy") {
  if (args.plan) throw new Error("Use create to seed an index.");
  // --reuse-code keeps the factory and vault code of the current record (already on testnet, and
  // reproducible with `npm run build:deployed`), and pins the current guard and dollar to it.
  const previous = args["reuse-code"] ? read(recorded) : null;
  const code = async (name, sha) => {
    if (!previous) return wasm(name);
    const bytes = await server.getContractWasmByHash(Buffer.from(sha, "hex"));
    if (digest(bytes) !== sha) throw new Error(name + " code on testnet differs from the record");
    return bytes;
  };
  const factoryCode = await code("factory", previous?.factoryHash),
    vaultCode = await code("weighted", previous?.vaultHash);
  const { usd, guard } = d.contracts;
  console.log({
    network: "testnet",
    guard,
    usd,
    factoryHash: digest(factoryCode),
    vaultHash: digest(vaultCode),
  });
  if (!args.send) process.exit(0);
  const kp = await signer();
  const vaultHash = await upload(kp, vaultCode);
  const factoryHash = await upload(kp, factoryCode);
  const cfg = { guard, usd, vault_hash: Buffer.from(vaultHash, "hex") };
  const tx = await contract.Client.deploy({ cfg }, { ...options(kp), wasmHash: factoryHash });
  const { result, hash: deployTx } = await submit(tx);
  const factory = result.options.contractId;
  const record = {
    network: "testnet",
    factory,
    guard,
    usd,
    factoryHash,
    vaultHash,
    deployedAt: new Date().toISOString(),
    deployTx,
  };
  console.log(record);
  writeFileSync(file, JSON.stringify(record, null, 2) + "\n");
} else {
  if (!args.plan) throw new Error("Pass an exported Studio plan with --plan.");
  const plan = read(args.plan);
  if (
    !plan ||
    typeof plan.symbol !== "string" ||
    !Array.isArray(plan.components) ||
    !Array.isArray(plan.weights_bps) ||
    Object.keys(plan).sort().join(",") !==
      "components,fee_bps,rebalance_interval,seed_usdc,symbol,weights_bps"
  )
    throw new Error("Invalid plan format");
  const problem = validate(plan);
  if (problem) throw new Error(problem);
  console.log("Validated for Stellar testnet:", plan);
  if (!args.send) process.exit(0);
  if (args.ephemeral && plan.seed_usdc > 1000)
    throw new Error("Disposable demo funding is capped at 1,000 test USDC.");
  const record = read(file);
  const problems = recordProblems(record, d);
  if (problems.length || digest(await server.getContractWasmByContractId(record.factory)) !== record.factoryHash) {
    throw new Error("Factory does not match the testnet deployment. " + problems.join("; "));
  }
  // A launch needs a live guard verdict for every component. Read it before any key or funds move.
  const reader = await contract.Client.from({ rpcUrl: d.rpcUrl, server, networkPassphrase, contractId: d.contracts.guard });
  const verdict = (await reader.verdict({ assets: plan.components })).result;
  if (verdict.reason !== 0) {
    const opens = verdict.market.next_open ? " Opens " + new Date(Number(verdict.market.next_open) * 1000).toISOString() + "." : "";
    throw new Error("PriceGuard holds the launch (reason " + verdict.reason + ")." + opens + " Nothing was sent.");
  }
  const kp = await signer();
  const creator = kp.publicKey();
  const factory = await contract.Client.from({ ...options(kp), contractId: record.factory });
  const cfg = (await factory.config()).result;
  if (
    cfg.guard !== record.guard ||
    cfg.usd !== record.usd ||
    Buffer.from(cfg.vault_hash).toString("hex") !== record.vaultHash
  )
    throw new Error("Unexpected factory configuration.");
  let fundTx;
  if (args.ephemeral) {
    console.log("Demo LP uses a disposable testnet account. Its key will not be saved.");
    fundTx = await buyUsdc(d, kp, plan.seed_usdc);
    console.log(explorer(fundTx));
  }
  const tx = await factory.create(callArgs(plan, creator));
  const { result: vault, hash: createTx } = await submit(tx);
  console.log({ creator, vault, createTx });
  const registered = (await factory.lookup({ creator, symbol: plan.symbol })).result;
  if (registered !== vault || digest(await server.getContractWasmByContractId(vault)) !== record.vaultHash)
    throw new Error("Registry or WASM mismatch");
  console.log("Registered and code verified");
  if (args.record) {
    const receipt = { network: "testnet", factory: record.factory, creator, vault, symbol: plan.symbol, fundTx, createTx };
    writeFileSync(args.record, JSON.stringify(receipt, null, 2) + "\n");
    console.log("Wrote", args.record);
  }
}
