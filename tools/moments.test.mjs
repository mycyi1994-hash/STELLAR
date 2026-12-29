import test from "node:test";
import assert from "node:assert/strict";
import { unreachable } from "./moments.mjs";

test("a network that cannot be reached is told from an answer that says no", () => {
  // What the Stellar SDK throws when the RPC does not answer: an axios error with no response.
  assert.equal(unreachable({ isAxiosError: true, response: undefined, message: "Network Error" }), true);
  assert.equal(unreachable(Object.assign(new Error("getaddrinfo ENOTFOUND soroban-testnet.stellar.org"), { code: "ENOTFOUND" })), true);
  assert.equal(unreachable(new TypeError("fetch failed", { cause: { code: "ECONNREFUSED" } })), true);
  // The RPC answered, with an error of its own or with the contract's refusal: that is shown as it is.
  assert.equal(unreachable({ isAxiosError: true, response: { status: 500 }, message: "Request failed with status code 500" }), false);
  assert.equal(unreachable(new Error("HostError: Error(Contract, #9)")), false);
  assert.equal(unreachable(undefined), false);
});
