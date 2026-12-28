import test from "node:test";
import assert from "node:assert/strict";
import { Address, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { besideBins } from "../src/beside.ts";

const POOL = "CBLLAXQZQXOBUMMBPNXKMTWVLTBRNVNQJD4O3IKONOOJIGQSFOLOH4MQ";
const OTHER = "CB3V3NQIXUM63OV7VSBWTVWOJ4F44463GYRSQ4UUCBSZGFPF5F25V3LU";
const durability = typeof xdr.ContractDataDurability.persistent === "function" ? xdr.ContractDataDurability.persistent() : xdr.ContractDataDurability.persistent;
const entry = (contract, ...key) => xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({ contract: new Address(contract).toScAddress(), key: xdr.ScVal.scvVec(key), durability }));
const chunk = (n, pool = POOL) => entry(pool, nativeToScVal("Chunk", { type: "symbol" }), nativeToScVal(n, { type: "i32" }));
const ids = (keys) => keys.map((k) => k.toXDR("base64")).sort();

test("the entries on both sides of a pool's bins are named, once each", () => {
  assert.deepEqual(ids(besideBins([chunk(-1)])), ids([chunk(-2), chunk(0)]));
  assert.deepEqual(ids(besideBins([chunk(-1), chunk(0)])), ids([chunk(-2), chunk(1)]));
  assert.deepEqual(ids(besideBins([chunk(3), chunk(3, OTHER)])), ids([chunk(2), chunk(4), chunk(2, OTHER), chunk(4, OTHER)]));
});

test("a transaction that writes no bins is left as it is", () => {
  const position = entry(POOL, nativeToScVal("Position", { type: "symbol" }), nativeToScVal(3, { type: "u32" }));
  assert.deepEqual(besideBins([position]), []);
  assert.deepEqual(besideBins([]), []);
});
