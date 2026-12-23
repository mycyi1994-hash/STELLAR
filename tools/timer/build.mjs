// Writes calls.json: the three read-only calls the timer makes, built ahead so that the Worker
// needs no Stellar SDK. Each is a transaction that only ever gets simulated: `quotes` of all the
// stocks on one source's contract, from the account of all zeros, with no time limit.
//
//   node timer/build.mjs          write calls.json (after a redeploy)
//   node timer/build.mjs --check  fail if calls.json is not what the deployment gives
//
// A test runs the check, so a redeploy cannot leave the timer reading the old contracts.
import { readFileSync, writeFileSync } from "node:fs";
import { Account, Contract, StrKey, TransactionBuilder, nativeToScVal } from "@stellar/stellar-sdk";
import { SYMBOLS } from "../feeds.mjs";
import { ROLES } from "../relay.mjs";
import { deployment } from "../stellar.mjs";

/** The account of all zeros: nobody's. A simulation needs a source and never checks it. */
const NOBODY = StrKey.encodeEd25519PublicKey(Buffer.alloc(32));
const file = new URL("./calls.json", import.meta.url);

export function calls(d = deployment()) {
  const sources = {};
  for (const [role, { contract }] of Object.entries(ROLES)) {
    const id = d.contracts[contract];
    const tx = new TransactionBuilder(new Account(NOBODY, "0"), { fee: "100", networkPassphrase: d.passphrase })
      .addOperation(new Contract(id).call("quotes", nativeToScVal(SYMBOLS, { type: "symbol" })))
      .setTimeout(0)
      .build();
    sources[role] = { contract: id, transaction: tx.toXDR() };
  }
  return { note: "Written by tools/timer/build.mjs from deployments/testnet.json. Do not edit.", rpcUrl: d.rpcUrl, repo: "mycyi1994-hash/STELLAR", ref: "main", sources };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const text = JSON.stringify(calls(), null, 1) + "\n";
  if (process.argv.includes("--check")) {
    if (readFileSync(file, "utf8") !== text) throw new Error("tools/timer/calls.json is not of this deployment: node timer/build.mjs");
    console.log("calls.json is of this deployment");
  } else {
    writeFileSync(file, text);
    console.log("wrote calls.json");
  }
}
