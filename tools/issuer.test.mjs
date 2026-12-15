import assert from "node:assert/strict";
import test from "node:test";
import { Keypair } from "@stellar/stellar-sdk";
import { validateRegistry, legs, checkClassic, approveRequest, inspectReserves } from "./issuer-adapter.mjs";
import registry from "../deployments/issuer-registry.json" with { type: "json" };
import market from "../deployments/testnet.json" with { type: "json" };

const holder = Keypair.random().publicKey();
const sample = () => structuredClone(registry);
const usdc = registry.assets[0];
const issuer = {
  account_id: usdc.issuer,
  flags: { auth_required: false, auth_revocable: true, auth_clawback_enabled: false },
};
const line = {
  asset_code: "USDC",
  asset_issuer: usdc.issuer,
  is_authorized: true,
  balance: "2.0000000",
  limit: "4.0000000",
  selling_liabilities: "0.0000000",
  buying_liabilities: "0.0000000",
};
test("test USDC and native XLM are pinned to the correct testnet SAC IDs", () => {
  assert.equal(legs()[0].token, market.contracts.usd);
  assert.deepEqual(
    legs().map((a) => a.units),
    [2500000n, 1250000n],
  );
  for (const edit of [
    (r) => (r.network = "mainnet"),
    (r) => (r.assets[0].issuer = holder),
    (r) => (r.assets[0].code = "USDT"),
    (r) => (r.assets[0].token = market.contracts.vault),
    (r) => (r.assets[1].issuer = holder),
    (r) => r.assets.push(r.assets[0]),
    (r) => (r.assets[0].units = "1.1"),
    (r) => (r.assets[0].units = "9223372036854775808"),
    (r) => (r.assets[1].units = "0"),
    (r) => (r.assets[0].decimals = 18),
    (r) => (r.assets[0].synthetic = true),
    (r) => (r.assets[0].status = "unverified"),
  ]) {
    const row = sample();
    edit(row);
    assert.throws(() => validateRegistry(row));
  }
});
test("custom SEP-41 assets need reviewed WASM, admin and authorization rules", () => {
  const r = sample();
  const custom = (r.assets[0] = {
    kind: "sep41",
    code: "TEST",
    issuer: holder,
    admin: holder,
    status: "active",
    token: market.contracts.vault,
    wasmHash: "e".repeat(64),
    decimals: 7,
    units: "100",
    synthetic: true,
  });
  assert.throws(() => validateRegistry(r), /transfer checks/);
  custom.authorization = "authorized";
  validateRegistry(r);
  custom.wasmHash = "";
  assert.throws(() => validateRegistry(r), /approved/);
});
test("blocked and exit-only states, named holder and integral lot cap", () => {
  const r = sample();
  for (const n of [0n, 101n, -1n, 1, 0.5]) assert.throws(() => approveRequest(r, "issue", holder, n));
  assert.throws(() => approveRequest(r, "issue", usdc.issuer, 1n));
  assert.throws(() => approveRequest(r, "burn", holder, 1n));
  r.assets[0].status = "exit-only";
  assert.throws(() => approveRequest(r, "issue", holder, 1n));
  approveRequest(r, "redeem", holder, 1n);
  r.assets[0].status = "blocked";
  assert.throws(() => approveRequest(r, "redeem", holder, 1n));
});
test("issuer must exist and the trustline must be authorized beyond maintenance", () => {
  assert.equal(checkClassic(usdc, issuer, [line], "issue", 8n).authRevocable, true);
  assert.throws(() => checkClassic(usdc, {}, [line], "issue", 1n));
  assert.throws(() => checkClassic(usdc, issuer, [{ ...line, asset_issuer: holder }], "issue", 1n));
  assert.throws(() =>
    checkClassic(
      usdc,
      issuer,
      [{ ...line, is_authorized: false, is_authorized_to_maintain_liabilities: true }],
      "redeem",
      1n,
    ),
  );
  assert.throws(() => checkClassic({ ...usdc, allowRevocation: false }, issuer, [line], "issue", 1n));
  const enabled = { ...line, is_clawback_enabled: true };
  assert.throws(() => checkClassic(usdc, issuer, [enabled], "issue", 1n));
  assert.equal(checkClassic(usdc, issuer, [enabled], "redeem", 1n).clawback, true);
});
test("allowances for offers subtract from spendable cash and redemption capacity", () => {
  for (const [action, key] of [
    ["issue", "selling_liabilities"],
    ["redeem", "buying_liabilities"],
  ]) {
    assert.throws(() => checkClassic(usdc, issuer, [{ ...line, [key]: "0.0000001" }], action, 8n), /insufficient/);
    assert.throws(() => checkClassic(usdc, issuer, [{ ...line, [key]: null }], action, 1n), /amount/);
    checkClassic(usdc, issuer, [line], action, 8n);
  }
});
test("reserve check rejects swapped legs, altered recipes and a single missing unit", () => {
  const reserve = legs().map((leg) => ({ leg, held: leg.units * 8n, required: leg.units * 8n }));
  inspectReserves(registry, reserve, 8n);
  assert.throws(() => inspectReserves(registry, [...reserve].reverse(), 8n));
  reserve[0].held -= 1n;
  assert.throws(() => inspectReserves(registry, reserve, 8n));
  reserve[0].held += 2n;
  inspectReserves(registry, reserve, 8n);
  reserve[0].leg.units += 1n;
  assert.throws(() => inspectReserves(registry, reserve, 8n));
});
