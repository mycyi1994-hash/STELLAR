// End-to-end pilot on Stellar testnet with externally issued test USDC and test XLM.
// No operations touch the existing Orbit7 market or the issuer's administration.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { Keypair, Operation, TransactionBuilder, contract, rpc } from "@stellar/stellar-sdk";
import { issuerAdapter, legs, inspectReserves, passphrase, rpcUrl } from "./issuer-adapter.mjs";
import { buyUsdc, explorer, friendbot } from "./stellar.mjs";
import registry from "../deployments/issuer-registry.json" with { type: "json" };
import reference from "../deployments/testnet.json" with { type: "json" };

const dry = process.argv.length === 2;
if (!dry && !(process.argv.length === 3 && process.argv[2] === "--send")) {
  throw Error("Use node tools/issuer.mjs [--send]");
}
const recipe = legs(registry);
assert.equal(reference.network, "testnet");
assert.equal(reference.rpcUrl, rpcUrl);
assert.equal(reference.passphrase, passphrase);
assert.equal(reference.contracts.usd, recipe[0].token);
assert.equal(registry.assets[1].kind, "native");
console.log("Testnet basket recipe", recipe);
if (dry) {
  console.log("Offline only. --send funds a new disposable test account and runs a new proof.");
  process.exit(0);
}
const wasm = readFileSync(new URL("../target/wasm32v1-none/release/orbit7_backing.wasm", import.meta.url));
const wasmHash = createHash("sha256").update(wasm).digest("hex");
assert.equal(wasmHash, registry.basketWasmHash);
const server = new rpc.Server(rpcUrl, { timeout: 30000 });
const key = Keypair.random();
const holder = key.publicKey();
const { signTransaction } = contract.basicNodeSigner(key, passphrase);
const options = { rpcUrl, server, networkPassphrase: passphrase, publicKey: holder, signTransaction };
const transactions = [];
const checks = [];
const record = (step, hash) => {
  assert.match(hash, /^[a-f0-9]{64}$/);
  transactions.push({ step, hash });
  console.log(step, explorer(hash));
};
const confirm = async (step, tx) => {
  const sent = await tx.signAndSend();
  const hash = sent.sendTransactionResponse?.hash;
  assert.equal(sent.getTransactionResponse?.status, "SUCCESS", step + " failed: " + hash);
  record(step, hash);
  return sent.result;
};
await friendbot(holder);
record("Fund 5 test USDC", await buyUsdc(reference, key, 5, 25));
if (!(await server.getContractWasmByHash(Buffer.from(wasmHash, "hex")).catch(() => null))) {
  const tx = new TransactionBuilder(await server.getAccount(holder), {
    fee: "10000",
    networkPassphrase: passphrase,
  })
    .addOperation(Operation.uploadContractWasm({ wasm }))
    .setTimeout(90)
    .build();
  const ready = await server.prepareTransaction(tx);
  ready.sign(key);
  const pending = await server.sendTransaction(ready);
  assert.equal((await server.pollTransaction(pending.hash, { attempts: 30 })).status, "SUCCESS");
  record("Upload backing program", pending.hash);
}
const basket = await confirm("Deploy", await contract.Client.deploy({ legs: recipe }, { ...options, wasmHash }));
const basketId = basket.options.contractId;
const adapter = issuerAdapter({ basketId });
console.log("Basket", basketId);
const cash = await contract.Client.from({ ...options, contractId: recipe[0].token });
const openingCash = (await cash.balance({ id: holder })).result;
let policy;
for (const [action, lots, remaining] of [
  ["issue", 8n, 8n],
  ["redeem", 3n, 5n],
  ["redeem", 5n, 0n],
]) {
  const { tx, checked } = await adapter.prepare({ action, holder, lots, signTransaction });
  console.log("Checks", checked.policy);
  if (!policy) policy = checked.policy;
  await confirm(action + " " + lots, tx);
  const [supply, owned, reserves, balance] = await Promise.all([
    basket.total_supply(),
    basket.balance({ id: holder }),
    basket.reserves(),
    cash.balance({ id: holder }),
  ]);
  assert.equal(supply.result, remaining);
  assert.equal(owned.result, remaining);
  assert.equal(balance.result, openingCash - recipe[0].units * remaining);
  inspectReserves(registry, reserves.result, remaining);
  for (const r of reserves.result) assert.equal(r.held, r.required);
  checks.push({ remaining, reserves: reserves.result, cash: balance.result, policy: checked.policy });
}
const assets = registry.assets.map(({ code, issuer, token, units, decimals, kind, synthetic }) => ({
  code,
  issuer,
  token,
  units,
  decimals,
  kind,
  synthetic,
}));
const evidence = {
  network: "testnet",
  contract: basketId,
  holder,
  wasmHash,
  completedAt: new Date().toISOString(),
  assets,
  transactions,
  checks,
  policy,
  openingCash,
};
// Preserve the reviewed deployment used by Studio. Each rerun writes a new proof.
const file = new URL("../target/issuer-" + basketId + ".json", import.meta.url);
mkdirSync(new URL(".", file), { recursive: true });
writeFileSync(file, JSON.stringify(evidence, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2) + "\n", {
  flag: "wx",
});
console.log("Verified reserves and redemption", file.pathname);
