// Isolated testnet only. The issuer, depositor and assets are new on every run.
// No Orbit7 contract, user key or persistent CLI identity is required.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import {
  Asset, Keypair, Networks, Operation, TransactionBuilder, contract, rpc,
} from "@stellar/stellar-sdk";
import { explorer, friendbot, send } from "./stellar.mjs";

const flags = process.argv.slice(2);
if (flags.some((x) => !["--hybrid", "--send"].includes(x))) {
  throw new Error("Usage: node tools/backing.mjs [--hybrid] [--send]");
}
const hybrid = flags.includes("--hybrid");
const submit = flags.includes("--send");
const networkPassphrase = Networks.TESTNET;
const rpcUrl = "https://soroban-testnet.stellar.org";
const user = Keypair.random();
const issuer = Keypair.random();
const holder = user.publicKey();
const assets = ["O7MOCKA", hybrid ? "O7MOCKS" : "O7MOCKB"].map((code) => new Asset(code, issuer.publicKey()));
const legs = assets.map((asset, i) => ({
  token: asset.contractId(networkPassphrase),
  units: i === 0 ? 2_500_000n : 1_250_000n, // 0.25 and 0.125 test tokens
  synthetic: hybrid && i === 1,
}));
const lots = 8n;
const wasmPath = new URL("../target/wasm32v1-none/release/orbit7_backing.wasm", import.meta.url);
const wasm = existsSync(wasmPath) ? readFileSync(wasmPath) : null;
console.log(submit ? "Stellar testnet · mock tokens" : "Offline preview · no transactions");
console.log("Issue eight", hybrid ? "hTEST (simulated synthetic leg)" : "bTEST", "lots. Redeem three, then five.");
for (const [i, leg] of legs.entries()) {
  console.log(assets[i].getCode(), "atomic units deposited:", String(leg.units * lots));
}

// Validate the constructor and write calls against the compiled contract even offline.
if (wasm) {
  const spec = await contract.Spec.fromWasm(wasm);
  spec.funcArgsToScVals("__constructor", { legs });
  for (const fn of ["issue", "redeem"]) spec.funcArgsToScVals(fn, { holder, lots });
  console.log("Wasm ABI checked");
} else if (submit) {
  throw new Error("Build first with stellar contract build --package orbit7-backing");
}
const setup = [
  Operation.createAccount({ destination: issuer.publicKey(), startingBalance: "20" }),
  ...assets.map((asset) => Operation.changeTrust({ asset })),
  ...assets.map((asset) => Operation.payment({ source: issuer.publicKey(), destination: holder, asset, amount: "10" })),
];
const wraps = assets.map((asset) => Operation.createStellarAssetContract({ asset }));
if (submit) await run();

async function run() {
  const server = new rpc.Server(rpcUrl);
  const transactions = [];
  const checks = [];
  function record(step, hash) {
    assert.match(hash, /^[a-f0-9]{64}$/);
    transactions.push({ step, hash });
    console.log(step, explorer(hash));
  }
  const opts = {
    rpcUrl, networkPassphrase, publicKey: holder,
    signTransaction: contract.basicNodeSigner(user, networkPassphrase).signTransaction,
  };
  // The first transaction creates the issuer, opens trustlines and issues both
  // test assets. The holder pays all fees. Each contract operation runs alone.
  async function post(label, operations, soroban = true) {
    const builder = new TransactionBuilder(await server.getAccount(holder), { fee: "10000", networkPassphrase });
    for (const op of operations) builder.addOperation(op);
    let tx = builder.setTimeout(120).build();
    if (soroban) tx = await server.prepareTransaction(tx);
    tx.sign(user);
    if (!soroban) tx.sign(issuer);
    const sent = await server.sendTransaction(tx);
    assert.equal(sent.status, "PENDING", label + " submission failed: " + sent.status);
    const result = await server.pollTransaction(sent.hash, { attempts: 30 });
    assert.equal(result.status, "SUCCESS", label + " failed: " + sent.hash);
    record(label, sent.hash);
  }
  console.log("Depositor", holder, "\nIssuer", issuer.publicKey());
  await friendbot(holder);
  await post("Issue mock assets", setup, false);
  for (const [i, wrap] of wraps.entries()) await post(assets[i].getCode(), [wrap]);
  await post("Upload basket", [Operation.uploadContractWasm({ wasm })]);
  const wasmHash = createHash("sha256").update(wasm).digest("hex");
  const tx = await contract.Client.deploy({ legs }, { ...opts, wasmHash });
  const deployed = await tx.signAndSend();
  const vault = deployed.result;
  console.log("Basket", vault.options.contractId);
  record("Deploy", deployed.sendTransactionResponse.hash);
  assert.equal((await vault.symbol()).result, hybrid ? "hTEST" : "bTEST");
  for (const [fn, count, remaining] of [["issue", lots, 8n], ["redeem", 3n, 5n], ["redeem", 5n, 0n]]) {
    record(fn + ' ' + count, await send(await vault[fn]({ holder, lots: count })));
    assert.equal((await vault.total_supply()).result, remaining);
    assert.equal((await vault.balance({ id: holder })).result, remaining);
    const reserves = (await vault.reserves()).result;
    assert.equal(reserves.length, legs.length);
    for (const [i, r] of reserves.entries()) {
      assert.equal(r.leg.token, legs[i].token);
      assert.equal(r.required, remaining * legs[i].units);
      assert.equal(r.held, r.required);
    }
    checks.push({ remaining, reserves });
    console.log("Verified lots outstanding:", String(remaining));
  }
  const out = new URL("../deployments/backing-" + (hybrid ? "hybrid-" : "") + "testnet.json", import.meta.url);
  const evidence = {
    network: "testnet", mockAssets: true, hybrid, completedAt: new Date().toISOString(),
    contract: vault.options.contractId, wasmHash, holder, issuer: issuer.publicKey(),
    assets: legs.map((leg, i) => ({ ...leg, code: assets[i].getCode() })), transactions, checks,
  };
  writeFileSync(out, JSON.stringify(evidence, (_, v) => typeof v === "bigint" ? v.toString() : v, 2) + "\n");
  console.log("Recorded", out.pathname);
}
