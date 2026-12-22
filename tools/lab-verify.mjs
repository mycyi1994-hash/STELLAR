// Read-only check of the isolated guard, the local WASM and the recorded verdict.
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { Asset, rpc, scValToNative } from "@stellar/stellar-sdk";
import { client, explorer } from "./stellar.mjs";
import d from "../deployments/testnet.json" with { type: "json" };
import sample from "../deployments/lab-testnet.json" with { type: "json" };

const server = new rpc.Server(d.rpcUrl, { timeout: 30000 });
const [primary, check, guard, original, wasm, copy, receipt] = await Promise.all([
  server.getContractWasmByContractId(sample.primary),
  server.getContractWasmByContractId(sample.check),
  server.getContractWasmByContractId(sample.guard),
  server.getContractWasmByContractId(d.contracts.guard),
  readFile(new URL("../web/public/lab-fixture.wasm", import.meta.url)),
  client(d, sample.guard),
  server.getTransaction(sample.tx),
]);
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
assert.equal(digest(primary), digest(wasm));
assert.equal(digest(check), digest(wasm));
assert.equal(digest(guard), digest(original));
const [config, verdict] = await Promise.all([copy.config(), copy.verdict({ assets: d.config.components })]);
assert.equal(config.result.clock, sample.primary);
assert.equal(config.result.primary, sample.primary);
// The lab's two fixtures are the voting pair. The third source is the native XLM token, which has no
// quotes, and nothing of the live guard's relays, relayer pin or dollar oracle is used.
assert.equal(config.result.backup, sample.check);
assert.equal(config.result.check, Asset.native().contractId(d.passphrase));
assert.equal(config.result.pins.tag, "Unpinned");
assert.equal(config.result.dollar.tag, "Unchecked");
assert.equal(config.result.max_gap_bps, d.guard.max_gap_bps);
assert.equal(Number(config.result.max_age), d.guard.max_age);
assert.equal(Number(config.result.primary_max_age), d.guard.check_max_age);
assert.equal(Number(config.result.backup_max_age), d.guard.check_max_age);
assert.equal(Number(config.result.check_max_age), d.guard.check_max_age);
const verify = v => {
  assert.equal(v.reason, sample.expected);
  assert.equal(v.market.state, 3); // early close
  assert.equal(v.prices.length, d.config.components.length);
  assert.equal(v.max_gap_bps, sample.gap);
};
verify(verdict.result);
console.log("Both fixture hashes and PriceGuard match. Replayed the early close at reason", sample.expected);
if (receipt.status === "NOT_FOUND") {
  console.log("Receipt unavailable in RPC history. Only the replay and code were checked.");
} else {
  assert.equal(receipt.status, "SUCCESS");
  verify(scValToNative(receipt.returnValue));
  console.log("Verified original verdict at ledger", receipt.ledger, explorer(sample.tx));
}
